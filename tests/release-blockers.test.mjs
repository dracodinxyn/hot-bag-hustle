import * as parts from '../js/parts.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import * as stash from '../js/offline-stash.mjs';
import * as gps from '../js/gps.mjs';
import * as quests from '../js/quests-wallclock.mjs';
import * as sprites from '../js/sprites.mjs';
import * as graph from '../js/graph.mjs';
import * as economy from '../js/economy.mjs';
import * as saves from '../js/save.mjs';
const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');

test('stash scalar and piecewise 0→20→15→20 cannot replay', () => {
  for (const account of [(s,t)=>stash.accountOfflineStash(s,t,1), (s,t)=>stash.accountOfflinePiecewise(s,t,()=>1)]) {
    let s=account(stash.emptyStash(0),20000);
    assert.equal(s.amount,20);
    s=account(s,15000); assert.equal(s.lastAccountedAt,20000);
    s=account(s,20000); assert.equal(s.amount,20);
    s=account(s,21000); assert.equal(s.amount,21);
  }
});
test('Collect at 15 after 20 preserves watermark and allows only future time',()=>{
  let s=stash.accountOfflineStash(stash.emptyStash(0),20000,1);
  const r=stash.collectStash(s,15000); assert.equal(r.collected,20); assert.equal(r.stash.lastAccountedAt,20000);
  assert.equal(stash.accountOfflineStash(r.stash,20000,1).amount,0);
  assert.equal(stash.accountOfflineStash(r.stash,21000,1).amount,1);
});
test('NaN/undefined/Infinity clocks preserve high-water in ALL accounting paths',()=>{
  const s=stash.accountOfflineStash(stash.emptyStash(0),20000,1);
  for(const t of [NaN,undefined,Infinity,-Infinity]) {
    for(const r of [stash.accountOfflineStash(s,t,1),stash.accountOfflinePiecewise(s,t,()=>1),stash.accountStashInterval(s,0,t,1)]) {
      assert.equal(r.lastAccountedAt,20000); assert.equal(r.amount,20);
    }
    const c=stash.collectStash(s,t); assert.equal(c.stash.lastAccountedAt,20000);
    assert.equal(stash.accountOfflineStash(c.stash,20000,1).amount,0);
  }
});
test('intervals cannot reopen a paid prefix or rewind through reversed intervals',()=>{
  const s=stash.accountOfflineStash(stash.emptyStash(0),20000,1);
  for(const [a,b] of [[0,20000],[0,15000],[25000,15000]]) {
    const r=stash.accountStashInterval(s,a,b,1); assert.equal(r.amount,20);assert.equal(r.lastAccountedAt,20000);
  }
  assert.equal(stash.accountStashInterval(s,0,25000,1).amount,25);
});
test('nonfinite rates, amounts and overflow cannot poison serialized stash',()=>{
  for(const rate of [Infinity,-Infinity,NaN,-1,Number.MAX_VALUE]) {
    const s=stash.accountOfflineStash(stash.emptyStash(0),20000,rate);
    assert.equal(s.amount,0); assert.ok(Number.isFinite(s.lastAccountedAt));
  }
  for(const amount of [Infinity,-Infinity,NaN]) {
    assert.equal(stash.collectStash({...stash.emptyStash(20000),amount},20000).collected,0);
    const s=stash.accountOfflinePiecewise({...stash.emptyStash(0),amount},20000,()=>1);
    assert.equal(s.amount,20);
  }
});
test('healthy t=0, eight-hour cap, full overflow discard, and Collect remain exact',()=>{
  let s=stash.accountOfflineStash(stash.emptyStash(0),365*86400000,2);
  assert.equal(s.amount,57600);assert.equal(s.accruedMs,stash.STASH_CAP_MS);
  s=stash.accountOfflineStash(s,366*86400000,2); assert.equal(s.amount,57600);
  const c=stash.collectStash(s,366*86400000);
  assert.equal(stash.accountOfflineStash(c.stash,366*86400000+1000,2).amount,2);
});

