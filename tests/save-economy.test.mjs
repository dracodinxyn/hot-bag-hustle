import assert from 'assert';
import { migrateSave, freshSave } from '../js/save.mjs';
import { ECONOMY_V, LEGACY_CASH_SCALE, MODELS, START_CASH } from '../js/economy.mjs';
import { accountOfflineStash, collectStash } from '../js/offline-stash.mjs';
import { fleetRatePerSec } from '../js/economy.mjs';

{
  const old = { cash: 100, cars: [{ id: 1, m: 0, stage: 0, p: { eng: 0, tir: 0, bod: 0, seat: 0 }, drv: null, x: 100, y: 100 }], drivers: [], inv: [], st: { earned: 50 }, v: 2 };
  const S = migrateSave(old, 1000);
  assert.equal(S.v, ECONOMY_V);
  assert.equal(S.cash, 100 * LEGACY_CASH_SCALE);
  assert.equal(S.cars[0].x, null);
  assert.ok(S.stash);
  assert.ok(S.city === 'Buffalo');
}
{
  const S = freshSave(0);
  assert.ok(S.cash >= MODELS[0][1], 'starter can buy hatch');
  assert.equal(S.cash, START_CASH);
}
{
  // disabled cars don't earn in rate
  const cars = [
    { id: 1, m: 0, stage: 0, p: { seat: 0 }, drv: 1, status: 'ok' },
    { id: 2, m: 0, stage: 0, p: { seat: 0 }, drv: 2, status: 'impounded' },
    { id: 3, m: 0, stage: 0, p: { seat: 0 }, drv: 3, status: 'totaled' },
  ];
  const drivers = [{ id: 1, cut: 20 }, { id: 2, cut: 20 }, { id: 3, cut: 20 }];
  const rAll = fleetRatePerSec(cars, drivers);
  const rOk = fleetRatePerSec([cars[0]], drivers);
  assert.ok(Math.abs(rAll - rOk) < 1e-9);
}
{
  // stash collect once with migrated save shape
  let S = freshSave(0);
  S.stash = accountOfflineStash(S.stash, 3600e3, 1);
  const { collected, stash } = collectStash(S.stash, 3600e3);
  assert.ok(collected > 0);
  const again = collectStash(stash, 3600e3);
  assert.equal(again.collected, 0);
}
console.log('PASS save-economy.test.mjs');
