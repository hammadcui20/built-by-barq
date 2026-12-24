import { prepare, impact, emptyScenario, isQuiet, IMPASSABLE, HYDRANT_REACH, CORDON, ON_FOOT } from './sim.js';
import { startLive } from './live.js';
import { buildIndex, search, parse as read, between, suggest, TOP } from './command.js';
import { setupExplore } from './explore.js';
import { svg } from './icons.js';
import { spec, load, setupPicker, fullName, linkTo, keyFor, forget } from './places.js';

const $ = (id) => document.getElementById(id), esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (n, d = 0) => n.toLocaleString('en', { minimumFractionDigits: d, maximumFractionDigits: d, signDisplay: 'negative' }), plural = (n, a, b = a + 's') => `${num(n)} ${n === 1 ? a : b}`;
const clock = (s) => !Number.isFinite(s) ? 'No route' : s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${String(Math.round(s % 60) % 60).padStart(2, '0')} s`;
const when = (d) => d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const ago = (d) => { const m = Math.max(0, Math.round((Date.now() - d) / 60e3)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
const X = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 3.5l9 9m0-9l-9 9" stroke="currentColor" stroke-width="1.5"/></svg>';

// ---- load
const STEPS = { map: [0.15, `Asking OpenStreetMap for every building and street in ${spec.name}. This can take a minute the first time.`], ground: [0.7, 'Shaping the ground…'], city: [0.85, spec.full ? `Raising every building in ${spec.name}…` : `Raising the buildings of ${spec.name}…`] };
const openPlaces = setupPicker(); document.querySelector('.mark').href = linkTo(spec); $('loadmsg').textContent = `Loading ${spec.name}…`;
$('city').setAttribute('aria-label', `3D model of ${fullName(spec)}. Drag to turn, scroll to zoom, arrow keys to move. Every asset can also be reached with the search box.`);
let city, terrain, sandy, view, m, tools;
try {
  const [got, mod] = await Promise.all([load((s) => { $('bar').value = STEPS[s][0]; $('loadmsg').textContent = STEPS[s][1]; }), import('./scene.js')]);
  ({ city, terrain, storm: sandy } = got);
  $('bar').value = 0.95; await new Promise((r) => setTimeout(r)); m = prepare(city, terrain);
  view = mod.createScene($('city'), m, { onPick: (p, x, y) => tools?.pick(x, y) || select(p), onHover: hover, onMove: placeLabels, home: spec.home }); if (navigator.webdriver) window.__view = view; // for the browser tests
} catch (e) {
  document.body.dataset.state = 'error'; console.error(e);
  const gl = /webgl|context/i.test(e.message), here = esc(spec.name), why = gl ? 'This browser could not start 3D graphics. Turn on hardware acceleration, or open CityTwin in a recent Chrome, Edge, Firefox or Safari.' : e.busy ? `The free map service that ${here} is built from is busy. Try again in a minute, or open a city that is already built.` : e.empty ? `OpenStreetMap has almost no buildings or streets mapped at ${here}. Try a point closer to the middle of a town.` : `The data for ${here} did not load. Check your connection, then try again.`;
  $('load').innerHTML = `<p>${why}</p><div class="btns"><button type="button" class="btn" id="retry">Try again</button><button type="button" class="btn btn--line" id="other">Choose another city</button></div>`;
  $('retry').onclick = async () => { if (spec.custom) await forget(spec); location.reload(); }; $('other').onclick = openPlaces; $('p-selected').innerHTML = '<p class="muted">Nothing to show until the city loads.</p>';
  throw e;
}

const FULL = !!city.full, HERE = FULL ? 'this model' : 'this square';
// ---- what this city has. Nothing is offered that its data cannot answer.
const HAS = { water: !!city.water && !city.water.unsure, fire: city.assets.fire.length > 0, power: city.assets.substation.length > 0, hydrant: city.assets.hydrant.length > (FULL && !spec.nyc ? city.buildings.length / 20 : 0), trees: !!city.trees, year: city.buildings.filter((b) => b.y).length > city.buildings.length * 0.05, subway: city.assets.subway.length > 0 };
const W = spec.custom ? city.water?.sea ? 'sea' : 'water' : spec.word, Wd = W[0].toUpperCase() + W.slice(1), rough = city.ground !== 'survey', BARE = city.ground === 'bare', MOST = rough ? 10 : TOP;
const DRY = city.water ? 'The public ground measurements are not good enough here to simulate flooding, so it is switched off for this city.' : city.fall ? `The river drops about ${num(city.fall)} m across this square, so a single flood level cannot describe it. Flooding is not simulated here.` : city.lakes?.length ? 'The water inside this square is too small for this flood model, so flooding is not simulated here.' : 'There is no large river, lake or sea inside this square, so flooding is not simulated here.';
// Whole cities: every stream and lake comes up by the same amount, so a level is a rise, not a height.
const RISING = city.rise === 'sea' ? `the ${W} and the tidal water joined to it` : city.rise === 'river' || city.rise === 'lake' ? `the ${W}` : `the water in ${city.water?.sea ? 'the sea and ' : ''}every mapped stream, canal and lake`;
const UP = FULL ? `with the ${W} up` : `when the ${W} reaches`, floodAt = (o) => { const c = m.cellAt(o.x, o.z); return c < 0 ? Infinity : Math.max(o.g - m.drain[c] / 100, m.spill[c] / 100); };
const parse = (t, ix) => read(t, ix, MOST), RISK = sandy ? sandy.peak.v : 2, BANDS = sandy ? [2, 3, sandy.peak.v] : rough ? [3, 6, 10] : [2, 3, 5], metro = spec.nyc ? 'Subway' : 'Metro', STATION = FULL ? 'Station' : `${metro} entrance`;

// ---- what things are called
const KIND = { building: 'Building', street: 'Street', hydrant: 'Hydrant', basin: 'Catch basin', subway: STATION, substation: 'Substation', fire: 'Fire station', hospital: 'Hospital', police: 'Police', school: 'School', bikes: 'Bike dock', traffic: 'Traffic sensor', quarter: 'Area', food: 'Food and drink', shop: 'Shop', health: 'Clinic or pharmacy', learn: 'Place of learning', faith: 'Place of worship', bank: 'Bank', fuel: 'Fuel station', stay: 'Hotel', civic: 'Public office', sight: 'Sight', sport: 'Sport', stop: 'Bus stop', signal: 'Traffic lights', solar: 'Solar panels', helipad: 'Helipad', fountain: 'Fountain', view: 'Viewpoint', tower: 'Water tower', tap: 'Drinking water', mast: 'Mast' };
const items = (k) => k === 'building' ? city.buildings : k === 'street' ? city.segs : k === 'bikes' || k === 'traffic' ? live[k]?.value || [] : k === 'quarter' ? city.quarters : city.assets[k] || city.places?.[k] || city.spots?.[k];
const blockOf = (s) => s.f && s.t && s.f !== s.t ? `${s.f} to ${s.t}` : s.f || s.t ? `at ${s.f || s.t}` : null;
// Several buildings can share one address, so those are numbered.
const bName = (() => { const base = city.buildings.map((b, i) => b.n || b.a || (m.at.b[i].seg >= 0 && city.segs[m.at.b[i].seg].n ? `Building on ${city.segs[m.at.b[i].seg].n}`   : FULL ? '' : `Building ${b.id.slice(1)}`)), of = new Map(), at = new Map(); base.forEach((n) => of.set(n, (of.get(n) || 0) + 1)); return base.map((n) => { if (!n || of.get(n) === 1) return n; at.set(n, (at.get(n) || 0) + 1); return `${n} (${at.get(n)} of ${of.get(n)})`; }); })();
const streetBy = (o, reach = 3000) => { const q = m.near(o.x, o.z, (s) => !!s.n, reach); return q.seg < 0 ? '' : city.segs[q.seg].n; };
for (const k in city.assets) for (const o of city.assets[k]) if (/^(substation|fire station|hospital|police station|school|metro entrance|bus station|railway station)$/i.test(o.n)) { const s = streetBy(o); if (s) o.n += ` near ${s}`; } else if (!o.l && /^[^\p{Script=Latin}]+$/u.test(o.n) && k !== 'hydrant' && k !== 'basin') { const s = streetBy(o); if (s) { o.l = o.n; o.n = `${KIND[k]} near ${s}`; } }
function name(k, i) {
  const o = items(k)?.[i]; if (!o) return 'Unknown';
  if (k === 'building') return bName[i] ||= ((s) => s ? `Building near ${s}` : 'Unnamed building')(streetBy({ x: o.c[0], z: o.c[1] }, 600));
  if (k === 'street') return o.n || (o.k === 'motorway' || o.k === 'trunk' ? 'Unnamed highway ramp' : 'Unnamed street');
  return o.n || (o.nm ??= KIND[k] + ((s) => s ? ` near ${s}` : '')(streetBy(o)));
}
const live = {}, index = buildIndex(city, name);
// The buildings worth a label: named, tall or broad, and not on top of each other.
const marks = FULL ? [] : spec.marks ? spec.marks.map((q) => city.buildings.findIndex((b) => (b.n || '').includes(q))).filter((i) => i >= 0) : city.buildings.map((b, i) => [i, b.n && b.n.length < 34 ? b.h * (b.he === 2 ? 0.5 : 1) + Math.sqrt(b.m2) * 0.6 : 0]).filter((q) => q[1]).sort((a, b) => b[1] - a[1]).reduce((l, [i]) => l.length < 9 && l.every((j) => Math.hypot(city.buildings[i].c[0] - city.buildings[j].c[0], city.buildings[i].c[1] - city.buildings[j].c[1]) > 150) ? [...l, i] : l, []);
const TRIES = spec.tries || suggest(city, m, index, { word: W, most: MOST, fly: marks });

// ---- state
const at = (k, i) => k === 'quarter' ? [city.quarters[i].x, view.height(city.quarters[i].x, city.quarters[i].z) + 8, city.quarters[i].z] : view.place(k, i);
let lens = null, sel = null, sc = emptyScenario(), imp = impact(m, sc), colour = 'plain', stormAt = null, timer = null;
const nPaths = city.segs.filter((s) => ['footway', 'path', 'steps', 'track', 'cycleway'].includes(s.k)).length, P = (k) => city.places?.[k].length || 0, O = (k) => city.spots?.[k]?.length || 0;
const GROUPS = [
  ['City', [['buildings', 'Buildings', city.whole ? city.whole.reduce((n, v, i) => n + (v === i), 0) : city.buildings.length, 1], ['trees', 'Trees', city.trees ? city.trees.h.reduce((n, h) => n + (h > 0), 0) : 0, 1], ['streets', 'Streets', city.segs.length - nPaths, 1], ['paths', 'Paths and trails', nPaths, 1], ['quarters', 'Areas', city.quarters?.length || 0, 1], ['stream', 'Streams', city.lines?.stream.length || 0, 0]]],
  ['Services and power', [['services', 'Fire, police, health, schools', ['fire', 'police', 'hospital', 'school'].reduce((n, k) => n + city.assets[k].length, 0), FULL ? 0 : 1], ['substation', 'Substations', city.assets.substation.length, 1], ['power', 'Power lines', city.lines?.power.length || 0, 0], ['solar', 'Solar panels', O('solar'), 0], ['mains', 'Water mains', 'modelled', 0], ['hydrant', 'Hydrants', city.assets.hydrant.length, 0], ['basin', 'Catch basins', city.assets.basin.length, 0], ['tower', 'Water towers', O('tower'), 0]]],
  ['Getting around', [['subway', FULL ? 'Metro, bus and rail stations' : `${metro} entrances`, city.assets.subway.length, 0], ['stop', 'Bus stops', O('stop'), 0], ['rail', 'Railway', city.lines?.rail.length || 0, 0], ['signal', 'Traffic lights', O('signal'), 0], ['cars', 'Moving traffic', 'made up', 0], ['fuel', 'Fuel stations', P('fuel'), 0], ['helipad', 'Helipads', O('helipad'), 0], ...(spec.nyc ? [['bikes', 'Bike docks', 'live', 0], ['traffic', 'Traffic sensors', 'feed', 0]] : [])]],
  ['Places', [['sight', 'Sights', P('sight'), 0], ['view', 'Viewpoints', O('view'), 0], ['food', 'Food and drink', P('food'), 0], ['shop', 'Shops', P('shop'), 0], ['stay', 'Hotels', P('stay'), 0], ['health', 'Clinics and pharmacies', P('health'), 0], ['learn', 'Places of learning', P('learn'), 0], ['faith', 'Places of worship', P('faith'), 0], ['civic', 'Public offices', P('civic'), 0], ['bank', 'Banks', P('bank'), 0], ['sport', 'Sport', P('sport'), 0], ['fountain', 'Fountains', O('fountain'), 0], ['tap', 'Drinking water', O('tap'), 0]]],
].map(([t, l]) => [t, l.filter((q) => q[2] !== 0)]).filter((g) => g[1].length), LAYERS = GROUPS.flatMap((g) => g[1]);
const on = Object.fromEntries(LAYERS.map((l) => [l[0], !!l[3]]));
let quartersOn = false;
function setLayer(k, v) {
  on[k] = v; const kinds = k === 'services' ? ['fire', 'police', 'hospital', 'school'] : [k];
  if (view.show[k]) view.show[k](v); else kinds.forEach((q) => { if (view.layers[q]) view.layers[q].obj.visible = v; });
  if (k === 'quarters') quartersOn = v; const b = $('sw-' + k); if (b) b.checked = v; view.draw();
}
const layerOf = (k) => ({ building: 'buildings', street: 'streets', fire: 'services', police: 'services', hospital: 'services', school: 'services', quarter: 'quarters' })[k] || k;

// ---- colour
const { C } = view, ramp = (t) => { const s = Math.max(0, Math.min(3.999, t * 4)), a = Math.floor(s); return C['ramp-' + (a + 1)].clone().lerp(C['ramp-' + (a + 2)], s - a); };
const wetColour = (d) => d < 0.5 ? C['wet-1'] : d < 1.2 ? C['wet-2'] : C['wet-3'];
const times = m.base.secs.filter(Number.isFinite).sort((a, b) => a - b), slow = times[Math.floor(times.length * 0.95)];
const feeders = [...new Set(m.feeder)].filter((f) => f >= 0);
/** Share of the ground within 100 m of a building that is under trees, from a running total so each answer is instant. */
const cover = (() => { const T = city.trees; if (!T) return () => 0; const w = T.nx + 1, sum = new Int32Array(w * (T.nz + 1)); for (let j = 0; j < T.nz; j++) for (let i = 0, row = 0; i < T.nx; i++) { row += T.h[j * T.nx + i] > 0; sum[(j + 1) * w + i + 1] = sum[j * w + i + 1] + row; } const at = (x, z, r = 100) => { const c = (v, o, n) => Math.max(0, Math.min(n, Math.round((v - o) / T.cell))), a = c(x - r, T.x0, T.nx), b = c(x + r, T.x0, T.nx), d = c(z - r, T.z0, T.nz), e = c(z + r, T.z0, T.nz); return (sum[e * w + b] - sum[d * w + b] - sum[e * w + a] + sum[d * w + a]) / Math.max(1, (b - a) * (e - d)); }; const f = (i) => at(...city.buildings[i].c); f.at = at; return f; })();
const MODES = {
  plain: { c: view.plain, k: [] },
  trees: { c: (i) => ramp(Math.min(1, cover(i) / 0.4)), k: [['ramp-1', 'No trees within 100 m'], ['ramp-3', 'Trees over a fifth of the ground'], ['ramp-5', 'Trees over two fifths or more']] },
  year: { c: (i) => { const y = city.buildings[i].y; return y ? ramp((y - 1880) / 140) : C.unknown; }, k: [['ramp-1', 'Before 1900'], ['ramp-3', 'Around 1950'], ['ramp-5', 'Since 2010'], ['unknown', 'Not recorded']] },
  wet: { c: (i) => { const w = m.wetAt[i]; return w < BANDS[0] ? C['wet-3'] : w < BANDS[1] ? C['wet-2'] : w < BANDS[2] ? C['wet-1'] : view.plain(i); }, k: [['wet-3', `Under ${BANDS[0]} m`], ['wet-2', `${BANDS[0]} to ${BANDS[1]} m`], ['wet-1', sandy ? `3 to ${sandy.peak.v.toFixed(2)} m, the Sandy peak` : `${BANDS[1]} to ${BANDS[2]} m`], ['city-build', sandy ? 'Dry at the Sandy peak' : `Dry at ${BANDS[2]} m`]] },
  fire: { c: (i) => Number.isFinite(imp.secs[i]) ? ramp(1 - imp.secs[i] / slow) : C.cut, k: [['ramp-5', 'Closest'], ['ramp-1', `${clock(slow)} or more`], ['cut', 'No route']] },
  power: { c: (i) => ramp(feeders.indexOf(m.feeder[i]) / Math.max(1, feeders.length - 1)), k: feeders.map((f, i) => [['ramp-1', 'ramp-3', 'ramp-5'][Math.round(i * 2 / Math.max(1, feeders.length - 1))], city.assets.substation[f].n]) },
  height: { c: (i) => [C['ramp-5'], C['ramp-3'], C.unknown, C['ramp-4'], C['ramp-1']][city.buildings[i].he || 0], k: [['ramp-5', 'Height on the map'], ...(city.heights?.satellite ? [['ramp-4', 'Measured by satellite']] : []), ['ramp-3', 'From the number of floors'], ...(city.heights?.radar ? [['ramp-1', 'Average of the block, by radar']] : []), ['unknown', 'Estimated from neighbours']] },
};
for (const [k, ok] of [['year', HAS.year], ['wet', HAS.water], ['fire', HAS.fire], ['power', HAS.power], ['trees', HAS.trees], ['height', FULL || !spec.nyc]]) if (!ok) { delete MODES[k]; $('colour').querySelector(`[value=${k}]`)?.remove(); }
function paint() {
  const quiet = isQuiet(sc), only = {}; if (!quiet && lens !== null) for (const [k, i] of LOSS[lens][1]()) (only[k] ??= new Set()).add(i);
  const cordon = new Set(imp.fire?.cordon), route = new Set(imp.fire?.route?.segs);
  const shade = tools?.shade() || MODES[colour].c, NB = city.buildings.length;
  for (let j = 0; j < NB; j++) {
    const i = city.whole ? city.whole[j] : j; let c = shade(i); // a section wears the colour of its landmark
    if (!quiet && lens !== null) c = only.building?.has(i) ? C[LOSS[lens][2]] : view.plain(i);
    else if (!quiet) c = imp.fire?.building === i ? C.nowater : imp.depth[i] > 0 ? wetColour(imp.depth[i]) : imp.cutOff[i] || cordon.has(i) ? C.cut : imp.noWater[i] ? C.nowater : imp.noPower[i] ? C.nopower : c;
    if (sel?.kind === 'building' && sel.i === i && sc.fire !== i) c = C.accent; view.paintBuilding(j, c);
  }
  city.segs.forEach((s, i) => {
    view.paintStreet(i, sel?.kind === 'street' && sel.i === i ? C.accent : route.has(i) ? C.accent : sc.closed.has(i) ? C.cut : imp.segDepth[i] >= IMPASSABLE ? C['wet-2'] : view.tone(s));
    view.paintMain(i, sc.burst.has(i) ? C.nowater : imp.dry.has(i) ? C.nowater : C.main);
  }); view.painted();
  view.overlay([...[...route].filter((i) => !sc.closed.has(i)).map((i) => [i, C.accent]), ...[...sc.closed].map((i) => [i, C.cut]), ...[...sc.burst].map((i) => [i, C.nowater]), ...(sel?.kind === 'street' ? [[sel.i, C.accent]] : [])]);
  const down = { hydrant: (i) => imp.hydrantOut[i] ? C.nowater : imp.hydrantWet[i] ? C['wet-2'] : null, subway: (i) => imp.subwayWet[i] ? C['wet-2'] : null, substation: (i) => imp.down.has(i) ? C.cut : null, fire: (i) => imp.stationsOut.has(i) ? C['wet-2'] : null };
  for (const k in view.layers) if (k !== 'pin') view.layers[k].list.forEach((_, i) => view.tintPoint(k, i, sel?.kind === k && sel.i === i ? C.accent : down[k]?.(i) || (k === 'hydrant' && imp.fire?.hydrants.includes(i) ? C.accent : view.layers[k].colour)));
  const Q = sel?.kind === 'quarter' && city.quarters[sel.i].ring; view.line('quarter', Q ? [...Array(Q.length / 2 + 1).keys()].map((k) => [Q[k * 2 % Q.length] / 10, Q[(k * 2 + 1) % Q.length] / 10]) : null, C.accent, 0.7);
}
function legend() {
  if (!isQuiet(sc) && lens !== null) { $('legend').innerHTML = `<p class="note">The map shows one loss.</p><ul><li><span class="key" style="--key:var(--${LOSS[lens][2]})"></span>${LOSS[lens][0]}</li></ul><button type="button" class="text" id="unlens">Show every loss</button>`; $('unlens').onclick = () => { setLens(null); $('t-impact').focus(); }; return; }
  const any = (a) => a.some(Boolean), wetIn = (a, b) => imp.depth.some((d) => d > a && d <= b), cord = imp.fire?.cordon.length, fire = sc.fire !== null;
  const own = tools?.legend(); if (own && isQuiet(sc)) { $('legend').innerHTML = `<ul>${own.map(([k, t]) => `<li><span class="key" style="--key:var(--${k})"></span>${esc(t)}</li>`).join('')}</ul>`; return; }
  const rows = isQuiet(sc) ? MODES[colour].k : [[wetIn(0, 0.5), 'wet-1', 'Water under 0.5 m'], [wetIn(0.5, 1.2), 'wet-2', 'Water 0.5 to 1.2 m'], [wetIn(1.2, 99), 'wet-3', 'Water over 1.2 m'], [any(imp.cutOff) || cord || sc.closed.size, 'cut', [cord && 'Inside the cordon', any(imp.cutOff) && (any(imp.depth) ? 'cut off, not flooded' : 'cut off from fire crews'), sc.closed.size && 'closed street'].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase())], [fire || any(imp.noWater) || sc.burst.size, 'nowater', [fire && 'On fire', (any(imp.noWater) || sc.burst.size) && 'no mains water'].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase())], [any(imp.noPower), 'nopower', any(imp.depth) ? 'No power, not flooded or cut off' : 'No power'], [imp.fire?.route, 'color-accent', 'Crew route and working hydrants']].filter((r) => r[0]).map((r) => r.slice(1)).concat(colour === 'plain' ? [] : MODES[colour].k);
  $('legend').innerHTML = rows.length ? `<ul>${rows.map(([k, t]) => `<li><span class="key" style="--key:var(--${k})"></span>${esc(t)}</li>`).join('')}</ul>` : '';
}

// ---- the scenario
const tideNow = () => live.tide?.value?.level ?? 0;
function change(fn, tab) { fn?.(); recompute(); if (tab) openTab(tab); }
let beat = 0, said = '';
function setLens(i) { lens = i; paint(); legend(); impactPane(); view.draw(); }
/** Redraws a pane without losing the keyboard's place, the scroll or half-written text. */
function keep(p, draw) { const f = p.contains(document.activeElement) ? document.activeElement : null, key = f && (f.id ? `#${f.id}` : ['go', 'ev', 'act', 'more', 'loss'].filter((k) => f.dataset[k] ?? f.parentElement?.dataset[k]).map((k) => f.dataset[k] !== undefined ? `[data-${k}="${f.dataset[k]}"]` : `[data-${k}="${f.parentElement.dataset[k]}"] > summary`)[0]), y = $('panel').scrollTop, caret = f?.selectionStart; draw(); $('panel').scrollTop = y; if (!f) return; const n = (key && p.querySelector(key)) || $('panel'); n.focus({ preventScroll: true }); if (caret !== undefined && n.setSelectionRange) try { n.setSelectionRange(caret, caret); } catch {} }
function recompute(light) {
  imp = impact(m, sc); view.setWater(sc.level ?? tideNow(), imp.wet); if (isQuiet(sc)) lens = null; paint(); strip(); water(); legend();
  if (light) { if (++beat % 4 === 0) { if (document.body.dataset.tab === 'impact') impactPane(true); if (sel) selectedPane(); } return; }
  tools?.changed(); impactPane(); selectedPane(); saveUrl(); const now = isQuiet(sc) ? '' : $('striptext').textContent; if (now !== said) $('say').textContent = said = now;
}
/** Frames the burning building and the station that answers, so the route is in view. */
function startFire(i, inside) { const go = () => { sc.fire = i; setLayer('hydrant', true); }; inside ? go() : change(go, 'impact'); const r = impact(m, sc).fire.route, b = view.place('building', i), s = r ? view.place('fire', r.station) : b; view.focus((b[0] + s[0]) / 2, 10, (b[2] + s[2]) / 2, Math.max(170, Math.hypot(b[0] - s[0], b[2] - s[2]) * 0.75)); }
const clear = () => { stopStorm(); stormAt = null; sc = emptyScenario(); $('answer').hidden = true; recompute(); };
function setLevel(v) { stopStorm(); stormAt = null; sc.level = v; recompute(); }
const count = (a) => a.reduce((n, v) => n + (v ? 1 : 0), 0), counted = (i) => !city.whole || city.whole[i] === i, tally = (a) => a.reduce((n, v, i) => n + (v && counted(i) ? 1 : 0), 0), totalOf = (k) => (k === 'building' && city.whole ? city.whole.reduce((n, v, i) => n + (v === i), 0) : items(k).length);
function strip() {
  const box = $('strip'); if (isQuiet(sc)) { box.hidden = true; return; }
  const n = [[tally(imp.depth), 'flooded'], [tally(imp.cutOff), 'cut off'], [tally(imp.noWater), 'without water'], [tally(imp.noPower), 'without power'], [imp.blocked.size, imp.blocked.size === 1 ? 'street block shut' : 'street blocks shut']].filter((r) => r[0]);
  const text = sc.fire !== null && !n.length ? `<span>Fire at ${esc(name('building', sc.fire))}${HAS.fire ? `, drive time <b>${clock(imp.fire.secs)}</b>` : ''}</span>` : n.length ? n.map(([v, t]) => `<span><b>${num(v)}</b> ${t}</span>`).join('') : '<span>No building or street affected yet</span>';
  if (!box.firstChild) box.innerHTML = '<span id="striptext" class="btns"></span><button type="button" class="btn btn--line" id="clear">Clear</button>', $('clear').onclick = clear;
  $('striptext').innerHTML = text; box.hidden = false;
}

