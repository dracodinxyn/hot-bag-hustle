import assert from 'assert';
import { STASH_CAP_MS, emptyStash, accountOfflineStash, collectStash, stashFull } from '../js/offline-stash.mjs';

const rate = 2;
{
  // year away equals cap; cursor advanced to end
  let s = emptyStash(0);
  const year = 365 * 24 * 3600e3;
  s = accountOfflineStash(s, year, rate);
  assert.ok(stashFull(s));
  assert.equal(s.lastAccountedAt, year);
  assert.ok(Math.abs(s.amount - rate * (STASH_CAP_MS / 1000)) < 1e-6);
  // further time while full: no growth, cursor moves
  const amt = s.amount;
  s = accountOfflineStash(s, year + 3600e3, rate);
  assert.equal(s.amount, amt);
  assert.equal(s.lastAccountedAt, year + 3600e3);
  // collect once
  const { collected, stash } = collectStash(s, year + 3600e3);
  assert.equal(collected, amt);
  const again = collectStash(stash, year + 3600e3 + 10);
  assert.equal(again.collected, 0);
  // refill after collect
  let s2 = accountOfflineStash(stash, year + 3600e3 + 1800e3, rate);
  assert.ok(s2.amount > 0);
  assert.ok(s2.amount < amt);
}
{
  // backwards clock
  let s = emptyStash(10_000);
  s = accountOfflineStash(s, 10_000 + 1000, rate);
  const a = s.amount;
  s = accountOfflineStash(s, 5000, rate);
  assert.equal(s.amount, a);
}
console.log('PASS stash-qa.test.mjs');
