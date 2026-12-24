#!/usr/bin/env node
// Builds data/sandy.json, and the small Lower Manhattan model the tests run on (test/fixtures), from public sources.
// Usage: node tools/build-data.mjs [cacheDir]   (raw downloads are cached, delete the folder to refresh)
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = process.argv[2] || join(ROOT, '.cache');
const BOX = { s: 40.6995, w: -74.0185, n: 40.7135, e: -73.999 };
const LAT0 = (BOX.s + BOX.n) / 2, LON0 = (BOX.w + BOX.e) / 2;
const MX = 111320 * Math.cos(LAT0 * Math.PI / 180), MY = 110574 + 559.8 * Math.sin(LAT0 * Math.PI / 180) ** 2;
const X = (lon) => (lon - LON0) * MX, Z = (lat) => -(lat - LAT0) * MY;
const r1 = (n) => Math.round(n * 10) / 10, r2 = (n) => Math.round(n * 100) / 100;
const FT = 0.3048, CELL = 5;

await mkdir(CACHE, { recursive: true });
async function get(name, url, init) {
  const f = join(CACHE, name);
  try { return await readFile(f); } catch {}
  const res = await fetch(url, { ...init, headers: { 'User-Agent': 'CityTwin-build/1.0', ...(init?.headers || {}) }, signal: AbortSignal.timeout(90000) });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await writeFile(f, buf);
  return buf;
}
const soda = (id, params) => `https://data.cityofnewyork.us/resource/${id}.json?` + new URLSearchParams({ $limit: '6000', ...params });
const inBox = `within_box(the_geom,${BOX.n},${BOX.w},${BOX.s},${BOX.e})`;
const latLon = `latitude between ${BOX.s - 0.001} and ${BOX.n + 0.001} and longitude between ${BOX.w - 0.001} and ${BOX.e + 0.001}`;
const overpass = (q) => ['https://overpass-api.de/api/interpreter', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(`[out:json][timeout:80][bbox:${BOX.s},${BOX.w},${BOX.n},${BOX.e}];${q}`) }];
const J = async (p) => JSON.parse(await p);

const T = 15, n2 = 2 ** T;
const tx = (lon) => (lon + 180) / 360 * n2, ty = (lat) => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n2;
const tiles = [];
for (let x = Math.floor(tx(BOX.w)); x <= Math.floor(tx(BOX.e)); x++) for (let y = Math.floor(ty(BOX.n)); y <= Math.floor(ty(BOX.s)); y++) tiles.push([x, y]);