// ---- water bar and, for New York, the Sandy record
$('level').max = MOST; $('levelname').textContent = FULL ? `${Wd} up` : `${Wd} level`; $('waterbar').setAttribute('aria-label', $('levelname').textContent); $('waterbar').hidden = !HAS.water; $('stormbox').hidden = !sandy; $('waternote').hidden = !!sandy;
$('waternote').textContent = FULL ? `Lifts ${RISING} by this much and lets it spread. ${BARE ? 'The ground was measured from space, with roofs and trees taken out. Read it as a guide.' : rough ? 'The ground was measured from space, so read it as a rough guide.' : 'The ground comes from an aerial survey, averaged over 20 m.'}` : rough ? `The ground here was measured from space and can be several metres out, so read the flooding as a rough guide.` : `${city.water?.sea ? 'Metres above the sea.' : `Metres above the ${W}’s usual level.`} The ground comes from an aerial survey.`;
const peakI = sandy ? sandy.v.indexOf(Math.max(...sandy.v)) : 0, hx = (i) => i / (sandy.v.length - 1) * 400, hy = (v) => 42 - (v + 1.2) / (sandy.peak.v + 1.4) * 40;
const line = (a, b) => 'M' + sandy.v.slice(a, b).map((v, i) => `${hx(a + i).toFixed(1)} ${hy(v).toFixed(1)}`).join('L');
if (sandy) $('hydro').innerHTML = `<line x1="0" x2="400" y1="${hy(0)}" y2="${hy(0)}"/><path d="${line(0)}"/><path class="done" id="hdone"/><line class="head" id="hhead" y1="0" y2="44" visibility="hidden"/>`;
if (sandy) $('storm').max = sandy.v.length - 1;
const stormTime = (i) => new Date(Date.parse(sandy.start.replace(' ', 'T') + ':00Z') + i * sandy.stepMin * 60e3).toLocaleString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
function water() {
  const lv = sc.level; $('level').value = Math.max(0, lv ?? tideNow());
  $('levelout').innerHTML = lv === null ? (live.tide?.state === 'ok' ? `${num(tideNow(), 2)} <span class="u">m now</span>` : 'Not simulated') : `${num(lv, 2)} <span class="u">m simulated</span>`;
  $('level').setAttribute('aria-valuetext', `${num(lv ?? tideNow(), 2)} metres`);
  if (!sandy) return; const h = $('hhead'), a = stormAt !== null; h.setAttribute('visibility', a ? 'visible' : 'hidden'); $('hdone').setAttribute('d', a ? line(0, stormAt + 1) : '');
  if (a) { h.setAttribute('x1', hx(stormAt)); h.setAttribute('x2', hx(stormAt)); $('storm').value = stormAt; $('storm').setAttribute('aria-valuetext', `${stormTime(stormAt)}, ${num(sandy.v[stormAt], 2)} metres`); }
  $('stormout').textContent = a ? stormTime(stormAt) : '28 to 31 October 2012';
  $('play').textContent = timer ? 'Pause' : a && stormAt < sandy.v.length - 6 ? 'Resume Sandy' : 'Replay Sandy';
}
function stormTo(i, light) { stormAt = i; sc.level = sandy.v[i]; recompute(light); }
function stopStorm() { if (timer) { clearInterval(timer); timer = null; recompute(); } }
function playStorm() {
  if (timer) return stopStorm();
  let i = stormAt === null || stormAt >= sandy.v.length - 6 ? 150 : stormAt;
  timer = setInterval(() => { if (document.hidden) return; i += 5; if (i >= sandy.v.length) return stopStorm(); stormTo(i, true); }, 130); stormTo(i, true);
}

