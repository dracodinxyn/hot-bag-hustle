import * as parts from '../js/parts.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import path from 'node:path';
import * as stash from '../js/offline-stash.mjs';
import * as saves from '../js/save.mjs';
import * as economy from '../js/economy.mjs';
import * as quests from '../js/quests-wallclock.mjs';
import * as police from '../js/police-quest.mjs';
import * as sprites from '../js/sprites.mjs';
import * as graph from '../js/graph.mjs';
import * as gps from '../js/gps.mjs';
import * as offline from '../js/offline-piecewise.mjs';
const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const code=fs.readFileSync(root+'/js/game.mjs','utf8');
const sw=fs.readFileSync(root+'/sw.js','utf8');
const current=sw.match(/const C = '([^']+)'/)[1];
const acc=(s,t)=>stash.accountOfflineStash(s,t,1);
const earned=()=>acc(stash.emptyStash(0),20000);

function fixture(reserve=true){
 const nodes=new Map();const el=id=>{if(!nodes.has(id))nodes.set(id,{innerHTML:'',style:{},classList:{add(){},remove(){},toggle(){}},addEventListener(){},setPointerCapture(){}});return nodes.get(id);};
 const map=JSON.parse(fs.readFileSync(root+'/data/buffalo-map.json','utf8'));
 const writes=[];const ctx={...saves,...economy,...quests,...police,...sprites,...graph,...gps,...offline,...stash,...parts,console,Date,Math,confirm:()=>true,setTimeout:()=>0,clearTimeout(){},devicePixelRatio:1,document:{getElementById:el,addEventListener(){}},localStorage:{setItem:(k,v)=>writes.push(v)}};
 vm.createContext(ctx);ctx.SAVE_KEY=saves.SAVE_KEY;ctx.writeSave=vm.runInContext('('+saves.writeSave.toString()+')',ctx);let src=code.replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];\n/g,'');src=src.slice(0,src.indexOf('boot().catch'));vm.runInContext(src,ctx);
 const S=saves.freshSave(0);S.cash=10000;S.drivers=[{id:10,name:'Unit',fee:200,cut:20,spd:1,rel:.8,cust:4,risk:.2,morale:80,inc:0}];
 S.cars=[{id:1,m:0,drv:10,status:'ok',stage:0,p:{eng:5,tir:5,bod:5,seat:5},st:reserve?'quest':'idle',wp:[],node:map.hq,x:map.nodes[map.hq].x,y:map.nodes[map.hq].y}];
 if(reserve)S.quests=quests.assignWallclockQuest(S.quests,{questId:'unit',driverId:10,carId:1,now:0,durationMs:1000,rewardPart:{k:'eng',t:0}}).state;
 ctx.fixture=S;ctx.map=map;vm.runInContext('S=fixture;MAP=map;rollQuestBoard();wireUi()',ctx);
 return {S,ctx,writes,el,run:s=>vm.runInContext(s,ctx),click:D=>el('sbody').onclick({target:{closest:()=>({dataset:D})}})};
}
function prepare(inv, reserve=false) {
 const h=fixture(reserve);h.S.inv=Array(20).fill(null);inv.forEach((p,i)=>h.S.inv[i]=p);
 h.S.cars[0].p={eng:0,tir:0,bod:0,seat:0};h.run('tab="parts";renderSheet()');return h;
}
function pick(h,i){h.click({i:String(i)});return h.run('selectedPart?.token');}
function install(h,id=1,token=h.run('selectedPart?.token')){h.click({install:String(id),parttoken:String(token)});}

