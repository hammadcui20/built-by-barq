import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { CITIES } from '../js/cities.js';
import { heightsOf } from '../js/build.js';
import { prepare, impact, emptyScenario, routeTo } from '../js/sim.js';
import { buildIndex, parse, suggest, search } from '../js/command.js';

const D = new URL('../data/', import.meta.url), n = (a) => a.filter(Boolean).length;
const read = (c) => { if (c.data) { const b = readFileSync(new URL('terrain.bin', D)); return [JSON.parse(readFileSync(new URL(c.data + '.json', D))), new Int16Array(b.buffer, b.byteOffset, b.length / 2)]; } const b = gunzipSync(readFileSync(new URL(c.id + '.bin.gz', D))); const city = JSON.parse(gunzipSync(readFileSync(new URL(c.id + '.json.gz', D)))); return [city, heightsOf(city, b.buffer.slice(b.byteOffset, b.byteOffset + b.length))]; };

test('every city has its own id and link', () => { assert.equal(new Set(CITIES.map((c) => c.id)).size, CITIES.length); for (const c of CITIES) assert.match(c.id, /^[a-z-]+$/); });
for (const c of CITIES.filter((q) => !q.full)) test(`${c.name}: data is sound and every simulation runs`, () => {
  const [city, terrain] = read(c), { nx, nz } = city.grid; assert.equal(terrain.length, nx * nz);
  assert.ok(city.buildings.length > 200, `${city.buildings.length} buildings`); assert.ok(city.segs.length > (c.hills ? 15 : 200), `${city.segs.length} streets`); // a mountain town has few roads
  if (c.hills) { const top = terrain.reduce((a, v) => Math.max(a, v)); assert.ok(top > 30000 && top < 70000, `relief of ${top / 100} m`); }
  if (!c.nyc) { assert.ok(Math.abs(city.origin.lat - c.at[0]) < 1e-9 && Math.abs(city.origin.lon - c.at[1]) < 1e-9, 'data is older than the list'); const h = city.heights; assert.equal(h.measured + h.floors + h.estimated, city.buildings.length); assert.equal(n(city.buildings.map((b) => b.he === 2)), h.estimated); }
  for (const [k, list] of [['buildings', city.buildings], ['streets', city.segs], ...Object.entries(city.assets)]) assert.equal(new Set(list.map((o) => o.id)).size, list.length, `${k} share an id`);
  for (const b of city.buildings) { assert.ok(b.h > 0 && b.h < 900 && Number.isFinite(b.g) && b.c.every(Number.isFinite), b.id); for (const p of b.poly) for (const r of p) assert.ok(r.length >= 6 && r.every(Number.isFinite), b.id); }
  for (const s of city.segs) assert.ok(city.nodes[s.a] && city.nodes[s.b] && s.l > 0 && s.v > 0 && s.w > 0 && s.p.length >= 4, s.id);

  const t0 = performance.now(), m = prepare(city, terrain), took = performance.now() - t0; assert.ok(took < 6000, `${Math.round(took)} ms to prepare`);
  if (city.water) assert.ok(m.sea.length > 100, 'water without cells');
  let last = -1; for (const level of [0, 1, 3, 5, 10]) { const k = n(impact(m, { ...emptyScenario(), level }).depth); assert.ok(k >= last, `less flooding at ${level} m`); last = k; }
  const quiet = impact(m, emptyScenario()); assert.equal(n(quiet.affected), 0);
  const seg = m.at.b[0].seg, r = impact(m, { ...emptyScenario(), closed: new Set([seg]), burst: new Set([seg]), down: new Set(city.assets.substation.length ? [0] : []), fire: 0 }); assert.ok(r.noWater[0]);
  if (city.assets.fire.length) { const far = m.base.secs.filter((s) => !Number.isFinite(s)).length; assert.ok(far < city.buildings.length * 0.25, `${far} of ${city.buildings.length} unreachable`); const i = m.base.secs.findIndex(Number.isFinite); assert.ok(routeTo(m, m.base, i)); }
  else assert.equal(n(r.cutOff), 0, 'nobody is cut off from a station that is not there');

  if (c.nyc) return; const ix = buildIndex(city, (k, i) => k === 'building' ? city.buildings[i].n || city.buildings[i].id : k === 'street' ? city.segs[i].n : city.assets[k][i].n);
  const tries = suggest(city, m, ix, { word: c.word, most: city.ground === 'survey' ? 5 : 10, fly: city.buildings.map((b, i) => b.n ? i : -1).filter((i) => i >= 0) }); assert.ok(tries.length >= 3, JSON.stringify(tries)); for (const [q] of tries) assert.ok(parse(q, ix, 10), q); for (const [q] of c.tries || []) { const r = parse(q, ix, 10); assert.ok(r && r.do !== 'miss', q); }
  assert.equal(tries.some((t) => /^raise/.test(t[0])), !!city.water && !city.water.unsure);
});
test('names are found without their accents and in their own script', () => {
  const [rio] = read(CITIES.find((c) => c.id === 'rio-de-janeiro')), [tokyo] = read(CITIES.find((c) => c.id === 'tokyo')), ix = (c) => buildIndex(c, (k, i) => k === 'building' ? c.buildings[i].n || c.buildings[i].id : k === 'street' ? c.segs[i].n : c.assets[k][i].n);
  const a = parse('close avenida presidente antonio carlos', ix(rio)); assert.equal(a.do, 'close'); assert.equal(a.street.label, 'Avenida Presidente Antônio Carlos');
  const s = tokyo.segs.find((q) => q.l_ && q.n); assert.ok(s, 'no Japanese names kept'); assert.equal(search(ix(tokyo), s.l_).some((h) => h.label === s.n), true);
});