function swFixture(status=200, type='basic') {
  const handlers={}, puts=[],deletes=[],adds=[], waits=[];
  let fail=false, releaseWrite=null;
  const response={ok:status>=200&&status<300,status,type,clone(){return this;}};
  const context={URL, console, self:{location:{origin:'https://game.test'},addEventListener:(k,f)=>handlers[k]=f,skipWaiting:async()=>{},clients:{claim:async()=>{}}},
    caches:{open:async()=>({addAll:async a=>adds.push(...a),put:async(req,r)=>{puts.push([req,r]);if(releaseWrite) await releaseWrite;}}),keys:async()=>['old-cache','hbh-v3-buffalo','hbh-v3-buffalo-r2','hbh-v3-buffalo-r3'],delete:async k=>deletes.push(k),match:async()=>({cached:true})},
    fetch:async()=>{if(fail)throw Error('offline');return response;}};
  vm.runInNewContext(fs.readFileSync(root+'/sw.js','utf8'), context);
  return {handlers,puts,deletes,adds,waits,setOffline:()=>fail=true,setWrite:p=>releaseWrite=p, event(method='GET',url='https://game.test/index.html'){
    const e={request:{method,url},waitUntil:p=>waits.push(p),respondWith:p=>e.response=p}; return e;
  }};
}
test('SW actual VM install precaches every module; activation removes both old versions',async()=>{
  const h=swFixture(); h.handlers.install({waitUntil:p=>h.waits.push(p)}); await Promise.all(h.waits);
  for(const file of fs.readdirSync(root+'/js').filter(f=>f.endsWith('.mjs'))) assert.ok(h.adds.includes('./js/'+file),file);
  assert.ok(h.adds.includes('./data/buffalo-map.json'));
  h.handlers.activate({waitUntil:p=>h.waits.push(p)}); await Promise.all(h.waits);
  assert.ok(h.deletes.includes('old-cache'));assert.ok(h.deletes.includes('hbh-v3-buffalo'));assert.ok(h.deletes.includes('hbh-v3-buffalo-r2'));assert.ok(!h.deletes.includes('hbh-v3-buffalo-r3'));
});
test('SW successful GET registers lifetime synchronously and awaits pending cache write',async()=>{
  const h=swFixture();let release;h.setWrite(new Promise(r=>release=r));const e=h.event(); h.handlers.fetch(e);
  assert.equal(h.waits.length,1,'waitUntil must register before handler returns');
  let settled=false;h.waits[0].then(()=>settled=true);
  await new Promise(r=>setImmediate(r));assert.equal(h.puts.length,1);assert.equal(settled,false);
  release();await e.response;await Promise.all(h.waits);assert.equal(settled,true);
});
test('SW never poisons cache with 404/500/opaque/partial and excludes POST/cross-origin',async()=>{
  for(const [status,type] of [[404,'basic'],[500,'basic'],[200,'opaque'],[206,'basic']]) {
    const h=swFixture(status,type),e=h.event();h.handlers.fetch(e);await e.response;await Promise.all(h.waits);assert.equal(h.puts.length,0);
  }
  for(const [method,url] of [['POST','https://game.test/'],['GET','https://other.test/'],['GET','file:///x']]) {
    const h=swFixture(),e=h.event(method,url);h.handlers.fetch(e);assert.equal(e.response,undefined);assert.equal(h.puts.length,0);
  }
});
test('SW offline GET falls back to cache',async()=>{const h=swFixture();h.setOffline();const e=h.event();h.handlers.fetch(e);assert.equal((await e.response).cached,true);await Promise.all(h.waits);});

