// The Explore tab: things to do with the city that change nothing in it. Each tool draws on the map and answers in the panel.
import { travel, arrive, journey } from './sim.js';
import { sunAt, moment, daylight } from './sun.js';

const $ = (id) => document.getElementById(id), DAY = 1440;
const hm = (q) => `${String(Math.floor(q / 60)).padStart(2, '0')}:${String(Math.round(q) % 60).padStart(2, '0')}`;
const far = (d, num) => d < 1000 ? `${num(d)} m` : `${num(d / 1000, 1)} km`, mins = (s) => { const q = Math.max(1, Math.round(s / 60)); return q < 60 ? `${q} min` : `${Math.floor(q / 60)} h ${q % 60} min`; };
const WAY = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

export function setupExplore({ view, m, city, spec, name, esc, num, plural, clock, openTab, setLayer, standing, repaint, blocked, imp, floodAt, HAS, UP, MOST }) {
  const { C } = view, off = Math.round(city.origin.lon / 15), zone = spec.zone || `Etc/GMT${off > 0 ? '-' + off : off < 0 ? '+' + -off : ''}`, { lat, lon } = city.origin;
  const local = () => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value])), now0 = local(), today = `${now0.year}-${now0.month}-${now0.day}`;
  const street = (x, z) => { const q = m.near(x, z, (s) => !!s.n, 400); return q.seg < 0 ? null : city.segs[q.seg].n; }, called = (p) => p.label || (p.building >= 0 && city.buildings[p.building].n) || (street(p.x, p.z) ? `Near ${street(p.x, p.z)}` : 'Point on the map');
  const modes = (id) => `<div class="seg" role="radiogroup" aria-label="How to travel">${[['drive', 'Drive'], ['walk', 'Walk']].map(([v, t], i) => `<label><input type="radio" name="${id}" value="${v}"${i ? '' : ' checked'}><span>${t}</span></label>`).join('')}</div>`, modeOf = (id) => document.querySelector(`input[name=${id}]:checked`).value;
  const slide = (id, label, min, max, step, v) => `<div class="slide"><label for="${id}">${label}</label><output id="${id}-o" for="${id}" class="num"></output><input type="range" id="${id}" name="${id}" min="${min}" max="${max}" step="${step}" value="${v}"></div>`;
  const facts = (r) => `<dl class="facts">${r.map(([a, b, hot]) => `<div><dt>${esc(a)}</dt><dd${hot ? ' class="hot"' : ''}>${esc(b)}</dd></div>`).join('')}</dl>`;

  // Landmarks: chosen by hand for whole cities, otherwise the buildings that carry a name and stand out.
  const stops = (spec.tour || []).map((t) => ({ ...t, x: (t.at[1] - lon) * city.origin.mx, z: -(t.at[0] - lat) * city.origin.my })).concat(spec.tour ? [] : (spec.marks ? spec.marks.map((q) => city.buildings.findIndex((b) => (b.n || '').includes(q))).filter((i) => i >= 0) : city.buildings.map((b, i) => [i, b.n && b.n.length < 34 ? b.h * (b.he === 2 ? 0.5 : 1) + Math.sqrt(b.m2) * 0.6 : 0]).filter((q) => q[1]).sort((a, b) => b[1] - a[1]).slice(0, 7).map((q) => q[0])).map((i) => { const b = city.buildings[i]; return { n: b.n, x: b.c[0], z: b.c[1], size: Math.max(80, b.h), note: [b.use, `${b.he === 2 ? 'about ' : ''}${num(b.h)} m tall`, b.y && `built in ${b.y}`].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase()) + '.' }; }));

  $('p-explore').innerHTML = `
  ${stops.length > 1 ? `<details class="tool" name="tool" open><summary>Tour the landmarks</summary><div><div class="btns"><button type="button" class="btn" id="tour">Start the tour</button></div><ol class="stops">${stops.map((s, i) => `<li><button type="button" class="text" data-stop="${i}">${esc(s.n)}</button></li>`).join('')}</ol><p class="note" id="stopnote" role="status"></p></div></details>` : ''}
  <details class="tool" name="tool"><summary>Sun, shade and night</summary><div><label class="check"><input type="checkbox" id="sunon" name="sunon">Light the city with the real sun</label>
    ${slide('suntime', 'Time of day', 0, DAY - 5, 5, 720)}<div class="field"><label for="sunday">Date</label><input type="date" id="sunday" name="sunday" value="${today}"></div>
    <div class="btns"><button type="button" class="btn btn--line" id="sunplay">Play the day</button><button type="button" class="btn btn--line" id="sunnow">Now</button></div><div id="sunfacts"></div><p class="note">Times are local to ${esc(spec.name)}${spec.zone ? '' : ', to the nearest hour'}. The sun’s position is calculated. Lit windows after dark are drawn for effect.</p></div></details>
  <details class="tool" name="tool"><summary>Directions</summary><div>${modes('dirmode')}<ul class="ends"><li><span id="dirfrom" class="muted">No start yet</span><button type="button" class="text" id="setfrom">Set start</button></li><li><span id="dirto" class="muted">No end yet</span><button type="button" class="text" id="setto">Set end</button></li></ul>
    <div class="btns"><button type="button" class="btn btn--line" id="dirswap">Swap</button><button type="button" class="btn btn--line" id="dirclear">Clear</button></div><div id="dirout" role="status"></div></div></details>
  <details class="tool" name="tool"><summary>How far can you get</summary><div>${modes('reachmode')}${slide('reachmin', 'Within', 5, 30, 5, 10)}<div class="btns"><button type="button" class="btn" id="reachset">Choose a point</button><button type="button" class="btn btn--line" id="reachclear">Clear</button></div><div id="reachout" role="status"></div></div></details>
  <details class="tool" name="tool"><summary>Measure</summary><div><div class="btns"><button type="button" class="btn" id="rule">Start measuring</button><button type="button" class="btn btn--line" id="ruleback">Undo</button><button type="button" class="btn btn--line" id="ruleclear">Clear</button></div><div id="ruleout" role="status"><p class="note">Click points on the map. Three or more also give an area.</p></div></div></details>
  <details class="tool" name="tool"><summary>Try a new building</summary><div><div class="btns"><button type="button" class="btn" id="planset">Choose the site</button><button type="button" class="btn btn--line" id="planclear">Remove</button></div>${slide('planh', 'Height', 3, 300, 1, 60)}${slide('planw', 'Width', 6, 150, 1, 40)}${slide('pland', 'Depth', 6, 150, 1, 30)}${slide('plant', 'Turn', 0, 175, 5, 0)}<div id="planout" role="status"></div></div></details>
  <details class="tool" name="tool"><summary>Stand in the street</summary><div><p>Choose a spot and look around from eye level. Drag to look, and walk with the arrow keys or W, A, S and D.</p><div class="btns"><button type="button" class="btn" id="walkset">Choose a spot</button></div></div></details>`;

  // ---- one tool at a time listens to the map
  let aim = null, pins = []; const banner = $('aim');
  function listen(text, fn, stay) { aim = { fn, stay }; $('city').dataset.aim = 1; banner.innerHTML = `<p>${text}</p><button type="button" class="btn btn--line" id="aimoff">${stay ? 'Done' : 'Cancel'}</button>`; banner.hidden = false; $('answer').hidden = true; $('aimoff').onclick = quiet; }
  function quiet() { aim = null; delete $('city').dataset.aim; if (!view.eye) banner.hidden = true; }
  function pick(x, y) { if (view.eye) return true; if (!aim) return false; const p = view.spot(x, y); if (!p) return true; const { fn, stay } = aim; if (!stay) quiet(); fn(p); return true; }
  addEventListener('keydown', (e) => { if (e.key !== 'Escape' || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'range') return; if (view.eye) leave(); else if (aim) quiet(); });
  function mark() { pins = [dir.from, dir.to, reach.at].filter(Boolean); view.points('pin', pins, 20, 6, C.accent).obj.visible = pins.length > 0; view.draw(); }
  const show = (id) => { openTab('explore'); const d = $(id).closest('details'); d.open = true; };

  // ---- tour
  let tour = null; const rest = () => { clearTimeout(tour?.t); view.turn(false); tour = null; if ($('tour')) $('tour').textContent = 'Start the tour'; };
  function visit(i, turning) { const s = stops[i], y = view.height(s.x, s.z), b = view.standing(s.x, s.z), h = b < 0 ? 0 : city.buildings[b].h; if (view.eye) leave(); view.focus(s.x, y + Math.max(10, h * 0.42), s.z, Math.max(s.size, h * 1.9), 0.62); $('stopnote').textContent = s.note; document.querySelectorAll('[data-stop]').forEach((b) => { b.toggleAttribute('aria-current', +b.dataset.stop === i); }); if (turning) { tour = { i, t: setTimeout(() => { if (i + 1 < stops.length) visit(i + 1, true); else rest(); }, 11000) }; setTimeout(() => { if (tour?.i === i) view.turn(true, (on) => { if (!on) rest(); }); }, 3400); $('tour').textContent = 'Stop the tour'; } }
  if ($('tour')) $('tour').onclick = () => tour ? rest() : visit(0, true); document.querySelectorAll('[data-stop]').forEach((b) => { b.onclick = () => { rest(); visit(+b.dataset.stop); }; });

  // ---- sun
  let sunny = false, playing = null, lightDay = null; const T = $('suntime');
  T.value = Math.round((+now0.hour * 60 + +now0.minute) / 5) * 5;
  function sun() {
    const day = /^\d{4}-\d\d-\d\d$/.test($('sunday').value) ? $('sunday').value : today, q = +T.value; if (lightDay?.day !== day) lightDay = { day, ...daylight(day, lat, lon, zone) }; const s = sunAt(moment(day, q, zone), lat, lon); $('suntime-o').textContent = hm(q); T.setAttribute('aria-valuetext', hm(q));
    view.setSun(sunny ? s : null); $('sunon').checked = sunny; const up = s.alt > -0.833;
    $('sunfacts').innerHTML = facts([['Sunrise', lightDay.rise === null ? 'None that day' : hm(lightDay.rise)], ['Sunset', lightDay.set === null ? 'None that day' : hm(lightDay.set)], ['Sun', up ? `${num(Math.max(0, s.alt))}° up, in the ${WAY[Math.round(s.az / 45) % 8]}` : 'Below the horizon'], ...(s.alt > 2 ? [['Shadow of a 10 m wall', `${num(10 / Math.tan(s.alt * Math.PI / 180))} m`]] : [])]); if (plan.at) planOut();
  }
  const halt = () => { clearInterval(playing); playing = null; $('sunplay').textContent = 'Play the day'; };
  $('sunon').onchange = (e) => { sunny = e.target.checked; if (!sunny) halt(); sun(); }; T.oninput = () => { sunny = true; halt(); sun(); }; $('sunday').onchange = () => { sunny = true; sun(); };
  $('sunnow').onclick = () => { const n = local(); halt(); $('sunday').value = `${n.year}-${n.month}-${n.day}`; T.value = Math.round((+n.hour * 60 + +n.minute) / 5) * 5; sunny = true; sun(); };
  $('sunplay').onclick = () => { if (playing) return halt(); sunny = true; if (+T.value > 1230 || +T.value < 240) T.value = 300; $('sunplay').textContent = 'Pause'; playing = setInterval(() => { if (document.hidden) return; T.value = (+T.value + 10) % DAY; sun(); if (+T.value >= 1290) halt(); }, 160); sun(); };

  // ---- directions
  const dir = { from: null, to: null };
  function route() {
    for (const [k, t] of [['from', 'No start yet'], ['to', 'No end yet']]) { const e = $('dir' + k); e.textContent = dir[k] ? called(dir[k]) : t; e.className = dir[k] ? '' : 'muted'; $('set' + k).textContent = `${dir[k] ? 'Change' : 'Set'} ${k === 'from' ? 'start' : 'end'}`; }
    mark(); if (!dir.from || !dir.to) { view.line('route', null); $('dirout').innerHTML = ''; return; }
    const mode = modeOf('dirmode'), shut = blocked(), j = journey(m, travel(m, dir.from.x, dir.from.z, mode, shut), dir.to.x, dir.to.z); if (!j) { view.line('route', null); $('dirout').innerHTML = `<p>${shut.size ? 'There is no way through while those streets are shut.' : 'No mapped street joins these two points.'}</p>`; return; }
    view.line('route', j.line, C.accent, 1.3); const via = j.via.filter((v) => v.l > 60), base = shut.size ? journey(m, travel(m, dir.from.x, dir.from.z, mode), dir.to.x, dir.to.z) : null;
    $('dirout').innerHTML = facts([['Time', mins(j.secs)], ['Distance', far(j.metres, num)], ...(base && j.secs - base.secs > 5 ? [['Longer because streets are shut', `+${mins(j.secs - base.secs)}`, 1]] : [])]) + (via.length ? `<p class="note">Along ${esc(via.slice(0, 6).map((v) => v.n).join(', then '))}${via.length > 6 ? ` and ${via.length - 6} more` : ''}.</p>` : '') + `<p class="note">${mode === 'walk' ? 'At 1.3 m a second, without crossings or hills.' : 'At 80% of the speed limit, obeying one-way streets, without traffic or lights.'}</p>`;
  }
  const frame = () => { if (dir.from && dir.to) { const x = (dir.from.x + dir.to.x) / 2, z = (dir.from.z + dir.to.z) / 2; view.focus(x, view.height(x, z), z, Math.max(120, Math.hypot(dir.from.x - dir.to.x, dir.from.z - dir.to.z) * 0.5), 1.2); } };
  const ask = (k) => listen(`Click where the journey ${k === 'from' ? 'starts' : 'ends'}`, (p) => { dir[k] = p; route(); if (k === 'from' && !dir.to) ask('to'); });
  $('setfrom').onclick = () => ask('from'); $('setto').onclick = () => ask('to'); $('dirswap').onclick = () => { [dir.from, dir.to] = [dir.to, dir.from]; route(); }; $('dirclear').onclick = () => { dir.from = dir.to = null; quiet(); route(); }; document.querySelectorAll('input[name=dirmode]').forEach((e) => { e.onchange = route; });
  function to(x, z, label) { dir.to = { x, z, label, building: -1 }; show('setfrom'); route(); if (dir.from) frame(); else ask('from'); }

  // ---- reach
  const reach = { at: null, secs: null };
  function spread() {
    const lim = +$('reachmin').value, mode = modeOf('reachmode'); $('reachmin-o').textContent = `${lim} min`; mark();
    if (!reach.at) { reach.secs = null; $('reachout').innerHTML = ''; repaint(); return; }
    const r = travel(m, reach.at.x, reach.at.z, mode, blocked()), t = m.at.b.map((b) => arrive(m, r, b)), n = (l) => l.filter((o) => { const q = m.near(o.x, o.z, (s) => s.k !== 'motorway' && s.k !== 'trunk', 400); return arrive(m, r, q) <= lim * 60; }).length, a = city.assets, G = city.places || {};
    reach.secs = t; const own = (i) => !city.whole || city.whole[i] === i, k = t.reduce((s, v, i) => s + (v <= lim * 60 && own(i)), 0), all = t.reduce((s, v, i) => s + own(i), 0);
    $('reachout').innerHTML = facts([['From', called(reach.at)], ['Buildings', `${num(k)} of ${num(all)}`], ...[[a.hospital, 'Hospitals'], [a.school, 'Schools'], [G.food, 'Food and drink'], [G.shop, 'Shops'], [G.faith, 'Places of worship']].filter((q) => q[0]?.length).map(([l, w]) => [w, num(n(l))])]); repaint();
  }
  const cuts = () => [0.25, 0.5, 0.75, 1].map((f) => Math.round(+$('reachmin').value * f));
  const shade = () => { if (!reach.secs) return null; const [a, b, c, d] = cuts().map((v) => v * 60); return (i) => { const t = reach.secs[i]; return t <= a ? C['ramp-5'] : t <= b ? C['ramp-4'] : t <= c ? C['ramp-3'] : t <= d ? C['ramp-2'] : C.unknown; }; };
  const legend = () => { if (!reach.secs) return null; const [a, b, c, d] = cuts(); return [['ramp-5', `Under ${a} min`], ['ramp-4', `${a} to ${b} min`], ['ramp-3', `${b} to ${c} min`], ['ramp-2', `${c} to ${d} min`], ['unknown', 'Further away']]; };
  const clearShade = () => { if (reach.at) { reach.at = null; spread(); } };
  $('reachset').onclick = () => listen('Click where to start from', (p) => { reach.at = p; spread(); }); $('reachclear').onclick = () => { quiet(); clearShade(); }; $('reachmin').oninput = () => { $('reachmin-o').textContent = `${$('reachmin').value} min`; }; $('reachmin').onchange = spread; document.querySelectorAll('input[name=reachmode]').forEach((e) => { e.onchange = spread; });

  // ---- measure
  let pts = [];
  function rule() {
    view.line('rule', pts.length > 1 ? [...pts, ...(pts.length > 2 ? [pts[0]] : [])].map((p) => [p.x, p.z]) : pts.length ? [[pts[0].x - 1, pts[0].z], [pts[0].x + 1, pts[0].z]] : null, C.accent); if (!pts.length) { $('ruleout').innerHTML = '<p class="note">Click points on the map. Three or more also give an area.</p>'; return; }
    let d = 0, a = 0; pts.forEach((p, i) => { if (i) d += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z); const q = pts[(i + 1) % pts.length]; a += p.x * q.z - q.x * p.z; }); const last = pts.at(-1), first = pts[0], rise = last.y - first.y, area = Math.abs(a / 2);
    $('ruleout').innerHTML = facts([['Points', num(pts.length)], ['Along the line', far(d, num)], ...(pts.length > 2 ? [['Area inside', area < 1e4 ? `${num(area)} m²` : area < 1e6 ? `${num(area / 1e4, 1)} hectares` : `${num(area / 1e6, 2)} km²`]] : []), ['Height of the last point', `${num(last.y, 1)} m`], ...(pts.length > 1 ? [['Rise from first to last', `${rise < 0 ? '−' : ''}${num(Math.abs(rise), 1)} m`]] : [])]) + (last.building >= 0 ? '<p class="note">The last point is on a building.</p>' : '');
  }
  $('rule').onclick = () => listen('Click points to measure between', (p) => { pts.push(p); rule(); }, true); $('ruleback').onclick = () => { pts.pop(); rule(); }; $('ruleclear').onclick = () => { pts = []; quiet(); rule(); };

  // ---- a building that is not there yet
  const plan = { at: null }, V = (id) => +$(id).value; let S = null;
  function planOut() {
    for (const [id, u] of [['planh', ' m'], ['planw', ' m'], ['pland', ' m'], ['plant', '°']]) $(id + '-o').textContent = V(id) + u;
    if (!plan.at) { view.plan(null); $('planout').innerHTML = '<p class="note">It is drawn on the map only. Nothing is saved.</p>'; return; }
    const { x, z } = plan.at, w = V('planw'), d = V('pland'), h = V('planh'), a = V('plant') * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); view.plan({ x, z, w, d, h, turn: V('plant') });
    const hit = new Set(); for (let u = -w / 2; u <= w / 2 + 0.01; u += Math.max(2, w / 16)) for (let v = -d / 2; v <= d / 2 + 0.01; v += Math.max(2, d / 16)) { const i = standing(x + u * c - v * s, z + u * s + v * c); if (i >= 0) hit.add(i); }
    let top = 0, near = 0; if (S?.x !== x || S?.z !== z) { for (const b of city.buildings) if (Math.hypot(b.c[0] - x, b.c[1] - z) < 500) { near++; top = Math.max(top, b.h); } const q = m.near(x, z, (g) => m.isMain(g), 1500), seg = city.segs[q.seg]; let secs = Infinity; if (seg) secs = m.base.secs[m.at.b.findIndex((b) => b.seg === q.seg)] ?? Infinity; S = { x, z, near, top, street: q.seg < 0 ? null : seg.n || 'an unnamed street', d: q.d, secs }; }
    const g = view.height(x, z), fl = floodAt({ x, z, g }), floors = Math.max(1, Math.round(h / 3.2));
    $('planout').innerHTML = facts([['Floors, at 3.2 m each', num(floors)], ['Floor space', `${num(w * d * floors)} m²`], ['Tallest within 500 m', S.top ? `${num(S.top)} m` : 'Nothing nearby', h > S.top * 1.5 && S.top > 0], ['Nearest street', S.street ? `${S.street}, ${num(S.d)} m` : 'None nearby'], ...(HAS.fire && Number.isFinite(S.secs) ? [['Fire crew drive to that street', clock(S.secs)]] : []), ...(HAS.water ? [[`Site floods ${UP}`, fl > MOST ? `Over ${MOST} m` : `${num(Math.max(0, fl), 1)} m`, fl < 2]] : []), ['Stands on', hit.size ? plural(hit.size, 'existing building') : 'Clear ground', hit.size > 0]]) + '<p class="note">Turn on the real sun above to see where its shadow falls. It is drawn on the map only, and nothing is saved.</p>';
  }
  $('planset').onclick = () => listen('Click where the building should stand', (p) => { plan.at = p; planOut(); }); $('planclear').onclick = () => { plan.at = null; quiet(); planOut(); }; for (const id of ['planh', 'planw', 'pland', 'plant']) $(id).oninput = planOut;

  // ---- street view
  function walkBar() { banner.innerHTML = '<p>Drag to look around</p><button type="button" class="btn btn--line" id="fwd">Walk on</button><button type="button" class="btn btn--line" id="back">Step back</button><button type="button" class="btn" id="aimoff">Leave the street</button>'; banner.hidden = false; $('answer').hidden = true; $('fwd').onclick = () => view.stride(1, 0); $('back').onclick = () => view.stride(-1, 0); $('aimoff').onclick = leave; }
  function leave() { view.leave(); banner.hidden = true; }
  /** Puts the eye on open ground: the spot itself, or the nearest street when it is inside a building. */
  function enter(x, z, look, up) { rest(); if (standing(x, z) >= 0) { const q = m.near(x, z, (s) => s.lv === 0, 600); if (q.seg >= 0) { const s = city.segs[q.seg], d = q.t * s.l; let run = 0; for (let k = 2; k < s.p.length; k += 2) { const l = Math.hypot(s.p[k] - s.p[k - 2], s.p[k + 1] - s.p[k - 1]); if (run + l >= d || k === s.p.length - 2) { const f = l ? Math.min(1, (d - run) / l) : 0; x = s.p[k - 2] + (s.p[k] - s.p[k - 2]) * f; z = s.p[k - 1] + (s.p[k + 1] - s.p[k - 1]) * f; break; } run += l; } } } if (!look) { // face the most open view: clear of walls first, then downhill on a slope, then the way the map was facing
      const a = Array.from({ length: 16 }, (_, k) => [Math.sin(k * Math.PI / 8), Math.cos(k * Math.PI / 8)]), h = a.map(([u, v]) => view.height(x + u * 60, z + v * 60)), top = Math.max(...h), drop = top - Math.min(...h), t = view.controls.target, c = view.camera.position, far = Math.hypot(t.x - c.x, t.z - c.z) || 1; let best = -1e9;
      a.forEach(([u, v], k) => { let d = 0; while (d < 120 && standing(x + u * d, z + v * d) < 0) d += 3; d += 15 * (u * (t.x - c.x) + v * (t.z - c.z)) / far + (drop > 14 ? 90 * (top - h[k]) / drop : 0) - (d < 12 ? 500 : 0); if (d > best) { best = d; look = [x + u, z + v]; } }); }
    aim = null; delete $('city').dataset.aim; view.standAt(x, z, look && Math.atan2(x - look[0], z - look[1]), up); walkBar(); }
  /** Finds a stretch of road a sensible distance away that can see the building, and looks at it from there. */
  const stand = (i) => {
    const b = city.buildings[i], [cx, cz] = b.c, want = Math.max(28, Math.min(120, b.h * 1.3)) + Math.sqrt(b.m2 || 100) / 2; let best = null, far = want * 3;
    const clear = (x, z) => { const d = Math.hypot(cx - x, cz - z); for (let k = 2; k < d; k += 2) { const q = standing(x + (cx - x) * k / d, z + (cz - z) * k / d); if (q === i || (q >= 0 && b.n && city.buildings[q].n === b.n)) return true; if (q >= 0) return false; } return true; };
    for (const s of city.segs) {
      if (s.lv !== 0 || Math.abs(s.p[0] - cx) > far + s.l || Math.abs(s.p[1] - cz) > far + s.l) continue;
      for (let k = 2; k < s.p.length; k += 2) { const dx = s.p[k] - s.p[k - 2], dz = s.p[k + 1] - s.p[k - 1], n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 12)); for (let q = 0; q < n; q++) { const x = s.p[k - 2] + dx * q / n, z = s.p[k - 1] + dz * q / n, off = Math.abs(Math.hypot(x - cx, z - cz) - want); if (off < (best ? best.off : far - want) && standing(x, z) < 0 && clear(x, z)) best = { x, z, off }; } }
    }
    if (!best) return enter(cx, cz, null); const d = Math.hypot(best.x - cx, best.z - cz); enter(best.x, best.z, b.c, Math.min(0.4, Math.max(0.02, Math.atan2(b.g + b.h * 0.45 - view.height(best.x, best.z) - 1.7, d))));
  };
  $('walkset').onclick = () => listen('Click where to stand', (p) => enter(p.x, p.z));

  sun(); $('reachmin-o').textContent = '10 min'; planOut();
  return { pick, shade, legend, clearShade, to, stand, leave, changed: () => { if (dir.from && dir.to) route(); if (reach.at) spread(); } };
}
