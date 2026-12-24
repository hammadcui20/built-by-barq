// The model behind every number on screen. Pure functions: no DOM, no three.js, tested in test/sim.test.mjs.
export const IMPASSABLE = 0.3;     // metres of water that closes a street to cars
export const HYDRANT_REACH = 150;  // metres of hose we assume from a hydrant
export const ON_FOOT = 1.5;        // metres a second, a crew carrying hose into a block closed to vehicles
export const CORDON = 50;          // metres cleared around a building fire
const MINOR = new Set(['primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'pedestrian']);

export function prepare(city, terrain) {
  const { nx, nz, cell, x0, z0 } = city.grid;
  const cellAt = (x, z) => {
    const i = Math.round((x - x0) / cell), j = Math.round((z - z0) / cell);
    return i < 0 || j < 0 || i >= nx || j >= nz ? -1 : j * nx + i;
  };
  const elev = (x, z) => { const c = cellAt(x, z); return c < 0 ? NaN : terrain[c] / 100; };
  const adj = city.nodes.map(() => []);
  city.segs.forEach((s, i) => { adj[s.a].push([s.b, i]); adj[s.b].push([s.a, i]); });
  const isMain = (s) => MINOR.has(s.k) && s.lv === 0;
  const nearest = (x, z) => {
    let best = -1, bd = 1e9, bt = 0;
    city.segs.forEach((s, i) => {
      if (!isMain(s)) return;
      let run = 0;
      for (let k = 2; k < s.p.length; k += 2) {
        const ax = s.p[k - 2], az = s.p[k - 1], dx = s.p[k] - ax, dz = s.p[k + 1] - az, l2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)), d = Math.hypot(x - ax - t * dx, z - az - t * dz), l = Math.sqrt(l2);
        if (d < bd) { bd = d; best = i; bt = (run + t * l) / s.l; }
        run += l;
      }
    });
    return { seg: best, t: Math.min(1, bt), d: bd };
  };
  const at = { b: city.buildings.map((b) => nearest(...b.c)) };
  for (const k of ['hydrant', 'fire']) at[k] = city.assets[k].map((o) => nearest(o.x, o.z));
  // Substations that serve buildings. A subway's own traction substation does not.
  const grid = city.assets.substation.map((s, i) => ({ s, i })).filter(({ s }) => !/IRT/.test(s.n));
  const feeder = city.buildings.map((b) => grid.reduce((m, { s, i }) => { const d = Math.hypot(s.x - b.c[0], s.z - b.c[1]); return d < m.d ? { d, i } : m; }, { d: 1e9, i: -1 }).i);
  const segSamples = city.segs.map((s) => {
    const out = [];
    for (let k = 2; k < s.p.length; k += 2) {
      const n = Math.max(1, Math.ceil(Math.hypot(s.p[k] - s.p[k - 2], s.p[k + 1] - s.p[k - 1]) / cell));
      for (let m = 0; m <= n; m++) out.push(cellAt(s.p[k - 2] + (s.p[k] - s.p[k - 2]) * m / n, s.p[k - 1] + (s.p[k + 1] - s.p[k - 1]) * m / n));
    }
    return out.filter((c) => c >= 0);
  });
  const bCells = city.buildings.map((b) => { const o = new Set(); for (const p of b.poly) for (let k = 0; k < p[0].length; k += 2) { const c = cellAt(p[0][k], p[0][k + 1]); if (c >= 0) o.add(c); } return [...o]; });
  // The harbour: every cell the build marked as water, at a flat -3 m.
  const sea = []; terrain.forEach((v, c) => { if (v <= -300) sea.push(c); });
  const m = { city, terrain, nx, nz, cell, x0, z0, cellAt, elev, adj, isMain, at, feeder, segSamples, bCells, sea };
  m.spill = spill(m);
  // The water level at which each building first gets wet.
  m.wetAt = city.buildings.map((b, i) => Math.max(b.g, Math.min(...bCells[i].map((c) => m.spill[c] / 100))));
  m.base = respond(m, new Set());
  return m;
}

/** For each cell, the lowest harbour level (cm) that lets water reach it: the highest ground on the easiest path in. */
function spill(m) {
  const { nx, terrain } = m, out = new Int16Array(terrain.length).fill(32767), buckets = Array.from({ length: terrain.reduce((a, v) => Math.max(a, v), 0) + 301 }, () => []), at = (v) => v + 300;
  for (const c of m.sea) { out[c] = -300; buckets[0].push(c); }
  for (let k = 0; k < buckets.length; k++) for (let q = 0; q < buckets[k].length; q++) {
    const c = buckets[k][q]; if (at(out[c]) !== k) continue; const i = c % nx;
    for (const d of [i ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, c - nx, c + nx]) {
      if (d < 0 || d >= out.length) continue; const v = Math.max(out[c], terrain[d]); if (v < out[d]) { out[d] = v; buckets[at(v)].push(d); }
    }
  }
  return out;
}
/** Cells under water when the harbour stands at `level` metres (NAVD88). Low ground behind higher ground stays dry. */
export function flood(m, level) {
  const wet = new Uint8Array(m.spill.length), lim = level * 100; for (let c = 0; c < wet.length; c++) if (m.spill[c] < lim) wet[c] = 1; return wet;
}

