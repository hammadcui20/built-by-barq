// Which city this page shows, how its data arrives, and the dialog that changes it.
import { CITIES } from './cities.js';
import { buildPlace, heightsOf } from './build.js';
import { unpack } from './full.js';

const $ = (id) => document.getElementById(id), esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const STORE = 'citytwin-places-1', KEPT = 6;

/** The city named in the address. Unknown ids fall back to the first city and say so. */
export function readPlace(search, cities = CITIES) {
  const u = new URLSearchParams(search), at = (u.get('at') || '').split(',').map(Number), id = u.get('city');
  if (at.length === 2 && u.get('at') && at.every(Number.isFinite) && Math.abs(at[0]) <= 80 && Math.abs(at[1]) <= 180) { const p = at.map((v) => +v.toFixed(4)); return { id: 'at:' + p.join(), name: (u.get('name') || 'Chosen place').slice(0, 80), at: p, word: 'water', custom: true }; }
  return cities.find((c) => c.id === id) || { ...cities[0], lost: !!id };
}
export const keyFor = (s) => s.custom ? { at: s.at.join(), name: s.name } : s.id === CITIES[0].id ? {} : { city: s.id };
export const linkTo = (s) => { const q = new URLSearchParams(keyFor(s)).toString(); return q ? '?' + q : './'; };
export const spec = readPlace(location.search);
export const fullName = (s) => s.area && !s.full ? `${s.area}, ${s.name}` : s.name;

// ---- places built in this browser are kept here, so they open again without asking the map service
const shelf = () => { try { const v = JSON.parse(localStorage.getItem('citytwin.places')); return Array.isArray(v) ? v.filter((p) => Array.isArray(p?.at)) : []; } catch { return []; } };
const store = async () => { try { return await caches.open(STORE); } catch { return null; } };
const slot = (id, part) => `${location.origin}/citytwin-place/${encodeURIComponent(id)}/${part}`;
async function keep(s, city, terrain) {
  const c = await store(); if (!c) return; const list = [{ id: s.id, name: s.name, at: s.at }, ...shelf().filter((p) => p.id !== s.id)];
  try { await c.put(slot(s.id, 'city'), new Response(JSON.stringify(city))); await c.put(slot(s.id, 'ground'), new Response(terrain.buffer)); for (const old of list.splice(KEPT)) for (const p of ['city', 'ground']) await c.delete(slot(old.id, p)); localStorage.setItem('citytwin.places', JSON.stringify(list)); } catch {}
}
export async function forget(s) { const c = await store(); for (const p of ['city', 'ground']) await c?.delete(slot(s.id, p)); }

async function gz(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(`${url} answered ${r.status}`); const b = new Uint8Array(await r.arrayBuffer());
  // Some servers unpack .gz files on the way, so look at the bytes instead of trusting the name.
  return b[0] === 0x1f && b[1] === 0x8b ? new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))) : new Response(b);
}
const plain = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`${u} answered ${r.status}`); return r; };
/** @returns {{ city, terrain: Int16Array, storm }} */
export async function load(step) {
  if (spec.custom) {
    const c = await store(), [a, b] = c ? await Promise.all([c.match(slot(spec.id, 'city')), c.match(slot(spec.id, 'ground'))]) : [];
    if (a && b) { const city = await a.json(); return { city, terrain: heightsOf(city, await b.arrayBuffer()), storm: null }; }
    const { city, terrain } = await buildPlace(spec, { step }); if (city.buildings.length < 5 || city.segs.length < 5) throw Object.assign(new Error('almost nothing is mapped here'), { empty: true });
    await keep(spec, city, terrain); return { city, terrain: heightsOf(city, terrain.buffer), storm: null };
  }
  if (spec.full) { const [a, b] = await Promise.all([gz(`data/${spec.id}.full.json.gz`).then((r) => r.json()), gz(`data/${spec.id}.full.bin.gz`).then((r) => r.arrayBuffer())]); step?.('city'); await new Promise((r) => setTimeout(r)); return { ...unpack(a, b), storm: null }; }
  const old = spec.data, [city, ground, storm] = await Promise.all([old ? plain(`data/${old}.json`) : gz(`data/${spec.id}.json.gz`), old ? plain('data/terrain.bin') : gz(`data/${spec.id}.bin.gz`), spec.storm ? plain(`data/${spec.storm}.json`).then((r) => r.json()) : null]);
  const made = await city.json(); return { city: made, terrain: heightsOf(made, await ground.arrayBuffer()), storm };
}

// ---- the dialog
export function setupPicker() {
  const d = $('places'), say = (t) => { $('wherehelp').textContent = t; };
  $('placename').innerHTML = `<b>${esc(spec.name)}</b>${spec.area ? ` <span class="place__area">${esc(spec.area)}</span>` : ''}`; document.title = `CityTwin: ${fullName(spec)} in 3D`;
  const row = (s, sub) => `<li><a href="${esc(linkTo(s))}"${s.id === spec.id ? ' aria-current="page"' : ''}><b>${esc(s.name)}</b><span>${esc(sub)}</span></a></li>`;
  const list = () => { $('cities').innerHTML = [...CITIES].sort((a, b) => !!b.full - !!a.full || a.name.localeCompare(b.name)).map((c) => row(c, c.area)).join(''); const mine = shelf(); $('mine').hidden = !mine.length; $('minelist').innerHTML = mine.map((p) => row({ ...p, custom: true }, p.at.map((v) => v.toFixed(2)).join(', '))).join(''); };
  const open = () => { list(); $('foundlist').innerHTML = ''; say(''); d.showModal(); };
  $('place').onclick = open; $('placesshut').onclick = () => d.close(); d.onclick = (e) => { if (e.target === d) d.close(); };
  let busy = false;
  $('find').onsubmit = async (e) => {
    e.preventDefault(); const t = $('where').value.trim(); if (busy) return; if (!t) { say('Type a town, a district or an address.'); return $('where').focus(); } busy = true; $('findgo').disabled = true; $('foundlist').innerHTML = ''; say('Looking…');
    try {
      const r = await fetch('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ format: 'jsonv2', limit: 5, 'accept-language': 'en', q: t }), { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error('HTTP ' + r.status);
      const hits = (await r.json()).filter((h) => Math.abs(+h.lat) <= 80).map((h) => { const name = h.name || h.display_name.split(',')[0]; return { s: { custom: true, name, at: [+(+h.lat).toFixed(4), +(+h.lon).toFixed(4)] }, sub: h.display_name.split(', ').slice(1).join(', ') }; });
      say(hits.length ? `Choose one to build it. This takes up to a minute the first time.` : `No place called “${t}” was found. Check the spelling, or add the country.`); $('foundlist').innerHTML = hits.map((h) => row(h.s, h.sub)).join(''); $('foundlist').querySelector('a')?.focus();
    } catch { say('The place search is not answering. Try again in a minute, or choose a city from the list.'); }
    busy = false; $('findgo').disabled = false;
  };
  return open;
}
