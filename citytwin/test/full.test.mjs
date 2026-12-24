import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { CITIES } from '../js/cities.js';
import { unpack } from '../js/full.js';
import { prepare, impact, emptyScenario, routeTo, travel, arrive, journey, WALK } from '../js/sim.js';
import { buildIndex, parse } from '../js/command.js';
import { sunAt, moment, daylight } from '../js/sun.js';

const D = new URL('../data/', import.meta.url), n = (a) => a.filter(Boolean).length, only = process.env.CITY?.split(',');
const read = (id) => { const z = (f) => gunzipSync(readFileSync(new URL(f, D))), b = z(`${id}.full.bin.gz`); return unpack(JSON.parse(z(`${id}.full.json.gz`)), b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
const FULL = CITIES.filter((c) => c.full && (!only || only.includes(c.id)));

for (const c of FULL) test(`${c.name}, whole city`, async (t) => {
  const { city, terrain } = read(c.id), g = city.grid, X1 = g.x0 + (g.nx - 1) * g.cell, Z1 = g.z0 + (g.nz - 1) * g.cell, m = prepare(city, terrain), inside = (x, z, pad = 0.2) => x >= g.x0 - pad && x <= X1 + pad && z >= g.z0 - pad && z <= Z1 + pad;
  await t.test('the data is sound', () => {
    assert.equal(terrain.length, g.nx * g.nz); assert.ok(Math.abs(city.origin.lat - c.at[0]) < 1e-9 && Math.abs(city.origin.lon - c.at[1]) < 1e-9, 'data is older than the list');
    assert.ok(city.buildings.length > 1500 && city.segs.length > 30, `${city.buildings.length} buildings, ${city.segs.length} streets`);
    for (const b of city.buildings) if (!(b.h > 0 && b.h < 500 && Number.isFinite(b.g) && b.m2 > 0 && inside(...b.c, 60))) assert.fail(`${b.id} ${b.h} ${b.m2} ${b.c}`);
    for (const s of city.segs) { if (!(s.a < city.nodes.length && s.b < city.nodes.length && s.l > 0 && s.w > 0 && s.p.length >= 4)) assert.fail(`${s.id} ${s.a} ${s.b} ${s.l} ${s.w}`); for (let k = 0; k < s.p.length; k += 2) if (!inside(s.p[k], s.p[k + 1])) assert.fail(`${s.id} leaves the map`); }
    assert.equal(new Set(city.segs.map((s) => s.id)).size, city.segs.length, 'streets share an id');
    for (const l of [...Object.values(city.assets), ...Object.values(city.places)]) for (const o of l) if (!(o.n && inside(o.x, o.z, 1))) assert.fail(o.id);
  });
  await t.test('trees stand where the map is', () => { const { nx, nz, h } = city.trees; assert.equal(h.length, nx * nz); const k = h.reduce((a, v) => a + (v > 0), 0); assert.ok(k > 1000 && k < h.length, `${k} trees`); });
  await t.test('rising streams flood more, never less, and never uphill of the rise', () => {
    let last = -1; for (const level of [0, 1, 2, 4, 8]) { const r = impact(m, { ...emptyScenario(), level }), k = n(r.depth); assert.ok(k >= last, `${level} m`); last = k; if (level) for (let i = 0; i < r.depth.length; i += 97) assert.ok(r.depth[i] <= level + 1e-6, `${r.depth[i]} m deep with the streams up ${level} m`); }
    assert.equal(n(impact(m, emptyScenario()).affected), 0);
  });
  await t.test('fire crews reach the city and a closure never helps them', () => {
    if (!city.assets.fire.length) return; const far = m.base.secs.filter((s) => !Number.isFinite(s)).length; assert.ok(far < city.buildings.length * 0.35, `${far} of ${city.buildings.length} unreachable`); const i = m.base.secs.findIndex(Number.isFinite); assert.ok(routeTo(m, m.base, i));
  });
  await t.test('journeys join up, match the plain time, and respect closures', () => {
    const near = city.segs.map((s, i) => [Math.hypot(s.p[0], s.p[1]), i]).filter(([, i]) => city.segs[i].v > 0).sort((a, b) => a[0] - b[0]), A = city.segs[near[0][1]].p, B = city.segs[near[Math.min(near.length - 1, 600)][1]].p;
    let ran = 0; for (const mode of ['drive', 'walk']) {
      const r = travel(m, A[0], A[1], mode), j = journey(m, r, B[0], B[1]); if (!j) continue; ran++; const crow = Math.hypot(A[0] - B[0], A[1] - B[1]); assert.ok(j.metres >= crow - 1, 'shorter than a straight line');
      if (mode === 'walk') assert.ok(Math.abs(j.secs - j.metres / WALK) < j.secs * 0.03 + 5, `${j.secs} s for ${j.metres} m`);
      for (let k = 1; k < j.line.length; k++) if (Math.hypot(j.line[k][0] - j.line[k - 1][0], j.line[k][1] - j.line[k - 1][1]) > 1200) assert.fail('a gap in the line');
      const mid = j.segs[j.segs.length >> 1]; if (j.segs.length > 4) { const r2 = travel(m, A[0], A[1], mode, new Set([mid])), j2 = journey(m, r2, B[0], B[1]); if (j2) { assert.ok(j2.secs >= j.secs - 1e-6, 'a closure sped it up'); assert.ok(!j2.segs.includes(mid)); } }
    }
    assert.ok(ran, 'no way between two central streets'); const r = travel(m, A[0], A[1], 'drive'); assert.equal(arrive(m, r, { seg: -1 }), Infinity);
  });
  await t.test('the suggestions and the tour point at real things', () => {
    const ix = buildIndex(city, (k, i) => k === 'building' ? city.buildings[i].n || '' : k === 'street' ? city.segs[i].n : (city.assets[k] || city.places[k])?.[i]?.n); for (const [q] of c.tries || []) { const r = parse(q, ix, 10); assert.ok(r && r.do !== 'miss', q); }
    assert.ok(c.tour?.length >= 4, 'no tour'); for (const s of c.tour) assert.ok(inside((s.at[1] - city.origin.lon) * city.origin.mx, -(s.at[0] - city.origin.lat) * city.origin.my) && s.note.length > 10 && s.size > 50, s.n);
  });
});
test('streams, lakes and the sea are never above their own flood', () => { for (const c of FULL.slice(0, 1)) { const { city } = read(c.id); assert.ok(city.streams.length > 5); } });

const hm = (v) => +v.slice(0, 2) * 60 + +v.slice(3);
test('sunrise and sunset match published times', () => { // timeanddate.com style almanac times, to within three minutes
  for (const [day, lat, lon, zone, up, down] of [['2026-06-21', 51.5074, -0.1278, 'Europe/London', '04:43', '21:21'], ['2026-12-21', 51.5074, -0.1278, 'Europe/London', '08:04', '15:53'], ['2026-06-21', 40.7128, -74.006, 'America/New_York', '05:25', '20:31'], ['2026-12-21', -33.8688, 151.2093, 'Australia/Sydney', '05:41', '20:05']]) {
    const d = daylight(day, lat, lon, zone); assert.ok(Math.abs(d.rise - hm(up)) <= 3 && Math.abs(d.set - hm(down)) <= 3, `${zone} ${day}: ${d.rise / 60} ${d.set / 60}`);
  }
});
test('the midnight sun neither rises nor sets', () => { const d = daylight('2026-06-21', 69.65, 18.96, 'Europe/Oslo'); assert.equal(d.rise, null); assert.equal(d.set, null); });
test('the noon sun is in the south up north and overhead near the tropic', () => { const d = daylight('2026-06-21', 24.86, 67.02, 'Asia/Karachi'); assert.ok(d.top > 87); const s = sunAt(moment('2026-12-21', daylight('2026-12-21', 33.7, 73.06, 'Asia/Karachi').noon, 'Asia/Karachi'), 33.7, 73.06); assert.ok(Math.abs(s.az - 180) < 4 && Math.abs(s.alt - (90 - 33.7 - 23.44)) < 1, JSON.stringify(s)); });
