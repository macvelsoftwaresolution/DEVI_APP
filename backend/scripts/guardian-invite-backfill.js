/**
 * Sends the WhatsApp invitation (devi_guardian_invite) to guardians saved before Phase B, who were
 * never asked (Phase B Part 4; docs "DEVI – Guardian Consent Flow").
 *
 *   npm run invite:backfill                       # dry run: only counts who would be invited
 *   npm run invite:backfill -- --apply --limit 5  # invites the first 5 (start small)
 *   npm run invite:backfill -- --apply            # invites everyone left
 *
 * Run on the server, with the SAME .env as the live backend. Safe to run more than once: a guardian
 * already invited is skipped. Same rules as a new guardian: the user must have a real name (guests
 * from an older app have none and are skipped), the 5-per-number and 3-a-day limits apply.
 *
 * Once invited, the normal flow applies: one reminder after 2 days, and a guardian who does not
 * answer in 7 days is removed (and gets no SOS). Tell users before running it.
 */
import { supabase } from '../src/config/supabase.js';
import { decryptField as dec } from '../src/utils/encryption.js';
import { normalizePhone } from '../src/utils/phone.js';
import { sanitizeVictimName } from '../src/utils/sosRecipients.js';
import { guardianInvites, inviteTemplate } from '../src/services/guardianInvite.service.js';

const APPLY = process.argv.includes('--apply');
const limitArg = process.argv.indexOf('--limit');
const LIMIT = limitArg > -1 ? Number(process.argv[limitArg + 1]) : Infinity;
const PAGE_SIZE = 1000;
const GAP_MS = 1500; // one message every 1.5 s: gentle on Meta's limits

if (limitArg > -1 && !(LIMIT > 0)) {
  console.error('--limit needs a number, e.g. --limit 5');
  process.exit(1);
}
if (!inviteTemplate()) {
  console.error('Invitations are off (WHATSAPP_GUARDIAN_INVITE_TEMPLATE=off). Nothing to do.');
  process.exit(1);
}

async function notInvited() {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('guardians')
      .select('id, user_id, name, mobile_number, status, invited_at')
      .eq('status', 'pending')
      .is('invited_at', null)
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`guardians: ${error.message} (run db/guardian-consent.sql first)`);
    rows.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
}

const users = new Map();
async function userOf(id) {
  if (!users.has(id)) {
    const { data } = await supabase.from('users').select('id, full_name, is_guest').eq('id', id).maybeSingle();
    users.set(id, data ? { name: dec(data.full_name, 'users.full_name', data.id), isGuest: !!data.is_guest } : null);
  }
  return users.get(id);
}

console.log(APPLY ? `📨 Sending invitations${Number.isFinite(LIMIT) ? ` (at most ${LIMIT})` : ''}` : '🔎 Dry run (add --apply to send)');
const rows = await notInvited();
const counts = {};
const add = (k) => { counts[k] = (counts[k] || 0) + 1; };
let ready = 0;
let sent = 0;

for (const row of rows) {
  const user = await userOf(row.user_id);
  const userName = sanitizeVictimName(user?.name, '');
  const phone = normalizePhone(dec(row.mobile_number, 'guardians.mobile_number', row.user_id));
  if (!user) { add('user missing'); continue; }
  if (!phone) { add('number unreadable'); continue; }
  if (!userName || userName === 'Guest User') { add('user has no name (skipped)'); continue; }
  ready += 1;
  if (!APPLY) continue;
  if (sent >= LIMIT) { add('left for a later run (--limit)'); continue; }

  const out = await guardianInvites.invite({
    userId: row.user_id,
    userName,
    isGuest: user.isGuest,
    guardian: { id: row.id, phone, name: dec(row.name, 'guardians.name', row.user_id) },
  });
  if (out.sent) {
    sent += 1;
    add('sent');
  } else {
    add(`not sent: ${out.reason}`);
  }
  await new Promise((resolve) => setTimeout(resolve, GAP_MS));
}

console.log(`\nGuardians never invited: ${rows.length}`);
console.log(`${APPLY ? 'Sent' : 'Would invite'}: ${APPLY ? sent : ready}`);
for (const [k, n] of Object.entries(counts)) console.log(`  ${k}: ${n}`);
process.exit(0);