// ---- panes
const tabs = [...document.querySelectorAll('[role=tab]')];
function openTab(t) { document.body.dataset.tab = t; for (const b of tabs) { const s = b.dataset.tab === t; b.setAttribute('aria-selected', s); b.tabIndex = s ? 0 : -1; const p = $('p-' + b.dataset.tab); if (p) p.hidden = !s; } if (t === 'impact') impactPane(); }
tabs.forEach((b) => { b.onclick = () => openTab(b.dataset.tab); b.onkeydown = (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return; const v = tabs.filter((q) => q.offsetParent), n = v[(v.indexOf(b) + d + v.length) % v.length]; openTab(n.dataset.tab); n.focus(); }; });

function facts(k, i) {
  const o = items(k)[i], r = [], add = (a, b, hot) => { if (b !== null && b !== undefined && b !== '') r.push([a, b, hot]); };
  if (k === 'building') {
    if (o.l) add('Local name', o.l); if (o.n) add('Address', o.a); add('Use', o.use); add('Outline', o.ai ? 'Found by computer in satellite images' : ''); if (HAS.trees) add('Trees within 100 m', `${num(cover(i) * 100)}% of the ground`); add('Built', o.y); add('Height', o.he === 4 ? `About ${num(o.h)} m, the average here by radar` : o.he === 3 ? `About ${num(o.h)} m, by satellite` : o.he === 2 ? `About ${num(o.h)} m, estimated` : o.he === 1 ? `${num(o.h)} m, from its floors` : `${num(o.h)} m`); add('Floors', o.fl && num(o.fl)); add('Homes', o.un ? num(o.un) : null); add('Ground level', `${num(o.g - (city.lift || 0), 1)} m${o.e === 2 ? ', from the ground map' : o.e ? ', taken from the shore' : ''}`);
    if (HAS.water) add(`Floods ${UP}`, m.wetAt[i] > MOST ? `Over ${MOST} m` : `${num(Math.max(0, m.wetAt[i]), rough ? 1 : 2)} m`, m.wetAt[i] < RISK); if (HAS.fire) add('Fire crew drive', Number.isFinite(m.base.secs[i]) ? clock(imp.secs[i]) : 'No route inside this model', imp.secs[i] > m.base.secs[i] + 1); add('Nearest substation', city.assets.substation[m.feeder[i]]?.n);
    if (imp.depth[i] > 0) add('Water at the door now', `${num(imp.depth[i], 1)} m`, 1); if (imp.noWater[i]) add('Mains water', 'Off', 1); if (imp.noPower[i]) add('Power', 'Off', 1);
  } else if (k === 'quarter') r.push(...quarterFacts(i));
  else if (k === 'street') {
    if (o.l_) add('Local name', o.l_); add('Block', blockOf(o)); add('Type', { motorway: 'Highway', trunk: 'Major road', primary: 'Main street', secondary: 'Main street', tertiary: 'Local connector', pedestrian: 'Pedestrian street, used by fire crews', footway: 'Footpath', path: 'Trail', steps: 'Steps', track: 'Track', cycleway: 'Cycle path', service: 'Service road' }[o.k] || 'Local street'); add('Length', `${num(o.l)} m`); add('Direction', o.o ? 'One way' : 'Two way'); add('Structure', o.lv > 0 ? 'Bridge or raised' : o.lv < 0 ? 'Tunnel' : null);
    add('Buildings served', num(m.at.b.filter((b) => b.seg === i).length)); add('State', sc.closed.has(i) ? 'Closed by you' : imp.segDepth[i] >= IMPASSABLE ? `Under ${num(imp.segDepth[i], 1)} m of water` : 'Open', imp.blocked.has(i));
  } else if (k === 'bikes') { add('Bikes', o.bikes); add('Of those, electric', o.ebikes); add('Free docks', o.free); add('Capacity', o.cap); add('Reading', live.bikes.at && ago(live.bikes.at)); }
  else if (k === 'traffic') { add('Speed', `${o.kmh} km/h`); add('Published', `${when(new Date(o.at))}, ${ago(new Date(o.at))}`, Date.now() - new Date(o.at) > 36e5); }
  else {
    if (o.l) add('Local name', o.l); if (o.cat) add('Listed as', o.cat[0].toUpperCase() + o.cat.slice(1)); if (o.m2) add('Panel area', `${num(o.m2)} m²`); add('Ground level', `${num(city.lift ? o.g - city.lift : Math.max(0, o.g), 1)} m`); const w = floodAt(o); if (HAS.water) add(`Floods ${UP}`, w > MOST ? `Over ${MOST} m` : `${num(Math.max(0, w), rough ? 1 : 2)} m`, w < RISK);
    if (k === 'hydrant') add('Mains water', imp.hydrantOut[i] ? 'Off' : 'On', imp.hydrantOut[i]);
    if (k === 'substation') { const served = m.feeder.filter((f) => f === i).length; add('Buildings nearest to it', served ? num(served) : 'None, it feeds the subway'); add('State', imp.down.has(i) ? 'Offline' : 'Online', imp.down.has(i)); }
  }
  return r;
}
/** What stands inside a sector: counted from the model, not from a census. */
const inRing = (r, x, z) => { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > z) !== (r[j + 1] > z) && x < (r[j] - r[i]) * (z - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; };
const known = new Map();
function quarterFacts(i) {
  const q = city.quarters[i]; if (!known.has(i)) {
    const r = q.ring.map((v) => v / 10), b = [1e9, -1e9, 1e9, -1e9]; r.forEach((v, k) => { const o = k % 2 * 2; b[o] = Math.min(b[o], v); b[o + 1] = Math.max(b[o + 1], v); }); const inside = (x, z) => x > b[0] && x < b[1] && z > b[2] && z < b[3] && inRing(r, x, z), list = []; let area = 0, top = 0;
    city.buildings.forEach((o, k) => { const [x, z] = o.c; if (counted(k) && inside(x, z)) { list.push(k); area += o.m2; top = Math.max(top, o.h); } }); let cells = 0, green = 0; const T = city.trees; if (T) for (let z = b[2]; z < b[3]; z += 20) for (let x = b[0]; x < b[1]; x += 20) if (inside(x, z)) { cells++; const u = Math.floor((x - T.x0) / T.cell), v = Math.floor((z - T.z0) / T.cell); if (u >= 0 && v >= 0 && u < T.nx && v < T.nz && T.h[v * T.nx + u]) green++; }
    known.set(i, { list, area, top, green: cells ? green / cells : 0, places: Object.values(city.places).reduce((n, l) => n + l.filter((o) => inside(o.x, o.z)).length, 0), schools: city.assets.school.filter((o) => inside(o.x, o.z)).length });
  }
  const k = known.get(i), t = k.list.map((j) => imp.secs[j]).filter(Number.isFinite).sort((a, b) => a - b), wet = k.list.filter((j) => imp.depth[j] > 0).length, off = k.list.filter((j) => imp.noPower[j]).length;
  return [['Size', `${num(q.ha)} hectares`], ['Buildings', num(k.list.length)], ['Ground covered by them', `${num(k.area / q.ha / 100)}%`], ['Tallest', k.top ? `${num(k.top)} m` : 'None'], ['Under trees', `${num(k.green * 100)}%`], ['Schools', num(k.schools)], ['Places listed', num(k.places)], ...(HAS.fire && t.length ? [['Typical fire crew drive', clock(t[t.length >> 1])]] : []), ...(wet ? [['Buildings with water now', num(wet), 1]] : []), ...(off ? [['Buildings without power now', num(off), 1]] : [])];
}
const factList = (r) => `<dl class="facts">${r.map(([a, b, hot]) => `<div><dt>${esc(a)}</dt><dd${hot ? ' class="hot"' : ''}>${esc(b)}</dd></div>`).join('')}</dl>`;
const drafts = new Map(), keyOf = (s) => `${s.kind}:${items(s.kind)[s.i].id}`;
const selectedPane = () => keep($('p-selected'), drawSelected);
function drawSelected() {
  const p = $('p-selected');
  if (!sel) {
    p.innerHTML = `<h3>Click anything in the city</h3><p>Pick a building, a street or a marker to see its record and test an event on it. Or start with one of these.</p><div class="tries">${TRIES.map(([c, t]) => `<button type="button" class="text" data-try="${esc(c)}">${esc(t)}</button>`).join('')}</div>`;
    p.querySelectorAll('[data-try]').forEach((b) => { b.onclick = () => run(b.dataset.try); }); return;
  }
  const { kind: k, i } = sel, act = [];
  if (k === 'building') act.push(sc.fire === i ? ['End the fire', () => { sc.fire = null; }] : ['Start a fire here', () => startFire(i, true), 'impact']);
  if (k === 'street') { act.push(sc.closed.has(i) ? ['Reopen this block', () => sc.closed.delete(i)] : ['Close this block', () => sc.closed.add(i), 'impact']); if (m.isMain(city.segs[i])) act.push(sc.burst.has(i) ? ['Repair the main', () => sc.burst.delete(i)] : ['Burst the water main', () => { sc.burst.add(i); setLayer('mains', true); }, 'impact']); }
  if (k === 'substation') act.push(sc.down.has(i) ? ['Bring back online', () => sc.down.delete(i)] : ['Take offline', () => sc.down.add(i), 'impact']);
  p.innerHTML = `<div><h3>${esc(name(k, i))}</h3><p class="kind">${KIND[k]}</p></div>${act.length ? `<div class="btns">${act.map((a, q) => `<button type="button" class="btn${q ? ' btn--line' : ''}" data-act="${q}">${a[0]}</button>`).join('')}</div>` : ''}${factList(facts(k, i))}${k === 'quarter' ? '' : `<div class="btns"><button type="button" class="btn btn--line" id="goto">Directions to here</button>${k === 'building' ? '<button type="button" class="btn btn--line" id="stand">Stand outside</button>' : ''}</div>`}
    <form id="addjob" class="field" novalidate><label for="note">Add to the work list</label><textarea id="note" name="note" maxlength="280" placeholder="What needs doing here?" aria-describedby="nhelp"></textarea><p class="help" id="nhelp" aria-live="polite"></p><div class="btns"><button type="submit" class="btn btn--line">Add job</button><button type="button" class="btn btn--line" id="unsel">Deselect</button></div></form>`;
  p.querySelectorAll('[data-act]').forEach((b) => { b.onclick = () => { const a = act[b.dataset.act]; change(a[1], a[2]); }; });
  const draft = keyOf(sel); $('note').value = drafts.get(draft) || ''; $('note').oninput = (e) => drafts.set(draft, e.target.value);
  $('unsel').onclick = () => select(null);
  if ($('goto')) $('goto').onclick = () => { const q = at(k, i); tools.to(q[0], q[2], name(k, i)); }; if ($('stand')) $('stand').onclick = () => tools.stand(i);
  $('addjob').onsubmit = (e) => { e.preventDefault(); const t = $('note'), v = t.value.trim(); if (!v) { t.setAttribute('aria-invalid', 'true'); $('nhelp').textContent = 'Write what needs doing first.'; return t.focus(); } jobs.unshift({ id: Date.now().toString(36), place: spec.id, kind: k, ref: items(k)[i].id, name: name(k, i), note: v, at: new Date().toISOString(), done: false }); drafts.delete(draft); saveJobs(); openTab('list'); $('t-list').focus(); };
}
/** Flies to whatever is selected and frames it. */
function show() { const q = at(sel.kind, sel.i), b = sel.kind === 'building' && city.buildings[sel.i]; view.focus(q[0], b ? q[1] - b.h / 2 : q[1], q[2], b ? b.h : sel.kind === 'quarter' ? Math.sqrt(city.quarters[sel.i].ha * 1e4) / 2.4 : 90); }
function select(p, fly) {
  sel = p && items(p.kind)?.[p.i] ? { ...p, id: items(p.kind)[p.i].id } : null;
  if (sel) { const l = layerOf(sel.kind); if (!on[l]) setLayer(l, true); if (fly) show(); openTab('selected'); }
  paint(); selectedPane(); callout(); saveUrl(); view.draw();
}

