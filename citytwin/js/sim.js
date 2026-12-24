// The model behind every number on screen. Pure functions: no DOM, no three.js, tested in test/sim.test.mjs.
export const IMPASSABLE = 0.3;     // metres of water that closes a street to cars
export const HYDRANT_REACH = 150;  // metres of hose we assume from a hydrant
export const ON_FOOT = 1.5;        // metres a second, a crew carrying hose into a block closed to vehicles
export const CORDON = 50;          // metres cleared around a building fire
export const WALK = 1.3;           // metres a second, someone walking
const MINOR = new Set(['primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'pedestrian']);
const NEVER = 32767;               // a cell no flood reaches

/** A queue that always hands back the smallest cost. */
class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) { const { k, v } = this; let i = k.length; k.push(key); v.push(val); while (i) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; } k[i] = key; v[i] = val; }
  pop() { const { k, v } = this, key = k[0], val = v[0], lk = k.pop(), lv = v.pop(), n = k.length; if (n) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && k[c + 1] < k[c]) c++; if (k[c] >= lk) break; k[i] = k[c]; v[i] = v[c]; i = c; } k[i] = lk; v[i] = lv; } return [key, val]; }
}

/** The point of segment `s` closest to (x, z): how far off it is and how far along. */
function onto(s, x, z) {
  let bd = 1e9, bt = 0, run = 0; const p = s.p;
  for (let k = 2; k < p.length; k += 2) {
    const ax = p[k - 2], az = p[k - 1], dx = p[k] - ax, dz = p[k + 1] - az, l2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)), d = Math.hypot(x - ax - t * dx, z - az - t * dz), l = Math.sqrt(l2);
    if (d < bd) { bd = d; bt = (run + t * l) / s.l; } run += l;
  }
  return { d: bd, t: Math.min(1, bt) };
}
/** Streets sorted into 150 m squares, so finding the closest one does not mean asking all of them. */
function streetGrid(segs) {
  const S = 150, cells = new Map(), key = (i, j) => i * 100003 + j, seen = new Int32Array(segs.length); let stamp = 0;
  segs.forEach((s, i) => { for (let k = 2; k < s.p.length; k += 2) { const [ax, az, bx, bz] = [s.p[k - 2], s.p[k - 1], s.p[k], s.p[k + 1]]; for (let u = Math.floor(Math.min(ax, bx) / S); u <= Math.floor(Math.max(ax, bx) / S); u++) for (let v = Math.floor(Math.min(az, bz) / S); v <= Math.floor(Math.max(az, bz) / S); v++) { const c = key(u, v), l = cells.get(c); if (!l) cells.set(c, [i]); else if (l[l.length - 1] !== i) l.push(i); } } });
  return (x, z, ok, reach = 3000) => {
    const u = Math.floor(x / S), v = Math.floor(z / S); let best = -1, bd = reach, bt = 0; stamp++;
    for (let r = 0; r * S < reach + S && (r - 1) * S <= bd; r++) for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j += Math.abs(i) === r ? 1 : 2 * r || 1) for (const q of cells.get(key(u + i, v + j)) || []) { if (seen[q] === stamp) continue; seen[q] = stamp; if (!ok(segs[q], q)) continue; const o = onto(segs[q], x, z); if (o.d < bd || (o.d === bd && q < best)) { bd = o.d; best = q; bt = o.t; } }
    return { seg: best, t: bt, d: best < 0 ? 1e9 : bd };
  };
}

