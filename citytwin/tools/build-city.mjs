#!/usr/bin/env node
// Builds data/<id>.json.gz and data/<id>.bin.gz for the cities listed in js/cities.js, from OpenStreetMap and Terrain Tiles.
// Where the map has few buildings (`outlines: true`), gaps are filled from Microsoft's Global ML Building Footprints (ODbL).
// Usage: node tools/build-city.mjs [id ...]   Downloads are kept in .cache, delete it to refresh. New York has its own builder, build-data.mjs.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createGunzip, gzipSync } from 'node:zlib';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { CITIES } from '../js/cities.js';
import { askMap, boxOf, buildPlace, heightsOf, query, tileUrl } from '../js/build.js';

const ROOT = new URL('../', import.meta.url), CACHE = process.env.CITYTWIN_CACHE ? new URL(`file://${process.env.CITYTWIN_CACHE}/`) : new URL('.cache/', ROOT), headers = { 'User-Agent': 'CityTwin-build/1.0' };
await mkdir(CACHE, { recursive: true });
const kept = async (name, make) => { const f = new URL(name, CACHE); try { return await readFile(f); } catch {} const b = await make(); await writeFile(f, b); return b; };
const LINKS = 'https://minedbuildings.z5.web.core.windows.net/global-buildings/dataset-links.csv';
/** The zoom 9 map square a point is in, which is how Microsoft files its outlines. */
const quad = (lon, lat) => { const n = 512, x = Math.floor((lon + 180) / 360 * n), y = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n); let q = ''; for (let i = 8; i >= 0; i--) q += (x >> i & 1) + 2 * (y >> i & 1); return q; };
/** Reads the big files line by line and keeps only the outlines inside the box. */
async function outlinesIn(b) {
  const want = new Set([b.w, b.e].flatMap((lon) => [b.s, b.n].map((lat) => quad(lon, lat)))), r = await fetch(LINKS, { headers }); if (!r.ok) throw new Error('outline list: HTTP ' + r.status);
  const urls = (await r.text()).split('\n').map((l) => l.split(',')).filter((l) => want.has(l[1])).map((l) => l[2]), out = []; if (!urls.length) throw new Error('no outlines for this area');
  for (const u of urls) { const f = await fetch(u, { headers }); if (!f.ok) throw new Error('outlines: HTTP ' + f.status); for await (const l of createInterface({ input: Readable.fromWeb(f.body).pipe(createGunzip()) })) { const m = /\[\s*(-?[\d.]+),\s*(-?[\d.]+)\]/.exec(l); if (m && +m[1] > b.w && +m[1] < b.e && +m[2] > b.s && +m[2] < b.n) out.push(JSON.parse(l).geometry.coordinates[0]); } }
  return out;
}
const wanted = process.argv.slice(2), list = CITIES.filter((c) => !c.nyc && !c.full && (!wanted.length || wanted.includes(c.id))); let bad = 0;
for (const c of list) try {
  const osm = JSON.parse(await kept(`${c.id}.osm.json`, async () => JSON.stringify(await askMap(query(boxOf(c.at, c.size), c.river), headers, 90000))));
  const tile = async (t) => { const n = `dem_${t.join('_')}`; let sources = ''; const bytes = await kept(n + '.png', async () => { const r = await fetch(tileUrl(t), { headers }); if (!r.ok) throw new Error('HTTP ' + r.status); sources = r.headers.get('x-amz-meta-x-imagery-sources') || ''; await writeFile(new URL(n + '.txt', CACHE), sources); return Buffer.from(await r.arrayBuffer()); }); return { bytes, sources: sources || String(await readFile(new URL(n + '.txt', CACHE))) }; };
  const outlines = c.outlines && JSON.parse(await kept(`${c.id}.outlines.json`, async () => JSON.stringify(await outlinesIn(boxOf(c.at, c.size))))) || undefined;
  const { city, terrain } = await buildPlace(c, { osm, tile, outlines });
  await Promise.all([writeFile(new URL(`data/${c.id}.json.gz`, ROOT), gzipSync(JSON.stringify(city), { level: 9 })), writeFile(new URL(`data/${c.id}.bin.gz`, ROOT), gzipSync(Buffer.from(terrain.buffer), { level: 9 }))]);
  const land = [...heightsOf(city, terrain.buffer)].filter((v) => v > -300).sort((a, b) => a - b), q = (f) => (land[Math.floor(f * (land.length - 1))] / 100).toFixed(1);
  console.log(c.id.padEnd(15), JSON.stringify({ b: city.buildings.length, outlines: city.outlines, fall: city.fall, ...city.heights, named: city.buildings.filter((b) => b.n).length, segs: city.segs.length, ...Object.fromEntries(Object.entries(city.assets).map(([k, v]) => [k, v.length])), water: city.water, wet: Math.round(100 * (1 - land.length / terrain.length)) + '%', ground: city.ground, land: [q(.05), q(.25), q(.5), q(.95)] }));
} catch (e) { bad = 1; console.log(c.id.padEnd(15), 'FAILED', e.message, e.cause?.message || ''); }
process.exitCode = bad;
