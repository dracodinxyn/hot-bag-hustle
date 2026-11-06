/**
 * Hot Bag Hustle — Buffalo OSM build (MVP)
 * Map data © OpenStreetMap contributors, ODbL.
 */
import { MODELS, STAGES, START_CASH, hireFee, tripNet, fleetRatePerSec, TICKET_FINE, IMPOUND_FEE, TOTALED_SALVAGE_FRAC } from './economy.mjs';
import { loadSave, writeSave, freshSave } from './save.mjs';
import { accountOfflineStash, collectStash, stashFull, STASH_CAP_MS } from './offline-stash.mjs';
import { buildAdjacency, astar, edgeCongestion, nearestNode, THREE_BLOCKS_M } from './graph.mjs';
import { buildEdgeGrid, buildPoiGrid, edgesInAABB, poisInAABB, ambientCandidateEdges, inDiskUnion, AMBIENT_R, AMBIENT_CAP } from './spatial.mjs';
import { drawPoi, faceFor } from './sprites.mjs';
import { reducePolice, policeSideEffects, mulberry32, emptyPoliceState } from './police-quest.mjs';
import {
  emptyQuestState, assignWallclockQuest, tickWallclockQuest,
  canAssignQuestGame, carOnSidequest, driverOnSidequest, claimWallclockQuest,
} from './quests-wallclock.mjs';
import { fitCity, sizeGpsCanvas, drawCityRoads } from './gps.mjs';
import { selectPart, selectionCurrent, canInstallPart, mergeSelectedPart, installSelectedPart, discardSelectedPart } from './parts.mjs';
import { applyOfflineProgress } from './offline-piecewise.mjs';

const $ = (id) => document.getElementById(id);
const PT = { eng: ['⚙️', 'Engine', 'Speed'], tir: ['🛞', 'Tires & Brakes', 'Safety'], bod: ['🛡️', 'Body', 'Reliability'], seat: ['💺', 'Seats', 'Earnings'] };
const PTK = Object.keys(PT), PMAX = 5;
const NAMES = ['Ava','Marco','Dee','Tyrell','Priya','Sam','Jules','Kenji','Rosa','Bo','Lena','Omar','Zoe','Hank','Mia','Rex','Ivy','Theo','Nia','Gus'];
const FACES = ['🧑','👩','👨','🧔','👱','👩‍🦱','👨‍🦰','🧑‍🦲','👵','🧓'];
const RIVAL = 'Speedy Spoon Co.';
const UPG = {
  ads: { n: 'Billboards', d: '+10% trip pay', base: 400, m: 2.2, max: 20 },
  load: { n: 'Faster pickup', d: 'Less wait at stops', base: 350, m: 2.3, max: 10 },
  scav: { n: 'Quest board ads', d: 'Better sidequest parts', base: 500, m: 2.4, max: 10 },
  hire: { n: 'Better job ads', d: 'Better applicants', base: 450, m: 2.5, max: 8 },
  mgr: { n: 'Dispatcher', d: 'Auto-handles small disputes', base: 8000, m: 5, max: 3 },
};
const MILES = [
  ['hire', 'Hire your first driver', 80, (s) => s.drivers.length > 0],
  ['t3', 'Make a level 3 part', 600, (s) => s.best >= 2],
  ['fleet3', 'Own 3 cars', 1200, (s) => s.cars.length >= 3],
  ['st2', 'First Stage 2 car', 10000, (s) => s.cars.some((c) => c.stage >= 1)],
  ['half', 'Reach 50% market share', 25000, (s) => s.share >= 50],
  ['sport', 'Buy a Sport Coupe', 40000, (s) => s.cars.some((c) => c.m >= 4)],
];

let MAP, ADJ, EDGE_GRID, POI_GRID, FOOD_POIS, S;
let cam = { x: 0, y: 0, z: 0.45 };
let VW = 0, VH = 0, DPR = 1;
let tab = 'parts', running = false, last = 0, floats = [];
let ambient = []; // {x,y,ang,edge,t}
let gpsExpanded = false, followId = null;
let pathCache = new Map(); // key -> path
let congestionSeed = 7;
let policeCooldownUntil = 0;
let selectedPart = null, partSelectionToken = 0;
let questBoard = []; // available quest templates

const cv = () => $('cv');
const cx = () => cv().getContext('2d');
const mm = () => (gpsExpanded && $('mmBig') ? $('mmBig') : $('mm'));
const mx = () => mm()?.getContext('2d');

function fmt(n) {
  n = Math.floor(n);
  if (n < 1000) return '$' + n;
  const u = ['K', 'M', 'B'];
  let i = -1;
  while (n >= 1000 && i < u.length - 1) { n /= 1000; i++; }
  return '$' + (n < 10 ? n.toFixed(2) : n < 100 ? n.toFixed(1) : Math.round(n)) + u[i];
}
function toast(msg) {
  const t = $('toast');
  if (!t) return;
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), 2800);
}
function beep(f) {
  if (!S?.sound) return;
  try {
    const ac = (beep._ac ||= new AudioContext());
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.value = f; g.gain.value = 0.06;
    o.connect(g).connect(ac.destination); o.start();
    g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.12);
    o.stop(ac.currentTime + 0.13);
  } catch {}
}
function save() { writeSave(S); }
function drv(id) { return S.drivers.find((d) => d.id === id); }
function carLabel(c) { return MODELS[c.m]?.[0] || 'Car'; }
function upCost(k) { const u = UPG[k]; return Math.floor(u.base * Math.pow(u.m, S.up[k])); }
function carCost(i) { return MODELS[i][1] * Math.pow(1.12, S.cars.filter((c) => c.m === i).length); }
function maxed(c) { return PTK.every((k) => (c.p[k] || 0) >= PMAX); }

function nodeXY(i) { return MAP.nodes[i]; }
function placeCarAtHQ(c) {
  const n = MAP.hq;
  const p = nodeXY(n);
  c.node = n; c.x = p.x; c.y = p.y; c.ang = 0; c.wp = []; c.path = null; c.edgePath = null;
}
function ensureCarPos(c) {
  if (c.x == null || c.y == null || !Number.isFinite(c.x)) placeCarAtHQ(c);
  if (c.node == null) c.node = nearestNode(MAP, c.x, c.y);
}

function isCarEarning(c) {
  if (!c || c.status === 'impounded' || c.status === 'totaled' || c.disabled) return false;
  if (carOnSidequest(S.quests, c.id)) return false;
  if (!c.drv) return false;
  if (driverOnSidequest(S.quests, c.drv)) return false;
  return true;
}

function congAt(ei) {
  return edgeCongestion(ei, congestionSeed, S.st.play | 0, S.share / 200);
}

function routeTo(c, targetNode, opts = {}) {
  ensureCarPos(c);
  const from = c.node ?? nearestNode(MAP, c.x, c.y);
  const key = `${from}>${targetNode}|${Math.floor(S.st.play / 45)}|${opts.preferAlleys ? 1 : 0}`;
  let res = pathCache.get(key);
  if (!res) {
    res = astar(MAP, ADJ, from, targetNode, {
      congestionAt: congAt,
      preferAlleys: !!opts.preferAlleys,
      avoidAlleys: !!opts.avoidAlleys,
      maxExpanded: 5000,
    });
    if (pathCache.size > 256) pathCache.clear();
    if (res) pathCache.set(key, res);
  }
  if (!res) {
    // unreachable — park
    c.st = 'idle'; c.wp = []; return false;
  }
  c.path = res.path;
  c.edgePath = res.edges;
  c.pathI = 0;
  c.wp = res.path.slice(1).map((ni) => {
    const p = nodeXY(ni);
    return [p.x, p.y, ni];
  });
  c.node = from;
  return true;
}

