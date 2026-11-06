/**
 * GAME TUNING economy — fictional numbers anchored roughly to Buffalo/NY context.
 * Not real business P&L. Citations live in hbh-team/economy-benchmarks.md.
 *
 * Anchors (FACT): NY remainder min wage $16/hr (2026); speeding ticket bands;
 * Buffalo impound tow ~$150 + storage. Vehicle prices are GAME TUNING in used-car-ish bands.
 */
export const ECONOMY_V = 3; // hbh save economy version
export const OLD_ECONOMY_V = 2; // pre-scale hbh2

/** Multiply legacy v2 wealth into v3 once. */
export const LEGACY_CASH_SCALE = 55;

export const MODELS = [
  // name, buyCost, speed m/s-ish (game units), payPerTrip, color, length
  ['Hatchback', 5500, 18, 11, '#4a9ccf', 20],
  ['Sedan', 8500, 20, 16, '#2fbf71', 22],
  ['Minivan', 9500, 17, 22, '#e8c030', 24],
  ['Muscle Car', 18000, 26, 28, '#9a6cff', 24],
  ['Sport Coupe', 35000, 30, 40, '#ff3d3d', 26],
  ['Executive', 65000, 28, 55, '#ffffff', 28],
];

export const STAGES = [
  { n: 'Food delivery', m: 1, ic: '🛍️' },
  { n: 'People rides', m: 2.5, ic: '🧍' },
];

export const START_CASH = 7000; // enough for hatch + first hire with a little buffer
export const FUEL_PER_KM = 0.17; // GAME TUNING ≈ $4.32/gal @ ~25mpg illustration
export const MAINT_PER_TRIP = 0.85; // GAME TUNING wear
export const TICKET_FINE = { warn: 0, ticket: 120, alley: 180 }; // GAME TUNING in $45–300 band
export const IMPOUND_FEE = 150; // tow-ish
export const IMPOUND_STORAGE_PER_DAY = 50;
export const TOTALED_SALVAGE_FRAC = 0.12;

/** Driver hire fee — scales with roster; keeps wages meaningful vs $16/hr floor. */
export function hireFee(driverCount, quality01) {
  const base = 180;
  return Math.floor(base * Math.pow(1.35, driverCount) * (0.7 + quality01));
}

/** Trip gross before driver cut / fuel / maint. */
export function tripGross(car, stageMul, adsLevel) {
  return MODELS[car.m][3] * stageMul * (1 + 0.12 * (car.p?.seat || 0)) * (1 + 0.1 * adsLevel);
}

export function tripNet(car, driver, stageMul, adsLevel, tripKm) {
  const gross = tripGross(car, stageMul, adsLevel);
  const cut = driver ? driver.cut / 100 : 0;
  const fuel = FUEL_PER_KM * Math.max(0.4, tripKm || 1);
  const maint = MAINT_PER_TRIP * (1 + 0.15 * (car.m || 0));
  return Math.max(1, gross * (1 - cut) - fuel - maint);
}

/** Fleet earning rate $/s for eligible (active, not quest/impound/totaled) cars — used by stash. */
export function fleetRatePerSec(cars, drivers, opts = {}) {
  const { isCarEarning } = opts;
  let sum = 0;
  for (const c of cars) {
    if (isCarEarning && !isCarEarning(c)) continue;
    if (!c.drv) continue;
    if (c.status === 'impounded' || c.status === 'totaled' || c.disabled) continue;
    const d = drivers.find((x) => x.id === c.drv);
    if (!d) continue;
    const stageMul = STAGES[c.stage || 0]?.m || 1;
    // Assume ~1 trip / 90s at base for rate estimate
    const net = tripNet(c, d, stageMul, opts.ads || 0, 2.5);
    sum += net / 90;
  }
  return sum;
}
