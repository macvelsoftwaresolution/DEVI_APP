/**
 * When the SOS button was pressed, on the server's clock (offline SOS test, 30 Nov 2026).
 *
 * A phone with no internet keeps the SOS and sends it when the internet is back, maybe many
 * minutes later. Without this the alert was saved with the time it reached the server, so the
 * guardian's message, the history and the link page showed that later time and no "sent late" note.
 *
 * The app sends pressed_at (button press) and sent_at (this send), both from the phone's clock.
 * The phone's clock may be wrong, but both times come from it, so the gap between them is right:
 * pressed = server now - (sent_at - pressed_at).
 *
 * Returns an ISO time, or null (use the server's time as before) when either time is missing or
 * unreadable, the gap is negative, or it is over MAX_DELAY_MS (the app drops an SOS older than
 * a day: sos_store.dart maxAge). A gap under MIN_DELAY_MS is ignored: that is a normal send.
 */
export const MAX_DELAY_MS = 24 * 60 * 60 * 1000;
export const MIN_DELAY_MS = 30 * 1000;

export const sosPressedAt = (pressedAt, sentAt, now = Date.now()) => {
  const pressed = Date.parse(pressedAt ?? '');
  const sent = Date.parse(sentAt ?? '');
  if (Number.isNaN(pressed) || Number.isNaN(sent)) return null;
  const delay = sent - pressed;
  if (delay < MIN_DELAY_MS || delay > MAX_DELAY_MS) return null;
  return new Date(now - delay).toISOString();
};