const [bld, hyd, basins, pluto, shore, roads, poi, tide, ...pngs] = await Promise.all([
  J(get('bld.json', soda('5zhs-2jue', { $where: inBox }))),
  J(get('hyd.json', soda('5bgh-vtsn', { $where: inBox }))),
  J(get('basins.json', soda('2w2g-fk3i', { $where: inBox, $select: 'unitid,the_geom' }))),
  J(get('pluto.json', soda('64uk-42ks', { $where: latLon, $select: 'bbl,address,landuse,bldgclass,numfloors,yearbuilt,unitsres,bldgarea,zipcode' }))),
  J(get('shore.json', soda('gthc-hcne', { $where: "boroname='Manhattan'" }))),
  J(get('roads.json', ...overpass('(way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|pedestrian|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link|service)$"];);out body geom;'))),
  J(get('poi.json', ...overpass('(node["railway"="subway_entrance"];nwr["power"~"substation|plant"];nwr["amenity"~"^(hospital|fire_station|police|school|clinic)$"];nwr["man_made"~"pumping_station|water_works"];way["natural"="coastline"];nwr["leisure"="park"];way["building"]["name"];relation["building"]["name"];);out body geom;'))),
  J(get('sandy.json', 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?begin_date=20121028&end_date=20121031&station=8518750&product=water_level&datum=NAVD&units=metric&time_zone=lst_ldt&format=json')),
  ...tiles.map(([x, y]) => get(`dem_${x}_${y}.png`, `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${T}/${x}/${y}.png`)),
]);

// ---- terrain (terrarium PNG, metres above NAVD88 on land)
function png(buf) {
  let p = 8, w, h, ct; const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('latin1', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; if (d[8] !== 8 || (ct !== 2 && ct !== 6)) throw new Error('unexpected PNG format'); }
    if (type === 'IDAT') idat.push(d);
    p += 12 + len;
  }
  const bpp = ct === 6 ? 4 : 3, raw = inflateSync(Buffer.concat(idat)), st = w * bpp, out = Buffer.alloc(st * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (st + 1)];
    for (let i = 0; i < st; i++) {
      const a = i >= bpp ? out[y * st + i - bpp] : 0, b = y ? out[(y - 1) * st + i] : 0, c = i >= bpp && y ? out[(y - 1) * st + i - bpp] : 0;
      const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      out[y * st + i] = raw[y * (st + 1) + 1 + i] + pred;
    }
  }
  return { w, bpp, out };
}
const dem = new Map(tiles.map((t, i) => [t.join(), png(pngs[i])]));
function px(gx, gy) {
  const t = dem.get([Math.floor(gx / 256), Math.floor(gy / 256)].join()); if (!t) return NaN;
  const o = ((gy % 256) * t.w + (gx % 256)) * t.bpp; return t.out[o] * 256 + t.out[o + 1] + t.out[o + 2] / 256 - 32768;
}
function elev(lon, lat) {
  const fx = tx(lon) * 256 - 0.5, fy = ty(lat) * 256 - 0.5, x = Math.floor(fx), y = Math.floor(fy), u = fx - x, v = fy - y;
  const s = [[x, y, (1 - u) * (1 - v)], [x + 1, y, u * (1 - v)], [x, y + 1, (1 - u) * v], [x + 1, y + 1, u * v]];
  let a = 0, k = 0; for (const [i, j, wt] of s) { const e = px(i, j); if (Number.isFinite(e)) { a += e * wt; k += wt; } } return a / k;
}
const x0 = X(BOX.w), x1 = X(BOX.e), z0 = Z(BOX.n), z1 = Z(BOX.s);
const nx = Math.floor((x1 - x0) / CELL) + 1, nz = Math.floor((z1 - z0) / CELL) + 1;
const grid = new Int16Array(nx * nz);
// The elevation source is noise over open water, so the city's shoreline decides what is harbour (a flat -3 m).
// Pits and cuttings on land are held at 0.5 m or above, so the flood cannot start inside a building site.
const WATER = -300, LANDMIN = 50;
const edges = shore.flatMap((s) => s.the_geom.coordinates).flatMap((p) => p).flatMap((r) => r.slice(1).map((q, i) => [r[i][0], r[i][1], q[0], q[1]])).filter((e) => Math.max(e[1], e[3]) >= BOX.s && Math.min(e[1], e[3]) <= BOX.n);
if (!edges.length) throw new Error('shoreline not found');
for (let j = 0; j < nz; j++) {
  const lat = LAT0 - (z0 + j * CELL) / MY, cuts = edges.filter((e) => (e[1] > lat) !== (e[3] > lat)).map((e) => e[0] + (lat - e[1]) / (e[3] - e[1]) * (e[2] - e[0]));
  for (let i = 0; i < nx; i++) {
    const lon = LON0 + (x0 + i * CELL) / MX, land = cuts.filter((c) => c > lon).length % 2 === 1;
    grid[j * nx + i] = land ? Math.max(LANDMIN, Math.round(Math.min(40, elev(lon, lat)) * 100)) : WATER;
  }
}
// Piers thinner than two cells turn to ragged crumbs at this scale, so they are left as water.
for (let pass = 0; pass < 3; pass++) {
  const cut = []; for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    if (grid[j * nx + i] === WATER) continue; let land = 0, of = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const u = i + a, v = j + b; if ((a || b) && u >= 0 && v >= 0 && u < nx && v < nz) { of++; if (grid[v * nx + u] !== WATER) land++; } }
    if (land / of < 0.5) cut.push(j * nx + i);
  } cut.forEach((c) => { grid[c] = WATER; });
}
const shoreLevel = (x, z) => { let best = 1.5, bd = 1e9; for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const e = grid[j * nx + i]; if (e === WATER) continue; const d = Math.hypot(x0 + i * CELL - x, z0 + j * CELL - z); if (d < bd) { bd = d; best = e / 100; } } return Math.max(1.5, best); };
const ground = (x, z) => { const i = Math.max(0, Math.min(nx - 1, Math.round((x - x0) / CELL))), j = Math.max(0, Math.min(nz - 1, Math.round((z - z0) / CELL))); return grid[j * nx + i] / 100; };