export function prepare(city, terrain) {
  const { nx, nz, cell, x0, z0 } = city.grid, B = city.buildings, N = B.length;
  const cellAt = (x, z) => {
    const i = Math.round((x - x0) / cell), j = Math.round((z - z0) / cell);
    return i < 0 || j < 0 || i >= nx || j >= nz ? -1 : j * nx + i;
  };
  const elev = (x, z) => { const c = cellAt(x, z); return c < 0 ? NaN : terrain[c] / 100; };
  const adj = Array.from({ length: city.nodes.length }, () => []);
  city.segs.forEach((s, i) => { adj[s.a].push([s.b, i]); adj[s.b].push([s.a, i]); });
  const isMain = (s) => MINOR.has(s.k) && s.lv === 0, near = streetGrid(city.segs), nearest = (x, z) => near(x, z, isMain, 1e6 / 100);
  const pre = city.columns?.seg, at = { b: pre ? B.map((b, i) => { const [x, z] = b.c, o = onto(city.segs[pre[i]], x, z); return { seg: pre[i], t: o.t, d: o.d }; }) : B.map((b) => nearest(...b.c)) };
  for (const k of ['hydrant', 'fire']) at[k] = city.assets[k].map((o) => nearest(o.x, o.z));
  // Substations that serve buildings. A subway's own traction substation does not.
  const grid = city.assets.substation.map((s, i) => ({ s, i })).filter(({ s }) => !/IRT/.test(s.n));
  const feeder = B.map((b) => { const [x, z] = b.c; let d = 1e18, f = -1; for (const { s, i } of grid) { const u = s.x - x, v = s.z - z, e = u * u + v * v; if (e < d) { d = e; f = i; } } return f; });
  const segSamples = city.segs.map((s) => {
    const out = [];
    for (let k = 2; k < s.p.length; k += 2) {
      const n = Math.max(1, Math.ceil(Math.hypot(s.p[k] - s.p[k - 2], s.p[k + 1] - s.p[k - 1]) / cell));
      for (let m = 0; m <= n; m++) { const c = cellAt(s.p[k - 2] + (s.p[k] - s.p[k - 2]) * m / n, s.p[k - 1] + (s.p[k + 1] - s.p[k - 1]) * m / n); if (c >= 0 && out[out.length - 1] !== c) out.push(c); }
    }
    return out;
  });
  // The ground cells each building stands on, all in one list.
  const cellStart = new Int32Array(N + 1), list = []; let small = [];
  for (let i = 0; i < N; i++) { small.length = 0; for (const p of B[i].poly) for (let k = 0; k < p[0].length; k += 2) { const c = cellAt(p[0][k], p[0][k + 1]); if (c >= 0 && !small.includes(c)) small.push(c); } for (const c of small) list.push(c); cellStart[i + 1] = list.length; }
  // Where water comes from: every cell the build marked as sea, at a flat -3 m, and in a whole city the streams and lakes.
  const sea = []; terrain.forEach((v, c) => { if (v <= -300) sea.push(c); });
  const streams = []; for (let i = 0; i < (city.streams?.length || 0); i += 2) for (let k = 0; k < city.streams[i + 1]; k++) streams.push(city.streams[i] + k);
  const m = { city, terrain, nx, nz, cell, x0, z0, cellAt, elev, adj, isMain, near, at, feeder, segSamples, cells: Int32Array.from(list), cellStart, sea, streams };
  Object.assign(m, spill(m));
  const gb = new Float64Array(N); m.from = new Int32Array(N); // each building's ground above the stream that would flood it
  // The water level at which each building first gets wet.
  m.wetAt = B.map((b, i) => { let lo = NEVER, c0 = -1; for (let k = cellStart[i]; k < cellStart[i + 1]; k++) if (m.spill[m.cells[k]] < lo) { lo = m.spill[m.cells[k]]; c0 = m.cells[k]; } m.from[i] = c0; gb[i] = b.g - (c0 < 0 ? 0 : m.drain[c0] / 100); return Math.max(gb[i], lo / 100); });
  m.ground = gb; m.base = respond(m, new Set()); return m;
}