function pickFoodNear(x, y) {
  let best = null, bd = Infinity;
  for (const p of FOOD_POIS) {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}
function randomDropNode(nearX, nearY) {
  // generic road node near area — not a real home address
  let best = MAP.hq, bd = Infinity;
  const samples = 40;
  for (let i = 0; i < samples; i++) {
    const ni = (Math.random() * MAP.nodes.length) | 0;
    const n = MAP.nodes[ni];
    const d = Math.hypot(n.x - nearX, n.y - nearY);
    if (d > 80 && d < 1200 && d < bd) { bd = d; best = ni; }
  }
  return best;
}

function plan(c) {
  if (!isCarEarning(c)) { c.st = 'idle'; c.wp = []; return; }
  ensureCarPos(c);
  const food = pickFoodNear(c.x, c.y);
  if (c.stage >= 1) {
    c.pickNode = randomDropNode(c.x, c.y);
    c.dropNode = randomDropNode(MAP.nodes[c.pickNode].x, MAP.nodes[c.pickNode].y);
  } else {
    if (!food) { c.st = 'idle'; return; }
    c.pickNode = nearestNode(MAP, food.x, food.y);
    c.dropNode = randomDropNode(food.x, food.y);
  }
  c.st = 'toPick'; c.carry = false; c.tripKm = 0;
  const preferAlleys = S.up.load >= 3; // mild preference unlock later — drivers with high risk prefer alleys more in move
  routeTo(c, c.pickNode, { preferAlleys: (drv(c.drv)?.risk || 0) > 0.55 });
}

function newCar(m) {
  const c = {
    id: S.nid++, m, stage: 0, p: { eng: 0, tir: 0, bod: 0, seat: 0 }, drv: null,
    st: 'idle', wait: 0, carry: false, ang: 0, trips: 0, status: 'ok', disabled: false,
    impoundUntil: 0, wp: [], path: null,
  };
  placeCarAtHQ(c);
  return c;
}
function newApp() {
  const q = S.up.hire * 0.07;
  const risk = Math.max(0.02, Math.min(0.9, Math.random() * 0.8 - q));
  const r = Math.min(1, 0.35 + Math.random() * 0.6 + q);
  const cust = Math.min(5, 2.6 + Math.random() * 2 + q * 4);
  const spd = Math.min(1.5, 0.85 + Math.random() * 0.35 + q);
  const good = (r + cust / 5 + spd / 1.5 + (1 - risk)) / 4;
  return {
    id: S.nid++, name: NAMES[(Math.random() * NAMES.length) | 0], face: FACES[(Math.random() * FACES.length) | 0],
    spd, rel: r, cust, risk, cut: Math.round(18 + good * 22),
    fee: hireFee(S.drivers.length, good), morale: 80, inc: 0,
  };
}
function rollApps() { S.apps = [newApp(), newApp(), newApp()]; S.appsAt = Date.now() + 90000; }
function assign() {
  const cs = [...S.cars].filter((c) => c.status === 'ok' && !c.disabled && !carOnSidequest(S.quests, c.id) && !driverOnSidequest(S.quests, c.drv)).sort((a, b) => (b.m * 10 + b.stage) - (a.m * 10 + a.stage));
  const ds = [...S.drivers].filter((d) => !driverOnSidequest(S.quests, d.id)).sort((a, b) => drvStars(b) - drvStars(a));
  cs.forEach((c, k) => {
    const nd = ds[k]?.id ?? null;
    if (c.drv !== nd) {
      c.drv = nd;
      if (!nd) { c.st = 'idle'; c.wp = []; }
      else if (c.st === 'idle') plan(c);
    }
  });
}
function drvStars(d) {
  return Math.max(1, Math.min(5, Math.round((d.rel * 5 + d.cust + (1 - d.risk) * 5) / 3 - d.inc * 0.3)));
}

function moveCar(c, dt) {
  if (!isCarEarning(c)) return;
  if (c.st === 'wait') {
    c.wait -= dt;
    if (c.wait <= 0) {
      c.st = 'toDrop'; c.carry = true;
      routeTo(c, c.dropNode, { preferAlleys: (drv(c.drv)?.risk || 0) > 0.6 });
    }
    return;
  }
  const d = drv(c.drv);
  const spd = MODELS[c.m][2] * (1 + 0.1 * (c.p.eng || 0)) * (d ? d.spd * (0.75 + d.morale / 400) : 1);
  // congestion slowdown on current edge
  let slow = 1;
  if (c.edgePath && c.pathI < c.edgePath.length) {
    const cong = congAt(c.edgePath[c.pathI]);
    slow = cong === 2 ? 0.45 : cong === 1 ? 0.7 : 1;
    // alley police risk
    const e = MAP.edges[c.edgePath[c.pathI]];
    if (e?.al && Math.random() < 0.0008 * dt * 60) maybePolice(c, true, 1.1);
  }
  // speeding check on ordinary roads for high eng + risk
  if (d && d.risk > 0.45 && (c.p.eng || 0) >= 3 && Math.random() < 0.00035 * dt * 60) {
    maybePolice(c, false, 1.2 + 0.15 * (c.p.eng || 0));
  }
  let dist = spd * slow * dt;
  c.tripKm = (c.tripKm || 0) + dist / 1000;
  while (dist > 0 && c.wp?.length) {
    const [tx, ty, ni] = c.wp[0];
    const dx = tx - c.x, dy = ty - c.y, L = Math.hypot(dx, dy);
    if (L > 0.01) c.ang = Math.atan2(dy, dx);
    if (L <= dist) {
      c.x = tx; c.y = ty; c.node = ni; c.wp.shift(); c.pathI++;
      dist -= L;
    } else {
      c.x += (dx / L) * dist; c.y += (dy / L) * dist; dist = 0;
    }
  }
  if (!c.wp?.length) {
    if (c.st === 'toPick') {
      c.st = 'wait';
      c.wait = 2.2 * Math.pow(0.88, S.up.load);
    } else if (c.st === 'toDrop') {
      deliver(c); plan(c);
    } else if (c.st === 'idle' && c.drv) plan(c);
  }
}

function deliver(c) {
  const d = drv(c.drv); if (!d) return;
  const v = tripNet(c, d, STAGES[c.stage].m, S.up.ads, c.tripKm || 2);
  S.cash += v; S.st.earned += v; S.st.del++; c.trips++;
  if (!S.owned) {
    S.share = Math.min(100, S.share + (0.04 + 80 * v / 1e6) * (c.stage ? 1.5 : 1));
    if (S.share >= 100) { S.share = 100; S.owned = true; setTimeout(victory, 300); }
  }
  const p = (d.risk * 0.07 + (1 - d.rel) * 0.03) * (1 - 0.08 * (c.p.tir || 0)) * (1 - 0.07 * (c.p.bod || 0));
  if (Math.random() < p) {
    d.inc++; S.rating = Math.max(1, S.rating - 0.04);
    addLog(`⚠️ ${d.name} had an incident`);
  } else S.rating = Math.min(5, S.rating + (d.cust - 3.4) * 0.005);
  // incidental part find is rare now — sidequests are main source
  if (Math.random() < 0.06 * (1 + 0.1 * S.up.scav)) {
    S.drops.push({ x: c.x, y: c.y, k: PTK[(Math.random() * 4) | 0], t: Math.random() < 0.1 ? 1 : 0, age: 0, osm: 1 });
  }
  floats.push({ x: c.x, y: c.y - 12, txt: '+' + fmt(v), a: 0 });
  if (S.tut === 2 && S.st.del >= 1) S.tut = 3;
  checkMiles();
}

function maybePolice(c, alley, speedRatio) {
  const now = Date.now();
  if (now < policeCooldownUntil) return;
  if (S.police?.active && !['ticket','warn','escape','impound','totaled'].includes(S.police.active.status)) return;
  const d = drv(c.drv); if (!d) return;
  const eventId = 'p' + S.nid++;
  let st = S.police || emptyPoliceState();
  st = reducePolice(st, { type: 'FLAG', eventId, carId: c.id, driverId: d.id, now, speedRatio, alley });
  st = reducePolice(st, {
    type: 'CHECK_PULLOVER', eventId, driver: d, car: c,
    context: { speedRatio, alley }, rng: mulberry32((S.nid * 17) ^ (now & 0xffff)), now,
  });
  S.police = st;
  if (!st.active || st.active.status !== 'pullover') return;
  policeCooldownUntil = now + 45000;
  // Auto-resolve with flee chance for risky drivers
  const flee = Math.random() < (d.risk * 0.55 + (alley ? 0.1 : 0));
  S.police = reducePolice(S.police, {
    type: 'RESOLVE', eventId, choice: flee ? 'flee' : 'comply', driver: d, car: c,
    context: { speedRatio, alley }, rng: mulberry32(S.nid * 31), now: now + 1,
  });
  applyPoliceOutcome(c, d, S.police.active?.status, alley);
  S.police = reducePolice(S.police, { type: 'ACK', eventId });
}

function applyPoliceOutcome(c, d, outcome, alley) {
  const fx = policeSideEffects(outcome, { driver: d, car: c });
  if (fx.cashDelta) S.cash = Math.max(0, S.cash + (outcome === 'ticket' ? -TICKET_FINE.ticket : fx.cashDelta));
  if (alley && outcome === 'ticket') S.cash = Math.max(0, S.cash - (TICKET_FINE.alley - TICKET_FINE.ticket));
  d.morale = Math.max(0, Math.min(100, d.morale + fx.moraleDelta));
  d.inc += fx.incDelta;
  if (outcome === 'impound' || fx.parkCar) {
    c.status = 'impounded';
    c.impoundUntil = Date.now() + 24 * 3600e3;
    c.drv = null; c.st = 'idle'; c.wp = [];
    S.cash = Math.max(0, S.cash - IMPOUND_FEE);
    addLog(`🚓 ${carLabel(c)} impounded. Pay tow to recover.`);
    toast(`🚓 ${carLabel(c)} was impounded.`);
  } else if (outcome === 'totaled' || fx.removeCar) {
    c.status = 'totaled'; c.disabled = true; c.drv = null; c.st = 'idle'; c.wp = [];
    addLog(`💥 ${carLabel(c)} totaled.`);
    toast(`💥 ${carLabel(c)} was totaled. Salvage it in Fleet.`);
  } else if (outcome === 'escape') {
    toast(`💨 ${d.name} got away from a stop.`);
    addLog(`💨 ${d.name} fled a stop`);
  } else if (outcome === 'ticket') {
    toast(`🎫 Ticket — ${fmt(TICKET_FINE.ticket)}`);
  } else if (outcome === 'warn') {
    toast(`👮 Warning only.`);
  }
  assign();
  save();
}

function addLog(s) { S.log.unshift(s); S.log = S.log.slice(0, 8); }
function checkMiles() {
  for (const [k, , r, fn] of MILES) {
    if (!S.miles[k] && fn(S)) { S.miles[k] = 1; S.cash += r; toast(`🏆 Goal! +${fmt(r)}`); }
  }
}

function updateQuests(now) {
  for (const qid of Object.keys(S.quests.quests || {})) {
    const q = S.quests.quests[qid];
    if (!q || q.status === 'claimed' || q.status === 'failed' || q.status === 'abandoned') continue;
    const r = tickWallclockQuest(S.quests, { questId: qid, now });
    S.quests = r.state;
  }
  for (const c of S.cars) {
    if (c.st === 'quest' && !carOnSidequest(S.quests, c.id) && !driverOnSidequest(S.quests, c.drv)) {
      c.st = 'idle';
      if (isCarEarning(c)) plan(c);
    }
  }
}

function rollQuestBoard() {
  const durs = [15 * 60e3, 30 * 60e3, 60 * 60e3, 2 * 3600e3, 4 * 3600e3]; // real wall-clock
  questBoard = [];
  for (let i = 0; i < 3; i++) {
    questBoard.push({
      id: 'qb' + i + '_' + ((Date.now() / 60000) | 0),
      title: ['Parts run', 'Warehouse scoop', 'Alley salvage'][i],
      durationMs: durs[i % durs.length],
      rewardPart: { k: PTK[(Math.random() * 4) | 0], t: Math.min(3, (Math.random() * (1 + S.up.scav * 0.3)) | 0) },
    });
  }
}

function startQuest(boardItem, carId, driverId) {
  const car = S.cars.find((c) => c.id === carId);
  const driver = drv(driverId);
  const elig = canAssignQuestGame({ car, driver, questState: S.quests });
  if (!elig.ok) { toast('Cannot assign: ' + elig.reason); return; }
  const now = Date.now();
  const qid = 'q' + S.nid++;
  const r = assignWallclockQuest(S.quests, {
    questId: qid, driverId, carId, now, durationMs: boardItem.durationMs,
    rewardPart: boardItem.rewardPart, meta: { title: boardItem.title },
    autoStart: true,
  });
  if (r.error) { toast(r.error); return; }
  S.quests = r.state;
  car.st = 'quest'; car.wp = [];
  toast(`📦 ${driver.name} on "${boardItem.title}" (${Math.round(boardItem.durationMs / 60000)}m real time)`);
  assign(); save(); renderSheet();
}

function claimQuest(qid) {
  const now = Date.now();
  // ensure completed
  let r = tickWallclockQuest(S.quests, { questId: qid, now });
  S.quests = r.state;
  const q = S.quests.quests[qid];
  if (!q || q.status !== 'completed') { toast('Quest not ready'); return; }
  const slot = S.inv.indexOf(null);
  if (slot < 0) { toast('Parts bin full — merge or install first'); return; }
  r = claimWallclockQuest(S.quests, { questId: qid, now });
  S.quests = r.state;
  if (r.grantedPart) {
    S.inv[slot] = r.grantedPart;
    S.best = Math.max(S.best, r.grantedPart.t);
    toast(`🧩 Got level ${r.grantedPart.t + 1} ${PT[r.grantedPart.k][1]}`);
    beep(700);
  } else if (r.error === 'already_claimed') toast('Already collected');
  assign(); save(); renderSheet(); checkMiles();
}

function recoverImpound(cid) {
  const c = S.cars.find((x) => x.id === cid);
  if (!c || c.status !== 'impounded') return;
  if (carOnSidequest(S.quests, c.id) || driverOnSidequest(S.quests, c.drv)) { toast('Car reserved until quest completes'); return; }
  const days = Math.max(0, Math.ceil((Date.now() - (c.impoundUntil - 24 * 3600e3)) / 86400e3));
  const fee = IMPOUND_FEE + Math.max(0, days - 1) * 50;
  if (S.cash < fee) { toast('Need ' + fmt(fee)); return; }
  S.cash -= fee; c.status = 'ok'; c.impoundUntil = 0; placeCarAtHQ(c);
  toast(`Recovered ${carLabel(c)} for ${fmt(fee)}`);
  assign(); save(); renderSheet();
}
function salvageTotaled(cid) {
  const c = S.cars.find((x) => x.id === cid);
  if (!c || c.status !== 'totaled') return;
  if (carOnSidequest(S.quests, c.id) || driverOnSidequest(S.quests, c.drv)) { toast('Car reserved until quest completes'); return; }
  const scrap = Math.floor(MODELS[c.m][1] * TOTALED_SALVAGE_FRAC);
  S.cash += scrap;
  S.cars = S.cars.filter((x) => x.id !== cid);
  toast(`Salvaged for ${fmt(scrap)}`);
  assign(); save(); renderSheet();
}

function hud() {
  $('cash').textContent = fmt(S.cash);
  const rate = fleetRatePerSec(S.cars, S.drivers, { ads: S.up.ads, isCarEarning });
  $('rate').textContent = fmt(rate * 3600) + '/hr online';
  $('stars').textContent = '★'.repeat(Math.round(S.rating)) + '☆'.repeat(5 - Math.round(S.rating));
  $('zone').textContent = '📍 Buffalo';
  $('sharefill').style.width = S.share + '%';
  $('sharetxt').textContent = 'You ' + Math.floor(S.share) + '%';
  $('rivaltxt').textContent = RIVAL;
  // stash
  const capH = (S.stash.capMs || STASH_CAP_MS) / 3600e3;
  const fill = Math.min(100, (100 * (S.stash.accruedMs || 0)) / (S.stash.capMs || STASH_CAP_MS));
  $('stashAmt').textContent = fmt(S.stash.amount || 0);
  $('stashFill').style.width = fill + '%';
  $('stashCap').textContent = `Stash ${fill | 0}% · ${capH}h cap`;
  $('collectStash').disabled = !(S.stash.amount > 0.5);
  renderDriverStrip();
}

function renderDriverStrip() {
  const el = $('driverStrip');
  if (!el) return;
  el.innerHTML = S.drivers.map((d) => {
    const car = S.cars.find((c) => c.drv === d.id);
    const on = followId === d.id ? 'on' : '';
    const cue = carOnSidequest(S.quests, car?.id) || driverOnSidequest(S.quests, d.id) ? '#ff9f1c' : car ? '#2fbf71' : '#666';
    return `<button type="button" class="drvBubble ${on}" data-follow="${d.id}" title="${d.name}"><span>${faceFor(d)}</span><i class="cue" style="background:${cue}"></i></button>`;
  }).join('');
}

function refreshNav() {
  const nd = S.disputes.length;
  const nq = Object.values(S.quests.quests || {}).filter((q) => q.status === 'completed').length;
  $('nav').innerHTML = [
    ['parts', '🧩', 'Parts', S.inv.filter(Boolean).length],
    ['drivers', '🧑', 'Drivers', S.cars.some((c) => c.status === 'ok' && !c.drv) ? '!' : 0],
    ['fleet', '🚗', 'Fleet', 0],
    ['quests', '📦', 'Quests', nq || 0],
    ['disputes', '🔔', 'Alerts', nd],
    ['goal', '🏆', 'Goal', 0],
  ].map(([t, ic, n, b]) => `<button data-t="${t}" class="${tab === t ? 'on' : ''}"><b>${ic}</b>${n}${b ? `<span class="badge">${b}</span>` : ''}</button>`).join('');
}

function finishPartAction(result, message) {
  if (!result.ok) { selectedPart = null; toast(result.error); renderSheet(); return false; }
  selectedPart = null;
  checkMiles(); // reward changes belong in the same serialized commit
  save();
  toast(message); renderSheet(); hud(); refreshNav();
  return true;
}
function tapInventoryPart(index) {
  if (selectedPart && !selectionCurrent(S, selectedPart)) {
    selectedPart = null; toast('Inventory changed — select a part again'); renderSheet(); return;
  }
  if (!S.inv[index]) { selectedPart = null; renderSheet(); return; }
  if (selectedPart?.index === index) { selectedPart = null; renderSheet(); return; }
  const p = S.inv[index];
  if (selectedPart && p.k === selectedPart.k && p.t === selectedPart.t && p.t < PMAX - 1) {
    const result = mergeSelectedPart(S, selectedPart, index);
    finishPartAction(result, `Merged into level ${p.t + 2} ${PT[p.k][1]}`); return;
  }
  selectedPart = selectPart(S, index, ++partSelectionToken);
  renderSheet();
}
function partActionsHtml() {
  if (!selectedPart || !selectionCurrent(S, selectedPart)) { selectedPart = null; return ''; }
  const p = selectedPart, token = p.token;
  const eligible = S.cars.filter(c => canInstallPart(S, p, c).ok);
  return `<div class="card"><h3>${PT[p.k][0]} Level ${p.t + 1} ${PT[p.k][1]} selected</h3>
    <p class="muted">Tap another matching part to merge. Or install on an eligible car below; the part is consumed.</p>
    ${eligible.map(c => `<div class="row"><span>${carLabel(c)} · ${PT[p.k][1]} ${c.p[p.k] || 0} → ${p.t + 1}</span><button class="btn sm g" data-install="${c.id}" data-parttoken="${token}">Install</button></div>`).join('') || '<p class="muted">No eligible cars. Quest-reserved, impounded, totaled, and equal/better upgrades cannot receive this part.</p>'}
    <button class="btn sm r" data-discard="${token}">Discard selected part…</button>
    <p class="muted">Discard asks for confirmation and frees one slot; no cash or parts are granted.</p></div>`;
}

function renderSheet() {
  if (selectedPart && !selectionCurrent(S, selectedPart)) selectedPart = null;
  const b = $('sbody');
  const T = { parts: '🧩 Parts', drivers: '🧑 Drivers', fleet: '🚗 Fleet', quests: '📦 Sidequests', disputes: '🔔 Alerts', goal: '🏆 Goal' };
  $('stitle').textContent = T[tab] || '';
  if (tab === 'parts') {
    b.innerHTML = `<div id="pgrid">${S.inv.map((p, i) => p
      ? `<button type="button" aria-label="${PT[p.k][1]} level ${p.t + 1}${selectedPart?.index === i ? ' selected' : ''}" aria-pressed="${selectedPart?.index === i}" class="pc ${selectedPart?.index === i ? 'selected' : ''}" data-i="${i}" style="border-color:${['#6b7280','#2fbf71','#4b6cf7','#a855f7','#ff9f1c'][p.t]}"><b>${PT[p.k][0]}</b><span>L${p.t + 1}</span></button>`
      : `<button type="button" aria-label="Empty part slot" class="pc empty" data-i="${i}"></button>`).join('')}</div>
      <p class="muted">Tap a part, then another of the same type and level to merge (max L5). Tap a selected part again to cancel. Install below on an eligible car.</p>
      ${partActionsHtml()}
      ${S.cars.filter(c => c.status === 'ok' && !c.disabled && !carOnSidequest(S.quests, c.id) && !driverOnSidequest(S.quests, c.drv) && maxed(c) && c.stage < STAGES.length - 1).map(c => `<div class="card">${carLabel(c)} fully upgraded · <button class="btn sm g" data-stage="${c.id}">⭐ Stage ${c.stage + 2} people rides</button></div>`).join('')}
      <p class="muted">Bin full? Merge a matching pair to free a slot, install a part, or select one and confirm Discard. Ready quest rewards wait until there is space.</p>
      <div class="card"><h3>Blueprints (real money)</h3><p class="muted">Paid blueprints would unlock part upgrade tiers instantly. <b>Not live yet</b> — no checkout. Game cash still buys cars &amp; hires.</p><button class="btn sm" disabled>Store coming later</button></div>`;
  } else if (tab === 'drivers') {
    b.innerHTML = S.drivers.map((d) => drvCard(d, true)).join('') +
      `<h3>Applicants</h3>` + S.apps.map((d) => drvCard(d, false)).join('');
  } else if (tab === 'fleet') {
    b.innerHTML = S.cars.map((c) => {
      let extra = '';
      if (c.status === 'impounded') extra = `<button class="btn sm g" data-recover="${c.id}">Recover impound</button>`;
      if (c.status === 'totaled') extra = `<button class="btn sm" data-salvage="${c.id}">Salvage</button>`;
      const questing = carOnSidequest(S.quests, c.id);
      return `<div class="card"><h3>${carLabel(c)} · Stage ${c.stage + 1} ${c.status !== 'ok' ? '· ' + c.status : ''}${questing ? ' · 📦 quest' : ''}</h3>
        <div class="muted">${c.drv && drv(c.drv) ? faceFor(drv(c.drv)) + ' ' + drv(c.drv).name : 'No driver'} · ${PTK.map((k) => PT[k][0] + (c.p[k] || 0)).join(' ')}</div>
        <div class="row"><button class="btn sm b" data-car="${c.id}">Open</button>${!questing && maxed(c) && c.stage < STAGES.length - 1 ? `<button class="btn sm g" data-stage="${c.id}">⭐ Stage ${c.stage + 2}</button>` : ''}${extra}</div></div>`;
    }).join('') +
      `<h3>Buy a car (game cash)</h3>` + MODELS.map((m, i) => `<div class="card"><h3>${m[0]}</h3><div class="muted">~${fmt(m[3])}/trip · ${fmt(carCost(i))}</div>
        <button class="btn sm g" data-buy="${i}" ${S.cash < carCost(i) || S.cars.length >= 8 ? 'disabled' : ''}>Buy · ${fmt(carCost(i))}</button></div>`).join('') +
      `<h3>Upgrades</h3>` + Object.entries(UPG).map(([k, u]) => {
        const c = upCost(k); const l = S.up[k];
        return `<div class="card"><h3>${u.n} <span class="muted">Lv ${l}/${u.max}</span></h3><div class="muted">${u.d}</div>
          <button class="btn sm g" data-u="${k}" ${l >= u.max || S.cash < c ? 'disabled' : ''}>${l >= u.max ? 'Maxed' : 'Buy · ' + fmt(c)}</button></div>`;
      }).join('');
  } else if (tab === 'quests') {
    const active = Object.values(S.quests.quests || {}).filter((q) => ['assigned', 'in_progress', 'completed'].includes(q.status));
    b.innerHTML = `<p class="muted">Sidequests use <b>real wall-clock time</b>. Assigned driver <b>and</b> car pause normal deliveries until done. Claim parts once.</p>` +
      active.map((q) => {
        const left = q.endsAt ? Math.max(0, q.endsAt - Date.now()) : q.durationMs;
        const mins = Math.ceil(left / 60000);
        return `<div class="card"><h3>${q.meta?.title || 'Quest'} · ${q.status}</h3>
          <div class="muted">${faceFor(drv(+q.driverId) || {})} driver #${q.driverId} · car #${q.carId}<br>
          ${q.status === 'completed' ? 'Ready to collect' : `~${mins} min left (real time)`}<br>
          Reward: ${PT[q.rewardPart.k][0]} L${q.rewardPart.t + 1}</div>
          ${q.status === 'completed' ? `<button class="btn sm g" data-claim="${q.id}">Collect part</button>` : ''}</div>`;
      }).join('') +
      `<h3>Available</h3>` + questBoard.map((qb, i) => `<div class="card"><h3>${qb.title}</h3>
        <div class="muted">${Math.round(qb.durationMs / 60000)} min real · ${PT[qb.rewardPart.k][0]} L${qb.rewardPart.t + 1}</div>
        <label class="muted">Car+driver pair</label>
        <select id="qp${i}">${S.cars.filter((c) => c.status === 'ok' && c.drv && !c.disabled && !carOnSidequest(S.quests, c.id) && !driverOnSidequest(S.quests, c.drv) && drv(c.drv)).map((c) => `<option value="${c.id}:${c.drv}">${carLabel(c)} + ${drv(c.drv)?.name}</option>`).join('')}</select>
        <button class="btn sm g" data-startq="${i}" ${!S.cars.some((c) => canAssignQuestGame({ car: c, driver: drv(c.drv), questState: S.quests }).ok) ? 'disabled' : ''}>Assign</button></div>`).join('');
  } else if (tab === 'disputes') {
    b.innerHTML = (S.disputes.map((q, i) => `<div class="card"><h3>${q.t}</h3><div class="muted">${q.b}</div></div>`).join('') || '<div class="card muted">No disputes right now.</div>') +
      `<div class="muted">${S.log.join('<br>')}</div>`;
  } else if (tab === 'goal') {
    b.innerHTML = `<div class="card"><h3>${S.owned ? '👑 You own Buffalo deliveries!' : 'Beat ' + RIVAL}</h3>
      <div class="muted">Simulated market share. Not a real company.</div></div>` +
      MILES.map(([k, n, r]) => `<div class="card"><h3>${S.miles[k] ? '✅' : '⬜'} ${n}</h3><div class="muted">Reward ${fmt(r)}</div></div>`).join('') +
      `<div class="card"><h3>Map data</h3><div class="muted">© OpenStreetMap contributors · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">ODbL</a>. Category icons only — no business names.</div></div>`;
  }
}

function drvCard(d, mine) {
  const car = mine && S.cars.find((c) => c.drv === d.id);
  return `<div class="card"><h3>${faceFor(d)} ${d.name} <span class="stars">${'★'.repeat(drvStars(d))}</span></h3>
    <span class="trait">⚡${Math.round(d.spd * 60)}</span>
    <span class="trait">⚠️ Risk ${Math.round(d.risk * 100)}%</span>
    <span class="trait">💵 Cut ${d.cut}%</span>
    ${mine ? `<span class="trait">🚗 ${car ? carLabel(car) : 'benched'}</span>
      <button class="btn sm r" data-f="${d.id}" ${driverOnSidequest(S.quests, d.id) || carOnSidequest(S.quests, car?.id) ? 'disabled title="Unavailable until sidequest completes"' : ''}>Fire</button>${driverOnSidequest(S.quests, d.id) ? '<div class="muted">Sidequest reserved — Fire unlocks at completion.</div>' : ''}` :
      `<button class="btn sm g" data-h="${d.id}" ${S.cash < d.fee ? 'disabled' : ''}>Hire · ${fmt(d.fee)}</button>`}</div>`;
}

function resize() {
  const r = cv().getBoundingClientRect();
  DPR = Math.min(2, devicePixelRatio || 1);
  VW = r.width; VH = r.height;
  cv().width = VW * DPR; cv().height = VH * DPR;
  const m = mm();
  if (m) {
    const s = m.getBoundingClientRect();
    m.width = s.width * DPR; m.height = s.height * DPR;
  }
}

function worldView() {
  const halfW = (VW / 2) / cam.z, halfH = (VH / 2) / cam.z;
  return { minX: cam.x - halfW, maxX: cam.x + halfW, minY: cam.y - halfH, maxY: cam.y + halfH };
}

function draw() {
  const c = cx();
  c.setTransform(DPR, 0, 0, DPR, 0, 0);
  c.fillStyle = '#2a3a2a';
  c.fillRect(0, 0, VW, VH);
  c.setTransform(DPR * cam.z, 0, 0, DPR * cam.z, DPR * (VW / 2 - cam.x * cam.z), DPR * (VH / 2 - cam.y * cam.z));
  const view = worldView();
  const pad = 80;
  const eids = edgesInAABB(EDGE_GRID, view.minX - pad, view.minY - pad, view.maxX + pad, view.maxY + pad);
  // roads
  for (const ei of eids) {
    const e = MAP.edges[ei];
    const a = MAP.nodes[e.a], b = MAP.nodes[e.b];
    const cong = congAt(ei);
    c.strokeStyle = e.al ? '#5a5040' : '#5a5a68';
    c.lineWidth = e.hw === 'primary' || e.hw === 'trunk' ? 7 : e.hw === 'secondary' ? 5.5 : 4;
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    if (cong === 1) { c.strokeStyle = '#e8c030aa'; c.lineWidth = 2; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); }
    if (cong === 2) { c.strokeStyle = '#d9344acc'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); }
  }
  // POIs
  const pids = poisInAABB(POI_GRID, MAP.pois, view.minX - 40, view.minY - 40, view.maxX + 40, view.maxY + 40);
  for (const id of pids) drawPoi(c, MAP.pois[id], cam.z);
  // HQ marker
  const hq = MAP.nodes[MAP.hq];
  c.fillStyle = '#7b2ff7'; c.beginPath(); c.arc(hq.x, hq.y, 14, 0, 7); c.fill();
  c.fillStyle = '#ffd23f'; c.font = 'bold 11px Arial'; c.textAlign = 'center'; c.fillText('HQ', hq.x, hq.y + 1);
  // ambient
  for (const a of ambient) {
    if (!inDiskUnion(a.x, a.y, driverCenters(), AMBIENT_R)) continue;
    if (a.x < view.minX - 20 || a.x > view.maxX + 20 || a.y < view.minY - 20 || a.y > view.maxY + 20) continue;
    c.save(); c.translate(a.x, a.y); c.rotate(a.ang);
    c.fillStyle = '#8a1c2b'; c.fillRect(-9, -5, 18, 10); c.restore();
  }
  // fleet
  for (const car of S.cars) {
    if (car.status === 'totaled') continue;
    ensureCarPos(car);
    if (car.x < view.minX - 40 || car.x > view.maxX + 40 || car.y < view.minY - 40 || car.y > view.maxY + 40) {
      // still drawn if following
      if (followId && car.drv === followId) {} else if (car.status === 'impounded') continue;
      else if (!isCarEarning(car) && car.status === 'ok') { /* park offscreen ok */ }
    }
    const L = MODELS[car.m][5];
    c.save(); c.translate(car.x, car.y); c.rotate(car.ang || 0);
    c.fillStyle = car.status === 'impounded' ? '#666' : MODELS[car.m][4];
    c.fillRect(-L / 2, -8, L, 16);
    if (car.stage >= 1) { c.fillStyle = '#ffd23f'; c.fillRect(-3, -4, 6, 8); }
    c.restore();
    if (car.carry) { c.font = '14px serif'; c.fillText(STAGES[car.stage].ic, car.x, car.y - 14); }
  }
  for (const d of S.drops) {
    c.fillStyle = '#ffd23f88'; c.beginPath(); c.arc(d.x, d.y, 14, 0, 7); c.fill();
    c.font = '16px serif'; c.fillText(PT[d.k][0], d.x, d.y + 1);
  }
  for (const f of floats) {
    c.globalAlpha = Math.max(0, 1 - f.a);
    c.fillStyle = '#7dff9b'; c.font = 'bold 14px Arial';
    c.fillText(f.txt, f.x, f.y - f.a * 30);
  }
  c.globalAlpha = 1;
  // GPS refresh is throttled separately from the main map.
}

