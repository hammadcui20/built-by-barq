import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { assemble, boxOf, heightsOf, isSurvey, metresOf, nameOf, png, query, speedOf, tilesOf } from '../js/build.js';

test('heights and speeds are read in the units people write them in', () => {
  assert.equal(metresOf('12'), 12); assert.equal(metresOf('12.5 m'), 12.5); assert.equal(metresOf('12,5'), 12.5); assert.ok(Math.abs(metresOf('40 ft') - 12.192) < 1e-9); assert.ok(Math.abs(metresOf(`40'6"`) - 12.3444) < 1e-9); assert.equal(metresOf('tall'), null); assert.equal(metresOf(undefined), null);
  assert.equal(speedOf('50'), 50); assert.ok(Math.abs(speedOf('30 mph') - 48.27) < 1e-9); assert.equal(speedOf('RU:urban'), null);
});
test('a readable name is chosen, and the local one is the fallback', () => { assert.equal(nameOf({ name: '東京駅', 'name:en': 'Tokyo Station' }), 'Tokyo Station'); assert.equal(nameOf({ name: 'Praça Mauá' }), 'Praça Mauá'); assert.equal(nameOf({ name: 'ميدان التحرير' }), 'ميدان التحرير'); assert.equal(nameOf({}), null); });
test('survey ground is told apart from satellite ground', () => { assert.ok(isSurvey(['uk_lidar/LIDAR-DTM-2M-TQ38.tif'])); assert.ok(isSurvey(['ned13/imgn44w080_13.tif'])); assert.ok(!isSurvey(['srtm/N35E139.tif'])); assert.ok(!isSurvey(['ned13/a.tif', 'gmted/b.tif'])); assert.ok(!isSurvey([])); });
test('every PNG row filter decodes', async () => {
  const w = 4, h = 5, want = Uint8Array.from({ length: w * h * 3 }, (_, i) => (i * 37 + 11) % 256), rows = [];
  for (let y = 0; y < h; y++) { const row = [y]; for (let i = 0; i < w * 3; i++) { const g = (yy, ii) => yy < 0 || ii < 0 ? 0 : want[yy * w * 3 + ii], a = g(y, i - 3), b = g(y - 1, i), c = g(y - 1, i - 3), p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c), pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][y]; row.push((g(y, i) - pred + 256) % 256); } rows.push(...row); }
  const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length); b.write(t, 4, 'latin1'); Buffer.from(d).copy(b, 8); return b; }, head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const got = await png(new Uint8Array(Buffer.concat([Buffer.alloc(8), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))]))); assert.deepEqual(got.out, want);
});

// A made-up town on a plain 20 m above the sea, so every expected answer is known.
const at = [10, 20], B = boxOf(at), pt = (x, z) => ({ lat: at[0] - z / B.my, lon: at[1] + x / B.mx }), way = (id, tags, ...p) => ({ type: 'way', id, tags, nodes: p.map((q) => q[2] || id * 100 + p.indexOf(q)), geometry: p.map((q) => pt(q[0], q[1])) });
const square = (id, x, z, s, tags) => way(id, tags, [x, z, id * 100], [x + s, z], [x + s, z + s], [x, z + s], [x, z, id * 100]);
const flat = (metres) => { const v = metres + 32768, out = new Uint8Array(256 * 256 * 3); for (let i = 0; i < out.length; i += 3) { out[i] = v >> 8; out[i + 1] = v & 255; } return new Map(tilesOf(B).map((t) => [t.join(), { w: 256, bpp: 3, out }])); };
const town = [square(1, -20, -40, 20, { building: 'yes', height: '30' }), square(2, 40, -40, 20, { building: 'yes', 'building:levels': '5' }), square(3, 80, -40, 20, { building: 'yes' }), square(4, 80, -40, 20, { building: 'yes', layer: '-1' }),
  way(5, { highway: 'residential', name: 'Long Street' }, [-500, 0], [0, 0, 77], [500, 0]), way(7, { highway: 'elevator', building: 'elevator' }, [100, 100], [110, 100], [110, 110], [100, 100]), way(6, { highway: 'residential', name: 'Cross Street', maxspeed: '20 mph' }, [0, -500], [0, 0, 77], [0, 500])];
