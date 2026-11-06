import assert from 'assert';
import { emptyStash, STASH_CAP_MS } from '../js/offline-stash.mjs';
import { applyOfflineProgress } from '../js/offline-piecewise.mjs';
import { emptyQuestState, assignWallclockQuest } from '../js/quests-wallclock.mjs';
import { ECONOMY_V, START_CASH } from '../js/economy.mjs';

const t0 = 1_000_000;
const dur = 2 * 3600e3; // 2h quest
{
  // Car on quest for 2h then free for 2h; should earn only second window (approx)
  let quests = emptyQuestState();
  quests = assignWallclockQuest(quests, {
    questId: 'q1', driverId: 1, carId: 1, now: t0, durationMs: dur,
    rewardPart: { k: 'eng', t: 0 },
  }).state;
  const S = {
    v: ECONOMY_V,
    cash: START_CASH,
    up: { ads: 0 },
    cars: [{ id: 1, m: 0, stage: 0, p: { seat: 0 }, drv: 1, status: 'ok' }],
    drivers: [{ id: 1, cut: 20 }],
    quests,
    stash: emptyStash(t0),
  };
  // Away 4 hours
  applyOfflineProgress(S, t0 + 4 * 3600e3, {
    isCarEarningBase: (c) => c && c.status === 'ok' && c.drv,
  });
  // Full 4h at rate would be more; with 2h reserved expect ~half (within tolerance)
  const rateFull = 11 * (1 - 0.2) / 90; // rough hatch net/90s from economy
  const maxFull4h = rateFull * 4 * 3600;
  assert.ok(S.stash.amount > 0, 'some post-quest earn');
  assert.ok(S.stash.amount < maxFull4h * 0.85, 'must not back-pay reserved interval');
  assert.equal(S.quests.quests.q1.status, 'completed');
}
{
  // Year away still capped
  const S = {
    up: { ads: 0 },
    cars: [{ id: 1, m: 0, stage: 0, p: { seat: 0 }, drv: 1, status: 'ok' }],
    drivers: [{ id: 1, cut: 20 }],
    quests: emptyQuestState(),
    stash: emptyStash(0),
  };
  applyOfflineProgress(S, 365 * 24 * 3600e3, {
    isCarEarningBase: (c) => c && c.drv,
  });
  assert.ok(S.stash.accruedMs <= STASH_CAP_MS + 1);
}
console.log('PASS piecewise-offline.test.mjs');