// ---- buildings
const lot = new Map(pluto.map((p) => [String(Math.round(+p.bbl)), p]));
const ring = (c) => { const a = c.map(([lo, la]) => [r1(X(lo)), r1(Z(la))]); if (a.length > 1 && a[0][0] === a.at(-1)[0] && a[0][1] === a.at(-1)[1]) a.pop(); return a.filter((p, i) => !i || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]); };
const area = (r) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
const centre = (r) => { let a = 0, cx = 0, cz = 0; r.forEach((p, i) => { const q = r[(i + 1) % r.length], k = p[0] * q[1] - q[0] * p[1]; a += k; cx += (p[0] + q[0]) * k; cz += (p[1] + q[1]) * k; }); return Math.abs(a) < 1e-6 ? r[0] : [r1(cx / (3 * a)), r1(cz / (3 * a))]; };
const inside = (x, z, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > z) !== (r[j][1] > z) && x < (r[j][0] - r[i][0]) * (z - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
const LAND = { 1: 'One or two family homes', 2: 'Walk-up apartments', 3: 'Elevator apartments', 4: 'Mixed homes and shops', 5: 'Commercial and offices', 6: 'Industrial', 7: 'Transport and utility', 8: 'Public facilities', 9: 'Open space', 10: 'Parking', 11: 'Vacant' };
const buildings = [];
for (const b of bld) {
  const polys = b.the_geom.coordinates.map((p) => p.map(ring).filter((r) => r.length > 2)).filter((p) => p.length);
  polys.sort((a, c) => area(c[0]) - area(a[0]));
  const main = polys[0]; if (!main || area(main[0]) < 20 || !+b.height_roof) continue;
  const p = lot.get(b.mappluto_bbl) || lot.get(b.base_bbl) || {}, c0 = centre(main[0]);
  // On a pier the survey records the water, not the deck, so take the level of the nearest shore and say so.
  let g0 = parseFloat(b.ground_elevation) * FT, est = 0; if (!Number.isFinite(g0)) { g0 = ground(...c0); est = 2; } if (g0 < 0.9 || ground(...c0) <= -3) { g0 = Math.max(g0, shoreLevel(...c0)); est = 1; }
  buildings.push({
    id: 'b' + b.bin + (buildings.some((q) => q.id === 'b' + b.bin) ? '-' + b.objectid : ''), poly: polys.map((q) => q.map((r) => r.flat())), c: c0,
    h: r1(+b.height_roof * FT), g: r1(g0), ...(est && { e: est }), y: +b.construction_year || +p.yearbuilt || null,
    a: p.address ? title(p.address) : null, use: LAND[+p.landuse] || null, fl: +p.numfloors || null, un: +p.unitsres || 0, m2: Math.round(area(main[0])),
  });
}
function title(s) { return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b(\d+)(St|Nd|Rd|Th)\b/g, (m, a, b2) => a + b2.toLowerCase()); }
for (const e of poi.elements) {
  const t = e.tags || {}; if (!t.building || !t.name) continue;
  const g = e.type === 'way' ? e.geometry : e.members?.find((m) => m.role === 'outer')?.geometry; if (!g) continue;
  const r = g.map((q) => [X(q.lon), Z(q.lat)]), hits = buildings.filter((b) => inside(b.c[0], b.c[1], r)).sort((a, b) => b.m2 - a.m2);
  if (hits[0] && !hits[0].n) hits[0].n = t.name;
}

// ---- street graph
const DRIVE = /^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street)(_link)?$/;
const WIDTH = { motorway: 15, trunk: 14, primary: 13, secondary: 11, tertiary: 10, residential: 8, unclassified: 8, living_street: 7 };
const SPEED = { motorway: 60, trunk: 45, primary: 32, secondary: 30, tertiary: 28, residential: 24, unclassified: 24, living_street: 16 };
const ways = roads.elements.filter((w) => DRIVE.test(w.tags.highway) && w.tags.area !== 'yes');
const use = new Map(), names = new Map();
for (const w of ways) w.nodes.forEach((n, i) => { use.set(n, (use.get(n) || 0) + (i && i < w.nodes.length - 1 ? 1 : 2)); if (w.tags.name) (names.get(n) || names.set(n, new Set()).get(n)).add(w.tags.name); });
const nodeIx = new Map(), nodes = [], segs = [];
const node = (id, g) => { if (!nodeIx.has(id)) { nodeIx.set(id, nodes.length); nodes.push([r1(X(g.lon)), r1(Z(g.lat))]); } return nodeIx.get(id); };
const inb = (g) => g.lat >= BOX.s && g.lat <= BOX.n && g.lon >= BOX.w && g.lon <= BOX.e;
for (const w of ways) {
  const base = w.tags.highway.replace('_link', ''), one = w.tags.oneway === 'yes' ? 1 : w.tags.oneway === '-1' ? -1 : base === 'motorway' ? 1 : 0;
  let run = [];
  const flush = () => { if (run.length > 1) add(w, run, base, one); run = []; };
  w.nodes.forEach((n, i) => {
    const g = w.geometry[i]; if (!g || !inb(g)) return flush();
    run.push([n, g]); if (run.length > 1 && use.get(n) > 1) { const last = run.at(-1); flush(); run = [last]; }
  });
  flush();
}
function add(w, run, base, one) {
  const pts = run.map(([, g]) => [r1(X(g.lon)), r1(Z(g.lat))]); let len = 0; pts.forEach((p, i) => { if (i) len += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]); });
  if (len < 1) return;
  const nm = w.tags.name || null, cross = (id) => [...(names.get(id) || [])].find((q) => q !== nm) || null;
  segs.push({ id: 's' + segs.length, n: nm, k: base, a: node(run[0][0], run[0][1]), b: node(run.at(-1)[0], run.at(-1)[1]), p: pts.flat(), l: r1(len), w: +w.tags.lanes ? Math.max(6, Math.min(18, +w.tags.lanes * 3.3)) : WIDTH[base], v: parseFloat(w.tags.maxspeed) * 1.609 * 0.8 || SPEED[base], o: one, lv: w.tags.tunnel && w.tags.tunnel !== 'no' ? -1 : w.tags.bridge && w.tags.bridge !== 'no' ? 1 : 0, f: cross(run[0][0]), t: cross(run.at(-1)[0]) });
}
segs.forEach((s) => { s.v = Math.round(s.v); s.w = r1(s.w); });