function driverCenters() {
  const out = [];
  for (const c of S.cars) {
    if (!c.drv || !isCarEarning(c)) continue;
    ensureCarPos(c);
    out.push({ x: c.x, y: c.y, id: c.drv });
  }
  return out;
}

function rebuildAmbient() {
  const centers = driverCenters();
  if (!centers.length) { ambient = []; return; }
  const eids = ambientCandidateEdges(EDGE_GRID, centers, AMBIENT_R, AMBIENT_CAP);
  const next = [];
  for (let i = 0; i < Math.min(AMBIENT_CAP, eids.length); i++) {
    const e = MAP.edges[eids[i]];
    const a = MAP.nodes[e.a], b = MAP.nodes[e.b];
    const t = Math.random();
    next.push({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      ang: Math.atan2(b.y - a.y, b.x - a.x),
      edge: eids[i],
      t,
    });
  }
  ambient = next;
}

let gpsAcc = 0, ambAcc = 0;
const gpsLayers = new WeakMap();
function drawGps(force = false) {
  const canvas = mm(); if (!canvas) return;
  const { w, h, dpr } = sizeGpsCanvas(canvas, devicePixelRatio || 1);
  const fit = fitCity(MAP.bounds, w, h, gpsExpanded ? 24 : 6, gpsExpanded ? 54 : 0, gpsExpanded ? 42 : 0);
  const { scale: s, ox, oy } = fit;
  const g = canvas.getContext('2d');
  const key = `${canvas.width}:${canvas.height}:${gpsExpanded}:${Math.floor(S.st.play / 45)}:${S.share | 0}`;
  let layer = gpsLayers.get(canvas);
  if (!layer || layer.key !== key) {
    const image = document.createElement('canvas'); image.width = canvas.width; image.height = canvas.height;
    const bg = image.getContext('2d'); bg.setTransform(dpr, 0, 0, dpr, 0, 0);
    bg.fillStyle = '#171d2c'; bg.fillRect(0, 0, w, h);
    drawCityRoads(bg, MAP, fit, congAt, gpsExpanded);
    layer = { key, image }; gpsLayers.set(canvas, layer);
  }
  g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(layer.image, 0, 0);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  for (const c of S.cars) {
    if (c.status === 'totaled') continue;
    ensureCarPos(c); g.fillStyle = MODELS[c.m][4];
    g.beginPath(); g.arc(c.x * s + ox, c.y * s + oy, gpsExpanded ? 4 : 2.5, 0, 7); g.fill();
  }
  if (gpsExpanded) {
    $('gpsDrivers').innerHTML = S.drivers.map((d) => {
      const car = S.cars.find(c => c.drv === d.id && c.status !== 'totaled');
      if (!car) return '';
      ensureCarPos(car);
      const left = Math.max(18, Math.min(w - 18, car.x * s + ox));
      const top = Math.max(58, Math.min(h - 50, car.y * s + oy));
      return `<button type="button" aria-label="Follow ${d.name}" class="gpsBubble" data-follow="${d.id}" style="left:${left}px;top:${top}px">${faceFor(d)}</button>`;
    }).join('');
  } else $('gpsDrivers').innerHTML = '';
  const v = worldView();
  g.strokeStyle = '#8de6ff'; g.lineWidth = 1;
  g.strokeRect(v.minX * s + ox, v.minY * s + oy, (v.maxX - v.minX) * s, (v.maxY - v.minY) * s);
}