test('actual mobile tap selects with accessible feedback, then matching tap merges and saves ONCE',()=>{
 const h=prepare([{k:'eng',t:0},{k:'eng',t:0}]);pick(h,0);
 assert.equal(h.writes.length,0);assert.match(h.el('sbody').innerHTML,/aria-pressed="true"/);
 assert.match(h.el('sbody').innerHTML,/data-install="1"/);
 h.click({i:'1'});assert.equal(h.S.inv[0],null);assert.equal(h.S.inv[1].k,'eng');assert.equal(h.S.inv[1].t,1);
 assert.equal(h.S.best,1);assert.equal(h.writes.length,1);assert.equal(h.run('selectedPart'),null);
 const persisted=JSON.parse(h.writes[0]);assert.equal(persisted.inv[0],null);assert.equal(persisted.inv[1].t,1);assert.equal(persisted.best,1);
});
test('wrong type/tier and maximum-tier merge attempts never consume inventory or save',()=>{
 for(const pair of [[{k:'eng',t:0},{k:'tir',t:0}],[{k:'eng',t:0},{k:'eng',t:1}],[{k:'eng',t:4},{k:'eng',t:4}]]) {
  const h=prepare(pair),before=JSON.stringify(h.S.inv);pick(h,0);h.click({i:'1'});
  assert.equal(JSON.stringify(h.S.inv),before);assert.equal(h.writes.length,0);
 }
});
test('repeat tap on same cell deselects, never merges or saves; repeated merge target cannot repeat-spend',()=>{
 const h=prepare([{k:'bod',t:0},{k:'bod',t:0}]);pick(h,0);pick(h,0);assert.equal(h.run('selectedPart'),null);assert.equal(h.writes.length,0);
 pick(h,0);pick(h,1);assert.equal(h.writes.length,1);pick(h,1);pick(h,1);
 assert.equal(h.writes.length,1);assert.equal(h.S.inv[1].t,1);
});
test('actual install consumes only selected part, updates real engine stat and one atomic save',()=>{
 const h=prepare([{k:'eng',t:1},{k:'seat',t:0}]);const old=JSON.stringify(h.S.inv[1]);const token=pick(h,0);install(h,1,token);
 assert.equal(h.S.inv[0],null);assert.equal(h.S.cars[0].p.eng,2);assert.equal(JSON.stringify(h.S.inv[1]),old);assert.equal(h.writes.length,1);
 const persisted=JSON.parse(h.writes[0]);assert.equal(persisted.cars[0].p.eng,2);assert.equal(persisted.inv[0],null);
 install(h,1,token);assert.equal(h.writes.length,1,'stale Install click cannot consume another part');
 // moveCar reads p.eng directly in the live movement formula; verify speed effect on real road.
 const car=h.S.cars[0],adj=graph.buildAdjacency(h.ctx.map),to=adj[car.node].find(e=>e.e.l>20).to;
 h.ctx.adj=adj;h.ctx.to=to;h.run('ADJ=adj;S.cars[0].st="toPick";routeTo(S.cars[0],to)');
 const start={x:car.x,y:car.y};h.run('moveCar(S.cars[0],0.1)');const upgraded=Math.hypot(car.x-start.x,car.y-start.y);
 car.x=start.x;car.y=start.y;car.p.eng=0;h.run('moveCar(S.cars[0],0.1)');const stock=Math.hypot(car.x-start.x,car.y-start.y);
 assert.ok(Math.abs(upgraded/stock-1.2)<1e-7,'installed engine adds actual speed');
});
test('seat installation increases actual economy trip gross/net',()=>{
 const h=prepare([{k:'seat',t:2}]),car=h.S.cars[0],driver=h.S.drivers[0];
 const old=economy.tripNet(car,driver,1,0,1);pick(h,0);install(h);
 assert.equal(car.p.seat,3);assert.ok(economy.tripNet(car,driver,1,0,1)>old);assert.equal(h.writes.length,1);
});
test('wrong install type, equal/lower upgrade, quest-car and quest-driver reservation are rejected',()=>{
 for(const mode of ['wrong','equal','lower','car-reserved','driver-reserved','impounded','totaled','disabled']) {
  const h=prepare([{k:'eng',t:0}],mode==='car-reserved'||mode==='driver-reserved');
  if(mode==='equal')h.S.cars[0].p.eng=1;
  if(mode==='lower')h.S.cars[0].p.eng=4;
  if(mode==='impounded'||mode==='totaled')h.S.cars[0].status=mode;
  if(mode==='disabled')h.S.cars[0].disabled=true;
  if(mode==='driver-reserved'){h.S.cars[0].id=2;} // incoming car free, linked driver still reserved
  const tok=pick(h,0),before=JSON.stringify(h.S);
  if(mode==='wrong'){
   const result=h.run('installSelectedPart(S,selectedPart,S.cars[0].id,selectedPart.token,"tir")');assert.equal(result.ok,false);
  } else {
   assert.doesNotMatch(h.el('sbody').innerHTML,/data-install="[12]"/);
   install(h,h.S.cars[0].id,tok);
  }
  assert.equal(JSON.stringify(h.S),before,mode);assert.equal(h.writes.length,0,mode);
 }
});
test('full upgrades unlock real Stage 2 control and stage transaction; repeat tap cannot re-advance',()=>{
 const h=prepare([{k:'eng',t:4}]);h.S.cars[0].p={eng:4,tir:5,bod:5,seat:5};pick(h,0);install(h);
 assert.equal(h.S.cars[0].p.eng,5);assert.match(h.el('sbody').innerHTML,/data-stage="1"/);assert.equal(h.writes.length,1);
 h.run('plan=()=>{}');h.click({stage:'1'});assert.equal(h.S.cars[0].stage,1);assert.equal(h.writes.length,2);
 assert.equal(JSON.parse(h.writes[1]).cars[0].stage,1);h.click({stage:'1'});assert.equal(h.writes.length,2);
});
test('inventory change, same-value object replacement, wrong token invalidate stale selections',()=>{
 for(const mode of ['unrelated-slot','same-slot','bad-token','mutated-tier']) {
  const h=prepare([{k:'eng',t:0},{k:'tir',t:0}]);const token=pick(h,0);
  if(mode==='unrelated-slot')h.S.inv[2]={k:'seat',t:0};
  if(mode==='same-slot')h.S.inv[0]={k:'eng',t:0};
  if(mode==='mutated-tier')h.S.inv[0].t=1;
  const before=JSON.stringify(h.S);install(h,1,mode==='bad-token'?token+1:token);
  assert.equal(JSON.stringify(h.S),before);assert.equal(h.writes.length,0);assert.equal(h.run('selectedPart'),null);
 }
});
test('full bin merge frees one slot; ready quest reward remains claimable and inserts once later',()=>{
 const h=prepare([],true);h.S.inv=Array.from({length:20},()=>({k:'eng',t:0}));
 h.run('claimQuest("unit")');assert.equal(h.S.quests.quests.unit.status,'completed');assert.equal(h.writes.length,0);
 pick(h,0);pick(h,1);assert.equal(h.S.inv.filter(x=>x===null).length,1);assert.equal(h.writes.length,1);
 assert.equal(JSON.parse(h.writes[0]).quests.quests.unit.status,'completed');
 h.run('claimQuest("unit")');assert.equal(h.S.quests.quests.unit.status,'claimed');assert.equal(h.writes.length,2);
 assert.equal(h.S.inv.filter(x=>x===null).length,0);h.run('claimQuest("unit")');assert.equal(h.writes.length,2);
});
test('no-match full bin can safely discard only after confirmation; ready reward later claims once',()=>{
 const h=prepare([],true);h.S.inv=['eng','tir','bod','seat'].flatMap(k=>Array.from({length:5},(_,t)=>({k,t})));
 h.run('claimQuest("unit")');assert.equal(h.writes.length,0);const tok=pick(h,0);
 h.ctx.confirm=()=>false;h.click({discard:String(tok)});assert.equal(h.S.inv.filter(x=>x===null).length,0);assert.equal(h.writes.length,0);
 h.ctx.confirm=()=>true;h.click({discard:String(tok)});assert.equal(h.S.inv[0],null);assert.equal(h.writes.length,1);
 h.click({discard:String(tok)});assert.equal(h.writes.length,1,'repeat discard cannot consume anything else');
 h.run('claimQuest("unit")');assert.equal(h.writes.length,2);assert.equal(h.S.quests.quests.unit.status,'claimed');
 const persisted=JSON.parse(h.writes[1]);assert.equal(persisted.inv[0].k,'eng');assert.equal(persisted.quests.quests.unit.status,'claimed');
});
test('confirm-time mutation cancels discard; old selection cannot target a new slot occupant',()=>{
 const h=prepare([{k:'eng',t:0}]),tok=pick(h,0);h.ctx.confirm=()=>{h.S.inv[0]={k:'seat',t:4};return true;};
 h.click({discard:String(tok)});assert.equal(h.S.inv[0].k,'seat');assert.equal(h.S.inv[0].t,4);assert.equal(h.writes.length,0);
});
test('part merge is not car merge; all car ids/stats preserved; no paid locks consulted',()=>{
 const h=prepare([{k:'tir',t:1},{k:'tir',t:1}]);const cars=JSON.stringify(h.S.cars);h.S.blueprints={owned:{},storeEnabled:false};pick(h,0);pick(h,1);
 assert.equal(JSON.stringify(h.S.cars),cars);assert.equal(h.S.inv[1].t,2);assert.equal(h.writes.length,1);
});
