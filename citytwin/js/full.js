// Unpacks a whole-city file made by tools/build-full.py into the same shape the 1.6 km models use.
// Hundreds of thousands of buildings stay in columns of numbers; each building object only knows its own row.
import { USE } from './build.js';
const TYPE = { uint8: Uint8Array, int16: Int16Array, uint16: Uint16Array, int32: Int32Array };

/** One column: its bytes were stored apart (all low bytes first, then the next) because that packs smaller. */
function column(bytes, [type, at, n]) {
  const T = TYPE[type], s = T.BYTES_PER_ELEMENT; if (s === 1) return bytes.slice(at, at + n);
  const out = new T(n), o = new Uint8Array(out.buffer); for (let k = 0; k < s; k++) for (let i = 0, q = at + k * n; i < n; i++) o[i * s + k] = bytes[q + i]; return out;
}
const add = (a) => { for (let i = 1; i < a.length; i++) a[i] += a[i - 1]; return a; };

export function unpack(meta, buf) {
  const bytes = new Uint8Array(buf), S = Object.fromEntries(Object.entries(meta.sections).map(([k, s]) => [k, column(bytes, s)])), { nx, nz, cell, x0, z0, scale } = meta.grid;
  const terrain = new Int32Array(nx * nz); for (let j = 0, c = 0; j < nz; j++) for (let i = 0, v = 0; i < nx; i++, c++) { v += S.ground[c]; terrain[c] = v * scale; }
  for (const [runs, v] of [[meta.sea, -300]]) for (let i = 0; i < runs.length; i += 2) terrain.fill(v, runs[i], runs[i] + runs[i + 1]);
  const height = (x, z) => { const fx = Math.max(0, Math.min(nx - 1.001, (x - x0) / cell)), fz = Math.max(0, Math.min(nz - 1.001, (z - z0) / cell)), i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * nx + i; return ((terrain[k] * (1 - u) + terrain[k + 1] * u) * (1 - v) + (terrain[k + nx] * (1 - u) + terrain[k + nx + 1] * u) * v) / 100; };

  /** The ground a building stands on. Beside the sea the bed is left out of it, and one over the water stands on a deck, taken to be DECK metres up. */
  const DECK = 2; let decks = 0; const stand = (x, z) => { const i = Math.max(0, Math.min(nx - 1, Math.round((x - x0) / cell))), j = Math.max(0, Math.min(nz - 1, Math.round((z - z0) / cell))), v = terrain[j * nx + i]; if (v <= -300) { decks++; return DECK; } return Math.max(height(x, z), Math.min(v / 100, DECK)); };

  // ---- buildings
  const n = S.h.length, bx = add(S.bx), bz = add(S.bz), ringAt = new Int32Array(n + 1), vertAt = new Int32Array(S.verts.length + 1), X = new Float32Array(S.vx.length), Z = new Float32Array(X.length), G = new Float32Array(n), M2 = new Float32Array(n);
  for (let i = 0; i < n; i++) ringAt[i + 1] = ringAt[i] + S.rings[i]; for (let i = 0; i < S.verts.length; i++) vertAt[i + 1] = vertAt[i] + S.verts[i];
  for (let i = 0; i < n; i++) {
    let x = bx[i], z = bz[i], a = 0; const s = vertAt[ringAt[i]], e = vertAt[ringAt[i + 1]], e1 = vertAt[ringAt[i] + 1]; for (let v = s; v < e; v++) { x += S.vx[v]; z += S.vz[v]; X[v] = x / 10; Z[v] = z / 10; }
    for (let v = s, w = e1 - 1; v < e1; w = v++) a += (X[w] - X[s]) * (Z[v] - Z[s]) - (X[v] - X[s]) * (Z[w] - Z[s]); M2[i] = Math.abs(a / 2); G[i] = Math.round(stand(bx[i] / 10, bz[i] / 10) * 10) / 10;
  }
  const info = new Map(meta.buildings.map((q) => [q[0], q])), shapes = new Map(meta.shapes.map(([i, roof, rise, turn, lift, part]) => [i, { roof, rise, turn, lift, part }]));
  // A landmark can be mapped in sections, which are drawn in place of its outline. `whole[i]` is the building that section i belongs to.
  const whole = Int32Array.from({ length: n }, (_, i) => i); for (const [i, , , , , part, of] of meta.shapes) if (part === 1 && of >= 0) whole[i] = of;
  const address = meta.addresses ? meta.addresses.split('\n') : [];
  class Building {
    constructor(i) { this.i = i; }
    get c() { return [bx[this.i] / 10, bz[this.i] / 10]; }
    get h() { return S.h[this.i] / 10; } get he() { return S.he[this.i]; } get g() { return G[this.i]; } get m2() { return Math.round(M2[this.i]); }
    get ai() { return S.ai[this.i]; } get n() { return info.get(this.i)?.[1]; } get l() { return info.get(this.i)?.[2] || undefined; }
    get use() { if (S.lu?.[this.i]) return meta.uses[S.lu[this.i]]; const k = meta.classes[S.cls[this.i]]; return USE[k] || (k ? k[0].toUpperCase() + k.slice(1).replace(/_/g, ' ') : null); }
    get fl() { return S.fl[this.i] || null; } get y() { return S.y?.[this.i] || null; } get a() { return address[this.i] || null; } get un() { return S.un?.[this.i] || 0; }
    get id() { const o = info.get(this.i)?.[3]; return o && shapes.get(this.i)?.part !== 1 ? 'b' + o : `a${bx[this.i]}_${bz[this.i]}`; }
    get poly() { const o = []; for (let r = ringAt[this.i]; r < ringAt[this.i + 1]; r++) { const p = []; for (let v = vertAt[r]; v < vertAt[r + 1]; v++) p.push(X[v], Z[v]); o.push(p); } return [o]; }
  }
  const buildings = Array.from({ length: n }, (_, i) => new Building(i));

  // ---- streets
  const px = add(S.px), pz = add(S.pz), sa = add(S.sa), sb = add(S.sb), W = { motorway: 15, trunk: 14, primary: 13, secondary: 11, tertiary: 10, residential: 8, unclassified: 8, living_street: 7, service: 5, pedestrian: 6, footway: 2, path: 2, steps: 3, track: 3, cycleway: 3 }, at = Array.from({ length: meta.nodes }, () => []);
  let q = 0; const taken = new Set(), segs = Array.from(S.sk, (kind, i) => {
    const p = []; let l = 0; for (let k = 0; k < S.sp[i]; k++, q++) { p.push(px[q] / 10, pz[q] / 10); if (k) l += Math.hypot(p[k * 2] - p[k * 2 - 2], p[k * 2 + 1] - p[k * 2 - 1]); }
    const k = meta.kinds[kind], mid = (p.length >> 2) * 2, one = `s${Math.round(p[mid] * 10)}_${Math.round(p[mid + 1] * 10)}_${sa[i]}`; let id = one; for (let k = 2; taken.has(id); k++) id = `${one}_${k}`; taken.add(id);
    const s = { id, n: meta.names[S.sn[i]] || null, l_: meta.names[S.sl[i]] || null, k, a: sa[i], b: sb[i], p, l, w: S.slink[i] ? Math.min(7, W[k]) : W[k], v: S.sv[i], o: S.so[i], lv: S.slv[i] - 3 }; at[s.a].push(i); at[s.b].push(i); return s;
  });
  const other = (node, own) => { for (const j of at[node]) if (segs[j].n && segs[j].n !== own) return segs[j].n; return null; };
  for (const s of segs) if (s.n) Object.defineProperties(s, { f: { get: () => other(s.a, s.n) }, t: { get: () => other(s.b, s.n) } });

  // ---- everything that is a point
  const NAME = { fire: 'Fire station', hospital: 'Hospital', police: 'Police station', school: 'School', subway: 'Bus station', hydrant: 'Hydrant', basin: 'Catch basin', substation: 'Substation' };
  const point = (x, z) => ({ x: x / 10, z: z / 10, g: height(x / 10, z / 10) }), assets = Object.fromEntries(Object.entries(meta.assets).map(([k, l]) => [k, l.map(([id, nm, loc, x, z, sort]) => ({ id, n: nm || (sort === 2 ? 'Railway station' : NAME[k]), ...(loc && { l: loc }), sort, ...point(x, z) }))]));
  const places = Object.fromEntries(meta.groups.map((g) => [g, []])); meta.places.forEach(([g, nm, x, z, c]) => { const l = places[meta.groups[g]]; l.push({ id: `p${x}_${z}`, n: nm, cat: meta.cats[c].replace(/_/g, ' ').replace(/^b2b /, ''), ...point(x, z) }); });
  const spots = Object.fromEntries(Object.entries(meta.spots).map(([k, l]) => [k, l.map(([x, z, nm, m2]) => ({ id: `o${x}_${z}`, n: nm, m2, ...point(x, z) }))]));
  const city = { full: true, id: meta.id, covers: meta.covers, built: meta.built, origin: meta.origin, grid: { ...meta.grid, scale: undefined }, box: meta.box, ground: meta.ground || 'satellite', rise: meta.rise || 'all', lift: meta.lift || 0, listed: meta.listed, water: { ...(meta.unsure && { unsure: true }), sea: meta.sea.length > 0, streams: (meta.rise || 'all') !== 'sea', zero: 0 }, streams: meta.streams, lakes: meta.lakes, hasSea: meta.sea.length > 0, heights: meta.heights, outlines: meta.outlines, check: meta.check, buildings, segs, nodes: { length: meta.nodes }, assets, places, spots, lines: meta.lines, areas: meta.areas, quarters: meta.quarters.map(([nm, x, z, rank, ha, ring]) => ({ id: 'q' + nm, n: nm, x, z, rank, ha, ring })), trees: { ...meta.treeGrid, x0, z0, h: S.trees }, parks: [],
    chunks: meta.chunks, shapes, whole, decks, columns: { n, X, Z, ringAt, vertAt, G, H: S.h, he: S.he, bx, bz, seg: S.bseg, M2 } };
  return { city, terrain };
}