const map=JSON.parse(fs.readFileSync(root+'/data/buffalo-map.json'));
test('actual Buffalo GPS fits entire bounds at expanded/collapsed geometry without stretch',()=>{
  for(const [w,h,p,top,bottom] of [[380,780,24,54,42],[108,108,6,0,0],[900,500,24,54,42]]) {
    const f=gps.fitCity(map.bounds,w,h,p,top,bottom),b=map.bounds;
    for(const [x,y]of [[b.minX,b.minY],[b.maxX,b.maxY]]) {
      const X=x*f.scale+f.ox,Y=y*f.scale+f.oy;
      assert.ok(X>=p-1e-6&&X<=w-p+1e-6);assert.ok(Y>=p+top-1e-6&&Y<=h-p-bottom+1e-6);
    }
    assert.equal((b.maxX-b.minX)*f.scale/((b.maxY-b.minY)*f.scale),(b.maxX-b.minX)/(b.maxY-b.minY));
  }
});
test('expanded GPS backing dimensions track actual rect; DPR capped at two',()=>{
  const c={width:300,height:150,getBoundingClientRect:()=>({width:380,height:780})};
  const r=gps.sizeGpsCanvas(c,3);assert.equal(c.width,760);assert.equal(c.height,1560);assert.equal(r.dpr,2);
});
test('GPS draws all actual road edges continuously; clear has NO yellow/red segments',()=>{
  const paths=[];let current,style;
  const g={set strokeStyle(v){style=v},beginPath(){current={style,lines:0};},moveTo(){},lineTo(){current.lines++},stroke(){paths.push(current)}};
  gps.drawCityRoads(g,map,gps.fitCity(map.bounds,380,780),()=>0,true);
  assert.equal(paths[0].lines+paths[1].lines,map.edges.length);
  assert.ok(paths[0].lines>0&&paths[1].lines>0);assert.equal(paths[2].lines,0);assert.equal(paths[3].lines,0);
  paths.length=0;gps.drawCityRoads(g,map,gps.fitCity(map.bounds,380,780),i=>i%2+1,true);
  assert.ok(paths[2].lines>0&&paths[3].lines>0);assert.equal(paths[2].style,'#ffd23f');assert.equal(paths[3].style,'#ff435c');
});

// Execute actual game function bodies in a Node VM with lightweight DOM doubles.
// This is source unit testing, NOT browser automation; no real localStorage is accessed.
function gameFixture() {
  const elements=new Map();
  const el=id=>{if(!elements.has(id))elements.set(id,{innerHTML:'',textContent:'',style:{},classList:{add(){},remove(){},toggle(){}},addEventListener(){},getBoundingClientRect:()=>({width:400,height:780}),setPointerCapture(){}});return elements.get(id)};
  const c={...economy,...saves,...quests,...sprites,...graph,...parts,document:{getElementById:el,addEventListener(){}},console,Math,Date,confirm:()=>true,setTimeout:()=>0,clearTimeout(){},localStorage:{setItem(){}},devicePixelRatio:1};
  vm.createContext(c);
  let src=fs.readFileSync(root+'/js/game.mjs','utf8').replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];\n/g,'');
  src=src.slice(0,src.indexOf('boot().catch'));
  vm.runInContext(src,c);
  const S=saves.freshSave(0); S.cash=10000;
  S.drivers=[{id:10,name:'Nia',face:'👩',cut:20,fee:240,spd:1,rel:0.8,cust:4,risk:0.2,morale:80,inc:0}];
  S.cars=[{id:1,m:0,drv:10,status:'ok',stage:0,p:{eng:5,tir:5,bod:5,seat:5},st:'quest',wp:[],node:map.hq,x:map.nodes[map.hq].x,y:map.nodes[map.hq].y}];
  S.quests=quests.assignWallclockQuest(quests.emptyQuestState(),{questId:'qa',driverId:10,carId:1,now:1000,durationMs:900000,rewardPart:{k:'tir',t:0}}).state;
  c.fixture=S;c.map=map;
  vm.runInContext('S=fixture; MAP=map; rollQuestBoard(); wireUi();',c);
  return {c,S,el,run:src=>vm.runInContext(src,c),click:data=>el('sbody').onclick({target:{closest:()=>({dataset:data})}})};
}
test('actual game UI disables reserved Fire, hides reserved quest pair, disables Assign',()=>{
  const h=gameFixture();h.run("tab='drivers';renderSheet();");assert.match(h.el('sbody').innerHTML,/data-f="10" disabled/);assert.match(h.el('sbody').innerHTML,/Fire unlocks at completion/);
  h.run("tab='quests';renderSheet();");assert.doesNotMatch(h.el('sbody').innerHTML,/<option value="1:10"/);assert.match(h.el('sbody').innerHTML,/data-startq="0" disabled/);
});
test('actual game handler rejects forged Fire, stage, recover/salvage, auto swap and duplicate ASSIGN',()=>{
  const h=gameFixture(),before=JSON.stringify(h.S.quests);
  h.click({f:'10'});assert.equal(h.S.drivers.length,1);assert.equal(h.S.cash,10000);
  h.click({stage:'1'});assert.equal(h.S.cars[0].stage,0);
  h.run('assign()');assert.equal(h.S.cars[0].drv,10);
  h.run('startQuest(questBoard[0],1,10)');assert.equal(JSON.stringify(h.S.quests),before);
  h.S.cars[0].status='impounded';h.run('recoverImpound(1)');assert.equal(h.S.cars[0].status,'impounded');
  h.S.cars[0].status='totaled';h.run('salvageTotaled(1)');assert.equal(h.S.cars.length,1);assert.equal(h.S.cash,10000);
  assert.equal(JSON.stringify(h.S.quests),before,'no restart / no reward during blocked mutations');
});
test('actual quest completion releases and resumes movement planning without claiming or sliding deadline',()=>{
  const h=gameFixture(),end=h.S.quests.quests.qa.endsAt;
  // Stub only path planner to observe the outer release wiring without allocating A* fixtures.
  h.run('globalThis.planned=[];plan=(c)=>{planned.push(c.id);c.st="toPick";}');
  h.run(`updateQuests(${end-1})`);assert.equal(h.S.cars[0].st,'quest');assert.equal(h.S.quests.quests.qa.endsAt,end);
  h.run(`updateQuests(${end})`);assert.equal(h.S.cars[0].st,'toPick');assert.equal(h.c.planned.length,1);assert.equal(h.S.quests.quests.qa.status,'completed');assert.equal(h.S.quests.quests.qa.endsAt,end);
});
test('title How-to modal stacks above title and retains clickable close handler',()=>{
  const html=fs.readFileSync(root+'/index.html','utf8');
  const z=selector=>Number(html.match(new RegExp(selector+'\\{[^}]*z-index:(\\d+)'))?.[1]);
  assert.ok(z('\\.modal')>z('#title'));
  assert.match(html,/m\.querySelector\('button'\)\.onclick = \(\) => m\.remove\(\)/);
  assert.match(html,/City traffic · simulated/);assert.match(html,/━ Clear/);assert.match(html,/━ Slow/);assert.match(html,/━ Jam/);
});

