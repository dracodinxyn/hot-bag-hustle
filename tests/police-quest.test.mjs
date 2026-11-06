/**
 * Node built-in tests for hbh-police-quest.mjs
 * Run: node --test /tests/police-quest.test.mjs
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  mulberry32,
  emptyPoliceState,
  reducePolice,
  pulloverChance,
  fleeChance,
  fleeOutcomeWeights,
  policeSideEffects,
  POLICE_TERMINAL,
  emptyQuestState,
  reduceQuest,
  defaultClaimKey,
  driverOnSidequest,
  carOnSidequest,
  vehicleOnSidequest,
  canAssignQuest,
  PART_KEYS,
} from '../js/police-quest.mjs';

const driver = { id: 7, risk: 0.7, spd: 1.1, rel: 0.5, morale: 40, inc: 1 };
const safeDriver = { id: 8, risk: 0.05, spd: 0.9, rel: 0.9, morale: 90, inc: 0 };
const car = { id: 3, drv: 7, m: 2, p: { eng: 2, tir: 1, bod: 1, seat: 0 }, stage: 0, st: 'toDrop' };

describe('rng + clamps', () => {
  it('mulberry32 is deterministic for a seed', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const seqA = [a(), a(), a()];
    const seqB = [b(), b(), b()];
    assert.deepEqual(seqA, seqB);
  });

  it('pulloverChance clamps and rises with speed/alley/risk', () => {
    const low = pulloverChance(safeDriver, car, { speedRatio: 1.0, alley: false });
    const high = pulloverChance(driver, car, { speedRatio: 1.8, alley: true });
    assert.ok(low >= 0.01 && low <= 0.95);
    assert.ok(high >= 0.01 && high <= 0.95);
    assert.ok(high > low);
  });

  it('fleeChance and weights are bounded and sum ~1', () => {
    const f = fleeChance(driver, car, { alley: true, speedRatio: 1.5 });
    assert.ok(f >= 0.02 && f <= 0.85);
    const w = fleeOutcomeWeights(driver, car, { alley: true });
    const sum = w.escape + w.impound + w.totaled;
    assert.ok(Math.abs(sum - 1) < 1e-9);
    for (const v of Object.values(w)) assert.ok(v > 0 && v < 1);
  });
});

describe('police reducer', () => {
  it('flag → check → resolve comply is deterministic with seed', () => {
    const rng1 = mulberry32(99);
    const rng2 = mulberry32(99);
    let s1 = emptyPoliceState();
    let s2 = emptyPoliceState();
    const steps = (rng) => {
      let s = emptyPoliceState();
      s = reducePolice(s, {
        type: 'FLAG',
        eventId: 'e1',
        carId: 3,
        driverId: 7,
        now: 1000,
        speedRatio: 1.6,
        alley: true,
      });
      s = reducePolice(s, {
        type: 'CHECK_PULLOVER',
        eventId: 'e1',
        driver,
        car,
        context: { speedRatio: 1.6, alley: true },
        rng,
        now: 1100,
      });
      if (s.active?.status === 'pullover') {
        s = reducePolice(s, {
          type: 'RESOLVE',
          eventId: 'e1',
          choice: 'comply',
          driver,
          car,
          context: { speedRatio: 1.6, alley: true },
          rng,
          now: 1200,
        });
      }
      return s;
    };
    s1 = steps(rng1);
    s2 = steps(rng2);
    assert.deepEqual(s1, s2);
  });

  it('terminal outcomes are bounded set', () => {
    // Force pullover then many flee resolves with different seeds
    const outcomes = new Set();
    for (let seed = 0; seed < 80; seed++) {
      const rng = mulberry32(seed);
      let s = emptyPoliceState();
      s = reducePolice(s, {
        type: 'FLAG',
        eventId: `e${seed}`,
        carId: 3,
        driverId: 7,
        now: 0,
        speedRatio: 2,
        alley: true,
      });
      // skip check — resolve from flagged
      s = reducePolice(s, {
        type: 'RESOLVE',
        eventId: `e${seed}`,
        choice: 'flee',
        driver,
        car,
        context: { speedRatio: 2, alley: true },
        rng,
        now: 1,
      });
      assert.ok(POLICE_TERMINAL.includes(s.active.status));
      outcomes.add(s.active.status);
    }
    // should see multiple flee terminals across seeds
    assert.ok(outcomes.has('escape') || outcomes.has('impound') || outcomes.has('totaled'));
    for (const o of outcomes) assert.ok(POLICE_TERMINAL.includes(o));
  });

  it('replaying RESOLVE / ACK is idempotent', () => {
    const rng = mulberry32(1);
    let s = emptyPoliceState();
    s = reducePolice(s, {
      type: 'FLAG', eventId: 'x', carId: 1, driverId: 1, now: 0, speedRatio: 1.5,
    });
    s = reducePolice(s, {
      type: 'RESOLVE', eventId: 'x', choice: 'comply', driver: safeDriver, car,
      context: { speedRatio: 1.5 }, rng, now: 5,
    });
    const term = s.active.status;
    const histLen = s.history.length;
    const again = reducePolice(s, {
      type: 'RESOLVE', eventId: 'x', choice: 'flee', driver, car,
      context: { speedRatio: 2, alley: true }, rng: mulberry32(999), now: 99,
    });
    assert.equal(again.active.status, term);
    assert.equal(again.history.length, histLen);
    const acked = reducePolice(again, { type: 'ACK', eventId: 'x' });
    assert.equal(acked.active, null);
    const acked2 = reducePolice(acked, { type: 'ACK', eventId: 'x' });
    assert.deepEqual(acked2, acked);
  });

  it('duplicate FLAG eventId is ignored; one active at a time', () => {
    let s = emptyPoliceState();
    s = reducePolice(s, {
      type: 'FLAG', eventId: 'a', carId: 1, driverId: 1, now: 0, speedRatio: 1.2,
    });
    const s2 = reducePolice(s, {
      type: 'FLAG', eventId: 'a', carId: 9, driverId: 9, now: 1, speedRatio: 3,
    });
    assert.equal(s2.active.carId, 1);
    const s3 = reducePolice(s2, {
      type: 'FLAG', eventId: 'b', carId: 2, driverId: 2, now: 2, speedRatio: 1.2,
    });
    assert.equal(s3.active.eventId, 'a');
  });

  it('malformed state / action does not throw', () => {
    assert.doesNotThrow(() => reducePolice(null, null));
    assert.doesNotThrow(() => reducePolice(undefined, { type: 'NOPE' }));
    assert.doesNotThrow(() => reducePolice({ active: null }, { type: 'RESOLVE' }));
    const s = reducePolice('junk', { type: 'FLAG', eventId: 'z', now: 0 });
    assert.equal(s.active.eventId, 'z');
  });

  it('state is frozen (immutability)', () => {
    const s = reducePolice(emptyPoliceState(), {
      type: 'FLAG', eventId: 'f', carId: 1, driverId: 1, now: 0, speedRatio: 1,
    });
    assert.ok(Object.isFrozen(s));
    assert.ok(Object.isFrozen(s.active));
    assert.throws(() => {
      s.active.status = 'hacked';
    });
  });

  it('policeSideEffects maps terminals', () => {
    assert.equal(policeSideEffects('ticket').cashDelta, -40);
    assert.equal(policeSideEffects('impound').parkCar, true);
    assert.equal(policeSideEffects('totaled', { car }).removeCar, true);
    assert.equal(policeSideEffects('warn').incDelta, 0);
  });
});

describe('quest reward reducer', () => {
  const assign = (overrides = {}) => ({
    type: 'ASSIGN',
    questId: 'q1',
    driverId: 7,
    carId: 3,
    now: 1_000_000,
    durationMs: 5_000,
    rewardPart: { k: 'eng', t: 1 },
    meta: { kind: 'sidequest' },
    ...overrides,
  });

  it('assign → tick at endsAt → claim grants part once; resources released at completion', () => {
    const input = emptyQuestState();
    const inputSnap = structuredClone(input);
    let { state } = reduceQuest(input, assign());
    assert.deepEqual(input, inputSnap); // input unchanged
    assert.equal(state.quests.q1.status, 'assigned');
    assert.equal(state.quests.q1.endsAt, 1_005_000);
    assert.equal(state.driverQuest['7'], 'q1');
    assert.equal(state.carQuest['3'], 'q1');
    assert.equal(driverOnSidequest(state, 7), true);
    assert.equal(carOnSidequest(state, 3), true);
    assert.equal(vehicleOnSidequest(state, 3), true);

    ({ state } = reduceQuest(state, { type: 'TICK', questId: 'q1', now: 1_002_000 }));
    assert.equal(state.quests.q1.status, 'in_progress');
    assert.equal(state.quests.q1.endsAt, 1_005_000); // not slid
    assert.equal(driverOnSidequest(state, 7), true);

    ({ state } = reduceQuest(state, { type: 'TICK', questId: 'q1', now: 1_005_000 }));
    assert.equal(state.quests.q1.status, 'completed');
    assert.equal(state.driverQuest['7'], undefined);
    assert.equal(state.carQuest['3'], undefined);
    assert.equal(driverOnSidequest(state, 7), false);
    assert.equal(carOnSidequest(state, 3), false);

    let grantedPart, error;
    ({ state, grantedPart, error } = reduceQuest(state, {
      type: 'CLAIM', questId: 'q1', now: 1_005_001,
    }));
    assert.equal(error, null);
    assert.deepEqual(grantedPart, { k: 'eng', t: 1 });
    assert.equal(state.quests.q1.status, 'claimed');
    assert.equal(state.quests.q1.driverId, '7');
    assert.equal(state.quests.q1.carId, '3');

    const replay = reduceQuest(state, { type: 'CLAIM', questId: 'q1', now: 1_006_000 });
    assert.equal(replay.grantedPart, null);
    assert.equal(replay.state.quests.q1.status, 'claimed');
  });

  it('anti-double-claim via claimKey (offline/save replay)', () => {
    let { state } = reduceQuest(emptyQuestState(), assign({
      questId: 'q2', driverId: 8, carId: 4, now: 100, durationMs: 0, rewardPart: { k: 'tir', t: 0 },
    }));
    ({ state } = reduceQuest(state, { type: 'COMPLETE', questId: 'q2', now: 100 }));
    assert.equal(state.quests.q2.status, 'completed');
    const key = defaultClaimKey('q2', 0);
    let r1 = reduceQuest(state, { type: 'CLAIM', questId: 'q2', now: 101, claimKey: key });
    assert.deepEqual(r1.grantedPart, { k: 'tir', t: 0 });

    const reloaded = {
      quests: {
        q2: { ...r1.state.quests.q2, status: 'completed', claimedAt: undefined, claimKey: undefined },
      },
      claims: { ...r1.state.claims },
      driverQuest: {},
      carQuest: {},
    };
    const r2 = reduceQuest(reloaded, { type: 'CLAIM', questId: 'q2', now: 199, claimKey: key });
    assert.equal(r2.grantedPart, null);
    assert.equal(r2.error, 'already_claimed');
    assert.equal(r2.state.quests.q2.status, 'claimed');
  });

  it('same driver another car blocked; same car another driver blocked', () => {
    let { state } = reduceQuest(emptyQuestState(), assign({
      questId: 'a', driverId: 1, carId: 10, now: 0, durationMs: 9999, rewardPart: { k: 'bod', t: 2 },
    }));
    assert.equal(canAssignQuest(state, 1, 99).ok, false);
    assert.equal(canAssignQuest(state, 1, 99).error, 'driver_busy');
    const rDriver = reduceQuest(state, assign({
      questId: 'b', driverId: 1, carId: 99, now: 1, durationMs: 9999, rewardPart: { k: 'seat', t: 1 },
    }));
    assert.equal(rDriver.error, 'driver_busy');
    assert.equal(rDriver.state.quests.b, undefined);
    assert.equal(rDriver.state.driverQuest['1'], 'a');
    assert.equal(rDriver.state.carQuest['10'], 'a');

    assert.equal(canAssignQuest(state, 2, 10).error, 'car_busy');
    const rCar = reduceQuest(state, assign({
      questId: 'c', driverId: 2, carId: 10, now: 1, durationMs: 9999, rewardPart: { k: 'seat', t: 1 },
    }));
    assert.equal(rCar.error, 'car_busy');
    assert.equal(rCar.state.quests.c, undefined);
  });

  it('missing carId invalid; missing/non-finite now/duration rejected', () => {
    const noCar = reduceQuest(emptyQuestState(), {
      type: 'ASSIGN', questId: 'y', driverId: 1, now: 0, durationMs: 1, rewardPart: { k: 'eng', t: 0 },
    });
    assert.equal(noCar.error, 'missing_car');
    const badNow = reduceQuest(emptyQuestState(), assign({ now: NaN }));
    assert.equal(badNow.error, 'bad_now');
    const badDur = reduceQuest(emptyQuestState(), assign({ durationMs: undefined }));
    assert.equal(badDur.error, 'bad_duration');
    const overflow = reduceQuest(emptyQuestState(), assign({
      now: Number.MAX_VALUE, durationMs: Number.MAX_VALUE, questId: 'ov',
    }));
    assert.equal(overflow.error, 'endsAt_overflow');
  });

  it('unrelated driver+car pairs may run simultaneously', () => {
    let { state } = reduceQuest(emptyQuestState(), assign({
      questId: 'd1q', driverId: 1, carId: 10, now: 0, durationMs: 100, rewardPart: { k: 'eng', t: 0 },
    }));
    ({ state } = reduceQuest(state, assign({
      questId: 'd2q', driverId: 2, carId: 20, now: 0, durationMs: 100, rewardPart: { k: 'seat', t: 3 },
    })));
    assert.equal(state.driverQuest['1'], 'd1q');
    assert.equal(state.carQuest['10'], 'd1q');
    assert.equal(state.driverQuest['2'], 'd2q');
    assert.equal(state.carQuest['20'], 'd2q');
    assert.equal(canAssignQuest(state, 1, 10).ok, false);
    assert.equal(canAssignQuest(state, 3, 30).ok, true);
  });

  it('reload JSON before / at / after endsAt; START does not reset endsAt', () => {
    let { state } = reduceQuest(emptyQuestState(), assign({
      questId: 'rel', driverId: 3, carId: 30, now: 1000, durationMs: 60_000, rewardPart: { k: 'bod', t: 1 },
    }));
    const endsAt = state.quests.rel.endsAt;
    assert.equal(endsAt, 61_000);
    ({ state } = reduceQuest(state, { type: 'START', questId: 'rel', now: 5000 }));
    assert.equal(state.quests.rel.status, 'in_progress');
    assert.equal(state.quests.rel.endsAt, endsAt);
    assert.equal(state.quests.rel.startedAt, 5000);

    // simulate save/reload
    state = JSON.parse(JSON.stringify(state));
    let before = reduceQuest(state, { type: 'TICK', questId: 'rel', now: 60_999 });
    assert.equal(before.state.quests.rel.status, 'in_progress');
    assert.equal(before.state.quests.rel.endsAt, endsAt);
    assert.equal(driverOnSidequest(before.state, 3), true);
    assert.equal(carOnSidequest(before.state, 30), true);

    let at = reduceQuest(before.state, { type: 'TICK', questId: 'rel', now: 61_000 });
    assert.equal(at.state.quests.rel.status, 'completed');
    assert.equal(at.state.driverQuest['3'], undefined);
    assert.equal(at.state.carQuest['30'], undefined);

    // reload completed
    const reloaded = JSON.parse(JSON.stringify(at.state));
    const after = reduceQuest(reloaded, { type: 'TICK', questId: 'rel', now: 90_000 });
    assert.equal(after.state.quests.rel.status, 'completed');
    assert.equal(after.state.quests.rel.completedAt, at.state.quests.rel.completedAt);
  });

  it('early COMPLETE rejected; backward clock does not complete; offline complete+claim once', () => {
    let { state } = reduceQuest(emptyQuestState(), assign({
      questId: 'off', driverId: 3, carId: 33, now: 0, durationMs: 60_000, rewardPart: { k: 'bod', t: 1 },
    }));
    const early = reduceQuest(state, { type: 'COMPLETE', questId: 'off', now: 1000 });
    assert.equal(early.error, 'not_due');
    assert.equal(early.state.quests.off.status, 'assigned');
    assert.equal(early.grantedPart, null);
    assert.equal(early.state.driverQuest['3'], 'off');

    const back = reduceQuest(state, { type: 'TICK', questId: 'off', now: -5000 });
    assert.ok(back.state.quests.off.status === 'assigned' || back.state.quests.off.status === 'in_progress');
    assert.notEqual(back.state.quests.off.status, 'completed');

    ({ state } = reduceQuest(state, { type: 'TICK', questId: 'off', now: 4 * 3600 * 1000 }));
    assert.equal(state.quests.off.status, 'completed');
    assert.equal(state.driverQuest['3'], undefined);
    assert.equal(state.carQuest['33'], undefined);
    let g;
    ({ state, grantedPart: g } = reduceQuest(state, { type: 'CLAIM', questId: 'off', now: 4 * 3600 * 1000 + 1 }));
    assert.deepEqual(g, { k: 'bod', t: 1 });
    const again = reduceQuest(state, { type: 'CLAIM', questId: 'off', now: 9 * 3600 * 1000 });
    assert.equal(again.grantedPart, null);
  });

  it('FAIL releases both resources; no part', () => {
    let { state } = reduceQuest(emptyQuestState(), assign({
      questId: 'f1', driverId: 4, carId: 44, now: 0, durationMs: 1000, rewardPart: { k: 'tir', t: 2 },
    }));
    ({ state } = reduceQuest(state, { type: 'FAIL', questId: 'f1', now: 10, reason: 'busted' }));
    assert.equal(state.quests.f1.status, 'failed');
    assert.equal(state.driverQuest['4'], undefined);
    assert.equal(state.carQuest['44'], undefined);
    const r = reduceQuest(state, { type: 'CLAIM', questId: 'f1', now: 11 });
    assert.equal(r.grantedPart, null);
    assert.equal(r.error, 'not_completable');
  });

  it('ABANDON releases both driver and car resources', () => {
    let { state } = reduceQuest(emptyQuestState(), assign({
      questId: 'ab1', driverId: 14, carId: 140, now: 50, durationMs: 5000, rewardPart: { k: 'seat', t: 0 },
    }));
    assert.equal(state.driverQuest['14'], 'ab1');
    assert.equal(state.carQuest['140'], 'ab1');
    ({ state } = reduceQuest(state, { type: 'ABANDON', questId: 'ab1', now: 60 }));
    assert.equal(state.quests.ab1.status, 'abandoned');
    assert.equal(state.driverQuest['14'], undefined);
    assert.equal(state.carQuest['140'], undefined);
    assert.equal(driverOnSidequest(state, 14), false);
    assert.equal(carOnSidequest(state, 140), false);
    const claim = reduceQuest(state, { type: 'CLAIM', questId: 'ab1', now: 61 });
    assert.equal(claim.grantedPart, null);
    assert.equal(claim.error, 'not_completable');
  });

  it('null/blank/non-number now and duration rejected on ASSIGN', () => {
    for (const now of [null, '', '1000', true, undefined]) {
      const r = reduceQuest(emptyQuestState(), assign({ questId: `n-${String(now)}`, now }));
      assert.equal(r.error, 'bad_now', `now=${now}`);
      assert.equal(r.state.quests[`n-${String(now)}`], undefined);
    }
    for (const durationMs of [null, '', '5', true, undefined, NaN, -1]) {
      const r = reduceQuest(emptyQuestState(), assign({ questId: `d-${String(durationMs)}`, durationMs }));
      assert.equal(r.error, 'bad_duration', `durationMs=${durationMs}`);
    }
  });

  it('missing/NaN endsAt cannot TICK/COMPLETE/CLAIM (bad_deadline, no release)', () => {
    let { state } = reduceQuest(emptyQuestState(), assign({
      questId: 'legacy', driverId: 6, carId: 66, now: 100, durationMs: 50, rewardPart: { k: 'eng', t: 0 },
    }));
    // Corrupt like a legacy save missing endsAt
    const corrupted = {
      quests: {
        legacy: {
          ...state.quests.legacy,
          endsAt: undefined,
        },
      },
      claims: {},
      driverQuest: { '6': 'legacy' },
      carQuest: { '66': 'legacy' },
    };
    const tick = reduceQuest(corrupted, { type: 'TICK', questId: 'legacy', now: 999999 });
    assert.equal(tick.error, 'bad_deadline');
    assert.equal(tick.state.quests.legacy.status, 'assigned');
    assert.equal(tick.state.driverQuest['6'], 'legacy');
    assert.equal(tick.state.carQuest['66'], 'legacy');
    assert.equal(tick.grantedPart, null);

    const complete = reduceQuest(corrupted, { type: 'COMPLETE', questId: 'legacy', now: 999999 });
    assert.equal(complete.error, 'bad_deadline');
    assert.notEqual(complete.state.quests.legacy.status, 'completed');
    assert.equal(complete.state.driverQuest['6'], 'legacy');

    const nanEnds = {
      ...corrupted,
      quests: { legacy: { ...corrupted.quests.legacy, endsAt: NaN } },
    };
    const c2 = reduceQuest(nanEnds, { type: 'COMPLETE', questId: 'legacy', now: 999999 });
    assert.equal(c2.error, 'bad_deadline');

    // Force completed status with bad endsAt — CLAIM must refuse
    const fakeCompleted = {
      quests: {
        legacy: { ...state.quests.legacy, status: 'completed', endsAt: undefined, completedAt: 200 },
      },
      claims: {},
      driverQuest: {},
      carQuest: {},
    };
    const claim = reduceQuest(fakeCompleted, { type: 'CLAIM', questId: 'legacy', now: 300 });
    assert.equal(claim.error, 'bad_deadline');
    assert.equal(claim.grantedPart, null);
    assert.equal(claim.state.quests.legacy.status, 'completed');
  });

  it('old CLAIM cannot clear newer reservation of same driver/car', () => {
    // Complete qOld, leave unclaimed; assign new quest on same resources; replay old claim
    let { state } = reduceQuest(emptyQuestState(), assign({
      questId: 'qOld', driverId: 5, carId: 55, now: 0, durationMs: 10, rewardPart: { k: 'eng', t: 0 },
    }));
    ({ state } = reduceQuest(state, { type: 'TICK', questId: 'qOld', now: 10 }));
    assert.equal(state.quests.qOld.status, 'completed');
    assert.equal(state.driverQuest['5'], undefined);

    ({ state } = reduceQuest(state, assign({
      questId: 'qNew', driverId: 5, carId: 55, now: 20, durationMs: 1000, rewardPart: { k: 'tir', t: 1 },
    })));
    assert.equal(state.driverQuest['5'], 'qNew');
    assert.equal(state.carQuest['55'], 'qNew');

    const claimOld = reduceQuest(state, { type: 'CLAIM', questId: 'qOld', now: 21 });
    assert.deepEqual(claimOld.grantedPart, { k: 'eng', t: 0 });
    assert.equal(claimOld.state.driverQuest['5'], 'qNew');
    assert.equal(claimOld.state.carQuest['55'], 'qNew');
    assert.equal(driverOnSidequest(claimOld.state, 5), true);
    assert.equal(carOnSidequest(claimOld.state, 55), true);
  });

  it('rejects malformed reward / missing ids without throwing', () => {
    assert.doesNotThrow(() => reduceQuest(null, null));
    const bad = reduceQuest(emptyQuestState(), assign({
      questId: 'x', rewardPart: { k: 'nope', t: 9 },
    }));
    assert.equal(bad.error, 'bad_reward');
    const bad2 = reduceQuest(emptyQuestState(), {
      type: 'ASSIGN', questId: 'y', carId: 1, now: 0, durationMs: 1, rewardPart: { k: 'eng', t: 0 },
    });
    assert.equal(bad2.error, 'missing_driver');
  });

  it('quest state frozen; reward part keys match live game', () => {
    const { state } = reduceQuest(emptyQuestState(), assign({
      questId: 'z', driverId: 9, carId: 90, now: 0, durationMs: 1, rewardPart: { k: 'seat', t: 4 },
    }));
    assert.ok(Object.isFrozen(state));
    assert.ok(Object.isFrozen(state.quests.z));
    assert.ok(PART_KEYS.includes(state.quests.z.rewardPart.k));
    assert.equal(state.quests.z.rewardPart.t, 4);
    assert.equal(state.quests.z.carId, '90');
  });

  it('duplicate ASSIGN same questId is rejected (anti-double)', () => {
    let { state } = reduceQuest(emptyQuestState(), assign({
      questId: 'dup', driverId: 5, carId: 50, now: 0, durationMs: 1, rewardPart: { k: 'eng', t: 0 },
    }));
    const r = reduceQuest(state, assign({
      questId: 'dup', driverId: 6, carId: 60, now: 1, durationMs: 1, rewardPart: { k: 'eng', t: 2 },
    }));
    assert.equal(r.error, 'quest_exists');
    assert.equal(r.state.quests.dup.driverId, '5');
    assert.equal(r.state.quests.dup.carId, '50');
  });
});


describe('edge fixes: finite probs, FLAG gate, eventId, seen', () => {
  it('fleeChance handles omitted/NaN morale with finite bounded output', () => {
    const a = fleeChance({}, {}, {});
    const b = fleeChance({ morale: NaN, risk: NaN }, { p: { bod: NaN } }, { alley: true, speedRatio: NaN });
    const c = fleeChance({ morale: undefined, risk: 0.5 }, {}, {});
    for (const v of [a, b, c]) {
      assert.equal(Number.isFinite(v), true);
      assert.ok(v >= 0.02 && v <= 0.85);
    }
    // NaN morale falls back to 80 — same as omitted morale when risk=0
    assert.equal(fleeChance({ risk: 0 }, {}, {}), fleeChance({ risk: 0, morale: NaN }, {}, {}));
  });

  it('pulloverChance / fleeOutcomeWeights stay finite on garbage input', () => {
    const p = pulloverChance(null, null, null);
    assert.ok(Number.isFinite(p) && p >= 0.01 && p <= 0.95);
    const w = fleeOutcomeWeights({ risk: Infinity }, { p: { tir: 'x', bod: undefined } }, {});
    const sum = w.escape + w.impound + w.totaled;
    assert.ok(Number.isFinite(sum));
    assert.ok(Math.abs(sum - 1) < 1e-9);
  });

  it('FLAG requires active null — will not overwrite terminal awaiting ACK', () => {
    const rng = mulberry32(3);
    let s = emptyPoliceState();
    s = reducePolice(s, {
      type: 'FLAG', eventId: 'term1', carId: 1, driverId: 1, now: 0, speedRatio: 1.5,
    });
    s = reducePolice(s, {
      type: 'RESOLVE', eventId: 'term1', choice: 'comply', driver: safeDriver, car,
      context: { speedRatio: 1.5 }, rng, now: 1,
    });
    assert.ok(POLICE_TERMINAL.includes(s.active.status));
    const blocked = reducePolice(s, {
      type: 'FLAG', eventId: 'term2', carId: 2, driverId: 2, now: 2, speedRatio: 1.2,
    });
    assert.equal(blocked.active.eventId, 'term1');
    const afterAck = reducePolice(blocked, { type: 'ACK', eventId: 'term1' });
    assert.equal(afterAck.active, null);
    const next = reducePolice(afterAck, {
      type: 'FLAG', eventId: 'term2', carId: 2, driverId: 2, now: 3, speedRatio: 1.2,
    });
    assert.equal(next.active.eventId, 'term2');
  });

  it('numeric and string eventIds normalize to the same seen key', () => {
    let s = emptyPoliceState();
    s = reducePolice(s, {
      type: 'FLAG', eventId: 42, carId: 1, driverId: 1, now: 0, speedRatio: 1.4,
    });
    assert.equal(s.active.eventId, '42');
    // same id as string while active — no-op (active not null OR seen after clear)
    const dup = reducePolice(s, {
      type: 'FLAG', eventId: '42', carId: 9, driverId: 9, now: 1, speedRatio: 2,
    });
    assert.equal(dup.active.eventId, '42');
    assert.equal(dup.active.carId, 1);
    // CLEAR with numeric id matches string active
    s = reducePolice(s, { type: 'CLEAR', eventId: 42, now: 2 });
    assert.equal(s.active, null);
    assert.equal(s.seen['42'], 'cleared');
    // cannot re-FLAG same id after clear
    const again = reducePolice(s, {
      type: 'FLAG', eventId: 42, carId: 1, driverId: 1, now: 3, speedRatio: 1.4,
    });
    assert.equal(again.active, null);
    assert.equal(again.seen['42'], 'cleared');
  });

  it('CHECK_PULLOVER nostop records seen — cannot re-FLAG / re-roll same id', () => {
    // rng always 0.99 → above any pullover chance → nostop
    const rng = () => 0.99;
    let s = emptyPoliceState();
    s = reducePolice(s, {
      type: 'FLAG', eventId: 'ns1', carId: 1, driverId: 1, now: 0, speedRatio: 1.05, alley: false,
    });
    s = reducePolice(s, {
      type: 'CHECK_PULLOVER', eventId: 'ns1', driver: safeDriver, car,
      context: { speedRatio: 1.05, alley: false }, rng, now: 1,
    });
    assert.equal(s.active, null);
    assert.equal(s.seen.ns1, 'nostop');
    assert.ok(s.history.some((h) => h.eventId === 'ns1' && h.status === 'nostop'));
    const reroll = reducePolice(s, {
      type: 'FLAG', eventId: 'ns1', carId: 1, driverId: 1, now: 2, speedRatio: 2, alley: true,
    });
    assert.equal(reroll.active, null);
    assert.equal(reroll.seen.ns1, 'nostop');
  });

  it('CLEAR records seen; bounded history note — seen survives trim conceptually', () => {
    let s = emptyPoliceState();
    s = reducePolice(s, {
      type: 'FLAG', eventId: 'c1', carId: 1, driverId: 1, now: 0, speedRatio: 1.2,
    });
    s = reducePolice(s, { type: 'CLEAR', eventId: 'c1', now: 1 });
    assert.equal(s.seen.c1, 'cleared');
    const again = reducePolice(s, {
      type: 'FLAG', eventId: 'c1', carId: 1, driverId: 1, now: 2, speedRatio: 1.2,
    });
    assert.equal(again.active, null);
    // history is capped; seen is the durable local dedupe (still not server authority)
    assert.ok(Object.keys(emptyPoliceState().seen).length === 0);
  });
});