function step(dt) {
  S.st.play += dt;
  const now = Date.now();
  updateQuests(now);
  // live stash accrual while playing (same cap rules)
  const rate = fleetRatePerSec(S.cars, S.drivers, { ads: S.up.ads, isCarEarning });
  S.stash = accountOfflineStash(S.stash, now, rate);
  for (const c of S.cars) moveCar(c, dt);
  // follow cam
  if (followId) {
    const car = S.cars.find((c) => c.drv === followId);
    if (car) { ensureCarPos(car); cam.x += (car.x - cam.x) * Math.min(1, dt * 4); cam.y += (car.y - cam.y) * Math.min(1, dt * 4); }
  }
  for (let i = S.drops.length - 1; i >= 0; i--) {
    S.drops[i].age += dt;
    if (S.drops[i].age > 40) S.drops.splice(i, 1);
  }
  floats.forEach((f) => (f.a += dt));
  floats = floats.filter((f) => f.a < 1);
  ambAcc += dt;
  if (ambAcc > 0.5) { ambAcc = 0; rebuildAmbient(); }
  // ambient move cheaply
  for (const a of ambient) {
    a.t += dt * 0.05;
    if (a.t > 1) a.t = 0;
    const e = MAP.edges[a.edge];
    if (!e) continue;
    const A = MAP.nodes[e.a], B = MAP.nodes[e.b];
    a.x = A.x + (B.x - A.x) * a.t;
    a.y = A.y + (B.y - A.y) * a.t;
  }
  if (Date.now() > S.appsAt) { rollApps(); if (tab === 'drivers') renderSheet(); }
  // auto recover timer display only — player must pay
}