/** For each cell, how far (cm) its water source must rise to reach it, and the height that source stands at. Water takes the easiest path. */
function spill(m) {
  const { nx, terrain } = m, n = terrain.length, out = new Int32Array(n).fill(NEVER), base = new Int32Array(n), full = new Int32Array(n).fill(2 ** 30); let lo = -300, hi = 0; for (let c = 0; c < n; c++) if (terrain[c] > hi) hi = terrain[c];
  const head = new Int32Array(hi - lo + 2).fill(-1), next = new Int32Array(n * 2 + 8), cell = new Int32Array(n * 2 + 8); let used = 0, room = next.length, links = next, held = cell;
  const push = (c, v) => { if (used === room) { const a = new Int32Array(room * 2), b = new Int32Array(room * 2); a.set(links); b.set(held); links = a; held = b; room *= 2; } held[used] = c; links[used] = head[v - lo]; head[v - lo] = used++; };
  for (const c of m.sea) { full[c] = -300; base[c] = 0; push(c, -300); }
  for (const c of m.streams) if (full[c] > terrain[c]) { full[c] = terrain[c]; base[c] = terrain[c]; push(c, terrain[c]); }
  for (let v = lo; v <= hi; v++) while (head[v - lo] >= 0) {
    const q = head[v - lo], c = held[q]; head[v - lo] = links[q]; if (full[c] !== v || out[c] !== NEVER) continue; out[c] = Math.min(NEVER - 1, v - base[c]); const i = c % nx;
    for (const d of [i ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, c - nx, c + nx]) { if (d < 0 || d >= n) continue; const w = Math.max(v, terrain[d]); if (w < full[d]) { full[d] = w; base[d] = base[c]; push(d, w); } }
  }
  return { spill: out, drain: base };
}
/** Cells under water when the water stands `level` metres up. Low ground behind higher ground stays dry. */
export function flood(m, level) {
  const wet = new Uint8Array(m.spill.length), lim = level * 100; for (let c = 0; c < wet.length; c++) if (m.spill[c] < lim) wet[c] = 1; return wet;
}
/** Metres of water standing on ground `g` in cell `c`. */
const over = (m, wet, level, c, g) => c >= 0 && wet[c] ? Math.max(0, m.streams.length ? Math.min(level, level + m.drain[c] / 100 - g) : level + m.drain[c] / 100 - g) : 0;

/** Fire-engine travel time in seconds to every building, from the closest station, avoiding `blocked` segments. */
export function respond(m, blocked, stationsOut = new Set(), closed = new Set()) {
  const { city, adj, at } = m, N = city.nodes.length, time = new Float64Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), via = new Int32Array(N).fill(-1), src = new Int32Array(N).fill(-1);
  const cost = (i) => city.segs[i].l / (city.segs[i].v / 3.6), open = new Heap(), foot = new Set();
  at.fire.forEach((f, k) => {
    if (stationsOut.has(k) || f.seg < 0 || (blocked.has(f.seg) && !closed.has(f.seg))) return; // a crew can still drive out of its own closed block
    const s = city.segs[f.seg], c = cost(f.seg);
    for (const [n, t] of [[s.a, f.t * c], [s.b, (1 - f.t) * c]]) if (t < time[n]) { time[n] = t; src[n] = k; via[n] = f.seg; open.push(t, n); }
  });
  while (open.size) {
    const [d, u] = open.pop(); if (d > time[u]) continue;
    for (const [v, i] of adj[u]) { if (blocked.has(i)) continue; const t = d + cost(i); if (t < time[v]) { time[v] = t; from[v] = u; via[v] = i; src[v] = src[u]; open.push(t, v); } }
  }
  // Corners that only closed blocks lead to: the crew leaves the engine and walks the rest.
  for (let grew = closed.size > 0; grew;) { grew = false; for (const i of closed) { const g = city.segs[i], w = g.l / ON_FOOT; for (const [u, v] of [[g.a, g.b], [g.b, g.a]]) if (time[u] + w < time[v] - 1e-9 && (time[v] === Infinity || foot.has(v))) { time[v] = time[u] + w; from[v] = u; via[v] = i; src[v] = src[u]; foot.add(v); grew = true; } } }
  const secs = at.b.map((b) => {
    if (b.seg < 0 || (blocked.has(b.seg) && !closed.has(b.seg))) return Infinity;
    const s = city.segs[b.seg], c = closed.has(b.seg) ? s.l / ON_FOOT : cost(b.seg); let best = Math.min(time[s.a] + b.t * c, time[s.b] + (1 - b.t) * c);
    at.fire.forEach((f, k) => { if (f.seg === b.seg && !stationsOut.has(k)) best = Math.min(best, Math.abs(f.t - b.t) * c); });
    return best;
  });
  return { time, from, via, src, secs, closed };
}

/** The street segments from the station to building `bi`, and which station answers. */
export function routeTo(m, r, bi) {
  const b = m.at.b[bi]; if (!Number.isFinite(r.secs[bi])) return null;
  const s = m.city.segs[b.seg], c = r.closed.has(b.seg) ? s.l / ON_FOOT : s.l / (s.v / 3.6);
  const same = m.at.fire.findIndex((f) => f.seg === b.seg && Math.abs(Math.abs(f.t - b.t) * c - r.secs[bi]) < 1e-6);
  if (same >= 0) return { station: same, segs: [b.seg] };
  let n = r.time[s.a] + b.t * c <= r.time[s.b] + (1 - b.t) * c ? s.a : s.b; const station = r.src[n], segs = [b.seg];
  while (n >= 0) { if (r.via[n] >= 0) segs.push(r.via[n]); n = r.from[n]; }
  return { station, segs: [...new Set(segs)].reverse() };
}

