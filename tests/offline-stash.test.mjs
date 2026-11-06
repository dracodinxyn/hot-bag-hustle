import assert from 'assert';
import {
  STASH_CAP_MS, emptyStash, accountOfflineStash, collectStash, stashFull, simulateLongAbsence,
} from '../js/offline-stash.mjs';

const rate = 2; // $/s
const hour = 3600e3;

{
  let s = emptyStash(0);
  s = accountOfflineStash(s, hour, rate);
  assert.ok(Math.abs(s.amount - rate * 3600) < 1e-6, '1h accrual');
  assert.ok(!stashFull(s));
}
{
  const year = 365 * 24 * hour;
  const a = simulateLongAbsence(rate, year);
  const b = simulateLongAbsence(rate, STASH_CAP_MS);
  assert.ok(Math.abs(a.amount - b.amount) < 1e-6, 'year equals cap');
  assert.ok(stashFull(a), 'full after year');
  assert.ok(Math.abs(a.amount - rate * (STASH_CAP_MS / 1000)) < 1e-6);
}
{
  let s = emptyStash(0);
  s = accountOfflineStash(s, STASH_CAP_MS / 2, rate);
  const half = s.amount;
  s = accountOfflineStash(s, STASH_CAP_MS * 2, rate); // long absence past cap
  assert.ok(stashFull(s));
  assert.ok(s.amount > half);
  assert.ok(Math.abs(s.amount - rate * (STASH_CAP_MS / 1000)) < 1e-6, 'capped absolute');
}
{
  let s = emptyStash(1000);
  s = accountOfflineStash(s, 1000 + hour, rate);
  const { collected, stash } = collectStash(s, 1000 + hour);
  assert.ok(collected > 0);
  assert.equal(stash.amount, 0);
  assert.equal(stash.accruedMs, 0);
  // reload before claim simulation: collecting twice yields 0
  const again = collectStash(stash, 1000 + hour + 10);
  assert.equal(again.collected, 0);
  // resume after claim
  let s2 = accountOfflineStash(stash, 1000 + hour + hour, rate);
  assert.ok(s2.amount > 0, 'resumes after claim');
}
{
  // reload without claim: same stash persists (account with same lastAccountedAt advances only new time)
  let s = emptyStash(0);
  s = accountOfflineStash(s, hour, rate);
  const snap = structuredClone(s);
  // "reload" then account with same now → no double grant
  s = accountOfflineStash(snap, hour, rate);
  assert.ok(Math.abs(s.amount - snap.amount) < 1e-6, 'no double on reload same timestamp');
}
{
  // backwards clock
  let s = emptyStash(10_000);
  s = accountOfflineStash(s, 10_000 + hour, rate);
  const before = s.amount;
  s = accountOfflineStash(s, 5_000, rate); // jump back
  assert.ok(Math.abs(s.amount - before) < 1e-6, 'no grant on backwards clock');
}
{
  // rate 0 (disabled cars) earns nothing
  let s = emptyStash(0);
  s = accountOfflineStash(s, hour, 0);
  assert.equal(s.amount, 0);
}
console.log('PASS offline-stash.test.mjs');