function loop(ts) {
  if (!running) { requestAnimationFrame(loop); return; }
  if (document.hidden) { last = ts; requestAnimationFrame(loop); return; }
  const dt = Math.min(0.25, (ts - (last || ts)) / 1000);
  last = ts;
  step(dt);
  draw();
  gpsAcc += dt;
  const need = gpsExpanded ? 0.15 : 1;
  if (gpsAcc >= need) { gpsAcc = 0; drawGps(); }
  if ((ts / 300 | 0) !== ((ts - dt * 1000) / 300 | 0)) hud();
  if ((ts / 5000 | 0) !== ((ts - dt * 1000) / 5000 | 0)) save();
  requestAnimationFrame(loop);
}

function victory() {
  const m = document.createElement('div');
  m.className = 'modal';
  m.innerHTML = `<div class="box"><h2>👑 Buffalo takeover!</h2><p>You bought out ${RIVAL} (in-game rival).</p><button class="btn g">Keep playing</button></div>`;
  document.body.appendChild(m);
  m.querySelector('button').onclick = () => m.remove();
  save();
}

function applyOfflineOnBoot() {
  const now = Date.now();
  // Quests tick + piecewise stash: reserved quest intervals earn 0; post-completion can earn
  applyOfflineProgress(S, now, {
    isCarEarningBase: (c) => c && c.status === 'ok' && !c.disabled && !!c.drv,
  });
  updateQuests(now);
  if (S.stash.amount >= 1) {
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="box"><h2>📦 Overnight stash</h2>
      <p>Your fleet earned into a capped stash while you were away.</p>
      <p><b style="color:#7dff9b">${fmt(S.stash.amount)}</b> waiting · ${(STASH_CAP_MS / 3600e3)}h cap.</p>
      <p class="muted">Collect to empty the stash so it can fill again. Online trips still pay into cash.</p>
      <button class="btn g" id="bootCollect">Collect stash</button>
      <button class="btn">Later</button></div>`;
    document.body.appendChild(m);
    m.querySelector('#bootCollect').onclick = () => { doCollectStash(); m.remove(); };
    m.querySelectorAll('.btn:not(#bootCollect)').forEach((b) => (b.onclick = () => m.remove()));
  }
}

function doCollectStash() {
  const { collected, stash } = collectStash(S.stash, Date.now());
  S.stash = stash;
  S.cash += collected;
  S.st.earned += collected;
  toast(collected > 0 ? `Collected ${fmt(collected)} from stash` : 'Stash empty');
  save(); hud();
}

function wireUi() {
  $('nav').onclick = (e) => {
    const t = e.target.closest('button')?.dataset.t;
    if (t) { tab = t; selectedPart = null; refreshNav(); renderSheet(); $('sheet').classList.add('open'); }
  };
  $('x').onclick = () => { selectedPart = null; $('sheet').classList.remove('open'); };
  $('home').onclick = () => {
    followId = null;
    const p = MAP.nodes[MAP.hq];
    cam.x = p.x; cam.y = p.y; cam.z = 0.5;
  };
  $('collectStash').onclick = doCollectStash;
  $('minimapBtn').onclick = (e) => {
    if (e.target.closest('.gpsBubble')) return;
    gpsExpanded = !gpsExpanded;
    $('gpsOverlay').classList.toggle('open', gpsExpanded);
    $('minimapBtn').classList.toggle('expanded', gpsExpanded);
    drawGps(true);
  };
  $('gpsClose').onclick = () => {
    gpsExpanded = false;
    $('gpsOverlay').classList.remove('open');
    $('minimapBtn').classList.remove('expanded');
    drawGps(true);
  };
  document.addEventListener('click', (e) => {
    const f = e.target.closest('[data-follow]');
    if (f) {
      followId = +f.dataset.follow;
      gpsExpanded = false;
      $('gpsOverlay').classList.remove('open');
      toast('Following driver');
      renderDriverStrip();
    }
  });
  $('sbody').onclick = (e) => {
    const b = e.target.closest('button, [data-i]');
    if (!b || b.disabled) return;
    const D = b.dataset;
    if (D.i != null) { tapInventoryPart(Number(D.i)); return; }
    if (D.install != null) {
      const result = installSelectedPart(S, selectedPart, D.install, Number(D.parttoken));
      finishPartAction(result, result.ok ? `${carLabel(result.car)}: ${PT[result.key][1]} level ${result.level}${maxed(result.car) ? ' — ready for Stage 2!' : ''}` : ''); return;
    }
    if (D.discard != null) {
      const token = Number(D.discard);
      if (!selectionCurrent(S, selectedPart, token)) { selectedPart = null; renderSheet(); return; }
      if (confirm(`Discard level ${selectedPart.t + 1} ${PT[selectedPart.k][1]}? This cannot be undone.`)) {
        finishPartAction(discardSelectedPart(S, selectedPart, token), 'Part discarded — one slot freed');
      }
      return;
    }
    if (D.h) {
      const a = S.apps.find((x) => x.id === +D.h);
      if (!a || S.cash < a.fee) return;
      S.cash -= a.fee; S.drivers.push(a); S.apps = S.apps.filter((x) => x.id !== a.id); S.apps.push(newApp());
      assign(); if (S.tut === 1) S.tut = 2; toast('Hired ' + a.name); save(); renderSheet(); hud(); refreshNav();
    }
    if (D.f && confirm('Fire this driver?')) {
      const d = drv(+D.f); if (!d) return;
      if (driverOnSidequest(S.quests, d.id) || S.cars.some(c => c.drv === d.id && carOnSidequest(S.quests, c.id))) { toast('Driver reserved until sidequest completes'); return; }
      S.cash = Math.max(0, S.cash - Math.floor(d.fee * 0.3));
      S.drivers = S.drivers.filter((x) => x.id !== d.id);
      assign(); toast('Fired ' + d.name); save(); renderSheet();
    }
    if (D.buy != null) {
      const i = +D.buy, cost = carCost(i);
      if (S.cash < cost || S.cars.length >= 8) return;
      S.cash -= cost; S.cars.push(newCar(i)); assign();
      if (S.tut === 0) S.tut = 1; toast('New ' + MODELS[i][0]); save(); renderSheet(); hud(); checkMiles();
    }
    if (D.u) {
      const c = upCost(D.u);
      if (S.cash >= c && S.up[D.u] < UPG[D.u].max) { S.cash -= c; S.up[D.u]++; save(); renderSheet(); hud(); }
    }
    if (D.stage) {
      const c = S.cars.find((x) => x.id === +D.stage);
      if (c && c.status === 'ok' && !c.disabled && !carOnSidequest(S.quests, c.id) && !driverOnSidequest(S.quests, c.drv) && maxed(c) && c.stage < STAGES.length - 1) { selectedPart = null; c.stage++; toast('Stage ' + (c.stage + 1)); plan(c); checkMiles(); save(); renderSheet(); }
    }
    if (D.recover) recoverImpound(+D.recover);
    if (D.salvage) salvageTotaled(+D.salvage);
    if (D.claim) claimQuest(D.claim);
    if (D.startq != null) {
      const qb = questBoard[+D.startq];
      const sel = document.getElementById('qp' + D.startq)?.value;
      if (!qb || !sel) return;
      const [carId, driverId] = sel.split(':').map(Number);
      startQuest(qb, carId, driverId);
    }
    if (D.car) {
      const c = S.cars.find((x) => x.id === +D.car);
      if (c) followId = c.drv;
    }
  };
  // map pan
  const ptrs = new Map();
  let moved = 0, pinch0 = null;
  cv().addEventListener('pointerdown', (e) => {
    cv().setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, [e.clientX, e.clientY]); moved = 0;
    if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()];
      pinch0 = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: cam.z };
    }
  });
  cv().addEventListener('pointermove', (e) => {
    if (!ptrs.has(e.pointerId)) return;
    const p = ptrs.get(e.pointerId), dx = e.clientX - p[0], dy = e.clientY - p[1];
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptrs.size === 2 && pinch0) {
      const [a, b] = [...ptrs.values()];
      cam.z = Math.max(0.15, Math.min(2.5, pinch0.z * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch0.d));
      moved = 99; return;
    }
    moved += Math.abs(dx) + Math.abs(dy);
    followId = null;
    cam.x -= dx / cam.z; cam.y -= dy / cam.z;
  });
  cv().addEventListener('pointerup', (e) => {
    ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch0 = null;
    if (moved < 8) {
      const r = cv().getBoundingClientRect();
      const wx = (e.clientX - r.left - VW / 2) / cam.z + cam.x;
      const wy = (e.clientY - r.top - VH / 2) / cam.z + cam.y;
      for (let i = S.drops.length - 1; i >= 0; i--) {
        const d = S.drops[i];
        if (Math.hypot(d.x - wx, d.y - wy) < 28 / cam.z) {
          const k = S.inv.indexOf(null);
          if (k < 0) toast('Parts bin full');
          else { S.inv[k] = { k: d.k, t: d.t }; S.drops.splice(i, 1); toast('Part collected'); save(); renderSheet(); }
          return;
        }
      }
    }
  });
  cv().addEventListener('wheel', (e) => {
    e.preventDefault();
    cam.z = Math.max(0.15, Math.min(2.5, cam.z * (e.deltaY < 0 ? 1.1 : 0.9)));
  }, { passive: false });
}

async function boot() {
  $('loading').textContent = 'Loading Buffalo map…';
  const res = await fetch('./data/buffalo-map.json');
  MAP = await res.json();
  ADJ = buildAdjacency(MAP);
  EDGE_GRID = buildEdgeGrid(MAP);
  POI_GRID = buildPoiGrid(MAP.pois);
  FOOD_POIS = MAP.pois.filter((p) => p.c === 'food' || p.c === 'cafe' || p.c === 'grocery');
  S = loadSave();
  if (!S.apps?.length) rollApps();
  for (const c of S.cars) {
    if (c.status == null) c.status = 'ok';
    ensureCarPos(c);
    if (c.st && c.st !== 'idle' && isCarEarning(c)) plan(c);
  }
  assign();
  rollQuestBoard();
  const hq = MAP.nodes[MAP.hq];
  cam.x = hq.x; cam.y = hq.y; cam.z = 0.45;
  $('osmAttr').innerHTML = `<a href="${MAP.attribution.url}" target="_blank" rel="noopener">${MAP.attribution.text}</a>`;
  $('loading').hidden = true;
  // #app stays under #title until Play
  $('app').hidden = false;
  resize();
  addEventListener('resize', resize);
  wireUi();
  refreshNav(); renderSheet(); hud();
  applyOfflineOnBoot();
  running = true;
  last = performance.now();
  requestAnimationFrame(loop);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) save();
    else { last = performance.now(); applyOfflineOnBoot(); }
  });
}

boot().catch((e) => {
  console.error(e);
  $('loading').textContent = 'Failed to load map: ' + e.message;
});