// ---- anyone's journey, by car or on foot
const usable = (mode) => mode === 'walk' ? (s) => s.k !== 'motorway' : (s) => s.v > 0 && s.k !== 'pedestrian';
/** Streets that belong to the largest joined-up network for this way of travelling, so a trip never starts on a stray fragment. For drivers, streets you can both reach and leave by the one-way signs. */
function joined(m, mode) {
  const done = (m.joined ||= {}); if (done[mode]) return done[mode]; const { city, adj } = m, ok = usable(mode), N = city.nodes.length, tag = new Int32Array(N).fill(-1); let top = -1, size = 0;
  for (let n = 0; n < N; n++) { if (tag[n] >= 0) continue; const q = [n]; tag[n] = n; for (let k = 0; k < q.length; k++) for (const [v, i] of adj[q[k]]) if (tag[v] < 0 && ok(city.segs[i])) { tag[v] = n; q.push(v); } if (q.length > size) { size = q.length; top = n; } }
  if (mode === 'walk' || top < 0) return done[mode] = (s) => ok(s) && tag[s.a] === top;
  const sweep = (hub, back) => { const seen = new Uint8Array(N), q = [hub]; seen[hub] = 1; for (let k = 0; k < q.length; k++) for (const [v, i] of adj[q[k]]) { const s = city.segs[i]; if (!seen[v] && ok(s) && !(s.o && (back ? s.b : s.a) !== q[k])) { seen[v] = 1; q.push(v); } } return seen; };
  const pool = []; for (let n = 0; n < N; n++) if (tag[n] === top) pool.push(n); let best = null, most = 0;
  for (let k = 0; k < 12 && most < size / 2; k++) { const hub = pool[Math.floor((k + 0.5) / 12 * pool.length)], f = sweep(hub, false), b = sweep(hub, true); let c = 0; for (let n = 0; n < N; n++) { f[n] &= b[n]; c += f[n]; } if (c > most) { most = c; best = f; } }
  return done[mode] = (s) => ok(s) && best[s.a] === 1 && best[s.b] === 1;
}
/** Seconds from a point to every junction. Drivers obey one-way streets; nobody uses a blocked street. */
export function travel(m, x, z, mode, blocked = new Set()) {
  const { city, adj } = m, ok = joined(m, mode), start = m.near(x, z, (s, i) => ok(s) && !blocked.has(i), 1500), N = city.nodes.length, time = new Float64Array(N).fill(Infinity), via = new Int32Array(N).fill(-1), from = new Int32Array(N).fill(-1), open = new Heap();
  const cost = (s) => s.l / (mode === 'walk' ? WALK : s.v / 3.6); if (start.seg < 0) return { start: null, time, via, from, mode, blocked, cost };
  const s0 = city.segs[start.seg], c0 = cost(s0), lead = start.d / WALK; for (const [n, t, back] of [[s0.b, (1 - start.t) * c0, false], [s0.a, start.t * c0, true]]) if (!(back && s0.o && mode !== 'walk') && lead + t < time[n]) { time[n] = lead + t; via[n] = start.seg; open.push(time[n], n); }
  while (open.size) { const [d, u] = open.pop(); if (d > time[u]) continue; for (const [v, i] of adj[u]) { const s = city.segs[i]; if (blocked.has(i) || !ok(s) || (mode !== 'walk' && s.o && s.a !== u)) continue; const t = d + cost(s); if (t < time[v]) { time[v] = t; via[v] = i; from[v] = u; open.push(t, v); } } }
  return { start: { ...start, x, z }, time, via, from, mode, blocked, cost };
}
/** Seconds to a street position, counting the walk from the street to the door. */
export function arrive(m, r, q) {
  if (!r.start || q.seg < 0 || r.blocked.has(q.seg)) return Infinity; const s = m.city.segs[q.seg], c = r.cost(s), one = s.o && r.mode !== 'walk'; let t = Math.min(r.time[s.a] + q.t * c, one ? Infinity : r.time[s.b] + (1 - q.t) * c);
  if (q.seg === r.start.seg && (!one || q.t >= r.start.t)) t = Math.min(t, r.start.d / WALK + Math.abs(q.t - r.start.t) * c); return t + q.d / WALK;
}
/** The way from the start of `r` to (x, z): seconds, metres and the line to draw. */
export function journey(m, r, x, z) {
  const ok = joined(m, r.mode), q = m.near(x, z, (s, i) => ok(s) && !r.blocked.has(i), 1500), secs = arrive(m, r, q); if (!Number.isFinite(secs)) return null;
  const S = m.city.segs, part = (s, t0, t1) => { const o = []; let run = 0; const at = (d) => { let k = 2, u = 0; for (; k < s.p.length; k += 2) { const l = Math.hypot(s.p[k] - s.p[k - 2], s.p[k + 1] - s.p[k - 1]); if (u + l >= d || k === s.p.length - 2) { const f = l ? Math.min(1, (d - u) / l) : 0; return [s.p[k - 2] + (s.p[k] - s.p[k - 2]) * f, s.p[k - 1] + (s.p[k + 1] - s.p[k - 1]) * f]; } u += l; } }; const a = Math.min(t0, t1) * s.l, b = Math.max(t0, t1) * s.l; o.push(at(a)); for (let k = 0; k < s.p.length; k += 2) { if (k) run += Math.hypot(s.p[k] - s.p[k - 2], s.p[k + 1] - s.p[k - 1]); if (run > a + 0.01 && run < b - 0.01) o.push([s.p[k], s.p[k + 1]]); } o.push(at(b)); return t0 <= t1 ? o : o.reverse(); };
  const s = S[q.seg], c = r.cost(s), one = s.o && r.mode !== 'walk', st = r.start, direct = q.seg === st.seg && (!one || q.t >= st.t) && Math.abs(st.d / WALK + Math.abs(q.t - st.t) * c + q.d / WALK - secs) < 1e-6; let line, segs = [q.seg];
  if (direct) line = part(s, st.t, q.t);
  else {
    const byA = one || r.time[s.a] + q.t * c <= r.time[s.b] + (1 - q.t) * c; let n = byA ? s.a : s.b; const legs = [byA ? part(s, 0, q.t) : part(s, 1, q.t)];
    while (r.from[n] >= 0) { const i = r.via[n], g = S[i]; segs.push(i); legs.push(g.b === n ? part(g, 0, 1) : part(g, 1, 0)); n = r.from[n]; }
    const g = S[st.seg]; segs.push(st.seg); legs.push(g.b === n ? part(g, st.t, 1) : part(g, st.t, 0)); line = legs.reverse().flat();
  }
  line = [[st.x, st.z], ...line, [x, z]]; let metres = 0; for (let k = 1; k < line.length; k++) metres += Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]);
  const via = []; for (const i of segs.reverse()) if (S[i].n && via.at(-1)?.n !== S[i].n) via.push({ n: S[i].n, l: S[i].l }); else if (S[i].n) via.at(-1).l += S[i].l; return { secs, metres, line, segs: [...new Set(segs)], via };
}