const LOSS = [
  HAS.water && ['Buildings with water at the door', () => rows('building', imp.depth, (d) => `${num(d, 1)} m`), 'wet-2'],
  HAS.fire && ['Buildings fire crews cannot reach', () => rows('building', imp.cutOff, () => 'No route'), 'cut'],
  ['Buildings without mains water', () => rows('building', imp.noWater, () => 'Off'), 'nowater'],
  HAS.power && ['Buildings without power', () => rows('building', imp.noPower, () => 'Off'), 'nopower'],
  HAS.fire && ['Buildings reached over 30 s later', () => rows('building', imp.slower.map((s) => s > 30 ? s : 0), (s) => `+${clock(s)}`), 'cut'],
  ['Street blocks shut', () => rows('street', city.segs.map((_, i) => imp.blocked.has(i) ? imp.segDepth[i] || 1e-6 : 0), (d) => d >= IMPASSABLE ? `${num(d, 1)} m` : 'Closed'), 'wet-2'],
  HAS.water && HAS.subway && [`${FULL ? 'Stations' : `${metro} entrances`} with water`, () => rows('subway', imp.subwayWet, () => 'Wet'), 'wet-2'],
  HAS.hydrant && ['Hydrants without water', () => rows('hydrant', imp.hydrantOut, () => 'Dry'), 'nowater'],
  HAS.power && ['Substations offline', () => rows('substation', city.assets.substation.map((_, i) => imp.down.has(i)), () => 'Offline'), 'cut'],
  ['Buildings inside the fire cordon', () => (imp.fire?.cordon || []).filter(counted).map((i) => ['building', i, `${CORDON} m`]), 'cut'],
].filter(Boolean);
const rows = (k, arr, f) => arr.map((v, i) => [v, i]).filter((r) => r[0] && (k !== 'building' || counted(r[1]))).sort((a, b) => b[0] - a[0]).map(([v, i]) => [k, i, f(v)]);
function events() {
  const e = []; if (sc.level !== null) e.push([stormAt !== null ? `Sandy, ${stormTime(stormAt)}` : `${Wd} ${FULL ? 'up' : 'at'} ${num(sc.level, 2)} m`, () => { stopStorm(); stormAt = null; sc.level = null; }]);
  if (sc.fire !== null) e.push([`Fire at ${name('building', sc.fire)}`, () => { sc.fire = null; }]);
  const by = new Map(); for (const i of sc.closed) { const n = name('street', i); (by.get(n) || by.set(n, []).get(n)).push(i); }
  for (const [n, l] of by) e.push([`${n} closed, ${l.length > 1 ? plural(l.length, 'block') : blockOf(city.segs[l[0]]) || '1 block'}`, () => l.forEach((i) => sc.closed.delete(i))]);
  for (const i of sc.burst) e.push([`Main burst, ${name('street', i)}${blockOf(city.segs[i]) ? ', ' + blockOf(city.segs[i]) : ''}`, () => sc.burst.delete(i)]);
  for (const i of sc.down) e.push([`${name('substation', i)} offline`, () => sc.down.delete(i)]);
  return e;
}
const more = new Set(); let about = false;
const impactPane = (playing) => keep($('p-impact'), () => drawImpact(playing));
function drawImpact(playing) {
  const p = $('p-impact');
  if (isQuiet(sc)) { p.innerHTML = `<h3>Nothing is happening</h3><p>${[HAS.water && `Raise the ${W}`, `${HAS.water ? 'close' : 'Close'} a street`, HAS.power ? 'take a substation offline' : 'burst a main'].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' or $1')}, and the losses are counted here.</p>${TRIES[0] ? `<div><button type="button" class="btn" id="tryflood">${esc(sandy ? 'Flood to the Sandy peak' : TRIES[0][1])}</button></div>` : ''}`; if (TRIES[0]) $('tryflood').onclick = () => run(TRIES[0][0]); return; }
  const ev = events(), f = imp.fire, losses = LOSS.map(([t, g], i) => [t, g(), i]), some = losses.filter((l) => l[1].length);
  // While the storm plays, only the numbers change, so nothing under the pointer or the keyboard is replaced.
  if (playing && lens === null && p.querySelectorAll('[data-loss]').length === LOSS.length) { p.querySelector('[data-ev="0"]')?.previousElementSibling.replaceChildren(ev[0]?.[0] || ''); losses.forEach(([, l, i]) => { const d = p.querySelector(`[data-loss="${i}"]`); d.querySelector('b').textContent = num(l.length); d.classList.toggle('loss--none', !l.length); }); return; }
  p.innerHTML = `<div><h2>Happening now</h2><ul class="events">${ev.map(([t], i) => `<li><span>${esc(t)}</span><button type="button" class="icon" data-ev="${i}" aria-label="Remove: ${esc(t)}">${X}</button></li>`).join('')}</ul>${sc.burst.size ? `<label class="check"><input type="checkbox" id="stuck" name="stuck"${sc.stuck ? ' checked' : ''}>Valves stick, so the next mains shut too</label>` : ''}</div>
    ${f ? `<div><h2>Fire response</h2>${factList([...(HAS.fire ? [['Crew', f.route ? city.assets.fire[f.route.station].n : 'No crew can get there', !f.route], ['Drive time', clock(f.secs), f.secs > f.base + 1]] : [['Crew', 'No fire station is mapped in this area']]), ...(f.secs > f.base + 1 && Number.isFinite(f.base) ? [['On a normal day', clock(f.base)]] : []), ...(HAS.hydrant ? [[`Working hydrants within ${HYDRANT_REACH} m`, num(f.hydrants.length), !f.hydrants.length]] : []), ...(f.hydrantsLost ? [['Hydrants lost to the burst main', num(f.hydrantsLost), 1]] : [])])}</div>` : ''}
    <div><h2>What the city loses</h2><p class="note">Open one to see it alone on the map.</p>${losses.map(([t, l, i]) => { const n = more.has(i) ? 200 : 8; return `<details class="loss${l.length ? '' : ' loss--none'}" data-loss="${i}"${lens === i ? ' open' : ''}><summary>${t}<b>${num(l.length)}</b></summary>${lens !== i ? '' : l.length ? `<ul>${l.slice(0, n).map(([k, q, v]) => `<li><button type="button" class="text" data-go="${k}:${q}">${esc(name(k, q))}</button><span>${esc(v)}</span></li>`).join('')}</ul>${l.length > n ? n === 8 ? `<button type="button" class="text more" data-more="${i}">Show ${num(Math.min(200, l.length) - 8)} more</button>` : `<p class="note">${num(l.length - 200)} more in the CSV.</p>` : ''}` : '<p class="note">None in this scenario.</p>'}</details>`; }).join('')}</div>
    <div class="btns"><button type="button" class="btn" id="csv"${some.length ? '' : ' disabled'}>Download CSV</button><button type="button" class="btn btn--line" id="share">Copy link</button></div><p class="note" id="shared" role="status"></p>
    <details class="about"${about ? ' open' : ''}><summary>How this is worked out</summary><div>${HAS.water ? `<p class="note">${FULL ? `The model lifts ${RISING} by the chosen amount, and the water spreads into each ${m.cell} m cell it can reach.${city.rise === 'all' ? ' All of it rises together, which a real storm would not do.' : ''} Low ground that flood walls keep dry today floods here. It ignores` : `Water spreads from the ${W} into every 5 m cell it can reach below the chosen level. It ignores`} waves, pumps, drains, flood walls and how long the water takes to arrive.${BARE ? ' The ground below 30 m is a satellite map with roofs and trees taken out. Its makers found it half a metre out on average, and it can be further out here, so real floods will differ.' : rough ? ' The ground was measured from space, which can be several metres out and can mistake roofs for ground, so real floods will differ.' : ''}${city.decks ? ` The ${plural(city.decks, 'building')} standing over the water ${city.decks === 1 ? 'is' : 'are'} taken to be on a deck 2 m above it.` : ''}</p>` : `<p class="note">${DRY}</p>`}<p class="note">${HAS.water ? `A street shuts at ${IMPASSABLE} m of water. ` : ''}${HAS.fire ? `Drive times use the street network at 80% of the speed limit, with no traffic or call-handling time. Crews may drive against one-way signs. On a block you closed they walk the last part at ${ON_FOOT} m a second. The model has only the ${plural(city.assets.fire.length, 'fire station')} mapped inside this area.` : 'OpenStreetMap has no fire station inside ' + HERE + ', so drive times are not worked out.'}</p><p class="note">Water mains${HAS.power ? ' and power areas are' : ' are'} modelled: one main per street with a valve at each junction${HAS.power ? ', and each building on its nearest substation' : ''}. The real networks are not public.${HAS.power && HAS.water ? ' A substation trips when water reaches it.' : ''}</p><p class="note">Use this to compare scenarios, not to make safety decisions.</p></div></details>`;
  p.querySelectorAll('[data-ev]').forEach((b) => { b.onclick = () => change(ev[b.dataset.ev][1]); });
  p.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => { const [k, i] = b.dataset.go.split(':'); stopStorm(); select({ kind: k, i: +i }, true); }; });
  p.querySelectorAll('[data-loss]').forEach((d) => { d.firstElementChild.onclick = (e) => { e.preventDefault(); stopStorm(); const i = +d.dataset.loss; setLens(lens === i ? null : i); }; });
  p.querySelectorAll('[data-more]').forEach((b) => { b.onclick = () => { more.add(+b.dataset.more); impactPane(); $('panel').focus({ preventScroll: true }); }; }); p.querySelector('.about').ontoggle = (e) => { about = e.target.open; };
  if ($('stuck')) $('stuck').onchange = (e) => change(() => { sc.stuck = e.target.checked; });
  $('csv').onclick = () => csv('citytwin-impact.csv', [['Loss', 'Type', 'Name', 'Address or block', 'Detail', 'Asset ID'], ...losses.flatMap(([t, l]) => l.map(([k, i, v]) => [t, KIND[k], name(k, i), k === 'building' ? items(k)[i].a : k === 'street' ? blockOf(items(k)[i]) : '', v, items(k)[i].id]))]);
  $('share').onclick = async () => { saveUrl(); try { await navigator.clipboard.writeText(location.href); $('shared').textContent = 'Link copied. It opens this exact scenario.'; } catch { $('shared').textContent = 'Copy the address from your browser bar. It holds this scenario.'; } };
}
function csv(file, data) {
  const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t]/.test(s) && !/^[+-]?\d/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + data.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })); a.download = file; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1e3);
}