const build = (els, m = 20, survey = true) => assemble({ id: 't', name: 'Town', at }, { elements: els }, flat(m), survey);
test('an inland town has no water and streets are cut at the crossing', () => {
  const { city, terrain } = build(town); assert.equal(city.water, null); assert.ok(terrain.every((v) => v === terrain[0] && v > 0)); assert.equal(city.segs.length, 4); assert.equal(city.segs.find((s) => s.n === 'Cross Street').v, 26); assert.equal(city.segs.filter((s) => s.n === 'Long Street').every((s) => s.f === 'Cross Street' || s.t === 'Cross Street'), true);
  assert.deepEqual(city.buildings.map((b) => [b.h, b.he || 0]), [[30, 0], [17.5, 1], [10, 2], [10, 2]]); assert.equal(city.place, 'Town');
});
test('the sea lies to the right of the coastline', () => { // drawn west to east, so the sea is to the south
  const { city, terrain } = build([...town, way(9, { natural: 'coastline' }, [-900, 300], [900, 300])]), { nx, nz } = city.grid, v = (x, z) => terrain[Math.round((z + 800) / 5) * nx + Math.round((x + 800) / 5)];
  assert.equal(city.water.sea, true); assert.equal(v(0, 500), -300); assert.equal(v(-700, 700), -300); assert.equal(v(0, 100), 2000); assert.ok(nz > 300);
});
test('a river town measures its ground from the river, and an island stays dry', () => {
  const ring = (id, a, b, c, d) => ({ type: 'way', role: id, geometry: [pt(a, b), pt(c, b), pt(c, d), pt(a, d), pt(a, b)] }), river = { type: 'relation', id: 8, tags: { natural: 'water' }, members: [ring('outer', -790, 200, 790, 500), ring('inner', -100, 300, 100, 400)] };
  const { city, terrain } = build([...town, river]), { nx } = city.grid, v = (x, z) => terrain[Math.round((z + 800) / 5) * nx + Math.round((x + 800) / 5)]; assert.deepEqual(city.water, { sea: false, zero: 20 }); assert.equal(v(-400, 350), -300); assert.ok(v(0, 350) > 0); assert.ok(v(0, 0) > 0);
});
test('ground that sits at the water line from space is flagged, from a survey it is not', () => { const sea = way(9, { natural: 'coastline' }, [-900, 300], [900, 300]); assert.equal(build([...town, sea], 0, false).city.water.unsure, true); assert.equal(build([...town, sea], 0, true).city.water.unsure, undefined); assert.equal(build([...town, sea], 20, false).city.water.unsure, undefined); });
test('an empty answer does not crash', () => { const { city } = build([]); assert.equal(city.buildings.length, 0); assert.equal(city.segs.length, 0); });

test('satellite-detected outlines fill gaps, never double a mapped building, and say what they are', () => {
  const ring = (x, z, s) => [[x, z], [x + s, z], [x + s, z + s], [x, z + s], [x, z]].map((q) => { const g = pt(...q); return [g.lon, g.lat]; });
  const { city } = assemble({ id: 't', name: 'Town', at }, { elements: town }, flat(20), true, [ring(-18, -38, 16), ring(-60, -80, 90), ring(200, 200, 20), ring(200, 200, 20), ring(900, 0, 20), ring(300, 300, 3)]);
  const found = city.buildings.filter((b) => b.ai); assert.equal(found.length, 1); assert.equal(city.outlines, 1); assert.equal(found[0].he, 2); assert.ok(Math.hypot(found[0].c[0] - 210, found[0].c[1] - 210) < 1); assert.equal(city.heights.estimated, city.buildings.filter((b) => b.he === 2).length); assert.equal(build(town).city.outlines, undefined);
});
/** Ground that climbs `rise` metres for every tile pixel towards the south. */
const slope = (rise) => { const t = tilesOf(B), y0 = Math.min(...t.map((q) => q[1])); return new Map(t.map(([x, y]) => { const out = new Uint8Array(256 * 256 * 3); for (let r = 0; r < 256; r++) { const v = 33768 + ((y - y0) * 256 + r) * rise, hi = v >> 8, lo = v & 255, f = Math.floor(v % 1 * 256); for (let c = 0; c < 256; c++) out.set([hi, lo, f], (r * 256 + c) * 3); } return [`${x},${y}`, { w: 256, bpp: 3, out }]; })); };
test('mountains keep their full height, and a steep river mapped as a line is drawn but not flooded', () => {
  const river = way(20, { waterway: 'river' }, [0, -900], [0, 900]), go = (spec, rise) => assemble({ id: 't', name: 'Town', at, ...spec }, { elements: [...town, river] }, slope(rise), false), tall = go({ hills: true, river: 30 }, 1.4), v = heightsOf(tall.city, tall.terrain.buffer), top = v.reduce((a, b) => Math.max(a, b)), real = 1600 / (40075016.7 * Math.cos(at[0] * Math.PI / 180) / 2 ** 23) * 1.4;
  assert.ok(real > 400); assert.ok(Math.abs(top / 100 - real) < real * 0.05, `${top / 100} against ${real}`); assert.equal(tall.city.grid.scale, 2); assert.equal(tall.city.water, null); assert.ok(tall.city.fall > 300); assert.ok(tall.city.lakes.length > 0); assert.ok(!v.includes(-300));
  const calm = go({ hills: true, river: 30 }, 0.004); assert.equal(calm.city.water.sea, false); assert.equal(calm.city.fall, undefined); const wide = calm.terrain.filter((q) => q === -300).length * 25 / 1600; assert.ok(wide > 25 && wide < 40, `${wide} m wide`); assert.equal(go({}, 0.004).city.water, null);
});
test('the river line is only asked for where it is needed', () => { assert.ok(!query(B).includes('"river"')); assert.ok(query(B, 30).includes('way["waterway"="river"];);out body geom;')); });

test('the address chooses the city', async () => {
  globalThis.location = { search: '', origin: 'http://localhost' }; const { readPlace, keyFor, linkTo } = await import('../js/places.js');
  assert.equal(readPlace('').id, 'new-york'); assert.equal(readPlace('?city=paris').name, 'Paris'); const lost = readPlace('?city=atlantis'); assert.equal(lost.id, 'new-york'); assert.ok(lost.lost); assert.equal(linkTo(readPlace('')), './'); assert.equal(linkTo(readPlace('?city=paris')), '?city=paris');
  const p = readPlace('?at=38.70779,-9.13659&name=Lisbon'); assert.deepEqual(p.at, [38.7078, -9.1366]); assert.equal(p.name, 'Lisbon'); assert.deepEqual(readPlace('?' + new URLSearchParams(keyFor(p))), p);
  for (const bad of ['?at=1', '?at=95,10', '?at=a,b', '?at=', '?at=10,999']) assert.equal(readPlace(bad).id, 'new-york', bad);
});
