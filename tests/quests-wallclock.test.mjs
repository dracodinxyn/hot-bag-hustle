import assert from 'assert';
import {
  emptyQuestState, assignWallclockQuest, tickWallclockQuest, claimWallclockQuest,
  canAssignQuestGame, carOnSidequest,
} from '../js/quests-wallclock.mjs';

const now = 1_700_000_000_000;
const durationMs = 2 * 3600e3;
const car = { id: 1, drv: 7, status: 'ok' };
const driver = { id: 7 };

{
  let st = emptyQuestState();
  assert.ok(canAssignQuestGame({ car, driver, questState: st }).ok);
  let r = assignWallclockQuest(st, {
    questId: 'q1', driverId: 7, carId: 1, now, durationMs,
    rewardPart: { k: 'eng', t: 0 },
  });
  assert.ok(!r.error, r.error);
  st = r.state;
  assert.equal(st.quests.q1.endsAt, now + durationMs);
  assert.ok(carOnSidequest(st, 1));
  r = tickWallclockQuest(st, { questId: 'q1', now: now + durationMs / 2 });
  st = r.state;
  assert.equal(st.quests.q1.status, 'in_progress');
  assert.ok(carOnSidequest(st, 1), 'still reserved mid-quest');
  r = tickWallclockQuest(st, { questId: 'q1', now: now + durationMs });
  st = r.state;
  assert.equal(st.quests.q1.status, 'completed');
  assert.ok(!carOnSidequest(st, 1), 'released at completion not claim');
  r = claimWallclockQuest(st, { questId: 'q1', now: now + durationMs + 1 });
  assert.ok(r.grantedPart);
  st = r.state;
  const r2 = claimWallclockQuest(st, { questId: 'q1', now: now + durationMs + 2 });
  assert.ok(!r2.grantedPart, 'anti double claim');
}
{
  let st = emptyQuestState();
  st = assignWallclockQuest(st, {
    questId: 'q1', driverId: 7, carId: 1, now, durationMs, rewardPart: { k: 'tir', t: 1 },
  }).state;
  const bad = assignWallclockQuest(st, {
    questId: 'q2', driverId: 7, carId: 1, now, durationMs, rewardPart: { k: 'tir', t: 1 },
  });
  assert.ok(bad.error);
  assert.ok(!canAssignQuestGame({ car, driver, questState: st }).ok);
}
{
  assert.ok(!canAssignQuestGame({
    car: { ...car, status: 'impounded' }, driver, questState: emptyQuestState(),
  }).ok);
}
console.log('PASS quests-wallclock.test.mjs');