/** Fire-engine travel time in seconds to every building, from the closest station, avoiding `blocked` segments. */
export function respond(m, blocked, stationsOut = new Set(), closed = new Set()) {
  const { city, adj, at } = m, N = city.nodes.length, time = new Float64Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), via = new Int32Array(N).fill(-1), src = new Int32Array(N).fill(-1);
  const cost = (i) => city.segs[i].l / (city.segs[i].v / 3.6), open = new Set(), foot = new Set();
  at.fire.forEach((f, k) => {
    if (stationsOut.has(k) || f.seg < 0 || (blocked.has(f.seg) && !closed.has(f.seg))) return; // a crew can still drive out of its own closed block
    const s = city.segs[f.seg], c = cost(f.seg);
    for (const [n, t] of [[s.a, f.t * c], [s.b, (1 - f.t) * c]]) if (t < time[n]) { time[n] = t; src[n] = k; via[n] = f.seg; open.add(n); }
  });
  while (open.size) {
    let u = -1; for (const n of open) if (u < 0 || time[n] < time[u]) u = n;
    open.delete(u);
    for (const [v, i] of adj[u]) { if (blocked.has(i)) continue; const t = time[u] + cost(i); if (t < time[v]) { time[v] = t; from[v] = u; via[v] = i; src[v] = src[u]; open.add(v); } }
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

export const emptyScenario = () => ({ level: null, closed: new Set(), burst: new Set(), stuck: false, down: new Set(), fire: null });
export const isQuiet = (s) => s.level === null && !s.closed.size && !s.burst.size && !s.down.size && s.fire === null;

/** Everything a scenario does to the city. Indices refer to the city arrays. */
export function impact(m, sc) {
  const { city } = m, wet = sc.level === null ? null : flood(m, sc.level);
  const depth = city.buildings.map((b, i) => wet && m.bCells[i].some((c) => wet[c]) ? Math.max(0, sc.level - b.g) : 0);
  const point = (o) => { if (!wet) return 0; const c = m.cellAt(o.x, o.z); return c >= 0 && wet[c] ? Math.max(0, sc.level - o.g) : 0; };
  const segDepth = city.segs.map((s, i) => {
    if (!wet || s.lv > 0) return 0;
    if (s.lv < 0) { const e = [m.segSamples[i][0], m.segSamples[i].at(-1)]; return Math.max(0, ...e.map((c) => c !== undefined && wet[c] ? sc.level - m.terrain[c] / 100 : 0)); }
    return m.segSamples[i].reduce((d, c) => wet[c] ? Math.max(d, sc.level - m.terrain[c] / 100) : d, 0);
  });
  const blocked = new Set(sc.closed); segDepth.forEach((d, i) => { if (d >= IMPASSABLE) blocked.add(i); });
  // Mains follow streets, with a valve at each junction. A stuck valve takes the next mains with it.
  const dry = new Set([...sc.burst].filter((i) => m.isMain(city.segs[i])));
  if (sc.stuck) for (const i of [...dry]) for (const n of [city.segs[i].a, city.segs[i].b]) for (const [, j] of m.adj[n]) if (m.isMain(city.segs[j])) dry.add(j);
  const noWater = city.buildings.map((_, i) => dry.has(m.at.b[i].seg));
  const hydrantOut = city.assets.hydrant.map((_, i) => dry.has(m.at.hydrant[i].seg));
  const subDepth = city.assets.substation.map(point);
  const down = new Set(sc.down); subDepth.forEach((d, i) => { if (d > 0) down.add(i); });
  const noPower = m.feeder.map((f) => down.has(f));
  const stationsOut = new Set(city.assets.fire.map((o, i) => point(o) >= IMPASSABLE ? i : -1).filter((i) => i >= 0));
  const r = blocked.size || stationsOut.size ? respond(m, blocked, stationsOut, new Set([...sc.closed].filter((i) => segDepth[i] < IMPASSABLE))) : m.base;
  const reachable = m.base.secs.map((t, i) => Number.isFinite(t) && !Number.isFinite(r.secs[i]));
  const slower = r.secs.map((t, i) => Number.isFinite(t) && Number.isFinite(m.base.secs[i]) ? t - m.base.secs[i] : 0);
  let fire = null;
  if (sc.fire !== null) {
    const b = city.buildings[sc.fire], near = (list) => list.map((o, i) => ({ i, d: edge(b, o.x, o.z) })).sort((p, q) => p.d - q.d);
    const hyd = near(city.assets.hydrant).filter((h) => h.d <= HYDRANT_REACH);
    fire = { building: sc.fire, secs: r.secs[sc.fire], base: m.base.secs[sc.fire], route: routeTo(m, r, sc.fire), hydrants: hyd.filter((h) => !hydrantOut[h.i]).map((h) => h.i), hydrantsLost: hyd.filter((h) => hydrantOut[h.i]).length, cordon: city.buildings.map((o, i) => i !== sc.fire && o.poly[0][0].some((_, k, a) => k % 2 === 0 && edge(b, a[k], a[k + 1]) <= CORDON) ? i : -1).filter((i) => i >= 0) };
  }
  return { wet, depth, segDepth, blocked, dry, noWater, hydrantOut, subDepth, down, noPower, stationsOut, cutOff: reachable, slower, secs: r.secs, fire, subwayWet: city.assets.subway.map((o) => point(o) > 0), hydrantWet: city.assets.hydrant.map((o) => point(o) > 0),
    affected: city.buildings.map((_, i) => depth[i] > 0 || noWater[i] || noPower[i] || reachable[i] || sc.fire === i) };
}
function edge(b, x, z) {
  let d = 1e9; const p = b.poly[0][0];
  for (let k = 0; k < p.length; k += 2) { const ax = p[k], az = p[k + 1], q = (k + 2) % p.length, dx = p[q] - ax, dz = p[q + 1] - az, l = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l)); d = Math.min(d, Math.hypot(x - ax - t * dx, z - az - t * dz)); }
  return d;
}