// ---- work list, kept in this browser
let jobs = []; try { const v = JSON.parse(localStorage.getItem('citytwin.jobs')); if (Array.isArray(v)) jobs = v; } catch {}
let undo = null; const here = (j) => (j.place || 'new-york') === spec.id; // jobs from before the picker belong to New York
function saveJobs() { let ok = true; try { localStorage.setItem('citytwin.jobs', JSON.stringify(jobs)); } catch { ok = false; } listPane(ok); }
function listPane(ok = true) {
  const mine = jobs.filter(here), n = mine.filter((j) => !j.done).length; $('t-list').textContent = n ? `Work list (${n})` : 'Work list';
  const p = $('p-list'), bin = undo ? `<p role="status">Job deleted. <button type="button" class="text" id="undo">Undo</button></p>` : '';
  if (!mine.length) { p.innerHTML = `${bin}<h3>No jobs yet</h3><p>Select a building, street or asset and write what needs doing. Jobs are kept in this browser, city by city.</p>`; }
  else {
    p.innerHTML = `${bin}<div>${mine.map((j) => `<div class="job"${j.done ? ' data-done' : ''}><div><button type="button" class="text" data-find="${j.id}">${esc(j.name)}</button><p>${esc(j.note)}</p><p class="meta">${KIND[j.kind] || ''}, added ${when(new Date(j.at))}</p></div><div class="job__do"><button type="button" class="btn btn--line" data-done="${j.id}" aria-pressed="${j.done}">Done</button><button type="button" class="icon" data-del="${j.id}" aria-label="Delete job at ${esc(j.name)}">${X}</button></div></div>`).join('')}</div><div class="btns"><button type="button" class="btn" id="jobcsv">Download CSV</button></div><p class="note">${ok ? 'Kept in this browser only.' : 'This browser would not save the list, so download it before you leave.'}</p>`;
    p.querySelectorAll('[data-find]').forEach((b) => { b.onclick = () => { const j = jobs.find((q) => q.id === b.dataset.find), i = (items(j.kind) || []).findIndex((o) => o.id === j.ref); if (i >= 0) select({ kind: j.kind, i }, true); }; });
    p.querySelectorAll('button[data-done]').forEach((b) => { b.onclick = () => { const j = jobs.find((q) => q.id === b.dataset.done); j.done = !j.done; undo = null; saveJobs(); p.querySelector(`button[data-done="${j.id}"]`)?.focus(); }; });
    p.querySelectorAll('[data-del]').forEach((b) => { b.onclick = () => { const i = jobs.findIndex((q) => q.id === b.dataset.del); undo = [i, jobs.splice(i, 1)[0]]; saveJobs(); $('undo').focus(); }; });
    $('jobcsv').onclick = () => csv('citytwin-work-list.csv', [['Asset', 'Type', 'Reference', 'Job', 'Added', 'Done'], ...mine.map((j) => [j.name, KIND[j.kind], j.ref, j.note, j.at, j.done ? 'Yes' : 'No'])]);
  }
  if ($('undo')) $('undo').onclick = () => { jobs.splice(undo[0], 0, undo[1]); undo = null; saveJobs(); };
}

