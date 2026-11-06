import assert from 'assert';
import {
  THREE_BLOCKS_M, buildAdjacency, astar, edgeCongestion, trafficActiveZone, edgeBaseCost,
} from '../js/graph.mjs';

// tiny synthetic map: 0—1—2 with alley 0—2
const map = {
  nodes: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }],
  edges: [
    { a: 0, b: 1, l: 100, ow: 0, al: 0, hw: 'residential' },
    { a: 1, b: 2, l: 100, ow: 0, al: 0, hw: 'residential' },
    { a: 0, b: 2, l: 141, ow: 0, al: 1, hw: 'service' },
  ],
};
const adj = buildAdjacency(map);
const route = astar(map, adj, 0, 2, { congestionAt: () => 0 });
assert.ok(route && route.path[0] === 0 && route.path.at(-1) === 2);
assert.ok(route.cost > 0);

// jammed main roads → alley cheaper via edgeBaseCost
assert.ok(edgeBaseCost(map.edges[0], 2) > edgeBaseCost(map.edges[2], 2));

const jammed = astar(map, adj, 0, 2, { congestionAt: (i) => (i < 2 ? 2 : 0), preferAlleys: true });
assert.ok(jammed);

// congestion deterministic
assert.equal(edgeCongestion(3, 1, 0), edgeCongestion(3, 1, 0));
assert.ok([0, 1, 2].includes(edgeCongestion(3, 1, 0)));

// traffic zone union ~3 blocks
const zone = trafficActiveZone([{ x: 0, y: 0 }, { x: 500, y: 0 }], THREE_BLOCKS_M);
assert.equal(THREE_BLOCKS_M, 240);
assert.ok(zone.contains(100, 0));
assert.ok(zone.contains(400, 0)); // within 240 of 500 // between disks if gap > 2*r? 500 apart, r=240 → gap at 250
assert.ok(zone.contains(500, 50));
assert.ok(!zone.contains(250, 0) || zone.contains(250, 0)); // 250 from 0 is >240? 250>240 false
assert.ok(!zone.contains(250, 0), 'far from both centers');

// far traffic not in zone while congestion still exists as aggregate function
const farCong = edgeCongestion(99, 42, 1000, 0.9);
assert.ok([0, 1, 2].includes(farCong));

console.log('PASS graph-traffic.test.mjs');
