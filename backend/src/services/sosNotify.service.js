import { QueueService } from './queue.service.js';
import { WhatsAppService, classifyMetaError } from './whatsapp.service.js';
import { WhatsAppStatus } from './whatsappStatus.service.js';
import { WhatsAppSends } from './whatsappSends.service.js';
import { ivrService } from './ivr.service.js';
import { SosService } from './sos.service.js';
import { Encryption } from '../utils/encryption.js';
import { maskPhone } from '../utils/logMask.js';
import { pager } from './pager.service.js';
import { guardianOptOut } from './guardianOptOut.service.js';
import { trackLink } from '../utils/trackLink.js';

/**
 * SOS WhatsApp alerts and IVR calls with retry (Supabase Queues, db/sos-queue.sql).
 *
 * Each send is queued as a job hidden for about RETRY_AFTER_SECONDS and sent at once in parallel:
 * - sent (or failed for good, e.g. number not on WhatsApp) → job deleted
 * - failed for a reason that can pass (timeout, rate limit, provider down), or the server died
 *   mid-send → the job shows up and the worker sends it again, waiting longer each time
 *   (RETRY_GAPS_SECONDS, about 2 hours in all, so a long provider outage does not use up the
 *   retries), up to MAX_ATTEMPTS times, then archives it and logs that the alert never got through
 * Gaps vary by 20%, so a recovering provider does not get every retry at the same moment.
 * Giving up, a WhatsApp failure that stops every alert (expired token, template, settings) and a call
 * no provider placed all page the on-call person (pager.service.js).
 * The SOS is never slower for it, and the worker skips alerts already marked safe.
 * A send whose job was deleted too late can go out twice: better than not at all.
 *
 * A call the provider accepted can still fail or go unanswered, which only the call's status
 * webhook reports (callEnded): a failed call goes back in the queue and tries the other provider
 * first; busy or unanswered is redialled MAX_REDIALS times. Until that webhook, the call is kept in
 * memory and as a "watch" job hidden for CALL_WATCH_SECONDS, which the webhook deletes. If the
 * webhook never comes, or comes to a server that restarted and forgot the call, the watch job comes
 * back: a guardian who pressed 1 is left alone, anyone else is redialled (counted as a redial).
 * Only press 1 stops calls, and only to that guardian: a call picked up without press 1 (or by
 * voicemail) is redialled like an unanswered one, and every other guardian keeps being called.
 * WhatsApp retries are not stopped by press 1, because the WhatsApp carries the map link.
 *
 * A WhatsApp Meta accepted is watched the same way (L4): Meta's status webhook (messageStatus)
 * reports delivered, read or failed. Delivered or read ends it. Failed is sent again, unless the
 * number is not on WhatsApp (the call still goes). The watch job, hidden for MESSAGE_WATCH_SECONDS,
 * covers a restart: it reads the saved status (whatsappStatus.service.js) and acts on it.
 * "Sent" but never delivered means the phone is off or offline: sending again would not help, so
 * it is left to the call. No status at all means the webhook is not reaching us: that pages,
 * because sending again on no news would repeat every WhatsApp.
 *
 * pgmq_public cannot change a queued job's delay, so a retry is a new delayed job. It is added
 * before the old one is deleted: a crash between the two sends twice, never zero times.
 *
 * The phone number, name and location in a job are encrypted like the database columns.
 */

export const SOS_NOTIFY_QUEUE = 'sos_notify';
export const RETRY_AFTER_SECONDS = 60;
// Wait after retry 1, 2, 3, then the last gap for every later retry
export const RETRY_GAPS_SECONDS = [60, 120, 300, 600];
export const MAX_ATTEMPTS = 15;
export const MAX_REDIALS = 3;
// A call rings for about a minute and the message takes another; the status webhook comes soon after
export const CALL_WATCH_SECONDS = 300;
// Meta reports failed or delivered within seconds when the phone is online
export const MESSAGE_WATCH_SECONDS = 300;
const CALL_MEMORY_MS = 30 * 60 * 1000;
// 'no-status': the watch job came back without a status webhook, so nobody knows how it ended.
// 'answered-no-press-1': picked up (or voicemail) but nobody pressed 1, so not confirmed.
const UNANSWERED_STATUSES = new Set(['busy', 'no-answer', 'timeout', 'no-status', 'answered-no-press-1']);
const POLL_MS = 15_000;
const BATCH = 10;
const FIELD = 'pgmq.sos_notify';

