import assert from 'assert';
import {
  emptyPoliceState, reducePolice, policeSideEffects, mulberry32, fleeOutcomeWeights,
} from '../js/police-quest.mjs';

const driver = { risk: 0.8, morale: 40 };
const car = { id: 3, m: 2, p: { eng: 2, tir: 1, bod: 1, seat: 0 } };
const now = 1000;
const rng = mulberry32(42);

let st = emptyPoliceState();
st = reducePolice(st, { type: 'FLAG', eventId: 'e1', carId: 3, driverId: 9, now, speedRatio: 1.6, alley: false });
st = reducePolice(st, {
  type: 'CHECK_PULLOVER', eventId: 'e1', driver, car, context: { speedRatio: 1.6 }, rng: mulberry32(1), now,
});
// force pullover path
st = emptyPoliceState();
st = reducePolice(st, { type: 'FLAG', eventId: 'e2', carId: 3, driverId: 9, now, speedRatio: 2, alley: true });
st = { ...st, active: { ...st.active, status: 'pullover' } };

const outcomes = new Set();
for (let i = 0; i < 40; i++) {
  let s = emptyPoliceState();
  s = reducePolice(s, { type: 'FLAG', eventId: 'x' + i, carId: 3, driverId: 9, now, speedRatio: 1.8, alley: true });
  s = { active: { ...s.active, status: 'pullover' }, history: [] };
  s = reducePolice(s, {
    type: 'RESOLVE', eventId: 'x' + i, choice: 'flee', driver, car,
    context: { speedRatio: 1.8, alley: true }, rng: mulberry32(i + 3), now: now + 1,
  });
  outcomes.add(s.active.status);
}
assert.ok(outcomes.has('escape'));
assert.ok(outcomes.has('impound') || outcomes.has('totaled'));
// all three possible with weights
const w = fleeOutcomeWeights(driver, car, { alley: true });
assert.ok(w.escape > 0 && w.impound > 0 && w.totaled > 0);

const imp = policeSideEffects('impound', { driver, car });
assert.ok(imp.parkCar);
const tot = policeSideEffects('totaled', { driver, car });
assert.ok(tot.removeCar);
const ticket = policeSideEffects('ticket', { driver, car });
assert.ok(ticket.cashDelta < 0);

// idempotent resolve
let s2 = emptyPoliceState();
s2 = reducePolice(s2, { type: 'FLAG', eventId: 'z', carId: 3, driverId: 9, now, speedRatio: 1.5 });
s2 = { active: { ...s2.active, status: 'pullover' }, history: [] };
s2 = reducePolice(s2, { type: 'RESOLVE', eventId: 'z', choice: 'comply', driver, car, context: { speedRatio: 1.5 }, rng: mulberry32(9), now });
const term = s2.active.status;
s2 = reducePolice(s2, { type: 'RESOLVE', eventId: 'z', choice: 'flee', driver, car, context: { speedRatio: 1.5 }, rng: mulberry32(9), now });
assert.equal(s2.active.status, term);

console.log('PASS police-outcomes.test.mjs');
