import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepare, flood, impact, respond, routeTo, emptyScenario } from '../js/sim.js';
const D = new URL('../data/', import.meta.url), T = new URL('./fixtures/', import.meta.url), city = JSON.parse(readFileSync(new URL('lower-manhattan.json', T))), tb = readFileSync(new URL('terrain.bin', T));
const sandy = JSON.parse(readFileSync(new URL('sandy.json', D)));
const m = prepare(city, new Int16Array(tb.buffer, tb.byteOffset, tb.length / 2)), n = (a) => a.filter(Boolean).length;
const sc = (o) => Object.assign(emptyScenario(), o);

test('a quiet city has no impact', () => { const r = impact(m, sc({})); assert.equal(n(r.affected), 0); assert.equal(r.blocked.size, 0); });
test('ordinary high tide leaves nearly every building dry', () => { const r = impact(m, sc({ level: 0.9 })); assert.ok(n(r.depth) <= city.buildings.length * 0.01, `${n(r.depth)} wet`); });
test('more water never means less flooding', () => { let last = -1; for (const l of [0, 1, 2, 3, 3.44, 4, 5]) { const k = n(impact(m, sc({ level: l })).depth); assert.ok(k >= last, `${l} m`); last = k; } });
test('Sandy peak floods the low streets but not the high ground', () => {
  const r = impact(m, sc({ level: sandy.peak.v })), k = n(r.depth); console.log({ wetBuildings: k, blockedStreets: r.blocked.size, subway: n(r.subwayWet), cutOff: n(r.cutOff), noPower: n(r.noPower), substations: r.subDepth });
  assert.ok(k > 60 && k < 450); const wool = city.buildings.findIndex((b) => /Woolworth/.test(b.n || '')); if (wool >= 0) assert.equal(r.depth[wool], 0);
});
test('water only goes where it can flow', () => { const w = flood(m, 2); for (let c = 0; c < w.length; c++) if (w[c]) assert.ok(m.terrain[c] < 200); });
test('depth is water level minus surveyed ground', () => { const r = impact(m, sc({ level: 3 })); r.depth.forEach((d, i) => { if (d) assert.ok(Math.abs(d - (3 - city.buildings[i].g)) < 1e-9); }); });
test('closing a street never speeds up a response', () => { for (const i of [5, 60, 200, 400]) { const r = respond(m, new Set([i])); r.secs.forEach((t, k) => assert.ok(t >= m.base.secs[k] - 1e-6)); } });
test('nearly every building can be reached on a normal day', () => { const k = m.base.secs.filter((t) => !Number.isFinite(t)).length; console.log({ unreachable: k, medianSecs: [...m.base.secs].sort((a, b) => a - b)[320] }); assert.ok(k < city.buildings.length * 0.03); });
test('a route is connected and avoids closed streets', () => {
  const bi = 100, first = routeTo(m, m.base, bi); const block = first.segs[Math.floor(first.segs.length / 2)], r = respond(m, new Set([block])), alt = routeTo(m, r, bi);
  if (alt) { assert.ok(!alt.segs.includes(block)); for (let k = 1; k < alt.segs.length; k++) { const a = city.segs[alt.segs[k - 1]], b = city.segs[alt.segs[k]]; assert.ok([a.a, a.b].some((q) => q === b.a || q === b.b)); } }
});
test('a burst main cuts its own block, a stuck valve cuts more', () => { const i = m.at.b[100].seg, a = impact(m, sc({ burst: new Set([i]) })), b = impact(m, sc({ burst: new Set([i]), stuck: true })); assert.ok(a.noWater[100]); assert.ok(n(b.noWater) >= n(a.noWater)); assert.ok(b.dry.size > a.dry.size); });
test('the subway traction substation does not black out buildings', () => { const i = city.assets.substation.findIndex((s) => /IRT/.test(s.n)); assert.ok(i >= 0); assert.equal(n(impact(m, sc({ down: new Set([i]) })).noPower), 0); });
test('a fire finds hydrants, a route and a cordon', () => { const f = impact(m, sc({ fire: 100 })).fire; assert.ok(f.hydrants.length && f.route && f.cordon.length); });
test('impact is fast enough to scrub', () => { const t = performance.now(); for (let i = 0; i < 20; i++) impact(m, sc({ level: 1 + i * 0.15 })); const ms = (performance.now() - t) / 20; console.log({ msPerStep: ms.toFixed(1) }); assert.ok(ms < 60); });
test('fast flood matches a plain flood fill from the harbour', () => {
  for (const level of [0.9, 2, 3.438]) {
    const w = new Uint8Array(m.terrain.length), q = [...m.sea]; q.forEach((c) => { w[c] = 1; });
    while (q.length) { const c = q.pop(), i = c % m.nx; for (const d of [i ? c - 1 : -1, i < m.nx - 1 ? c + 1 : -1, c - m.nx, c + m.nx]) if (d >= 0 && d < w.length && !w[d] && m.terrain[d] < level * 100) { w[d] = 1; q.push(d); } }
    assert.deepEqual(flood(m, level), w);
  }
});
test('wetAt is the exact tipping point', () => { for (const i of [3, 50, 222, 500]) { const l = m.wetAt[i]; assert.equal(impact(m, sc({ level: l - 0.02 })).depth[i], 0); assert.ok(impact(m, sc({ level: l + 0.02 })).depth[i] > 0); } });

test('closing a block does not strand the buildings on it', () => {
  let stranded = 0; const with_ = new Set(m.at.b.map((b) => b.seg));
  for (const i of with_) { const r = impact(m, { ...emptyScenario(), closed: new Set([i]) }); m.at.b.forEach((b, k) => { if (b.seg === i && r.cutOff[k]) stranded++; if (b.seg === i && Number.isFinite(m.base.secs[k]) && !r.cutOff[k]) assert.ok(r.secs[k] >= m.base.secs[k] - 1e-6); }); }
  assert.ok(stranded < 10, `${stranded} stranded`);
});

test('closing all of Broadway slows crews but strands nobody', () => {
  const closed = new Set(city.segs.map((s, i) => s.n === 'Broadway' ? i : -1).filter((i) => i >= 0)), r = impact(m, { ...emptyScenario(), closed }); assert.equal(n(r.cutOff), 0); assert.ok(r.slower.some((s) => s > 1)); for (let i = 0; i < city.buildings.length; i++) if (Number.isFinite(r.secs[i])) assert.ok(routeTo(m, respond(m, closed, new Set(), closed), i));
});