// Failures of this one number that no retry can fix. An expired token, a template problem or missing
// provider settings stop every alert until someone fixes them, so those jobs stay and keep retrying.
// MARKETING_LIMIT (131049): Meta will not deliver it again within 24 hours, so the call carries it.
const PERMANENT_WHATSAPP = new Set(['NOT_ON_WHATSAPP', 'PHONE_EMPTY', 'MARKETING_LIMIT']);
const PERMANENT_IVR = new Set(['Invalid phone number']);
// WhatsApp failures that stop every alert, not just this one: the on-call person is paged
const SYSTEM_WHATSAPP = new Set(['TOKEN_EXPIRED', 'TEMPLATE_PROBLEM', 'CREDENTIALS_MISSING']);

const defaultSenders = {
  whatsapp: (job) =>
    WhatsAppService.sendEmergencyAlert(job.phone, job.victimName, { ...job.location, trackUrl: trackLink(job.alertId), sosAt: job.sosAt })
      .catch((e) => ({ success: false, reason: 'NETWORK', error: e.message })),
  ivr: (job) =>
    ivrService.triggerEmergencyCall({
      recipientPhone: job.phone,
      victimName: job.victimName,
      locationText: job.location?.location || '',
      sosId: job.alertId,
      avoidProvider: job.avoidProvider,
    }).catch((e) => ({ success: false, error: e.message })),
};

const isPermanent = (kind, out) =>
  kind === 'whatsapp' ? PERMANENT_WHATSAPP.has(out?.reason) : PERMANENT_IVR.has(out?.error);

export const retryGapSeconds = (attempt) => RETRY_GAPS_SECONDS.at(Math.min(attempt, RETRY_GAPS_SECONDS.length) - 1);

const alertStatus = (alertId) => SosService.getSavedAlertStatus(alertId);
// Same number format as the press 1 record, which saves the number the call went to
const guardianAck = (alertId, phone) => SosService.hasGuardianAck(alertId, ivrService.formatPhoneNumber(phone));
const savedMessageStatus = (messageId) => WhatsAppStatus.latest(messageId);
// The guardian said stop for this alert's user (WhatsApp STOP reply or the guardian page)
const guardianOptedOut = async (alertId, phone) =>
  guardianOptOut.isOptedOut(await SosService.getAlertOwnerId(alertId), phone);

