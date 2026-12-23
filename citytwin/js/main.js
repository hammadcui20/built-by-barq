import { prepare, impact, emptyScenario, isQuiet, IMPASSABLE, HYDRANT_REACH, CORDON, ON_FOOT } from './sim.js';
import { startLive } from './live.js';
import { buildIndex, search, parse, between, TOP } from './command.js';

const $ = (id) => document.getElementById(id), esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (n, d = 0) => n.toLocaleString('en', { minimumFractionDigits: d, maximumFractionDigits: d }), plural = (n, a, b = a + 's') => `${num(n)} ${n === 1 ? a : b}`;
const clock = (s) => !Number.isFinite(s) ? 'No route' : s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${String(Math.round(s % 60) % 60).padStart(2, '0')} s`;
const when = (d) => d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const ago = (d) => { const m = Math.max(0, Math.round((Date.now() - d) / 60e3)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
const X = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 3.5l9 9m0-9l-9 9" stroke="currentColor" stroke-width="1.5"/></svg>';

// ---- load
async function read(url, kind, step) { const r = await fetch(url); if (!r.ok) throw new Error(`${url} answered ${r.status}`); const v = await r[kind](); step(); return v; }
let done = 0; const step = () => { $('bar').value = ++done / 4; };
let city, terrain, sandy, view, m;
try {
  let buf, mod;
  [city, buf, sandy, mod] = await Promise.all([read('data/lower-manhattan.json', 'json', step), read('data/terrain.bin', 'arrayBuffer', step), read('data/sandy.json', 'json', step), import('./scene.js').then((x) => { step(); return x; })]);
  terrain = new Int16Array(buf); m = prepare(city, terrain);
  view = mod.createScene($('city'), m, { onPick: (p) => select(p), onHover: hover, onMove: placeLabels });
} catch (e) {
  document.body.dataset.state = 'error'; console.error(e);
  const gl = /webgl|context/i.test(e.message);
  $('load').innerHTML = `<p>${gl ? 'This browser could not start 3D graphics. Turn on hardware acceleration, or open CityTwin in a recent Chrome, Edge, Firefox or Safari.' : 'The city data did not load. Check your connection, then try again.'}</p><button type="button" class="btn" id="retry">Try again</button>`;
  $('retry').onclick = () => location.reload(); $('p-selected').innerHTML = '<p class="muted">Nothing to show until the city loads.</p>';
  throw e;
}

// ---- what things are called
const KIND = { building: 'Building', street: 'Street', hydrant: 'Hydrant', basin: 'Catch basin', subway: 'Subway entrance', substation: 'Substation', fire: 'Fire station', hospital: 'Hospital', police: 'Police', school: 'School', bikes: 'Bike dock', traffic: 'Traffic sensor' };
const items = (k) => k === 'building' ? city.buildings : k === 'street' ? city.segs : k === 'bikes' || k === 'traffic' ? live[k]?.value || [] : city.assets[k];
const blockOf = (s) => s.f && s.t && s.f !== s.t ? `${s.f} to ${s.t}` : s.f || s.t ? `at ${s.f || s.t}` : null;
// Several buildings can share one address, so those are numbered.
const bName = (() => { const base = city.buildings.map((b) => b.n || b.a || `Building ${b.id.slice(1)}`), of = new Map(), at = new Map(); base.forEach((n) => of.set(n, (of.get(n) || 0) + 1)); return base.map((n) => { if (of.get(n) === 1) return n; at.set(n, (at.get(n) || 0) + 1); return `${n} (${at.get(n)} of ${of.get(n)})`; }); })();
const streetBy = (o) => { let best = '', d = 1e9; for (const s of city.segs) if (s.n) for (let k = 0; k < s.p.length; k += 2) { const e = Math.hypot(s.p[k] - o.x, s.p[k + 1] - o.z); if (e < d) { d = e; best = s.n; } } return best; };
for (const o of city.assets.substation) if (/^substation$/i.test(o.n)) o.n = `Substation near ${streetBy(o)}`;
function name(k, i) {
  const o = items(k)?.[i]; if (!o) return 'Unknown';
  if (k === 'building') return bName[i];
  if (k === 'street') return o.n || (o.k === 'motorway' || o.k === 'trunk' ? 'Unnamed highway ramp' : 'Unnamed street');
  return o.n;
}
const live = {}, index = buildIndex(city, name);

// ---- state
let lens = null, sel = null, sc = emptyScenario(), imp = impact(m, sc), colour = 'plain', stormAt = null, timer = null;
const LAYERS = [['buildings', 'Buildings', city.buildings.length, 1], ['streets', 'Streets', city.segs.length, 1], ['mains', 'Water mains', 'modelled', 0], ['hydrant', 'Hydrants', city.assets.hydrant.length, 0], ['basin', 'Catch basins', city.assets.basin.length, 0], ['subway', 'Subway entrances', city.assets.subway.length, 0], ['services', 'Fire, police, health, schools', ['fire', 'police', 'hospital', 'school'].reduce((n, k) => n + city.assets[k].length, 0), 1], ['substation', 'Substations', city.assets.substation.length, 1], ['bikes', 'Bike docks', 'live', 0], ['traffic', 'Traffic sensors', 'feed', 0]];
const on = Object.fromEntries(LAYERS.map((l) => [l[0], !!l[3]]));
function setLayer(k, v) {
  on[k] = v; const kinds = k === 'services' ? ['fire', 'police', 'hospital', 'school'] : [k];
  if (view.show[k]) view.show[k](v); else kinds.forEach((q) => { if (view.layers[q]) view.layers[q].obj.visible = v; });
  const b = $('sw-' + k); if (b) b.checked = v; view.draw();
}
const layerOf = (k) => ({ building: 'buildings', street: 'streets', fire: 'services', police: 'services', hospital: 'services', school: 'services' })[k] || k;

// ---- colour
const { C } = view, ramp = (t) => { const s = Math.max(0, Math.min(3.999, t * 4)), a = Math.floor(s); return C['ramp-' + (a + 1)].clone().lerp(C['ramp-' + (a + 2)], s - a); };
const wetColour = (d) => d < 0.5 ? C['wet-1'] : d < 1.2 ? C['wet-2'] : C['wet-3'];
const times = m.base.secs.filter(Number.isFinite).sort((a, b) => a - b), slow = times[Math.floor(times.length * 0.95)];
const feeders = [...new Set(m.feeder)];
const MODES = {
  plain: { c: (i) => view.plain[i], k: [] },
  year: { c: (i) => { const y = city.buildings[i].y; return y ? ramp((y - 1880) / 140) : C.unknown; }, k: [['ramp-1', 'Before 1900'], ['ramp-3', 'Around 1950'], ['ramp-5', 'Since 2010'], ['unknown', 'Not recorded']] },
  wet: { c: (i) => { const w = m.wetAt[i]; return w < 2 ? C['wet-3'] : w < 3 ? C['wet-2'] : w < sandy.peak.v ? C['wet-1'] : view.plain[i]; }, k: [['wet-3', 'Under 2 m'], ['wet-2', '2 to 3 m'], ['wet-1', `3 to ${sandy.peak.v.toFixed(2)} m, the Sandy peak`], ['city-build', 'Dry at the Sandy peak']] },
  fire: { c: (i) => Number.isFinite(imp.secs[i]) ? ramp(1 - imp.secs[i] / slow) : C.cut, k: [['ramp-5', 'Closest'], ['ramp-1', `${clock(slow)} or more`], ['cut', 'No route']] },
  power: { c: (i) => ramp(feeders.indexOf(m.feeder[i]) / Math.max(1, feeders.length - 1)), k: feeders.map((f, i) => [['ramp-1', 'ramp-3', 'ramp-5'][Math.round(i * 2 / Math.max(1, feeders.length - 1))], city.assets.substation[f].n]) },
};
function paint() {
  const quiet = isQuiet(sc), only = {}; if (!quiet && lens !== null) for (const [k, i] of LOSS[lens][1]()) (only[k] ??= new Set()).add(i);
  const cordon = new Set(imp.fire?.cordon), route = new Set(imp.fire?.route?.segs);
  city.buildings.forEach((_, i) => {
    let c = MODES[colour].c(i);
    if (!quiet && lens !== null) c = only.building?.has(i) ? C[LOSS[lens][2]] : view.plain[i];
    else if (!quiet) c = imp.fire?.building === i ? C.nowater : imp.depth[i] > 0 ? wetColour(imp.depth[i]) : imp.cutOff[i] || cordon.has(i) ? C.cut : imp.noWater[i] ? C.nowater : imp.noPower[i] ? C.nopower : c;
    if (sel?.kind === 'building' && sel.i === i && sc.fire !== i) c = C.accent; view.paintBuilding(i, c);
  });
  city.segs.forEach((s, i) => {
    view.paintStreet(i, sel?.kind === 'street' && sel.i === i ? C.accent : route.has(i) ? C.accent : sc.closed.has(i) ? C.cut : imp.segDepth[i] >= IMPASSABLE ? C['wet-2'] : C['city-street']);
    view.paintMain(i, sc.burst.has(i) ? C.nowater : imp.dry.has(i) ? C.nowater : C.main);
  });
  view.overlay([...[...route].filter((i) => !sc.closed.has(i)).map((i) => [i, C.accent]), ...[...sc.closed].map((i) => [i, C.cut]), ...[...sc.burst].map((i) => [i, C.nowater]), ...(sel?.kind === 'street' ? [[sel.i, C.accent]] : [])]);
  const down = { hydrant: (i) => imp.hydrantOut[i] ? C.nowater : imp.hydrantWet[i] ? C['wet-2'] : null, subway: (i) => imp.subwayWet[i] ? C['wet-2'] : null, substation: (i) => imp.down.has(i) ? C.cut : null, fire: (i) => imp.stationsOut.has(i) ? C['wet-2'] : null };
  for (const k in view.layers) view.layers[k].list.forEach((_, i) => view.tintPoint(k, i, sel?.kind === k && sel.i === i ? C.accent : down[k]?.(i) || (k === 'hydrant' && imp.fire?.hydrants.includes(i) ? C.accent : C.asset)));
}
function legend() {
  if (!isQuiet(sc) && lens !== null) { $('legend').innerHTML = `<p class="note">The map shows one loss.</p><ul><li><span class="key" style="--key:var(--${LOSS[lens][2]})"></span>${LOSS[lens][0]}</li></ul><button type="button" class="text" id="unlens">Show every loss</button>`; $('unlens').onclick = () => { setLens(null); $('t-impact').focus(); }; return; }
  const any = (a) => a.some(Boolean), wetIn = (a, b) => imp.depth.some((d) => d > a && d <= b), cord = imp.fire?.cordon.length, fire = sc.fire !== null;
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
  impactPane(); selectedPane(); saveUrl(); const now = isQuiet(sc) ? '' : $('striptext').textContent; if (now !== said) $('say').textContent = said = now;
}
/** Frames the burning building and the station that answers, so the route is in view. */
function startFire(i, inside) { const go = () => { sc.fire = i; setLayer('hydrant', true); }; inside ? go() : change(go, 'impact'); const r = impact(m, sc).fire.route, b = view.place('building', i), s = r ? view.place('fire', r.station) : b; view.focus((b[0] + s[0]) / 2, 10, (b[2] + s[2]) / 2, Math.max(170, Math.hypot(b[0] - s[0], b[2] - s[2]) * 0.75)); }
const clear = () => { stopStorm(); stormAt = null; sc = emptyScenario(); $('answer').hidden = true; recompute(); };
function setLevel(v) { stopStorm(); stormAt = null; sc.level = v; recompute(); }
const count = (a) => a.reduce((n, v) => n + (v ? 1 : 0), 0);
function strip() {
  const box = $('strip'); if (isQuiet(sc)) { box.hidden = true; return; }
  const n = [[count(imp.depth), 'flooded'], [count(imp.cutOff), 'cut off'], [count(imp.noWater), 'without water'], [count(imp.noPower), 'without power'], [imp.blocked.size, imp.blocked.size === 1 ? 'street block shut' : 'street blocks shut']].filter((r) => r[0]);
  const text = sc.fire !== null && !n.length ? `<span>Fire at ${esc(name('building', sc.fire))}, drive time <b>${clock(imp.fire.secs)}</b></span>` : n.length ? n.map(([v, t]) => `<span><b>${num(v)}</b> ${t}</span>`).join('') : '<span>No building or street affected yet</span>';
  if (!box.firstChild) box.innerHTML = '<span id="striptext" class="btns"></span><button type="button" class="btn btn--line" id="clear">Clear</button>', $('clear').onclick = clear;
  $('striptext').innerHTML = text; box.hidden = false;
}

// ---- water bar and the Sandy record
const peakI = sandy.v.indexOf(Math.max(...sandy.v)), hx = (i) => i / (sandy.v.length - 1) * 400, hy = (v) => 42 - (v + 1.2) / (sandy.peak.v + 1.4) * 40;
const line = (a, b) => 'M' + sandy.v.slice(a, b).map((v, i) => `${hx(a + i).toFixed(1)} ${hy(v).toFixed(1)}`).join('L');
$('hydro').innerHTML = `<line x1="0" x2="400" y1="${hy(0)}" y2="${hy(0)}"/><path d="${line(0)}"/><path class="done" id="hdone"/><line class="head" id="hhead" y1="0" y2="44" visibility="hidden"/>`;
$('storm').max = sandy.v.length - 1;
const stormTime = (i) => new Date(Date.parse(sandy.start.replace(' ', 'T') + ':00Z') + i * sandy.stepMin * 60e3).toLocaleString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
function water() {
  const lv = sc.level; $('level').value = Math.max(0, lv ?? tideNow());
  $('levelout').innerHTML = lv === null ? (live.tide?.state === 'ok' ? `${num(tideNow(), 2)} <span class="u">m now</span>` : 'Not simulated') : `${num(lv, 2)} <span class="u">m simulated</span>`;
  $('level').setAttribute('aria-valuetext', `${num(lv ?? tideNow(), 2)} metres`);
  const h = $('hhead'), a = stormAt !== null; h.setAttribute('visibility', a ? 'visible' : 'hidden'); $('hdone').setAttribute('d', a ? line(0, stormAt + 1) : '');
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
    if (o.n) add('Address', o.a); add('Use', o.use); add('Built', o.y); add('Height', `${num(o.h)} m`); add('Floors', o.fl && num(o.fl)); add('Homes', o.un ? num(o.un) : null); add('Ground level', `${num(o.g, 1)} m${o.e ? ', taken from the shore' : ''}`);
    add('Floods when harbour reaches', m.wetAt[i] > 5 ? 'Over 5 m' : `${num(Math.max(0, m.wetAt[i]), 2)} m`, m.wetAt[i] < sandy.peak.v); add('Fire crew drive', clock(imp.secs[i]), imp.secs[i] > m.base.secs[i] + 1); add('Nearest substation', city.assets.substation[m.feeder[i]]?.n);
    if (imp.depth[i] > 0) add('Water at the door now', `${num(imp.depth[i], 1)} m`, 1); if (imp.noWater[i]) add('Mains water', 'Off', 1); if (imp.noPower[i]) add('Power', 'Off', 1);
  } else if (k === 'street') {
    add('Block', blockOf(o)); add('Type', { motorway: 'Highway', trunk: 'Major road', primary: 'Main street', secondary: 'Main street', tertiary: 'Local connector' }[o.k] || 'Local street'); add('Length', `${num(o.l)} m`); add('Direction', o.o ? 'One way' : 'Two way'); add('Structure', o.lv > 0 ? 'Bridge or raised' : o.lv < 0 ? 'Tunnel' : null);
    add('Buildings served', num(m.at.b.filter((b) => b.seg === i).length)); add('State', sc.closed.has(i) ? 'Closed by you' : imp.segDepth[i] >= IMPASSABLE ? `Under ${num(imp.segDepth[i], 1)} m of water` : 'Open', imp.blocked.has(i));
  } else if (k === 'bikes') { add('Bikes', o.bikes); add('Of those, electric', o.ebikes); add('Free docks', o.free); add('Capacity', o.cap); add('Reading', live.bikes.at && ago(live.bikes.at)); }
  else if (k === 'traffic') { add('Speed', `${o.kmh} km/h`); add('Published', `${when(new Date(o.at))}, ${ago(new Date(o.at))}`, Date.now() - new Date(o.at) > 36e5); }
  else {
    add('Ground level', `${num(Math.max(0, o.g), 1)} m`); const c = m.cellAt(o.x, o.z), w = Math.max(o.g, m.spill[c] / 100); add('Floods when harbour reaches', w > 5 ? 'Over 5 m' : `${num(Math.max(0, w), 2)} m`, w < sandy.peak.v);
    if (k === 'hydrant') add('Mains water', imp.hydrantOut[i] ? 'Off' : 'On', imp.hydrantOut[i]);
    if (k === 'substation') { const served = m.feeder.filter((f) => f === i).length; add('Buildings nearest to it', served ? num(served) : 'None, it feeds the subway'); add('State', imp.down.has(i) ? 'Offline' : 'Online', imp.down.has(i)); }
  }
  return r;
}
const factList = (r) => `<dl class="facts">${r.map(([a, b, hot]) => `<div><dt>${esc(a)}</dt><dd${hot ? ' class="hot"' : ''}>${esc(b)}</dd></div>`).join('')}</dl>`;
const drafts = new Map(), keyOf = (s) => `${s.kind}:${items(s.kind)[s.i].id}`;
const selectedPane = () => keep($('p-selected'), drawSelected);
function drawSelected() {
  const p = $('p-selected');
  if (!sel) {
    p.innerHTML = `<h3>Click anything in the city</h3><p>Pick a building, a street or a marker to see its record and test an event on it. Or start with one of these.</p><div class="tries"><button type="button" class="text" data-try="flood sandy peak">Flood the city to the Sandy peak</button><button type="button" class="text" data-try="close broadway">Close Broadway</button><button type="button" class="text" data-try="burst the main under wall street">Burst a main under Wall Street</button><button type="button" class="text" data-try="cut power to seaport substation">Take the Seaport substation offline</button></div>`;
    p.querySelectorAll('[data-try]').forEach((b) => { b.onclick = () => run(b.dataset.try); }); return;
  }
  const { kind: k, i } = sel, act = [];
  if (k === 'building') act.push(sc.fire === i ? ['End the fire', () => { sc.fire = null; }] : ['Start a fire here', () => startFire(i, true), 'impact']);
  if (k === 'street') { act.push(sc.closed.has(i) ? ['Reopen this block', () => sc.closed.delete(i)] : ['Close this block', () => sc.closed.add(i), 'impact']); if (m.isMain(city.segs[i])) act.push(sc.burst.has(i) ? ['Repair the main', () => sc.burst.delete(i)] : ['Burst the water main', () => { sc.burst.add(i); setLayer('mains', true); }, 'impact']); }
  if (k === 'substation') act.push(sc.down.has(i) ? ['Bring back online', () => sc.down.delete(i)] : ['Take offline', () => sc.down.add(i), 'impact']);
  p.innerHTML = `<div><h3>${esc(name(k, i))}</h3><p class="kind">${KIND[k]}</p></div>${act.length ? `<div class="btns">${act.map((a, q) => `<button type="button" class="btn${q ? ' btn--line' : ''}" data-act="${q}">${a[0]}</button>`).join('')}</div>` : ''}${factList(facts(k, i))}
    <form id="addjob" class="field" novalidate><label for="note">Add to the work list</label><textarea id="note" name="note" maxlength="280" placeholder="What needs doing here?" aria-describedby="nhelp"></textarea><p class="help" id="nhelp" aria-live="polite"></p><div class="btns"><button type="submit" class="btn btn--line">Add job</button><button type="button" class="btn btn--line" id="unsel">Deselect</button></div></form>`;
  p.querySelectorAll('[data-act]').forEach((b) => { b.onclick = () => { const a = act[b.dataset.act]; change(a[1], a[2]); }; });
  const draft = keyOf(sel); $('note').value = drafts.get(draft) || ''; $('note').oninput = (e) => drafts.set(draft, e.target.value);
  $('unsel').onclick = () => select(null);
  $('addjob').onsubmit = (e) => { e.preventDefault(); const t = $('note'), v = t.value.trim(); if (!v) { t.setAttribute('aria-invalid', 'true'); $('nhelp').textContent = 'Write what needs doing first.'; return t.focus(); } jobs.unshift({ id: Date.now().toString(36), kind: k, ref: items(k)[i].id, name: name(k, i), note: v, at: new Date().toISOString(), done: false }); drafts.delete(draft); saveJobs(); openTab('list'); $('t-list').focus(); };
}
function select(p, fly) {
  sel = p && items(p.kind)?.[p.i] ? { ...p, id: items(p.kind)[p.i].id } : null;
  if (sel) { const l = layerOf(sel.kind); if (!on[l]) setLayer(l, true); if (fly) { const q = view.place(sel.kind, sel.i); view.focus(q[0], sel.kind === 'building' ? q[1] / 2 : q[1], q[2], sel.kind === 'building' ? city.buildings[sel.i].h : 90); } openTab('selected'); }
  paint(); selectedPane(); callout(); saveUrl(); view.draw();
}

const LOSS = [
  ['Buildings with water at the door', () => rows('building', imp.depth, (d) => `${num(d, 1)} m`), 'wet-2'],
  ['Buildings fire crews cannot reach', () => rows('building', imp.cutOff, () => 'No route'), 'cut'],
  ['Buildings without mains water', () => rows('building', imp.noWater, () => 'Off'), 'nowater'],
  ['Buildings without power', () => rows('building', imp.noPower, () => 'Off'), 'nopower'],
  ['Buildings reached over 30 s later', () => rows('building', imp.slower.map((s) => s > 30 ? s : 0), (s) => `+${clock(s)}`), 'cut'],
  ['Street blocks shut', () => rows('street', city.segs.map((_, i) => imp.blocked.has(i) ? imp.segDepth[i] || 1e-6 : 0), (d) => d >= IMPASSABLE ? `${num(d, 1)} m` : 'Closed'), 'wet-2'],
  ['Subway entrances with water', () => rows('subway', imp.subwayWet, () => 'Wet'), 'wet-2'],
  ['Hydrants without water', () => rows('hydrant', imp.hydrantOut, () => 'Dry'), 'nowater'],
  ['Substations offline', () => rows('substation', city.assets.substation.map((_, i) => imp.down.has(i)), () => 'Offline'), 'cut'],
  ['Buildings inside the fire cordon', () => (imp.fire?.cordon || []).map((i) => ['building', i, `${CORDON} m`]), 'cut'],
];
const rows = (k, arr, f) => arr.map((v, i) => [v, i]).filter((r) => r[0]).sort((a, b) => b[0] - a[0]).map(([v, i]) => [k, i, f(v)]);
function events() {
  const e = []; if (sc.level !== null) e.push([stormAt !== null ? `Sandy, ${stormTime(stormAt)}` : `Harbour at ${num(sc.level, 2)} m`, () => { stopStorm(); stormAt = null; sc.level = null; }]);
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
  if (isQuiet(sc)) { p.innerHTML = '<h3>Nothing is happening</h3><p>Raise the harbour, close a street or take a substation offline, and the losses are counted here.</p><div><button type="button" class="btn" id="tryflood">Flood to the Sandy peak</button></div>'; $('tryflood').onclick = () => run('flood sandy peak'); return; }
  const ev = events(), f = imp.fire, losses = LOSS.map(([t, g], i) => [t, g(), i]), some = losses.filter((l) => l[1].length);
  // While the storm plays, only the numbers change, so nothing under the pointer or the keyboard is replaced.
  if (playing && lens === null && p.querySelectorAll('[data-loss]').length === LOSS.length) { p.querySelector('[data-ev="0"]')?.previousElementSibling.replaceChildren(ev[0]?.[0] || ''); losses.forEach(([, l, i]) => { const d = p.querySelector(`[data-loss="${i}"]`); d.querySelector('b').textContent = num(l.length); d.classList.toggle('loss--none', !l.length); }); return; }
  p.innerHTML = `<div><h2>Happening now</h2><ul class="events">${ev.map(([t], i) => `<li><span>${esc(t)}</span><button type="button" class="icon" data-ev="${i}" aria-label="Remove: ${esc(t)}">${X}</button></li>`).join('')}</ul>${sc.burst.size ? `<label class="check"><input type="checkbox" id="stuck" name="stuck"${sc.stuck ? ' checked' : ''}>Valves stick, so the next mains shut too</label>` : ''}</div>
    ${f ? `<div><h2>Fire response</h2>${factList([['Crew', f.route ? city.assets.fire[f.route.station].n : 'No crew can get there', !f.route], ['Drive time', clock(f.secs), f.secs > f.base + 1], ...(f.secs > f.base + 1 && Number.isFinite(f.base) ? [['On a normal day', clock(f.base)]] : []), [`Working hydrants within ${HYDRANT_REACH} m`, num(f.hydrants.length), !f.hydrants.length], ...(f.hydrantsLost ? [['Hydrants lost to the burst main', num(f.hydrantsLost), 1]] : [])])}</div>` : ''}
    <div><h2>What the city loses</h2><p class="note">Open one to see it alone on the map.</p>${losses.map(([t, l, i]) => { const n = more.has(i) ? 200 : 8; return `<details class="loss${l.length ? '' : ' loss--none'}" data-loss="${i}"${lens === i ? ' open' : ''}><summary>${t}<b>${num(l.length)}</b></summary>${lens !== i ? '' : l.length ? `<ul>${l.slice(0, n).map(([k, q, v]) => `<li><button type="button" class="text" data-go="${k}:${q}">${esc(name(k, q))}</button><span>${esc(v)}</span></li>`).join('')}</ul>${l.length > n ? n === 8 ? `<button type="button" class="text more" data-more="${i}">Show ${num(Math.min(200, l.length) - 8)} more</button>` : `<p class="note">${num(l.length - 200)} more in the CSV.</p>` : ''}` : '<p class="note">None in this scenario.</p>'}</details>`; }).join('')}</div>
    <div class="btns"><button type="button" class="btn" id="csv"${some.length ? '' : ' disabled'}>Download CSV</button><button type="button" class="btn btn--line" id="share">Copy link</button></div><p class="note" id="shared" role="status"></p>
    <details class="about"${about ? ' open' : ''}><summary>How this is worked out</summary><div><p class="note">Water spreads from the harbour into every 5 m cell it can reach below the chosen level. It ignores waves, pumps, drains, flood walls and how long the water takes to arrive.</p><p class="note">A street shuts at ${IMPASSABLE} m of water. Drive times use the street network at 80% of the speed limit, with no traffic or call-handling time. Crews may drive against one-way signs. On a block you closed they walk the last part at ${ON_FOOT} m a second. The model has only the ${plural(city.assets.fire.length, 'fire station')} inside this area.</p><p class="note">Water mains and power areas are modelled: one main per street with a valve at each junction, and each building on its nearest substation. The real networks are not public. A substation trips when water reaches it.</p><p class="note">Use this to compare scenarios, not to make safety decisions.</p></div></details>`;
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
let undo = null;
function saveJobs() { let ok = true; try { localStorage.setItem('citytwin.jobs', JSON.stringify(jobs)); } catch { ok = false; } listPane(ok); }
function listPane(ok = true) {
  const n = jobs.filter((j) => !j.done).length; $('t-list').textContent = n ? `Work list (${n})` : 'Work list';
  const p = $('p-list'), bin = undo ? `<p role="status">Job deleted. <button type="button" class="text" id="undo">Undo</button></p>` : '';
  if (!jobs.length) { p.innerHTML = `${bin}<h3>No jobs yet</h3><p>Select a building, street or asset and write what needs doing. Jobs are kept in this browser.</p>`; }
  else {
    p.innerHTML = `${bin}<div>${jobs.map((j) => `<div class="job"${j.done ? ' data-done' : ''}><div><button type="button" class="text" data-find="${j.id}">${esc(j.name)}</button><p>${esc(j.note)}</p><p class="meta">${KIND[j.kind] || ''}, added ${when(new Date(j.at))}</p></div><div class="job__do"><button type="button" class="btn btn--line" data-done="${j.id}" aria-pressed="${j.done}">Done</button><button type="button" class="icon" data-del="${j.id}" aria-label="Delete job at ${esc(j.name)}">${X}</button></div></div>`).join('')}</div><div class="btns"><button type="button" class="btn" id="jobcsv">Download CSV</button></div><p class="note">${ok ? 'Kept in this browser only.' : 'This browser would not save the list, so download it before you leave.'}</p>`;
    p.querySelectorAll('[data-find]').forEach((b) => { b.onclick = () => { const j = jobs.find((q) => q.id === b.dataset.find), i = (items(j.kind) || []).findIndex((o) => o.id === j.ref); if (i >= 0) select({ kind: j.kind, i }, true); }; });
    p.querySelectorAll('button[data-done]').forEach((b) => { b.onclick = () => { const j = jobs.find((q) => q.id === b.dataset.done); j.done = !j.done; undo = null; saveJobs(); p.querySelector(`button[data-done="${j.id}"]`)?.focus(); }; });
    p.querySelectorAll('[data-del]').forEach((b) => { b.onclick = () => { const i = jobs.findIndex((q) => q.id === b.dataset.del); undo = [i, jobs.splice(i, 1)[0]]; saveJobs(); $('undo').focus(); }; });
    $('jobcsv').onclick = () => csv('citytwin-work-list.csv', [['Asset', 'Type', 'Reference', 'Job', 'Added', 'Done'], ...jobs.map((j) => [j.name, KIND[j.kind], j.ref, j.note, j.at, j.done ? 'Yes' : 'No'])]);
  }
  if ($('undo')) $('undo').onclick = () => { jobs.splice(undo[0], 0, undo[1]); undo = null; saveJobs(); };
}

// ---- labels over the city
const marks = ['One World Trade Center', 'Woolworth', 'New York Stock Exchange', 'Federal Reserve', 'Trinity Church', 'Castle Clinton', 'Battery Maritime', '8 Spruce'].map((q) => city.buildings.findIndex((b) => (b.n || '').includes(q))).filter((i) => i >= 0);
const labelEls = marks.map((i) => { const d = document.createElement('div'); d.className = 'label'; d.innerHTML = `<span>${esc(name('building', i))}</span>`; $('labels').append(d); return [i, d]; });
const callEl = document.createElement('div'); callEl.className = 'label label--on'; callEl.hidden = true; $('labels').append(callEl);
function callout() { callEl.hidden = !sel; if (sel) callEl.innerHTML = `<span>${esc(name(sel.kind, sel.i))}</span>`; }
function placeLabels() {
  if (!view) return; const put = (d, p) => { const s = view.screen(p); d.style.visibility = s.on ? 'visible' : 'hidden'; if (s.on) d.style.transform = `translate(${s.x.toFixed(1)}px, ${(s.y - (d === callEl ? 40 : 28)).toFixed(1)}px)`; return s; };
  const taken = $('strip').hidden ? [] : [{ x: 60, y: 40 }, { x: 260, y: 40 }]; if (sel) { const s = put(callEl, view.place(sel.kind, sel.i)); taken.push(s); }
  for (const [i, d] of labelEls) { const s = put(d, view.place('building', i)); if (sel?.kind === 'building' && sel.i === i || taken.some((t) => Math.abs(t.x - s.x) < 150 && Math.abs(t.y - s.y) < (t.y === 40 ? 70 : 26))) d.style.visibility = 'hidden'; else taken.push(s); }
}
function hover(p, x, y) { const t = $('tip'); if (!p || (sel && p.kind === sel.kind && p.i === sel.i)) { t.hidden = true; return; } const r = $('city').getBoundingClientRect(); t.textContent = name(p.kind, p.i); t.hidden = false; t.style.transform = `translate(${Math.min(x - r.left + 14, r.width - t.offsetWidth - 8)}px, ${Math.max(8, y - r.top - 30)}px)`; }

// ---- the command box
const q = $('q'), hits = $('hits'); let found = [], cur = -1;
function say(html, buttons = []) { const a = $('answer'); a.innerHTML = `<p>${html}</p><div class="btns">${buttons.map((b, i) => `<button type="button" class="btn btn--line" data-b="${i}">${esc(b[0])}</button>`).join('')}<button type="button" class="btn btn--line" id="shut">Close</button></div>`; a.hidden = false; $('shut').onclick = () => { a.hidden = true; }; a.querySelectorAll('[data-b]').forEach((b) => { b.onclick = () => buttons[b.dataset.b][1](); }); }
function run(text) {
  const x = parse(text, index); $('answer').hidden = true; closeHits();
  if (!x) { const h = search(index, text, 1)[0]; if (h) return choose(h); return say(`Nothing here matches “${esc(text)}”. I can search names and addresses, and I understand commands like “flood 3 m”, “close Wall Street”, “fire at Woolworth” or “how many buildings flood at 2 m?”`); }
  if (x.do === 'clear') return clear();
  if (x.do === 'miss') return say(`There is no ${x.what} called “${esc(x.q)}” in this part of the city.`);
  if (x.do === 'level') { setLevel(x.level); openTab('impact'); if (x.capped) say(`The model stops at ${TOP} m, so the harbour is set to ${TOP} m.`); return; }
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
  if (x.do === 'tide') { const t = live.tide; return say(t?.state === 'ok' ? `The harbour stood at ${num(t.value.level, 2)} m at the Battery ${ago(t.at)}.${t.value.high ? ` High tide of ${num(t.value.high.level, 2)} m is due ${when(t.value.high.at)}, your time.` : ''}` : 'The Battery tide gauge is not answering right now.'); }
  if (x.do === 'first') { const at = x.kind === 'building' ? m.wetAt : items(x.kind).map((o, i) => x.kind === 'street' ? Math.min(...m.segSamples[i].map((c) => m.spill[c] / 100)) : Math.max(o.g, m.spill[m.cellAt(o.x, o.z)] / 100)), i = at.reduce((b, v, k) => v < at[b] ? k : b, 0); return say(at[i] > TOP ? `None of them flood below ${TOP} m.` : `${esc(name(x.kind, i))} floods first, when the harbour reaches ${num(Math.max(0, at[i]), 2)} m.`, [['Show it', () => select({ kind: x.kind, i }, true)]]); }
  if (x.do === 'count' && x.cause !== 'flood') {
    const n = x.kind === 'hydrant' ? count(imp.hydrantOut) : x.kind === 'street' ? imp.blocked.size : count({ power: imp.noPower, mains: imp.noWater, cutoff: imp.cutOff, closed: [] }[x.cause]); if (x.kind === 'building' && x.cause === 'closed') return say('The model does not hold which buildings are closed.');
    const thing = { building: 'building', street: 'street block', hydrant: 'hydrant' }[x.kind], what = { power: 'without power', mains: 'without mains water', cutoff: 'out of reach of fire crews', closed: 'shut' }[x.cause];
    return say(`In this scenario, ${num(n)} of ${plural(items(x.kind).length, thing)} ${n === 1 ? 'is' : 'are'} ${what}.${isQuiet(sc) ? ' Nothing is being simulated yet.' : ''}`);
  }
  if (x.do === 'count') {
    const level = x.sandy ? sandy.peak.v : x.level ?? sc.level ?? sandy.peak.v, r = impact(m, { ...emptyScenario(), level }), l = items(x.kind), wet = l.map((o, i) => x.kind === 'building' ? r.depth[i] > 0 : x.kind === 'street' ? r.segDepth[i] >= IMPASSABLE : x.kind === 'subway' ? r.subwayWet[i] : x.kind === 'hydrant' ? r.hydrantWet[i] : r.wet[m.cellAt(o.x, o.z)] && level > o.g);
    const ids = wet.map((w, i) => w ? i : -1).filter((i) => i >= 0), w = { building: ['building'], street: ['street block'], hospital: ['hospital'], school: ['school'], fire: ['fire station'], police: ['police station'], substation: ['substation'], subway: ['subway entrance'], hydrant: ['hydrant'], basin: ['catch basin'] }[x.kind][0];
    const list = ids.length && ids.length <= 5 && x.kind !== 'hydrant' && x.kind !== 'basin' ? `: ${ids.map((i) => esc(name(x.kind, i))).join(', ')}` : '';
    return say(`With the harbour at ${num(level, 2)} m, ${num(ids.length)} of ${plural(l.length, w)} ${ids.length === 1 ? 'has' : 'have'} water${list}.`, [['Show it', () => { setLevel(level); openTab('impact'); if (x.kind !== 'building' && x.kind !== 'street') setLayer(layerOf(x.kind), true); }]]);
  }
}
const choose = (h) => { closeHits(); q.value = ''; select({ kind: h.kind, i: h.i }, true); };
function closeHits() { hits.hidden = true; q.setAttribute('aria-expanded', 'false'); q.removeAttribute('aria-activedescendant'); cur = -1; }
function showHits() {
  const t = q.value.trim(); if (!t) return closeHits(); const cmd = parse(t, index), DO = { level: 'Raise the harbour', sandy: 'Replay the storm', peak: 'Flood to the Sandy peak', close: 'Close', open: 'Reopen', burst: 'Burst a main', down: 'Take offline', fire: 'Start a fire', clear: 'Clear everything', tide: 'Answer', count: 'Answer', first: 'Answer', miss: null };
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
$('switches').innerHTML = LAYERS.map(([k, t, n]) => `<li><label><span>${t}${k === 'mains' ? '<small>Modelled from the streets</small>' : k === 'traffic' || k === 'bikes' ? `<small id="s-${k}">Connecting…</small>` : ''}</span><span class="num u">${typeof n === 'number' ? num(n) : ''}</span><input type="checkbox" role="switch" id="sw-${k}" name="${k}"${on[k] ? ' checked' : ''}${k === 'traffic' || k === 'bikes' ? ' disabled' : ''}></label></li>`).join('');
LAYERS.forEach(([k]) => { $('sw-' + k).onchange = (e) => setLayer(k, e.target.checked); setLayer(k, on[k]); });
$('colour').onchange = (e) => { colour = e.target.value; paint(); legend(); view.draw(); saveUrl(); };
$('sources').innerHTML = `<p class="note">Buildings, hydrants, catch basins and lots: NYC Open Data. Streets, services and names: © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>. Ground: Terrain Tiles on AWS, from US Geological Survey data.</p><p class="note">Live: NOAA tide gauge at the Battery, National Weather Service, Citi Bike, NYC DOT traffic speeds. The Sandy record is NOAA’s, taken every 6 minutes.</p><p class="note">City data was collected on ${new Date(city.built).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}. Heights are in metres above NAVD88, close to mean sea level.</p>`;
function liveBar() {
  const c = (t, f, v, wide) => `<div${wide ? ' class="wide"' : ''}><dt>${t}</dt><dd${f?.state === 'error' ? ' class="bad"' : ''}>${!f || f.state === 'loading' ? 'Connecting…' : f.state === 'error' && !f.value ? 'Unavailable' : v()}</dd></div>`, t = live.tide, w = live.weather;
  $('live').innerHTML = c(`Tide, ${t?.at ? ago(t.at) : 'the Battery'}`, t, () => `<span class="num">${num(t.value.level, 2)}</span> <span class="u">m</span>`) + c(`Air, ${w?.at ? ago(w.at) : 'Manhattan'}`, w, () => w.value.temp === null ? 'No reading' : `<span class="num">${num(w.value.temp)}</span> <span class="u">°C</span>`) + c('Wind', w, () => w.value.wind === null ? 'No reading' : `<span class="num">${num(w.value.wind)}</span> <span class="u">km/h</span>`, 1);
}
const feeds = startLive(city, (id, f) => {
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
  const u = new URLSearchParams(), id = (k, i) => items(k)[i].id; if (sel && sel.kind !== 'bikes' && sel.kind !== 'traffic') u.set('sel', sel.kind + ':' + id(sel.kind, sel.i)); if (stormAt !== null) u.set('storm', stormAt); else if (sc.level !== null) u.set('level', sc.level);
  if (sc.closed.size) u.set('closed', [...sc.closed].map((i) => id('street', i)).join('.')); if (sc.burst.size) u.set('burst', [...sc.burst].map((i) => id('street', i)).join('.')); if (sc.stuck && sc.burst.size) u.set('stuck', 1); if (sc.down.size) u.set('down', [...sc.down].map((i) => id('substation', i)).join('.')); if (sc.fire !== null) u.set('fire', id('building', sc.fire)); if (colour !== 'plain') u.set('colour', colour);
  history.replaceState(null, '', u.size ? '?' + u : location.pathname);
}
{
  const u = new URLSearchParams(location.search), ix = (k, id) => items(k)?.findIndex((o) => o.id === id) ?? -1, set = (key, k) => new Set((u.get(key) || '').split('.').filter(Boolean).map((id) => ix(k, id)).filter((i) => i >= 0));
  if (u.has('storm')) { const i = Math.max(0, Math.min(sandy.v.length - 1, parseInt(u.get('storm')) || 0)); stormAt = i; sc.level = sandy.v[i]; } else if (u.has('level') && Number.isFinite(+u.get('level'))) sc.level = Math.max(0, Math.min(5, +u.get('level')));
  sc.closed = set('closed', 'street'); sc.burst = set('burst', 'street'); sc.stuck = u.has('stuck'); sc.down = set('down', 'substation'); const f = ix('building', u.get('fire')); if (f >= 0) sc.fire = f; if (MODES[u.get('colour')]) { colour = u.get('colour'); $('colour').value = colour; } if (sc.burst.size) setLayer('mains', true);
  const [k, id] = (u.get('sel') || '').split(/:(.*)/); if (k && KIND[k] && city.assets[k] || k === 'building' || k === 'street') { const i = ix(k, id); if (i >= 0) sel = { kind: k, i }; }
  if (sel) { setLayer(layerOf(sel.kind), true); callout(); }
}
$('level').oninput = (e) => { stopStorm(); stormAt = null; sc.level = +e.target.value; recompute(true); }; $('level').onchange = () => recompute();
$('storm').oninput = (e) => { if (timer) { clearInterval(timer); timer = null; } stormTo(+e.target.value, true); }; $('storm').onchange = () => recompute();
$('play').onclick = playStorm; $('zin').onclick = () => view.zoom(0.7); $('zout').onclick = () => view.zoom(1.4); $('zhome').onclick = view.home;
document.querySelectorAll('.cmd input, #colour, .water input, .water button, .zoom button').forEach((e) => { e.disabled = false; });
liveBar(); listPane(); recompute(); openTab(sel ? 'selected' : isQuiet(sc) ? 'selected' : 'impact');
$('load').hidden = true; document.body.dataset.state = 'ready';
