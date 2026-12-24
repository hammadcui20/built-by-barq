// Turns open map data into a city the model can run. The same code runs in the browser (any place you type) and in tools/build-city.mjs.
// Sources: OpenStreetMap through Overpass, and Terrain Tiles on AWS. No keys.
export const CELL = 5, SIZE = 1600, WATER = -300;
const LANDMIN = 50, ZOOM = 15, N2 = 2 ** ZOOM, TOPLAND = 32000;
const r1 = (n) => Math.round(n * 10) / 10, r2 = (n) => Math.round(n * 100) / 100;
export const tx = (lon) => (lon + 180) / 360 * N2, ty = (lat) => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * N2;

export function boxOf([lat, lon], size = SIZE) {
  const mx = 111320 * Math.cos(lat * Math.PI / 180), my = 110574 + 559.8 * Math.sin(lat * Math.PI / 180) ** 2, h = size / 2;
  return { s: lat - h / my, n: lat + h / my, w: lon - h / mx, e: lon + h / mx, lat, lon, mx, my };
}
const ROADS = 'motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|pedestrian', ROAD = new RegExp(`^(${ROADS})(_link)?$`);
export const query = (b, river) => `[out:json][timeout:60][bbox:${[b.s, b.w, b.n, b.e].map((v) => v.toFixed(6))}];(way["building"];relation["building"];way["highway"~"^(${ROADS})(_link)?$"];node["railway"="subway_entrance"];node["emergency"="fire_hydrant"];nwr["power"="substation"];nwr["amenity"~"^(hospital|fire_station|police|school)$"];way["leisure"~"^(park|garden)$"];way["natural"="coastline"];way["natural"="water"];relation["natural"="water"];way["waterway"~"^(riverbank|dock)$"];${river ? 'way["waterway"="river"];' : ''});out body geom;`;
export function tilesOf(b) { const o = []; for (let x = Math.floor(tx(b.w)); x <= Math.floor(tx(b.e)); x++) for (let y = Math.floor(ty(b.n)); y <= Math.floor(ty(b.s)); y++) o.push([x, y]); return o; }
export const tileUrl = ([x, y]) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${ZOOM}/${x}/${y}.png`;

/** An 8-bit RGB or RGBA PNG as raw bytes. Read by hand because a canvas may alter the colours that carry the height. */
export async function png(buf) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), parts = []; let p = 8, w, h, ct;
  while (p < buf.length) {
    const len = v.getUint32(p), type = String.fromCharCode(...buf.subarray(p + 4, p + 8));
    if (type === 'IHDR') { w = v.getUint32(p + 8); h = v.getUint32(p + 12); ct = buf[p + 17]; if (buf[p + 16] !== 8 || (ct !== 2 && ct !== 6)) throw new Error('unexpected PNG format'); }
    if (type === 'IDAT') parts.push(buf.subarray(p + 8, p + 8 + len)); p += 12 + len;
  }
  const raw = new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()), bpp = ct === 6 ? 4 : 3, st = w * bpp, out = new Uint8Array(st * h);
  for (let y = 0; y < h; y++) { const f = raw[y * (st + 1)]; for (let i = 0; i < st; i++) {
    const a = i >= bpp ? out[y * st + i - bpp] : 0, b = y ? out[(y - 1) * st + i] : 0, c = i >= bpp && y ? out[(y - 1) * st + i - bpp] : 0, q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
    out[y * st + i] = raw[y * (st + 1) + 1 + i] + (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
  } }
  return { w, bpp, out };
}

// ---- small geometry, on flat [x, z] rings
const area = (r) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
const centre = (r) => { let a = 0, cx = 0, cz = 0; const [ox, oz] = r[0]; r.forEach((p, i) => { const q = r[(i + 1) % r.length], px = p[0] - ox, pz = p[1] - oz, qx = q[0] - ox, qz = q[1] - oz, k = px * qz - qx * pz; a += k; cx += (px + qx) * k; cz += (pz + qz) * k; }); return Math.abs(a) < 1e-6 ? r[0] : [r1(ox + cx / (3 * a)), r1(oz + cz / (3 * a))]; };
const inside = (x, z, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > z) !== (r[j][1] > z) && x < (r[j][0] - r[i][0]) * (z - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
const median = (a, at = 0.5) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * at))] : NaN; };
/** Joins the ways of a multipolygon into closed rings. */
function stitch(lines) {
  const left = lines.map((l) => [...l]), out = [], same = (a, b) => a[0] === b[0] && a[1] === b[1];
  while (left.length) { let r = left.pop(); for (let grew = true; grew && !same(r[0], r.at(-1));) { grew = false; for (let i = 0; i < left.length; i++) { const l = left[i]; if (same(l[0], r.at(-1))) r = r.concat(l.slice(1)); else if (same(l.at(-1), r.at(-1))) r = r.concat([...l].reverse().slice(1)); else continue; left.splice(i, 1); grew = true; break; } } if (r.length > 3 && same(r[0], r.at(-1))) out.push(r.slice(0, -1)); }
  return out;
}

// ---- tags
const LATIN = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u;
export const nameOf = (t) => { const n = t['name:en'] || (t.name && LATIN.test(t.name) ? t.name : null) || t.int_name || t['name:latin'] || t['name:ja-Latn'] || t['name:ar-Latn'] || t.name; return n ? n.replace(/\s+/g, ' ').trim() : null; };
export const metresOf = (s) => { if (!s) return null; const f = /^\s*(\d+(?:\.\d+)?)\s*'(?:\s*(\d+(?:\.\d+)?)\s*")?/.exec(s); if (f) return +f[1] * 0.3048 + (+f[2] || 0) * 0.0254; const m = /^\s*(\d+(?:[.,]\d+)?)\s*(m|metres?|meters?|ft|feet)?\s*$/i.exec(s); return m ? parseFloat(m[1].replace(',', '.')) * (/^f/i.test(m[2] || '') ? 0.3048 : 1) : null; };
export const speedOf = (s) => { const m = /^(\d+)\s*(mph)?/.exec(s || ''); return m ? +m[1] * (m[2] ? 1.609 : 1) : null; };
export const USE = { apartments: 'Apartments', residential: 'Homes', house: 'House', detached: 'House', terrace: 'Terraced houses', dormitory: 'Student housing', commercial: 'Commercial', office: 'Offices', retail: 'Shops', hotel: 'Hotel', industrial: 'Industrial', warehouse: 'Warehouse', church: 'Church', cathedral: 'Cathedral', mosque: 'Mosque', temple: 'Temple', synagogue: 'Synagogue', school: 'School', university: 'University', college: 'College', hospital: 'Hospital', public: 'Public building', civic: 'Public building', government: 'Government', train_station: 'Station', transportation: 'Transport', parking: 'Parking', museum: 'Museum', stadium: 'Stadium', construction: 'Under construction' };
const useOf = (t) => USE[t.building] || (t.tourism === 'hotel' ? 'Hotel' : t.tourism === 'museum' ? 'Museum' : t.office ? 'Offices' : t.shop ? 'Shops' : t.amenity === 'place_of_worship' ? 'Place of worship' : null);
const WIDTH = { motorway: 15, trunk: 14, primary: 13, secondary: 11, tertiary: 10, residential: 8, unclassified: 8, living_street: 7, pedestrian: 6 };
const SPEED = { motorway: 60, trunk: 45, primary: 32, secondary: 30, tertiary: 28, residential: 24, unclassified: 24, living_street: 16, pedestrian: 10 };

/**
 * @param spec  { id, name, area, country, at, size, word }, and for some places
 *              hills: true   the slopes are real, so do not flatten them as if they were roofs
 *              river: metres the map has only the river's centre line, so draw it this wide
 * @param osm   the Overpass answer to query(box)
 * @param dem   Map of "x,y" to a decoded tile
 * @param outlines extra building outlines, as rings of [lon, lat], used only where the map has no building
 * @param survey true when the ground heights are a bare-earth survey, false when they come from a satellite that also sees roofs
 */
export function assemble(spec, osm, dem, survey, outlines = []) {
  const B = boxOf(spec.at, spec.size), X = (lon) => (lon - B.lon) * B.mx, Z = (lat) => -(lat - B.lat) * B.my, els = osm.elements;
  const line = (g) => g.filter(Boolean).map((q) => [r1(X(q.lon)), r1(Z(q.lat))]);
  const half = (spec.size || SIZE) / 2, nx = Math.floor(2 * half / CELL) + 1, nz = nx, x0 = -half, z0 = -half;

  // ---- raw ground
  const px = (gx, gy) => { const t = dem.get(Math.floor(gx / 256) + ',' + Math.floor(gy / 256)); if (!t) return NaN; const o = ((gy % 256) * t.w + (gx % 256)) * t.bpp; return t.out[o] * 256 + t.out[o + 1] + t.out[o + 2] / 256 - 32768; };
  const elev = (lon, lat) => { const fx = tx(lon) * 256 - 0.5, fy = ty(lat) * 256 - 0.5, x = Math.floor(fx), y = Math.floor(fy), u = fx - x, v = fy - y; let a = 0, k = 0; for (const [i, j, w] of [[x, y, (1 - u) * (1 - v)], [x + 1, y, u * (1 - v)], [x, y + 1, (1 - u) * v], [x + 1, y + 1, u * v]]) { const e = px(i, j); if (Number.isFinite(e)) { a += e * w; k += w; } } return k ? a / k : 0; };
  const raw = new Float32Array(nx * nz); for (let j = 0, c = 0; j < nz; j++) for (let i = 0; i < nx; i++, c++) raw[c] = elev(B.lon + (x0 + i * CELL) / B.mx, B.lat - (z0 + j * CELL) / B.my);

  // ---- water: the sea side of the coastline, plus mapped rivers, docks and lakes
  const wet = new Uint8Array(nx * nz), coast = els.filter((e) => e.type === 'way' && e.tags?.natural === 'coastline' && e.geometry).map((e) => line(e.geometry));
  if (coast.length) seaSide(coast, wet);
  const sea = wet.some(Boolean);
  for (const e of els) {
    const t = e.tags || {}; if (!(t.natural === 'water' || t.waterway === 'riverbank' || t.waterway === 'dock') || /pool|fountain|wastewater/.test(t.water || '')) continue;
    const lines = e.type === 'way' ? [line(e.geometry)] : (e.members || []).filter((m) => m.geometry).map((m) => line(m.geometry)); fill(lines, wet);
  }
  if (spec.river) for (const e of els) if (e.tags?.waterway === 'river' && e.geometry && !/^(yes|culvert)$/.test(e.tags.tunnel || '')) { const l = line(e.geometry), r = spec.river / 2; for (let k = 1; k < l.length; k++) { const [ax, az] = l[k - 1], dx = l[k][0] - ax, dz = l[k][1] - az, n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 2)); for (let q = 0; q <= n; q++) { const x = ax + dx * q / n, z = az + dz * q / n; for (let j = Math.max(0, Math.ceil((z - r - z0) / CELL)); j < nz && z0 + j * CELL <= z + r; j++) for (let i = Math.max(0, Math.ceil((x - r - x0) / CELL)); i < nx && x0 + i * CELL <= x + r; i++) if ((x0 + i * CELL - x) ** 2 + (z0 + j * CELL - z) ** 2 <= r * r) wet[j * nx + i] = 1; } } }
  /** Even and odd crossings, so rings with holes and rings split over several ways need no joining. */
  function fill(lines, out) {
    const edges = lines.flatMap((l) => l.slice(1).map((q, i) => [l[i][0], l[i][1], q[0], q[1]]));
    for (let j = 0; j < nz; j++) { const z = z0 + j * CELL + 0.01, cuts = edges.filter((e) => (e[1] > z) !== (e[3] > z)).map((e) => e[0] + (z - e[1]) / (e[3] - e[1]) * (e[2] - e[0])).sort((a, b) => a - b); for (let k = 0; k + 1 < cuts.length; k += 2) for (let i = Math.max(0, Math.ceil((cuts[k] - x0) / CELL)); i < nx && x0 + i * CELL < cuts[k + 1]; i++) out[j * nx + i] = 1; }
  }
  /** Coastlines are drawn with land on the left. Each cell takes the side of the nearest piece of coast. */
  function seaSide(lines, out) {
    const pad = 400, seg = lines.flatMap((l) => l.slice(1).map((q, i) => [l[i][0], l[i][1], q[0], q[1]])).filter((s) => Math.max(s[0], s[2]) > -half - pad && Math.min(s[0], s[2]) < half + pad && Math.max(s[1], s[3]) > -half - pad && Math.min(s[1], s[3]) < half + pad);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = x0 + i * CELL, z = z0 + j * CELL; let bd = 1e18, side = 0, lean = 0;
      for (const [ax, az, bx, bz] of seg) {
        const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz; if (!l2) continue; const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)), ex = x - ax - t * dx, ez = z - az - t * dz, d = ex * ex + ez * ez;
        if (d > bd + 0.01) continue; const cr = dx * (z - az) - dz * (x - ax), k = Math.abs(cr) / Math.sqrt(l2); // at a corner two pieces tie: trust the one the cell faces more squarely
        if (d < bd - 0.01 || k > lean) { side = cr; lean = k; } bd = Math.min(bd, d);
      }
      if (side > 0) out[j * nx + i] = 1; // z grows southwards, so the right-hand side is positive
    }
  }

  // ---- ground: a satellite sees roofs, so take the lowest nearby level and build it back up, which keeps slopes and drops buildings
  const ground0 = survey ? raw : bare(raw, wet);
  function bare(src, water) {
    const S = 4, w = Math.ceil(nx / S), h = Math.ceil(nz / S), R = 11; let a = new Float32Array(w * h).fill(NaN);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const v = []; for (let q = 0; q < S; q++) for (let p = 0; p < S; p++) { const ii = i * S + p, jj = j * S + q; if (ii < nx && jj < nz && !water[jj * nx + ii]) v.push(src[jj * nx + ii]); } if (v.length) a[j * w + i] = median(v); }
    const pass = (f, from, r) => { const o = new Float32Array(w * h).fill(NaN); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let b = NaN; for (let q = -r; q <= r; q++) for (let p = -r; p <= r; p++) { if (p * p + q * q > r * r + 1 || i + p < 0 || j + q < 0 || i + p >= w || j + q >= h) continue; const v = from[(j + q) * w + i + p]; if (Number.isFinite(v)) b = Number.isFinite(b) ? f(b, v) : v; } o[j * w + i] = b; } return o; };
    if (!spec.hills) a = pass(Math.max, pass(Math.min, a, R), R);
    for (let n = 0; n < 2; n++) { const o = new Float32Array(w * h); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let s = 0, k = 0; for (let q = -2; q <= 2; q++) for (let p = -2; p <= 2; p++) { const v = a[(j + q) * w + i + p]; if (i + p >= 0 && i + p < w && j + q >= 0 && j + q < h && Number.isFinite(v)) { s += v; k++; } } o[j * w + i] = k ? s / k : NaN; } a = o; }
    const out = new Float32Array(nx * nz); for (let j = 0, c = 0; j < nz; j++) for (let i = 0; i < nx; i++, c++) { const fx = Math.max(0, Math.min(w - 1.001, (i - 1.5) / S)), fz = Math.max(0, Math.min(h - 1.001, (j - 1.5) / S)), u = fx % 1, v = fz % 1, p = fx | 0, q = fz | 0; let s = 0, k = 0; for (const [ii, jj, m] of [[p, q, (1 - u) * (1 - v)], [p + 1, q, u * (1 - v)], [p, q + 1, (1 - u) * v], [p + 1, q + 1, u * v]]) { const e = a[jj * w + ii]; if (Number.isFinite(e)) { s += e * m; k += m; } } out[c] = k ? s / k : src[c]; }
    return out;
  }

  // ---- which water can flood the city: the largest body, and anything standing within 2 m of it. Ponds higher up are only drawn.
  const body = new Int32Array(nx * nz).fill(-1), bodies = [];
  wet.forEach((w, s) => { if (!w || body[s] >= 0) return; const id = bodies.length, q = [s]; body[s] = id; for (let k = 0; k < q.length; k++) { const c = q[k], i = c % nx; for (const d of [i ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, c - nx, c + nx]) if (d >= 0 && d < wet.length && wet[d] && body[d] < 0) { body[d] = id; q.push(d); } } bodies.push(q); });
  // From space, narrow water is blurred with the roofs beside it, which only ever reads too high. So the low end of the readings is trusted there.
  const levelOf = (q) => median(q.filter((_, i) => i % Math.ceil(q.length / 400) === 0).map((c) => raw[c]), survey ? 0.5 : 0.1), big = bodies.reduce((m, q) => q.length > (m?.length || 0) ? q : m, null), large = !sea && big && big.length > nx * nz * 0.012;
  // A mountain river falls too far across the square for one level to describe a flood, so it is only drawn.
  const fall = large && spec.hills ? Math.round(median(big.map((c) => raw[c]), 0.95) - median(big.map((c) => raw[c]), 0.05)) : 0, steep = fall > 8, source = sea || (large && !steep);
  const zero = !source ? Math.floor(median([...ground0].filter((_, i) => i % 37 === 0)) - 5) : sea ? 0 : levelOf(big), lakes = [], grid = new Int32Array(nx * nz);
  const flows = bodies.map((q) => source && q.length >= 12 && (q === big || Math.abs(levelOf(q) - zero) <= 2)), low = Math.min(...[...ground0].filter((_, c) => !wet[c]));
  let floor = 0, land = 0;
  for (let c = 0; c < grid.length; c++) { grid[c] = wet[c] && flows[body[c]] ? WATER : Math.max(LANDMIN, Math.min(TOPLAND * 4, Math.round((ground0[c] - (source ? zero : low)) * 100))); if (grid[c] !== WATER) { land++; if (grid[c] <= LANDMIN) floor++; } }
  // Where much of the land seems to lie at or under the water, the ground was measured before it was built up. Flooding would be fiction.
  const unsure = !!source && !survey && floor > land * 0.35;
  // Land thinner than two cells turns to ragged crumbs at this scale, so it is left as water.
  if (source) for (let p = 0; p < 3; p++) { const cut = []; for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { if (grid[j * nx + i] === WATER) continue; let land = 0, of = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const u = i + a, v = j + b; if ((a || b) && u >= 0 && v >= 0 && u < nx && v < nz) { of++; if (grid[v * nx + u] !== WATER) land++; } } if (land / of < 0.4) cut.push(j * nx + i); } cut.forEach((c) => { grid[c] = WATER; }); }
  for (let c = 0; c < grid.length;) { if (wet[c] && grid[c] !== WATER) { const s = c; while (c < grid.length && wet[c] && grid[c] !== WATER && (c === s || c % nx)) c++; lakes.push(s, c - s); } else c++; }
  // The level of the nearest shore, for anything built over water.
  const shore = Int32Array.from(grid), from = []; grid.forEach((v, c) => { if (v !== WATER) from.push(c); });
  for (let k = 0; k < from.length; k++) { const c = from[k], i = c % nx; for (const d of [i ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, c - nx, c + nx]) if (d >= 0 && d < shore.length && shore[d] === WATER) { shore[d] = shore[c]; from.push(d); } }
  const cellAt = (x, z) => Math.max(0, Math.min(nz - 1, Math.round((z - z0) / CELL))) * nx + Math.max(0, Math.min(nx - 1, Math.round((x - x0) / CELL)));
  const inBox = (x, z) => Math.abs(x) <= half && Math.abs(z) <= half;

  // ---- buildings
  const buildings = [], seen = new Set(); let measured = 0, floors = 0;
  for (const e of els) {
    const t = e.tags || {}; if (!t.building || /^(no|roof|canopy|bridge)$/.test(t.building) || t.location === 'underground' || +t.layer < 0) continue;
    let polys;
    if (e.type === 'way') { const r = line(e.geometry || []); if (r.length < 4) continue; polys = [[r.slice(0, -1)]]; }
    else if (e.type === 'relation') { const g = (role) => stitch((e.members || []).filter((m) => m.type === 'way' && m.geometry && (m.role === role || (role === 'outer' && !m.role))).map((m) => line(m.geometry))), holes = g('inner'); polys = g('outer').map((o) => [o, ...holes.filter((h) => inside(...h[0], o))]); }
    else continue;
    polys = polys.map((p) => p.map((r) => r.filter((q, i) => !i || q[0] !== r[i - 1][0] || q[1] !== r[i - 1][1])).filter((r) => r.length > 2)).filter((p) => p.length).sort((a, b) => area(b[0]) - area(a[0]));
    if (!polys.length || area(polys[0][0]) < 20) continue; const c = centre(polys[0][0]); if (!inBox(...c)) continue; const key = c.join(); if (seen.has(key)) continue; seen.add(key);
    const tall = metresOf(t.height), lv = parseFloat(t['building:levels']), cell = cellAt(...c); let h = null, he = 2;
    if (tall > 1 && tall < 900) { h = tall; he = 0; measured++; } else if (lv > 0 && lv < 200) { h = lv * 3.3 + 1; he = 1; floors++; }
    const street = t['addr:street:en'] || t['addr:street'], y = /(?:^|\D)(1\d{3}|20\d\d)(?:\D|$)/.exec(t.start_date || '');
    buildings.push({ id: 'b' + (e.type === 'way' ? '' : 'r') + e.id, n: nameOf(t) || undefined, ...(t.name && t.name !== nameOf(t) && { l: t.name }), poly: polys.map((p) => p.map((r) => r.flat())), c, h: h && r1(h), ...(he && { he }), g: r1(shore[cell] / 100), ...(grid[cell] === WATER && { e: 1 }), y: y ? +y[1] : null, a: street ? [t['addr:housenumber'], street].filter(Boolean).join(' ') : null, use: useOf(t), fl: lv > 0 ? Math.round(lv) : null, un: 0, m2: Math.round(area(polys[0][0])) });
  }
  // Outlines a computer found in satellite pictures fill the gaps. Anything touching a mapped building is left out.
  const drawn = buildings.map((b) => { const r = []; for (let k = 0; k < b.poly[0][0].length; k += 2) r.push([b.poly[0][0][k], b.poly[0][0][k + 1]]); return { r, c: b.c, far: Math.max(...r.map((q) => Math.hypot(q[0] - b.c[0], q[1] - b.c[1]))) }; }), ids = new Set();
  for (const o of outlines) {
    const r = o.map(([lon, lat]) => [r1(X(lon)), r1(Z(lat))]).filter((q, i, l) => !i || q[0] !== l[i - 1][0] || q[1] !== l[i - 1][1]); if (r.length > 1 && r[0][0] === r.at(-1)[0] && r[0][1] === r.at(-1)[1]) r.pop(); if (r.length < 3 || area(r) < 20) continue;
    const c = centre(r), id = `m${Math.round(o[0][1] * 1e5)}-${Math.round(o[0][0] * 1e5)}`; if (!inBox(...c) || ids.has(id)) continue; const far = Math.max(...r.map((q) => Math.hypot(q[0] - c[0], q[1] - c[1]))), spots = [c, ...r.map((q) => [c[0] + (q[0] - c[0]) * 0.8, c[1] + (q[1] - c[1]) * 0.8])];
    if (drawn.some((d) => Math.hypot(d.c[0] - c[0], d.c[1] - c[1]) < d.far + far && (inside(...d.c, r) || spots.some((s) => inside(...s, d.r)) || d.r.some((q) => inside(d.c[0] + (q[0] - d.c[0]) * 0.8, d.c[1] + (q[1] - d.c[1]) * 0.8, r))))) continue;
    ids.add(id); const cell = cellAt(...c); buildings.push({ id, poly: [[r.flat()]], c, h: null, he: 2, ai: 1, g: r1(shore[cell] / 100), ...(grid[cell] === WATER && { e: 1 }), y: null, a: null, use: null, fl: null, un: 0, m2: Math.round(area(r)) });
  }
  // No height on the map: take the middle height of measured neighbours, and mark it as an estimate.
  const known = buildings.filter((b) => b.h), usual = known.length > 20 ? median(known.map((b) => b.h)) : 10;
  for (const b of buildings) if (!b.h) { const near = known.filter((k) => Math.hypot(k.c[0] - b.c[0], k.c[1] - b.c[1]) < 120); b.h = r1(Math.min(b.m2 < 45 ? 4 : b.m2 < 120 ? 14 : 60, near.length > 3 ? median(near.map((k) => k.h)) : b.ai && known.length <= 20 && b.m2 < 400 ? 7.6 : usual)); }

  // ---- street graph: every way is cut where another meets it
  const ways = els.filter((e) => e.type === 'way' && ROAD.test(e.tags?.highway) && e.geometry && e.tags.area !== 'yes'), used = new Map(), names = new Map();
  for (const w of ways) { const n = nameOf(w.tags); w.nodes.forEach((id, i) => { used.set(id, (used.get(id) || 0) + (i && i < w.nodes.length - 1 ? 1 : 2)); if (n) (names.get(id) || names.set(id, new Set()).get(id)).add(n); }); }
  const at = new Map(), nodes = [], segs = [], node = (id, p) => { if (!at.has(id)) { at.set(id, nodes.length); nodes.push(p); } return at.get(id); };
  for (const w of ways) {
    const t = w.tags, main = t.highway.replace('_link', ''), k = spec.hills && main === 'trunk' ? 'primary' : main /* in a valley the through road is the high street */, n = nameOf(t), one = t.oneway === 'yes' ? 1 : t.oneway === '-1' ? -1 : k === 'motorway' || t.junction === 'roundabout' ? 1 : 0; let run = [], part = 0;
    const cross = (id) => [...(names.get(id) || [])].find((q) => q !== n) || null, flush = () => {
      if (run.length > 1) { const pts = run.map((q) => q[1]); let l = 0; pts.forEach((p, i) => { if (i) l += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]); });
        if (l >= 1) segs.push({ id: `s${w.id}-${part++}`, n, ...(t.name && t.name !== n && { l_: t.name }), k, a: node(run[0][0], pts[0]), b: node(run.at(-1)[0], pts.at(-1)), p: pts.flat(), l: r1(l), w: r1(+t.lanes ? Math.max(6, Math.min(18, +t.lanes * 3.3)) : WIDTH[k]), v: Math.round((speedOf(t.maxspeed) || 0) * 0.8 || SPEED[k]), o: one, lv: t.tunnel && t.tunnel !== 'no' ? -1 : t.bridge && t.bridge !== 'no' ? 1 : 0, f: cross(run[0][0]), t: cross(run.at(-1)[0]) }); }
      run = [];
    };
    w.nodes.forEach((id, i) => { const g = w.geometry[i], p = g && [r1(X(g.lon)), r1(Z(g.lat))]; if (!p || !inBox(...p)) return flush(); run.push([id, p]); if (run.length > 1 && used.get(id) > 1) { const last = run.at(-1); flush(); run = [last]; } }); flush();
  }

  // ---- point assets
  const mid = (e) => e.type === 'node' ? [e.lon, e.lat] : e.bounds ? [(e.bounds.minlon + e.bounds.maxlon) / 2, (e.bounds.minlat + e.bounds.maxlat) / 2] : null;
  const pick = (k, v, plain, skip = () => false) => { const out = []; for (const e of els) { const t = e.tags || {}, q = t[k] === v && !skip(t) && mid(e); if (!q) continue; const x = r1(X(q[0])), z = r1(Z(q[1])); if (!inBox(x, z) || out.some((o) => Math.hypot(o.x - x, o.z - z) < 4)) continue; out.push({ id: e.type[0] + e.id, n: nameOf(t) || plain(t), ...(t.name && t.name !== nameOf(t) && { l: t.name }), x, z, g: r2(shore[cellAt(x, z)] / 100) }); } return out; };
  const assets = {
    hydrant: pick('emergency', 'fire_hydrant', (t) => 'Hydrant' + (t.ref ? ' ' + t.ref : '')), basin: [],
    subway: pick('railway', 'subway_entrance', (t) => 'Metro entrance' + (t.ref ? ' ' + t.ref : '')),
    substation: pick('power', 'substation', () => 'Substation', (t) => t.substation === 'traction' || t.usage === 'traction'),
    fire: pick('amenity', 'fire_station', () => 'Fire station'), hospital: pick('amenity', 'hospital', () => 'Hospital'), police: pick('amenity', 'police', () => 'Police station'), school: pick('amenity', 'school', () => 'School'),
  };
  const parks = els.filter((e) => e.type === 'way' && /^(park|garden)$/.test(e.tags?.leisure || '') && e.geometry?.length > 3).map((e) => ({ n: nameOf(e.tags), p: line(e.geometry).flat() }));
  const scale = Math.ceil(grid.reduce((a, v) => Math.max(a, v), 0) / TOPLAND) || 1; // mountains do not fit in 16 bits as centimetres
  const city = { id: spec.id, place: spec.area ? `${spec.area}, ${spec.name}` : spec.name, built: new Date().toISOString().slice(0, 10), origin: { lat: B.lat, lon: B.lon, mx: B.mx, my: B.my }, grid: { nx, nz, cell: CELL, x0, z0, ...(scale > 1 && { scale }) },
    ground: survey ? 'survey' : 'satellite', water: source ? { sea, zero: r1(zero), ...(unsure && { unsure }) } : null, ...(steep && { fall }), ...(ids.size && { outlines: ids.size }), heights: { measured, floors, estimated: buildings.length - measured - floors }, lakes, buildings, nodes, segs, assets, parks };
  return { city, terrain: Int16Array.from(grid, (v) => v === WATER ? v : Math.round(v / scale)) };
}

/** The stored ground as centimetres. Tall places are stored in coarser steps. */
export const heightsOf = (city, buf) => { const a = new Int16Array(buf), k = city.grid.scale; return k ? Int32Array.from(a, (v) => v === WATER ? v : v * k) : a; };

/** Survey-grade ground is recognised by the name of the file it came from. */
export const isSurvey = (sources) => sources.length > 0 && sources.every((s) => /uk_lidar|ned|3dep|lidar|dtm/i.test(s) && !/srtm|eudem|gmted/i.test(s));
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
export async function askMap(q, headers = {}, patience = 45000) {
  // The free servers refuse work when busy and are often free again seconds later, so quick refusals earn two more rounds.
  const t0 = Date.now(); let last; for (const rest of [0, 4000, 8000]) { if (rest && Date.now() - t0 > 30000) break; await new Promise((r) => setTimeout(r, rest)); for (const u of SERVERS) try { const r = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers }, body: 'data=' + encodeURIComponent(q), signal: AbortSignal.timeout(patience) }); if (!r.ok) throw new Error('HTTP ' + r.status); const j = await r.json(); if (j.remark && /error|timed out/i.test(j.remark)) throw new Error(j.remark); return j; } catch (e) { last = e; } }
  throw Object.assign(new Error('The map service is busy'), { busy: true, cause: last });
}
/** Downloads and builds any place on earth. `step` hears how far it has got. */
export async function buildPlace(spec, { step = () => {}, osm, headers, outlines, tile = async (t) => { const r = await fetch(tileUrl(t)); if (!r.ok) throw new Error('HTTP ' + r.status); return { bytes: new Uint8Array(await r.arrayBuffer()), sources: r.headers.get('x-amz-meta-x-imagery-sources') }; } } = {}) {
  const b = boxOf(spec.at, spec.size), list = tilesOf(b); step('map');
  const [map, tiles] = await Promise.all([osm || askMap(query(b, spec.river), headers), Promise.all(list.map(tile))]); step('ground');
  const dem = new Map(await Promise.all(tiles.map(async (t, i) => [list[i].join(), await png(t.bytes)]))), src = tiles.flatMap((t) => (t.sources || '').split(',').map((s) => s.trim()).filter(Boolean)); step('city');
  return assemble(spec, map, dem, isSurvey(src), outlines);
}
