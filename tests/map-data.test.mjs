import assert from 'assert';
import fs from 'fs';
const map = JSON.parse(fs.readFileSync(new URL('../data/buffalo-map.json', import.meta.url)));
assert.equal(map.v, 1);
assert.ok(map.nodes.length > 1000, 'real street nodes');
assert.ok(map.edges.length > 1000, 'real street edges');
assert.ok(map.pois.length >= 100, 'few hundred POIs');
assert.ok(map.stats.foodish > 50, 'food pickups exist');
assert.ok(map.attribution?.url?.includes('openstreetmap.org'));
assert.equal(map.threeBlocksM, 240);
assert.ok(map.hq >= 0 && map.hq < map.nodes.length);
assert.ok(!map.pois.some(p => p.name || p.n), 'no business names on POIs');
// connectivity smoke: hq has degree
const deg = new Array(map.nodes.length).fill(0);
for (const e of map.edges) { deg[e.a]++; deg[e.b]++; }
assert.ok(deg[map.hq] > 0, 'hq on connected road');
console.log('PASS map-data.test.mjs', map.stats);