export const emptyScenario = () => ({ level: null, closed: new Set(), burst: new Set(), stuck: false, down: new Set(), fire: null });
export const isQuiet = (s) => s.level === null && !s.closed.size && !s.burst.size && !s.down.size && s.fire === null;

/** Everything a scenario does to the city. Indices refer to the city arrays. */
export function impact(m, sc) {
  const { city } = m, B = city.buildings, N = B.length, wet = sc.level === null ? null : flood(m, sc.level);
  const depth = new Array(N).fill(0); if (wet) for (let i = 0; i < N; i++) { const c = m.from[i]; if (c >= 0 && wet[c]) depth[i] = Math.max(0, m.streams.length ? Math.min(sc.level, sc.level - m.ground[i]) : sc.level - B[i].g); }
  const point = (o) => wet ? over(m, wet, sc.level, m.cellAt(o.x, o.z), o.g) : 0;
  const segDepth = new Array(city.segs.length).fill(0); if (wet) city.segs.forEach((s, i) => {
    if (s.lv > 0) return; const l = m.segSamples[i]; let d = 0;
    if (s.lv < 0) { for (const c of [l[0], l.at(-1)]) if (c !== undefined) d = Math.max(d, over(m, wet, sc.level, c, m.terrain[c] / 100)); } else for (const c of l) if (wet[c]) d = Math.max(d, over(m, wet, sc.level, c, m.terrain[c] / 100));
    segDepth[i] = m.streams.length && l.some((c) => m.spill[c] <= 0) ? bridge(m, wet, sc.level, l) : d;
  });
  const blocked = new Set(sc.closed); segDepth.forEach((d, i) => { if (d >= IMPASSABLE) blocked.add(i); });
  // Mains follow streets, with a valve at each junction. A stuck valve takes the next mains with it.
  const dry = new Set([...sc.burst].filter((i) => m.isMain(city.segs[i])));
  if (sc.stuck) for (const i of [...dry]) for (const n of [city.segs[i].a, city.segs[i].b]) for (const [, j] of m.adj[n]) if (m.isMain(city.segs[j])) dry.add(j);
  const noWater = dry.size ? m.at.b.map((b) => dry.has(b.seg)) : new Array(N).fill(false);
  const hydrantOut = city.assets.hydrant.map((_, i) => dry.has(m.at.hydrant[i].seg));
  const subDepth = city.assets.substation.map(point);
  const down = new Set(sc.down); subDepth.forEach((d, i) => { if (d > 0) down.add(i); });
  const noPower = down.size ? m.feeder.map((f) => down.has(f)) : new Array(N).fill(false);
  const stationsOut = new Set(city.assets.fire.map((o, i) => point(o) >= IMPASSABLE ? i : -1).filter((i) => i >= 0)), base = m.base.secs;
  const r = blocked.size || stationsOut.size ? respond(m, blocked, stationsOut, new Set([...sc.closed].filter((i) => segDepth[i] < IMPASSABLE))) : m.base;
  const reachable = r === m.base ? new Array(N).fill(false) : base.map((t, i) => Number.isFinite(t) && !Number.isFinite(r.secs[i]));
  const slower = r === m.base ? new Array(N).fill(0) : r.secs.map((t, i) => Number.isFinite(t) && Number.isFinite(base[i]) ? t - base[i] : 0);
  let fire = null;
  if (sc.fire !== null) {
    const b = B[sc.fire], ring = b.poly[0][0], [bx, bz] = b.c, size = Math.sqrt(b.m2), near = (list) => list.map((o, i) => ({ i, d: edge(ring, o.x, o.z) })).sort((p, q) => p.d - q.d);
    const hyd = near(city.assets.hydrant).filter((h) => h.d <= HYDRANT_REACH), cordon = [];
    for (let i = 0; i < N; i++) { if (i === sc.fire) continue; const o = B[i], [x, z] = o.c; if (Math.hypot(x - bx, z - bz) > CORDON + 3 * (size + Math.sqrt(o.m2)) + 200) continue; if (o.poly[0][0].some((_, k, a) => k % 2 === 0 && edge(ring, a[k], a[k + 1]) <= CORDON)) cordon.push(i); }
    fire = { building: sc.fire, secs: r.secs[sc.fire], base: base[sc.fire], route: routeTo(m, r, sc.fire), hydrants: hyd.filter((h) => !hydrantOut[h.i]).map((h) => h.i), hydrantsLost: hyd.filter((h) => hydrantOut[h.i]).length, cordon };
  }
  return { wet, depth, segDepth, blocked, dry, noWater, hydrantOut, subDepth, down, noPower, stationsOut, cutOff: reachable, slower, secs: r.secs, fire, subwayWet: city.assets.subway.map((o) => point(o) > 0), hydrantWet: city.assets.hydrant.map((o) => point(o) > 0),
    affected: depth.map((d, i) => d > 0 || noWater[i] || noPower[i] || reachable[i] || sc.fire === i) };
}
/** A street that meets a stream has a crossing there, so it shuts by the water at its two banks, not by the depth of the channel. */
function bridge(m, wet, level, l) { let d = 0; for (const c of [l[0], l.at(-1)]) if (m.spill[c] > 0) d = Math.max(d, over(m, wet, level, c, m.terrain[c] / 100)); return d; }
function edge(p, x, z) {
  let d = 1e9;
  for (let k = 0; k < p.length; k += 2) { const ax = p[k], az = p[k + 1], q = (k + 2) % p.length, dx = p[q] - ax, dz = p[q + 1] - az, l = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l)); d = Math.min(d, Math.hypot(x - ax - t * dx, z - az - t * dz)); }
  return d;
}