// ---- labels over the city
const spots = FULL ? (spec.tour || []).map((t) => { const x = (t.at[1] - city.origin.lon) * city.origin.mx, z = -(t.at[0] - city.origin.lat) * city.origin.my, b = view.standing(x, z); return [() => [x, b < 0 ? view.height(x, z) + 14 : city.buildings[b].g + city.buildings[b].h, z], t.n]; }) : marks.map((i) => [() => view.place('building', i), name('building', i), i]);
const tag = (t, c = 'label') => { const d = document.createElement('div'); d.className = c; d.innerHTML = `<span>${esc(t)}</span>`; $('labels').append(d); return d; };
const labelEls = spots.map(([p, t, i]) => [i, tag(t), p()]), areaEls = (city.quarters || []).map((q, i) => { const d = tag(q.n, 'area'); d.firstChild.onclick = () => select({ kind: 'quarter', i }); return [i, d, at('quarter', i), q.rank]; });
const wide = new Map(); // label widths, measured once so moving the camera stays cheap
const callEl = document.createElement('div'); callEl.className = 'label label--on'; callEl.hidden = true; $('labels').append(callEl);
function callout() { callEl.hidden = !sel; if (sel) callEl.innerHTML = `<span>${esc(name(sel.kind, sel.i))}</span>`; }
function placeLabels() {
  if (!view) return; const put = (d, p) => { const s = view.screen(p); d.style.visibility = s.on ? 'visible' : 'hidden'; if (s.on) d.style.transform = `translate(${s.x.toFixed(1)}px, ${(s.y - (d === callEl ? 40 : 28)).toFixed(1)}px)`; return s; };
  const taken = $('strip').hidden ? [] : [[0, 0, 420, 72]], size = (d) => { if (!wide.get(d)) wide.set(d, d.firstChild.offsetWidth || 60); return wide.get(d); }, free = (b) => taken.every((t) => b[0] > t[2] || b[2] < t[0] || b[1] > t[3] || b[3] < t[1]); const D = view.span(); if (sel) { const s = put(callEl, at(sel.kind, sel.i)), w = callEl.firstChild?.offsetWidth || 180, flip = s.x + w + 8 > $('city').clientWidth; callEl.classList.toggle('label--flip', flip); taken.push(flip ? [s.x - w - 6, s.y - 104, s.x + 4, s.y] : [s.x - 4, s.y - 104, s.x + w + 10, s.y]); }
  for (const [i, d, p] of labelEls) { const s = put(d, p), b = [s.x, s.y - 78, s.x + size(d) + 6, s.y - 50]; if (!s.on || view.eye || i !== undefined && sel?.kind === 'building' && sel.i === i || b[2] > $('city').clientWidth || !free(b)) d.style.visibility = 'hidden'; else taken.push(b); }
  for (const [i, d, p, rank] of areaEls) { if (!quartersOn || view.eye || D > (rank === 1 ? 24000 : rank === 3 ? 8000 : 3200) || (rank === 1 && D < 900)) { d.style.visibility = 'hidden'; continue; } const s = view.screen(p), w = size(d) / 2 + 3, b = [s.x - w, s.y - 14, s.x + w, s.y + 14]; if (!s.on || b[0] < 0 || b[2] > $('city').clientWidth || !free(b)) { d.style.visibility = 'hidden'; continue; } d.style.visibility = 'visible'; d.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px)`; taken.push(b); }
}
function hover(p, x, y) { const t = $('tip'); if (!p || (sel && p.kind === sel.kind && p.i === sel.i)) { t.hidden = true; return; } const r = $('city').getBoundingClientRect(); t.textContent = name(p.kind, p.i); t.hidden = false; t.style.transform = `translate(${Math.min(x - r.left + 14, r.width - t.offsetWidth - 8)}px, ${Math.max(8, y - r.top - 30)}px)`; }

// ---- the command box
const q = $('q'), hits = $('hits'); let found = [], cur = -1;
function say(html, buttons = []) { const a = $('answer'); a.innerHTML = `<p>${html}</p><div class="btns">${buttons.map((b, i) => `<button type="button" class="btn btn--line" data-b="${i}">${esc(b[0])}</button>`).join('')}<button type="button" class="btn btn--line" id="shut">Close</button></div>`; a.hidden = false; $('shut').onclick = () => { a.hidden = true; }; a.querySelectorAll('[data-b]').forEach((b) => { b.onclick = () => buttons[b.dataset.b][1](); }); }
function run(text) {
  const x = parse(text, index); $('answer').hidden = true; closeHits();
  if (!x) { const h = search(index, text, 1)[0]; if (h) return choose(h); return say(`Nothing here matches “${esc(text)}”. I can search names and addresses, and I understand commands like ${(spec.nyc ? ['flood 3 m', 'close Wall Street', 'fire at Woolworth'] : TRIES.slice(0, 3).map((t) => t[0])).map((t) => `“${esc(t)}”`).join(', ')}${HAS.water ? ' or “how many buildings flood at 2 m?”' : ''}.`.replace(/\?”\.$/, '?”')); }
  if (!HAS.water && (['level', 'tide', 'peak', 'sandy', 'first'].includes(x.do) || x.cause === 'flood')) return say(DRY);
  if (!sandy && (x.do === 'peak' || x.do === 'sandy' || x.sandy)) return say('The Hurricane Sandy record belongs to New York. Open that city to replay it.', [['Choose a city', openPlaces]]);
  if (x.do === 'clear') return clear();
  if (x.do === 'miss') return say(`There is no ${x.what} called “${esc(x.q)}” in this part of the city.`);
  if (x.do === 'level') { setLevel(x.level); openTab('impact'); if (x.capped) say(`The model stops at ${MOST} m, so that is what is shown.`); return; }
  if (x.do === 'status') { const s = x.street.segs, by = s.filter((i) => sc.closed.has(i)).length, wet = s.filter((i) => imp.segDepth[i] >= IMPASSABLE).length; return say(by || wet ? `${esc(x.street.label)}: ${[by && `you closed ${plural(by, 'block')}`, wet && `${plural(wet, 'block')} under water`].filter(Boolean).join(', ')}, out of ${num(s.length)}.` : `${esc(x.street.label)} is open in this scenario. The model has no live road closures.`); }
  if (x.do === 'peak') { stopStorm(); stormTo(peakI); return openTab('impact'); }
  if (x.do === 'sandy') { openTab('impact'); if (!timer) playStorm(); return; }
  if (x.do === 'close' || x.do === 'open') {
    const segs = x.between ? between(city, x.street.segs, x.between) : x.street.segs; if (!segs.length) return say(`${esc(x.street.label)} has no block between those two streets.`);
    change(() => segs.forEach((i) => sc.closed[x.do === 'open' ? 'delete' : 'add'](i)), 'impact'); const p = view.place('street', segs[segs.length >> 1]); return view.focus(...p, 160);
  }
  if (x.do === 'burst') { const n = (i) => m.at.b.filter((b) => b.seg === i).length, i = x.street.segs.filter((s) => m.isMain(city.segs[s])).sort((a, b) => n(b) - n(a))[0]; if (i === undefined) return say(`${esc(x.street.label)} is a bridge, tunnel or highway, so no main is modelled under it.`); change(() => { sc.burst.add(i); setLayer('mains', true); }, 'impact'); return view.focus(...view.place('street', i), 90); }
  if (x.do === 'down') { change(() => sc.down.add(x.i), 'impact'); return view.focus(...view.place('substation', x.i), 160); }
  if (x.do === 'fire') { return startFire(x.i); }
  if (x.do === 'tide') { const t = live.tide; if (!spec.tide) return say(`There is no live gauge for the ${W} here. The model starts from its usual level.`); return say(t?.state === 'ok' ? `The ${W} stood at ${num(t.value.level, 2)} m at ${spec.tide.name} ${ago(t.at)}.${t.value.high ? ` High tide of ${num(t.value.high.level, 2)} m is due ${when(t.value.high.at)}, your time.` : ''}` : `The tide gauge at ${spec.tide.name} is not answering right now.`); }
  if (x.do === 'first') { const at = x.kind === 'building' ? m.wetAt : items(x.kind).map((o, i) => x.kind === 'street' ? Math.min(...m.segSamples[i].map((c) => m.spill[c] / 100)) : floodAt(o)), i = at.reduce((b, v, k) => v < at[b] ? k : b, 0); return say(!(at[i] <= MOST) ? `None of them flood below ${MOST} m.` : `${esc(name(x.kind, i))} floods first, ${UP} ${num(Math.max(0, at[i]), 2)} m.`, [['Show it', () => select({ kind: x.kind, i }, true)]]); }
  if (x.do === 'count' && x.cause !== 'flood') {
    if (x.cause === 'power' && !HAS.power || x.cause === 'cutoff' && !HAS.fire) return say(`OpenStreetMap has no ${x.cause === 'power' ? 'substation' : 'fire station'} inside ${HERE}, so that is not worked out here.`);
    const n = x.kind === 'hydrant' ? count(imp.hydrantOut) : x.kind === 'street' ? imp.blocked.size : tally({ power: imp.noPower, mains: imp.noWater, cutoff: imp.cutOff, closed: [] }[x.cause]); if (x.kind === 'building' && x.cause === 'closed') return say('The model does not hold which buildings are closed.');
    const thing = { building: 'building', street: 'street block', hydrant: 'hydrant' }[x.kind], what = { power: 'without power', mains: 'without mains water', cutoff: 'out of reach of fire crews', closed: 'shut' }[x.cause];
    return say(`In this scenario, ${num(n)} of ${plural(totalOf(x.kind), thing)} ${n === 1 ? 'is' : 'are'} ${what}.${isQuiet(sc) ? ' Nothing is being simulated yet.' : ''}`);
  }
  if (x.do === 'count') {
    const level = x.sandy ? sandy.peak.v : x.level ?? sc.level ?? RISK, r = impact(m, { ...emptyScenario(), level }), l = items(x.kind), wet = l.map((o, i) => x.kind === 'building' ? r.depth[i] > 0 : x.kind === 'street' ? r.segDepth[i] >= IMPASSABLE : x.kind === 'subway' ? r.subwayWet[i] : x.kind === 'hydrant' ? r.hydrantWet[i] : level > floodAt(o));
    const ids = wet.map((w, i) => w && (x.kind !== 'building' || counted(i)) ? i : -1).filter((i) => i >= 0), w = { building: ['building'], street: ['street block'], hospital: ['hospital'], school: ['school'], fire: ['fire station'], police: ['police station'], substation: ['substation'], subway: [FULL ? 'station' : `${metro.toLowerCase()} entrance`], hydrant: ['hydrant'], basin: ['catch basin'] }[x.kind][0];
    const list = ids.length && ids.length <= 5 && x.kind !== 'hydrant' && x.kind !== 'basin' ? `: ${ids.map((i) => esc(name(x.kind, i))).join(', ')}` : '';
    return say(`With the ${W} ${FULL ? 'up' : 'at'} ${num(level, 2)} m, ${num(ids.length)} of ${plural(totalOf(x.kind), w)} ${ids.length === 1 ? 'has' : 'have'} water${list}.`, [['Show it', () => { setLevel(level); openTab('impact'); if (x.kind !== 'building' && x.kind !== 'street') setLayer(layerOf(x.kind), true); }]]);
  }
}
const choose = (h) => { closeHits(); q.value = ''; select({ kind: h.kind, i: h.i }, true); };
function closeHits() { hits.hidden = true; q.setAttribute('aria-expanded', 'false'); q.removeAttribute('aria-activedescendant'); cur = -1; }
function showHits() {
  const t = q.value.trim(); if (!t) return closeHits(); const cmd = parse(t, index), DO = { level: `Raise the ${W}`, sandy: 'Replay the storm', peak: 'Flood to the Sandy peak', close: 'Close', open: 'Reopen', burst: 'Burst a main', down: 'Take offline', fire: 'Start a fire', clear: 'Clear everything', tide: 'Answer', count: 'Answer', first: 'Answer', miss: null };
  found = [...(cmd && DO[cmd.do] ? [{ cmd: t, label: t, note: DO[cmd.do] }] : []), ...search(index, t, 7)]; cur = found.length ? 0 : -1;
  if (!found.length) return closeHits(); hits.innerHTML = found.map((h, i) => `<div class="hit" role="option" id="hit${i}" aria-selected="${i === cur}"><span>${esc(h.label)}</span><span>${esc(h.note)}</span></div>`).join(''); hits.hidden = false; q.setAttribute('aria-expanded', 'true'); q.setAttribute('aria-activedescendant', 'hit0');
  [...hits.children].forEach((d, i) => { d.onpointerdown = (e) => { e.preventDefault(); take(i); }; });
}
function take(i) { const h = found[i]; if (h.cmd) { q.value = ''; run(h.cmd); } else choose(h); }
q.oninput = showHits; q.onfocus = showHits; q.onblur = closeHits;
q.onkeydown = (e) => { if (e.key === 'Escape') { if (hits.hidden) q.value = ''; closeHits(); } const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (d && !hits.hidden) { e.preventDefault(); cur = (cur + d + found.length) % found.length; [...hits.children].forEach((c, i) => c.setAttribute('aria-selected', i === cur)); q.setAttribute('aria-activedescendant', 'hit' + cur); hits.children[cur].scrollIntoView({ block: 'nearest' }); } };
$('cmd').onsubmit = (e) => { e.preventDefault(); const t = q.value.trim(); if (!t) return; if (!hits.hidden && cur >= 0) return take(cur); q.value = ''; run(t); };
addEventListener('keydown', (e) => { if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) { e.preventDefault(); q.focus(); } });

// ---- layers and live readings
$('switches').innerHTML = GROUPS.map(([g, l], q) => `<details${q ? '' : ' open'}><summary>${g}</summary><ul>${l.map(([k, t, n]) => `<li><label><span>${svg(k)}${t}${k === 'mains' ? '<small>Modelled from the streets</small>' : k === 'cars' ? '<small>Simulated, not live</small>' : k === 'traffic' || k === 'bikes' ? `<small id="s-${k}">Connecting…</small>` : ''}</span><span class="num u">${typeof n === 'number' && !['power', 'rail', 'stream'].includes(k) ? num(n) : ''}</span><input type="checkbox" role="switch" id="sw-${k}" name="${k}"${on[k] ? ' checked' : ''}${k === 'traffic' || k === 'bikes' ? ' disabled' : ''}></label></li>`).join('')}</ul></details>`).join('');
LAYERS.forEach(([k]) => { $('sw-' + k).onchange = (e) => setLayer(k, e.target.checked); setLayer(k, on[k]); });
$('colour').onchange = (e) => { colour = e.target.value; tools.clearShade(); paint(); legend(); view.draw(); saveUrl(); };
const day = new Date(city.built).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }), OSM = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>', H = city.heights;
$('sources').innerHTML = FULL ? fullSources() : `<p class="note">Buildings, streets, hydrants, services and names: ${OSM}. What is on the map varies from city to city, and anything nobody has mapped is missing here too.</p><p class="note">Heights: ${num(H.measured)} buildings have one on the map, ${num(H.floors)} are worked out from their floors, and ${num(H.estimated)} are estimated, from measured neighbours where there are any.</p>${city.outlines ? `<p class="note">${num(city.outlines)} buildings that nobody has mapped yet are outlines a computer found in satellite images: <a href="https://github.com/microsoft/GlobalMLBuildingFootprints">Microsoft Global ML Building Footprints</a>, ODbL. They have no names, and some may be wrong or out of date.</p>` : ''}<p class="note">Ground: Terrain Tiles on AWS, from ${rough ? 'satellite measurements that can be several metres out' : 'an aerial survey'}. ${city.water?.sea ? 'Levels are in metres above the sea.' : city.water ? `Levels are in metres above the ${W}, which stands about ${num(city.water.zero)} m above the sea.` : 'Levels are in metres above the lowest ground in this square.'}</p><p class="note">Weather: forecast by <a href="https://www.met.no/en">MET Norway</a>.${spec.tide ? ` Tide: NOAA gauge at ${spec.tide.name}.` : ''}</p><p class="note">City data was collected on ${day}.</p>`;
function fullSources() {
  const a = (u, t) => `<a href="${u}">${t}</a>`, O = city.outlines;
  return `<p class="note">${esc(city.covers)}</p>
  <p class="note">Outlines, streets, land use, power lines and places: ${a('https://overturemaps.org', 'Overture Maps')} release ${esc(city.release)}, which holds ${OSM}. ${num(O.map)} buildings were drawn by people. ${num(O.google)} come from ${a('https://sites.research.google/gr/open-buildings/', 'Google Open Buildings')} (CC BY 4.0) and ${num(O.microsoft)} from Microsoft Building Footprints (ODbL), found by computer in satellite images, so some may be wrong or out of date.</p>
  <p class="note">Heights: ${num(H.measured)} from the map, ${num(H.floors)} worked out from floors${H.satellite ? `, ${num(H.satellite)} read from Google Open Buildings 2.5D (2023), which measures roofs from space` : ''}${H.radar ? `, ${num(H.radar)} set to the average height of their 90 m square in ${a('https://geoservice.dlr.de/web/maps/eoc:wsf3d', 'WSF 3D')} by the German Aerospace Center (radar, about 2012, CC BY 4.0)` : ''}, and ${num(H.estimated)} estimated from the buildings next door.${city.check?.n > 30 ? ` Checked against ${num(city.check.n)} buildings with a mapped height, half of the satellite heights were within ${num(city.check.half, 1)} m.` : ''}</p>
  ${spec.nyc ? `<p class="note">Years, addresses, building use, hydrants and catch basins: ${a('https://opendata.cityofnewyork.us', 'NYC Open Data')}. They cover the New York side only. Bikes: Citi Bike. Traffic speeds: NYC DOT. Hurricane Sandy: the NOAA gauge at the Battery.</p>` : ''}
  <p class="note">Trees: ${a('https://sustainability.atmeta.com/blog/2024/04/22/using-artificial-intelligence-to-map-the-earths-forests/', 'Meta and World Resources Institute')} canopy height, 1 m (CC BY 4.0). Each tree drawn stands for a 10 m square with canopy over 3 m. It is not a count of trunks.</p>
  <p class="note">Ground: ${BARE ? `${a('https://doi.org/10.4121/21997565', 'DeltaDTM')} up to 30 m above the sea (CC BY 4.0), which takes roofs and trees out of a satellite map. Higher up, ` : ''}Terrain Tiles on AWS, from ${rough ? 'satellite measurements that can be several metres out' : 'an aerial survey'}. Places come from public business listings, and some are in the wrong spot or have closed.${city.listed > 12000 ? ` The map shows the surest of the ${num(city.listed)} listed here.` : ''} Windows and lights are drawn for scale, not surveyed.</p>
  <p class="note">Weather: ${spec.nyc ? 'US National Weather Service' : `forecast by ${a('https://www.met.no/en', 'MET Norway')}`}.${spec.tide ? ` Tide: NOAA gauge at ${spec.tide.name}.` : ''} City data was collected on ${day}.</p>`;
}
function liveBar() {
  const c = (t, f, v, wide) => `<div${wide ? ' class="wide"' : ''}><dt>${t}</dt><dd${f?.state === 'error' ? ' class="bad"' : ''}>${!f || f.state === 'loading' ? 'Connecting…' : f.state === 'error' && !f.value ? 'Unavailable' : v()}</dd></div>`, t = live.tide, w = live.weather;
  $('live').innerHTML = (spec.tide ? c(`Tide, ${t?.at ? ago(t.at) : spec.tide.name}`, t, () => `<span class="num">${num(t.value.level, 2)}</span> <span class="u">m</span>`) : '') + c(spec.nyc ? `Air, ${w?.at ? ago(w.at) : 'Manhattan'}` : 'Air, forecast', w, () => w.value.temp === null ? 'No reading' : `<span class="num">${num(w.value.temp)}</span> <span class="u">°C</span>`) + c(spec.nyc ? 'Wind' : 'Wind, forecast', w, () => w.value.wind === null ? 'No reading' : `<span class="num">${num(w.value.wind)}</span> <span class="u">km/h</span>`, 1);
}
const feeds = startLive(city, spec, (id, f) => {
  live[id] = f; liveBar();
  if (id === 'tide' && sc.level === null) { view.setWater(tideNow(), null); water(); }
  if (id === 'bikes' || id === 'traffic') {
    const s = $('s-' + id), sw = $('sw-' + id);
    const was = sel?.kind === id && sel.id; if (f.value) { view.points(id, f.value, 9, 6); sw.disabled = false; sw.parentElement.querySelector('.num').textContent = num(f.value.length); s.textContent = f.state === 'error' ? `Feed down, last read ${ago(f.at)}` : id === 'traffic' && Date.now() - f.at > 36e5 ? `City feed last published ${ago(f.at)}` : `Read ${ago(f.at)}`; setLayer(id, on[id]); if (was) { const i = f.value.findIndex((o) => o.id === was); if (i < 0) select(null); else sel.i = i; } paint(); if (sel?.kind === id) selectedPane(); }
    else s.textContent = 'Feed unavailable';
  }
});
Object.assign(live, feeds); setInterval(liveBar, 30e3);

// ---- the address bar holds the scenario
function saveUrl() {
  const u = new URLSearchParams(keyFor(spec)), id = (k, i) => items(k)[i].id; if (sel && sel.kind !== 'bikes' && sel.kind !== 'traffic') u.set('sel', sel.kind + ':' + id(sel.kind, sel.i)); if (stormAt !== null) u.set('storm', stormAt); else if (sc.level !== null) u.set('level', sc.level);
  if (sc.closed.size) u.set('closed', [...sc.closed].map((i) => id('street', i)).join('.')); if (sc.burst.size) u.set('burst', [...sc.burst].map((i) => id('street', i)).join('.')); if (sc.stuck && sc.burst.size) u.set('stuck', 1); if (sc.down.size) u.set('down', [...sc.down].map((i) => id('substation', i)).join('.')); if (sc.fire !== null) u.set('fire', id('building', sc.fire)); if (colour !== 'plain') u.set('colour', colour);
  history.replaceState(null, '', u.size ? '?' + u : location.pathname);
}
{
  const u = new URLSearchParams(location.search), ix = (k, id) => items(k)?.findIndex((o) => o.id === id) ?? -1, set = (key, k) => new Set((u.get(key) || '').split('.').filter(Boolean).map((id) => ix(k, id)).filter((i) => i >= 0));
  if (sandy && u.has('storm')) { const i = Math.max(0, Math.min(sandy.v.length - 1, parseInt(u.get('storm')) || 0)); stormAt = i; sc.level = sandy.v[i]; } else if (HAS.water && u.has('level') && Number.isFinite(+u.get('level'))) sc.level = Math.max(0, Math.min(MOST, +u.get('level')));
  sc.closed = set('closed', 'street'); sc.burst = set('burst', 'street'); sc.stuck = u.has('stuck'); sc.down = set('down', 'substation'); const f = ix('building', u.get('fire')); if (f >= 0) sc.fire = f; if (MODES[u.get('colour')]) { colour = u.get('colour'); $('colour').value = colour; } if (sc.burst.size) setLayer('mains', true);
  const [k, id] = (u.get('sel') || '').split(/:(.*)/); if (k && KIND[k] && items(k)?.length) { const i = ix(k, id); if (i >= 0) sel = { kind: k, i }; }
  if (sel) { setLayer(layerOf(sel.kind), true); callout(); if (FULL) show(); }
}
$('level').oninput = (e) => { stopStorm(); stormAt = null; sc.level = +e.target.value; recompute(true); }; $('level').onchange = () => recompute();
$('storm').oninput = (e) => { if (timer) { clearInterval(timer); timer = null; } stormTo(+e.target.value, true); }; $('storm').onchange = () => recompute();
$('play').onclick = playStorm; $('zin').onclick = () => view.zoom(0.7); $('zout').onclick = () => view.zoom(1.4); $('zhome').onclick = view.home;
document.querySelectorAll('.cmd input, #colour, .water input, .water button, .zoom button').forEach((e) => { e.disabled = false; });
tools = setupExplore({ view, m, city, spec, name, esc, num, plural, clock, openTab, setLayer, standing: view.standing, repaint: () => { paint(); legend(); view.draw(); }, blocked: () => imp.blocked, imp: () => imp, floodAt, HAS, UP, MOST });
liveBar(); listPane(); recompute(); openTab(sel ? 'selected' : isQuiet(sc) ? 'selected' : 'impact');
q.placeholder = `Search, or try “${spec.nyc ? 'close Wall Street' : (TRIES[1] || TRIES[0] || ['clear'])[0]}”`;
$('load').hidden = true; document.body.dataset.state = 'ready'; if (spec.lost) say('There is no city by that name here, so this is New York.', [['Choose a city', openPlaces]]);
