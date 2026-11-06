import { ECONOMY_V, OLD_ECONOMY_V, LEGACY_CASH_SCALE, START_CASH, MODELS } from './economy.mjs';
import { emptyStash } from './offline-stash.mjs';
import { emptyPoliceState } from './police-quest.mjs';
import { emptyQuestState } from './quests-wallclock.mjs';

export const SAVE_KEY = 'hbh2'; // keep key; bump fields inside

export function freshSave(now = Date.now()) {
  return {
    v: ECONOMY_V,
    cash: START_CASH,
    rating: 4,
    cars: [],
    drivers: [],
    apps: [],
    inv: Array(20).fill(null),
    drops: [],
    up: { ads: 0, load: 0, scav: 0, hire: 0, mgr: 0 },
    share: 0,
    owned: false,
    miles: {},
    disputes: [],
    log: [],
    nid: 1,
    t: now,
    tut: 0,
    nextDispute: 90,
    appsAt: 0,
    sound: false,
    st: { play: 0, del: 0, fired: 0, disp: 0, earned: 0, scams: 0 },
    best: 0,
    stash: emptyStash(now),
    police: emptyPoliceState(),
    quests: emptyQuestState(),
    followId: null,
    blueprints: { /* paid part-upgrade unlocks — empty; no live checkout */ owned: {}, storeEnabled: false },
    city: 'Buffalo',
  };
}

function scaleMoneyFields(S, k) {
  S.cash = Math.round((S.cash || 0) * k);
  if (S.st) S.st.earned = Math.round((S.st.earned || 0) * k);
  for (const q of S.disputes || []) if (q.stake) q.stake = Math.round(q.stake * k);
  return S;
}

/** Migrate hbh2 grid saves → economy v3 + Buffalo fields. Never wipe progression. */
export function migrateSave(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return freshSave(now);
  const S = structuredClone(raw);
  const ver = S.v || OLD_ECONOMY_V;

  // Economy rescale once
  if (ver < ECONOMY_V) {
    scaleMoneyFields(S, LEGACY_CASH_SCALE);
    // Remap car model costs aren't stored; keep model index. Cap fantasy hypercar index.
    for (const c of S.cars || []) {
      if (c.m >= MODELS.length) c.m = MODELS.length - 1;
      // Clear grid coords — integrator repositions at HQ
      c.x = c.y = null;
      c.node = null;
      c.wp = [];
      c.route = null;
      if (!c.status) c.status = 'ok';
    }
    S.v = ECONOMY_V;
    S._migratedFrom = ver;
  }

  if (!S.stash) S.stash = emptyStash(S.t || now);
  if (!S.police) S.police = emptyPoliceState();
  if (!S.quests) S.quests = emptyQuestState();
  if (S.quests && !S.quests.carQuest) S.quests.carQuest = {};
  if (!S.blueprints) S.blueprints = { owned: {}, storeEnabled: false };
  if (!S.city) S.city = 'Buffalo';
  // Drop old grid drops (wrong coords)
  if (S._migratedFrom != null || S.drops?.some((d) => d.x != null && d.x < 2000 && !d.osm)) {
    S.drops = [];
  }
  return S;
}

export function loadSave() {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVE_KEY));
    return migrateSave(raw);
  } catch {
    return freshSave();
  }
}

export function writeSave(S) {
  S.t = Date.now();
  localStorage.setItem(SAVE_KEY, JSON.stringify(S));
}
