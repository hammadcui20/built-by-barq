#!/usr/bin/env node
// Builds data/<id>.json.gz and data/<id>.bin.gz for the cities listed in js/cities.js, from OpenStreetMap and Terrain Tiles.
// Usage: node tools/build-city.mjs [id ...]   Downloads are kept in .cache, delete it to refresh. New York has its own builder, build-data.mjs.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { CITIES } from '../js/cities.js';
import { askMap, boxOf, buildPlace, query, tileUrl } from '../js/build.js';

const ROOT = new URL('../', import.meta.url), CACHE = process.env.CITYTWIN_CACHE ? new URL(`file://${process.env.CITYTWIN_CACHE}/`) : new URL('.cache/', ROOT), headers = { 'User-Agent': 'CityTwin-build/1.0' };
await mkdir(CACHE, { recursive: true });
const kept = async (name, make) => { const f = new URL(name, CACHE); try { return await readFile(f); } catch {} const b = await make(); await writeFile(f, b); return b; };
const wanted = process.argv.slice(2), list = CITIES.filter((c) => !c.nyc && (!wanted.length || wanted.includes(c.id))); let bad = 0;
for (const c of list) try {
  const osm = JSON.parse(await kept(`${c.id}.osm.json`, async () => JSON.stringify(await askMap(query(boxOf(c.at, c.size)), headers, 90000))));
  const tile = async (t) => { const n = `dem_${t.join('_')}`; let sources = ''; const bytes = await kept(n + '.png', async () => { const r = await fetch(tileUrl(t), { headers }); if (!r.ok) throw new Error('HTTP ' + r.status); sources = r.headers.get('x-amz-meta-x-imagery-sources') || ''; await writeFile(new URL(n + '.txt', CACHE), sources); return Buffer.from(await r.arrayBuffer()); }); return { bytes, sources: sources || String(await readFile(new URL(n + '.txt', CACHE))) }; };
  const { city, terrain } = await buildPlace(c, { osm, tile });
  await Promise.all([writeFile(new URL(`data/${c.id}.json.gz`, ROOT), gzipSync(JSON.stringify(city), { level: 9 })), writeFile(new URL(`data/${c.id}.bin.gz`, ROOT), gzipSync(Buffer.from(terrain.buffer), { level: 9 }))]);
  const land = [...terrain].filter((v) => v > -300).sort((a, b) => a - b), q = (f) => (land[Math.floor(f * (land.length - 1))] / 100).toFixed(1);
  console.log(c.id.padEnd(15), JSON.stringify({ b: city.buildings.length, ...city.heights, named: city.buildings.filter((b) => b.n).length, segs: city.segs.length, ...Object.fromEntries(Object.entries(city.assets).map(([k, v]) => [k, v.length])), water: city.water, wet: Math.round(100 * (1 - land.length / terrain.length)) + '%', ground: city.ground, land: [q(.05), q(.25), q(.5), q(.95)] }));
} catch (e) { bad = 1; console.log(c.id.padEnd(15), 'FAILED', e.message, e.cause?.message || ''); }
process.exitCode = bad;