export const createSosNotify = ({
  queue = QueueService,
  senders = defaultSenders,
  getAlertStatus = alertStatus,
  hasAck = guardianAck,
  // Stops retries and redials to a guardian who said stop while an SOS is still being sent (Phase B)
  isOptedOut = guardianOptedOut,
  getMessageStatus = savedMessageStatus,
  page = (p) => pager.page(p),
  random = Math.random,
  // Which WhatsApp went to whom, for the dashboard (whatsappSends.service.js). Never throws.
  recordSend = (s) => WhatsAppSends.record(s),
} = {}) => {
  // Not awaited: a page must never hold back a send. page() never rejects.
  // Only the alert ID goes in the page: never the user's name, location or the guardian's number
  const pageAlert = (job, reason) => { page({ key: `alert:${job.alertId}`, reason, alert: { alertId: job.alertId } }); };

  const pageSystemFailure = (kind, out) => {
    if (out?.success || isPermanent(kind, out)) return;
    if (kind === 'whatsapp' && SYSTEM_WHATSAPP.has(out?.reason)) {
      page({ key: `whatsapp:${out.reason}`, reason: `WhatsApp ${out.reason}: every SOS WhatsApp fails until it is fixed` });
    } else if (kind === 'ivr') {
      page({ key: 'ivr:failed', reason: `SOS call failed on every provider (${out?.error || 'unknown'})` });
    }
  };

  let missingQueueLogged = false;
  let workerTimer = null;
  let workerPass = null;
  let lastPassAt = null; // when a worker pass last finished, for the health check
  const sending = new Set(); // dispatches still running, so a shutdown can wait for them
  const activeCalls = new Map(); // call id -> { job, attempt, at, provider, watchId }, until its status webhook
  const activeMessages = new Map(); // WhatsApp message id -> { job, attempt, at, watchId }, until delivered or failed

  // Within 20% either way
  const varied = (seconds) => Math.round(seconds * (0.8 + random() * 0.4));

  const enqueue = async (kind, job, { attempt, delay = RETRY_AFTER_SECONDS, watch = false } = {}) => {
    try {
      const data = Encryption.encrypt(JSON.stringify(job), FIELD, job.alertId);
      const message = {
        kind,
        alertId: job.alertId,
        data,
        ...((attempt || watch) && { attempt: attempt || 0 }),
        ...(watch && { watch: true }),
      };
      return await queue.send(SOS_NOTIFY_QUEUE, message, varied(delay));
    } catch (e) {
      console.error(`⚠️ [SOS QUEUE] ${kind} for alert ${job.alertId} not queued, so no retry if this send fails:`, e.message);
      return null;
    }
  };

  const drop = (id, how = 'delete') =>
    queue[how](SOS_NOTIFY_QUEUE, id).catch((e) => console.warn(`⚠️ [SOS QUEUE] ${how} job ${id} failed:`, e.message));

  const forgetOld = (map, now) => {
    for (const [id, entry] of map) {
      if (now - entry.at > CALL_MEMORY_MS) map.delete(id);
    }
  };

  // An accepted call or WhatsApp: kept in memory for its status webhook, and queued as a watch job
  // in case that webhook never reaches this server. Must run before the send's own job is deleted.
  const watchSend = async (kind, job, out, attempt) => {
    if (!out?.success) return;
    const now = Date.now();
    if (kind === 'ivr' && out.callId) {
      forgetOld(activeCalls, now);
      const watched = { ...job, callId: out.callId, provider: out.provider };
      const watchId = await enqueue('ivr', watched, { attempt, delay: CALL_WATCH_SECONDS, watch: true });
      activeCalls.set(out.callId, { job, attempt, at: now, provider: out.provider, watchId });
    } else if (kind === 'whatsapp' && out.messageId) {
      forgetOld(activeMessages, now);
      // Not awaited: the dashboard record must not hold back the send
      recordSend({ alertId: job.alertId, phone: job.phone, messageId: out.messageId, attempt });
      const watched = { ...job, messageId: out.messageId };
      const watchId = await enqueue('whatsapp', watched, { attempt, delay: MESSAGE_WATCH_SECONDS, watch: true });
      activeMessages.set(out.messageId, { job, attempt, at: now, watchId });
    }
  };

  // Meta reported a WhatsApp it had accepted as failed: queues it again, or stops.
  // 'not-queued' means the next try could not be saved, so the caller must keep its own job.
  const messageFailed = async (job, attempt, errorCode) => {
    const reason = errorCode != null ? classifyMetaError({ code: errorCode }) : 'META_ERROR';
    const { messageId, ...base } = job;
    if (reason === 'MARKETING_LIMIT') {
      page({ key: 'whatsapp:MARKETING_LIMIT', reason: 'Meta held back an SOS WhatsApp (131049): the SOS template is in the Marketing category. Use a Utility template (WHATSAPP_SOS_TEMPLATE)' });
    }
    if (PERMANENT_WHATSAPP.has(reason)) {
      console.warn(`⚠️ [SOS WHATSAPP] Alert ${job.alertId} to ${maskPhone(job.phone)} undeliverable (${errorCode}, ${reason}): not sent again, the call still goes`);
      return 'permanent';
    }
    if (SYSTEM_WHATSAPP.has(reason)) pageSystemFailure('whatsapp', { success: false, reason });
    if (attempt >= MAX_ATTEMPTS) {
      console.error(`🚨 [SOS WHATSAPP GAVE UP] Alert ${job.alertId} to ${maskPhone(job.phone)}: Meta reported failed (${errorCode})`);
      pageAlert(job, `WhatsApp to a guardian failed ${MAX_ATTEMPTS} times`);
      return 'gave-up';
    }
    const next = attempt + 1;
    const delay = retryGapSeconds(next);
    if ((await enqueue('whatsapp', base, { attempt: next, delay })) == null) return 'not-queued';
    console.warn(`⚠️ [SOS WHATSAPP] Alert ${job.alertId} to ${maskPhone(job.phone)}: accepted, then Meta reported failed (${errorCode}, ${reason}). Sending again in about ${delay}s`);
    return 'retry';
  };

  // A WhatsApp watch job came back: act on the status Meta saved for it
  const checkMessage = async (id, job, attempt) => {
    activeMessages.delete(job.messageId);
    let saved;
    try {
      saved = await getMessageStatus(job.messageId);
    } catch (e) {
      // Unknown: sending again on no news would repeat the WhatsApp, and the call still goes
      console.warn(`⚠️ [SOS WHATSAPP] Alert ${job.alertId}: status of the WhatsApp not read (${e.message}), left as sent`);
      await drop(id);
      return;
    }
    if (saved?.status === 'failed') {
      const result = await messageFailed(job, attempt, saved.errorCode);
      if (result !== 'not-queued') await drop(id);
      return;
    }
    if (!saved) {
      console.error(`🚨 [SOS WHATSAPP] Alert ${job.alertId} to ${maskPhone(job.phone)}: no status from Meta after about ${MESSAGE_WATCH_SECONDS}s`);
      page({ key: 'whatsapp:no-status', reason: 'Meta sends no WhatsApp delivery statuses: check the webhook subscription to "messages" and WHATSAPP_APP_SECRET' });
    } else if (saved.status === 'sent') {
      console.warn(`⚠️ [SOS WHATSAPP] Alert ${job.alertId} to ${maskPhone(job.phone)}: not delivered after about ${MESSAGE_WATCH_SECONDS}s (phone off or offline). The call still goes.`);
    }
    await drop(id);
  };

  // A call that ended without anyone answering: queues the next try, or gives up.
  // 'not-queued' means the next try could not be saved, so the caller must keep its own job.
  const redial = async ({ job, attempt, status, provider }) => {
    const unanswered = UNANSWERED_STATUSES.has(status);
    const redials = (job.redials || 0) + (unanswered ? 1 : 0);
    if (redials > MAX_REDIALS || attempt >= MAX_ATTEMPTS) {
      console.error(`🚨 [SOS CALL GAVE UP] Alert ${job.alertId} to ${maskPhone(job.phone)}: last status ${status}`);
      // Not paged: a guardian not answering is not a system failure, and DEVI does not step in
      return 'gave-up';
    }

    const next = attempt + 1;
    const { callId, provider: lastProvider, ...base } = job;
    const retry = { ...base, redials, avoidProvider: unanswered ? job.avoidProvider : provider };
    const delay = retryGapSeconds(next);
    if ((await enqueue('ivr', retry, { attempt: next, delay })) == null) return 'not-queued';
    console.warn(`⚠️ [SOS CALL] Alert ${job.alertId} to ${maskPhone(job.phone)} ended ${status}, trying again in about ${delay}s`);
    return 'retry';
  };

  // A watch job came back: the call's status webhook never reached this server
  const checkCall = async (id, job, attempt) => {
    activeCalls.delete(job.callId);
    if (await hasAck(job.alertId, job.phone)) {
      await drop(id);
      return;
    }
    if ((await isOptedOut(job.alertId, job.phone)) === true) {
      console.log(`👋 [SOS CALL] Alert ${job.alertId} to ${maskPhone(job.phone)}: guardian said stop, not called again`);
      await drop(id);
      return;
    }
    console.warn(`⚠️ [SOS CALL] Alert ${job.alertId} to ${maskPhone(job.phone)}: no call status after about ${CALL_WATCH_SECONDS}s and no press 1`);
    const result = await redial({ job, attempt, status: 'no-status', provider: job.provider });
    if (result !== 'not-queued') await drop(id);
  };

  // If this fails the old job is left alone and comes back on its own after the read's hide time
  const retryLater = async (id, message, attempt) => {
    const gap = varied(retryGapSeconds(attempt));
    try {
      await queue.send(SOS_NOTIFY_QUEUE, { ...message, attempt: attempt + 1 }, gap);
    } catch (e) {
      console.warn(`⚠️ [SOS QUEUE] Next retry of job ${id} not queued, it comes back by itself:`, e.message);
      return RETRY_AFTER_SECONDS;
    }
    await drop(id);
    return gap;
  };

  const retryJob = async ({ msg_id: id, read_ct: timesRead, message }) => {
    // A first retry has no count yet. Queued jobs from older code go by their read count.
    const attempt = message?.attempt ?? timesRead;
    const kind = message?.kind;
    const alertId = message?.alertId;
    try {
      const plain = Encryption.decrypt(message?.data, FIELD, alertId);
      if (!plain || !senders[kind]) {
        console.error(`🚨 [SOS QUEUE] Job ${id} for alert ${alertId} is unreadable, archived`);
        await drop(id, 'archive');
        return;
      }
      const job = JSON.parse(plain);

      if (attempt > MAX_ATTEMPTS) {
        console.error(`🚨 [SOS QUEUE GAVE UP] ${kind} for alert ${alertId} to ${maskPhone(job.phone)} failed ${MAX_ATTEMPTS} retries, archived`);
        pageAlert(job, `${kind} to a guardian failed ${MAX_ATTEMPTS} retries`);
        await drop(id, 'archive');
        return;
      }
      if ((await getAlertStatus(alertId)) === 'RESOLVED') {
        await drop(id);
        return;
      }
      if (message.watch) {
        await (kind === 'whatsapp' ? checkMessage : checkCall)(id, job, attempt);
        return;
      }
      // This guardian pressed 1 on an earlier call: no more calls to them. Other guardians and
      // this guardian's WhatsApp (which carries the map link) carry on.
      if (kind === 'ivr' && (await hasAck(alertId, job.phone)) === true) {
        console.log(`✅ [SOS QUEUE] Call for alert ${alertId} to ${maskPhone(job.phone)} not needed: guardian pressed 1`);
        await drop(id);
        return;
      }
      if ((await isOptedOut(alertId, job.phone)) === true) {
        console.log(`👋 [SOS QUEUE] ${kind} for alert ${alertId} to ${maskPhone(job.phone)} not sent: guardian said stop`);
        await drop(id);
        return;
      }

      const out = await senders[kind](job);
      if (out?.success) {
        console.log(`✅ [SOS QUEUE] ${kind} for alert ${alertId} to ${maskPhone(job.phone)} got through on retry ${attempt}`);
        await watchSend(kind, job, out, attempt);
        await drop(id);
      } else if (isPermanent(kind, out)) {
        console.warn(`⚠️ [SOS QUEUE] ${kind} for alert ${alertId} to ${maskPhone(job.phone)} failed for good (${out?.reason || out?.error}), archived`);
        await drop(id, 'archive');
      } else {
        pageSystemFailure(kind, out);
        const gap = await retryLater(id, message, attempt);
        console.warn(`⚠️ [SOS QUEUE] ${kind} for alert ${alertId} to ${maskPhone(job.phone)} retry ${attempt}/${MAX_ATTEMPTS} failed (${out?.reason || out?.error}), next in ${gap}s`);
      }
    } catch (e) {
      // One bad job must not stop the others or the server. It comes back after the read's hide
      // time, and a job that keeps failing here is archived by its read count.
      console.error(`🚨 [SOS QUEUE] Job ${id} for alert ${alertId} failed unexpectedly:`, e);
      if (timesRead > MAX_ATTEMPTS) await drop(id, 'archive');
    }
  };

  return {
    /**
     * Sends one WhatsApp alert or IVR call now, with a queued retry behind it.
     * kind: 'whatsapp' | 'ivr'; job: { alertId, phone, victimName, location: { latitude, longitude, location } }
     * Returns the first attempt's result.
     * onQueued(jobId): called once the retry job is saved (jobId null if it could not be), which can
     * be long before the send finishes. From then on a crash cannot lose this send.
     */
    dispatch(kind, job, { onQueued } = {}) {
      const run = (async () => {
        const queued = enqueue(kind, job).then((id) => { onQueued?.(id); return id; });
        const [jobId, out] = await Promise.all([queued, senders[kind](job)]);
        await watchSend(kind, job, out, 0);
        pageSystemFailure(kind, out);
        if (jobId != null && (out?.success || isPermanent(kind, out))) await drop(jobId);
        return out;
      })();
      sending.add(run);
      const done = () => sending.delete(run);
      run.then(done, done);
      return run;
    },

    // One worker pass: retries the jobs whose first send did not get through
    async processBatch() {
      let jobs;
      try {
        jobs = await queue.read(SOS_NOTIFY_QUEUE, RETRY_AFTER_SECONDS, BATCH);
      } catch (e) {
        if (e.code === '42P01') {
          if (!missingQueueLogged) console.error('🚨 [SOS QUEUE] Queue "sos_notify" does not exist: run db/sos-queue.sql. Failed SOS alerts are NOT retried.');
          missingQueueLogged = true;
        } else {
          console.warn('⚠️ [SOS QUEUE] Read failed:', e.message);
        }
        return 0;
      }
      missingQueueLogged = false;

      for (const entry of jobs) await retryJob(entry);
      return jobs.length;
    },

    startWorker() {
      workerTimer = setInterval(() => {
        if (workerPass) return;
        workerPass = this.processBatch()
          .catch((e) => console.error('🚨 [SOS QUEUE] Worker pass failed, next pass continues:', e))
          .finally(() => { workerPass = null; lastPassAt = Date.now(); });
      }, POLL_MS);
      workerTimer.unref();
      console.log(`🔁 [SOS QUEUE] Retry worker started (every ${POLL_MS / 1000}s, up to ${MAX_ATTEMPTS} retries)`);
      return workerTimer;
    },

    /**
     * Meta reported a status for a WhatsApp (webhook in server.js): delivered, read, sent or failed.
     * Unknown message ids (OTP codes, sends from before a restart) are left to the watch job.
     * Returns what was done, for the log.
     */
    async messageStatus({ messageId, status, errorCode }) {
      const entry = activeMessages.get(messageId);
      if (!entry) return 'unknown';
      if (status === 'sent') return 'sent';
      activeMessages.delete(messageId);

      const { job, attempt, watchId } = entry;
      const done = async (result) => {
        if (watchId != null && result !== 'not-queued') await drop(watchId);
        return result;
      };
      if (status === 'delivered' || status === 'read') return done(status);
      // failed
      if ((await getAlertStatus(job.alertId)) === 'RESOLVED') return done('resolved');
      return done(await messageFailed(job, attempt, errorCode));
    },

    /**
     * A provider reported the end of a call. status: its lower-case call status.
     * answered: someone picked up. Unknown call ids are ignored, so this webhook being public
     * cannot place calls. Returns what was done, for the log.
     */
    async callEnded({ callId, status, answered }) {
      const call = activeCalls.get(callId);
      if (!call) return 'unknown';
      activeCalls.delete(callId);

      const { job, attempt, provider, watchId } = call;
      // The watch job is no longer needed, except when the next try could not be queued
      const done = async (result) => {
        if (watchId != null && result !== 'not-queued') await drop(watchId);
        return result;
      };
      // Only press 1 confirms: a call can be picked up by voicemail, or by someone who hangs up.
      // Press 1 comes during the call, so it is saved before this end-of-call webhook.
      if (answered && (await hasAck(job.alertId, job.phone)) === true) return done('acknowledged');
      if ((await getAlertStatus(job.alertId)) === 'RESOLVED') return done('resolved');
      if (answered && (await isOptedOut(job.alertId, job.phone)) === true) return done('opted-out');
      return done(await redial({ job, attempt, status: answered ? 'answered-no-press-1' : status, provider }));
    },

    // For the health check: is the worker running, and what is being watched in memory
    status() {
      return {
        workerStarted: workerTimer != null,
        lastPassAt,
        watchedCalls: activeCalls.size,
        watchedMessages: activeMessages.size,
        sending: sending.size,
      };
    },

    // For a shutdown: no new worker passes, then waits for the pass and the sends still running
    async stop() {
      clearInterval(workerTimer);
      await Promise.allSettled([workerPass, ...sending]);
    },
  };
};

export const sosNotify = createSosNotify();
export default sosNotify;