test('actual moveCar advances a free car along a real Buffalo road edge',()=>{
  const h=gameFixture();
  const adj=graph.buildAdjacency(map);const from=map.hq;
  const step=adj[from].find(n=>n.e.l>10);assert.ok(step);
  h.c.adj=adj;h.c.target=step.to;
  h.run('ADJ=adj;S.quests=emptyQuestState();S.cars[0].st="toPick";routeTo(S.cars[0],target)');
  const car=h.S.cars[0],a={x:car.x,y:car.y},b=map.nodes[step.to];
  h.run('moveCar(S.cars[0],0.1)');
  assert.ok(Math.hypot(car.x-a.x,car.y-a.y)>0,'free car moves');
  const cross=(car.x-a.x)*(b.y-a.y)-(car.y-a.y)*(b.x-a.x);
  assert.ok(Math.abs(cross)<1e-5,'movement stays on edge segment');
  assert.ok(Math.hypot(car.x-a.x,car.y-a.y)<Math.hypot(b.x-a.x,b.y-a.y));
});

test('actual title inline script opens and closes help before Play, preserving title',()=>{
  const html=fs.readFileSync(root+'/index.html','utf8');
  const nodes=Object.fromEntries(['title','app','play','how','loading'].map(id=>[id,{hidden:false,style:{}}]));
  let modal=null,removed=false;
  const document={getElementById:id=>nodes[id],createElement(){
    const button={};return {className:'',innerHTML:'',querySelector:()=>button,remove(){removed=true;},button};
  },body:{appendChild:m=>modal=m}};
  const script=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/import '\.\/js\/game\.mjs';/,'');
  vm.runInNewContext(script,{document,navigator:{}});
  nodes.how.onclick();assert.ok(modal);assert.equal(modal.className,'modal');assert.equal(nodes.title.hidden,false);assert.notEqual(nodes.title.style.display,'none');
  modal.button.onclick();assert.equal(removed,true);assert.equal(nodes.title.hidden,false);
});