// ---- point assets
const pt = (lo, la) => { const x = r1(X(lo)), z = r1(Z(la)); return { x, z, g: r2(ground(x, z)) }; };
const mid = (e) => e.type === 'node' ? [e.lon, e.lat] : e.bounds ? [(e.bounds.minlon + e.bounds.maxlon) / 2, (e.bounds.minlat + e.bounds.maxlat) / 2] : null;
const pick = (f, k, nm) => poi.elements.filter(f).map((e, i) => ({ id: k + i, n: e.tags.name || nm(e.tags), ...pt(...mid(e)) }));
const inPoly = (o) => o.x >= x0 && o.x <= x1 && o.z >= z0 && o.z <= z1;
const tag = (k, v) => (e) => e.tags?.[k] === v && !!mid(e);
const assets = {
  hydrant: hyd.map((h) => ({ id: h.unitid, n: 'Hydrant ' + h.unitid, ...pt(+h.longitude, +h.latitude) })),
  basin: basins.filter((b) => b.the_geom).map((b) => ({ id: b.unitid, n: 'Catch basin ' + b.unitid, ...pt(...b.the_geom.coordinates) })),
  subway: pick(tag('railway', 'subway_entrance'), 'sub', (t) => t.ref ? 'Subway entrance ' + t.ref : 'Subway entrance'),
  substation: pick(tag('power', 'substation'), 'pwr', () => 'Substation'),
  fire: pick(tag('amenity', 'fire_station'), 'fire', () => 'Fire station'),
  hospital: pick(tag('amenity', 'hospital'), 'hosp', () => 'Hospital'),
  police: pick(tag('amenity', 'police'), 'pol', () => 'Police station'),
  school: pick(tag('amenity', 'school'), 'sch', () => 'School'),
};
for (const k in assets) assets[k] = assets[k].filter(inPoly).map((o) => ({ ...o, n: o.n.replace(/\s+/g, ' ') }));
const parks = poi.elements.filter((e) => e.tags?.leisure === 'park' && e.type === 'way' && e.geometry?.length > 3).map((e) => ({ n: e.tags.name || null, p: e.geometry.map((g) => [r1(X(g.lon)), r1(Z(g.lat))]).flat() }));

const out = { place: 'Lower Manhattan, New York', built: new Date().toISOString().slice(0, 10), origin: { lat: LAT0, lon: LON0, mx: MX, my: MY }, grid: { nx, nz, cell: CELL, x0: r2(x0), z0: r2(z0) }, buildings, nodes, segs, assets, parks };
const sandy = { station: '8518750', name: 'The Battery', datum: 'NAVD88', start: tide.data[0].t, stepMin: 6, v: tide.data.map((d) => +(+d.v).toFixed(2)) };
sandy.peak = tide.data.reduce((m, d) => +d.v > m.v ? { v: +d.v, t: d.t } : m, { v: -9 });
await mkdir(join(ROOT, 'data'), { recursive: true });
await Promise.all([
  writeFile(join(ROOT, 'test/fixtures/lower-manhattan.json'), JSON.stringify(out)),
  writeFile(join(ROOT, 'test/fixtures/terrain.bin'), Buffer.from(grid.buffer)),
  writeFile(join(ROOT, 'data/sandy.json'), JSON.stringify(sandy)),
]);
const diff = buildings.filter((b) => !b.e).map((b) => ground(b.c[0], b.c[1]) - b.g).sort((a, b) => a - b), q = (f) => r2(diff[Math.floor(f * diff.length)]);
console.log({ buildings: buildings.length, onPiers: buildings.filter((b) => b.e).length, named: buildings.filter((b) => b.n).length, addressed: buildings.filter((b) => b.a).length, segs: segs.length, nodes: nodes.length, assets: Object.fromEntries(Object.entries(assets).map(([k, v]) => [k, v.length])), grid: [nx, nz], demMinusSurvey: { p10: q(.1), median: q(.5), p90: q(.9) }, sandy: [sandy.v.length, sandy.peak], stepCheck: [tide.data[0].t, tide.data[5].t] });
