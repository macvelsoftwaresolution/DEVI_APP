/**
 * Fills guardians.phone_hash for guardians saved before Phase B (db/guardian-consent.sql), so a
 * STOP reply from a guardian's number can find their rows without decrypting every row.
 *
 *   npm run migrate:guardian-hash            # dry run: only shows what would change
 *   npm run migrate:guardian-hash -- --apply # writes the hashes
 *
 * Run --apply once after db/guardian-consent.sql, with the SAME .env as the live server.
 * Safe to run more than once: rows that already have the right hash are left alone.
 * Guardians saved by the app after the Phase B backend is live get their hash when saved.
 */
import { supabase } from '../src/config/supabase.js';
import { Encryption, blindIndex } from '../src/utils/encryption.js';
import { normalizePhone } from '../src/utils/phone.js';

const APPLY = process.argv.includes('--apply');
const PAGE_SIZE = 1000;

async function readAll() {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('guardians')
      .select('id, user_id, mobile_number, phone_hash')
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`guardians: ${error.message} (run db/guardian-consent.sql first)`);
    rows.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
}

let filled = 0;
let unchanged = 0;
let unreadable = 0;
let failed = 0;

console.log(APPLY ? '🔑 Filling guardians.phone_hash' : '🔎 Dry run (add --apply to write changes)');
const rows = await readAll();

for (const row of rows) {
  const phone = normalizePhone(Encryption.decrypt(row.mobile_number, 'guardians.mobile_number', row.user_id));
  if (!phone) {
    unreadable++;
    console.warn(`  ⚠️ guardians #${row.id}: number could not be read (left unchanged)`);
    continue;
  }
  const hash = blindIndex(phone);
  if (row.phone_hash === hash) {
    unchanged++;
    continue;
  }
  filled++;
  if (!APPLY) continue;
  const { error } = await supabase.from('guardians').update({ phone_hash: hash }).eq('id', row.id);
  if (error) {
    failed++;
    console.error(`  ❌ guardians #${row.id}: ${error.message}`);
  }
}

console.log(`\nGuardians: ${rows.length}`);
console.log(`${APPLY ? 'Filled' : 'To fill'}: ${filled}  already right: ${unchanged}  unreadable: ${unreadable}  failed: ${failed}`);
process.exit(failed > 0 ? 1 : 0);
