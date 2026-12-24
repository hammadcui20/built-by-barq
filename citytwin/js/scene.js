import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/OrbitControls.js';
import { ICON } from './icons.js';

const swatch = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
/** A CSS colour token as a three.js colour, so the stylesheet stays the only place colours live. */
export function token(name) {
  swatch.canvas.width = swatch.canvas.height = 1; swatch.fillStyle = css(name); swatch.fillRect(0, 0, 1, 1);
  const [r, g, b] = swatch.getImageData(0, 0, 1, 1).data; return new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
}
/** A colour packed for a texture, worked out once per colour. */
const pack = (c) => c.px ??= (() => { const o = c.clone().convertLinearToSRGB(), b = (v) => Math.max(0, Math.min(255, Math.round(v * 255))); return (255 << 24 | b(o.b) << 16 | b(o.g) << 8 | b(o.r)) >>> 0; })();
const hash = (n) => { let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); return ((x ^ x >>> 16) >>> 0) / 4294967296; };
const BIG = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']), PATHS = new Set(['footway', 'path', 'steps', 'track', 'cycleway']);

export function createScene(canvas, m, { onPick, onHover, onMove, home }) {
  const { city, terrain, nx, nz, cell, x0, z0 } = m, B = city.buildings, full = !!city.full, lite = matchMedia('(max-width: 60rem), (pointer: coarse)').matches, X1 = x0 + (nx - 1) * cell, Z1 = z0 + (nz - 1) * cell;
  const C = Object.fromEntries(['paper', 'accent'].map((k) => [k, token('--color-' + k)]).concat(['city-land', 'city-park', 'city-sea', 'city-street', 'city-road', 'city-path', 'city-plinth', 'city-build', 'city-build-hi', 'city-flood', 'wet-1', 'wet-2', 'wet-3', 'cut', 'nowater', 'nopower', 'unknown', 'main', 'asset', 'ramp-1', 'ramp-2', 'ramp-3', 'ramp-4', 'ramp-5', 'tree-1', 'tree-2', 'sky-day', 'sky-low', 'line', 'rail', 'quarter', 'plan'].map((k) => [k, token('--' + k)])));
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, lite ? 1.75 : 2)); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;
  const scene = new THREE.Scene(), sky = C.paper.clone(); scene.background = sky; scene.fog = new THREE.Fog(sky, 2600, 5200);
  const camera = new THREE.PerspectiveCamera(38, 1, 5, 9000), controls = new OrbitControls(camera, canvas);

  /** Height of the drawn ground, exactly on its triangles, so nothing laid on it sinks in. */
  const height = (x, z) => {
    const fx = Math.max(0, Math.min(nx - 1.001, (x - x0) / cell)), fz = Math.max(0, Math.min(nz - 1.001, (z - z0) / cell)), i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * nx + i, a = terrain[k], b = terrain[k + 1], c = terrain[k + nx], d = terrain[k + nx + 1];
    return (u + v <= 1 ? a + u * (b - a) + v * (c - a) : d + (1 - u) * (c - d) + (1 - v) * (b - d)) / 100;
  };
  const mid = height(0, 0), deep0 = Math.max(Z1 - z0, (X1 - x0) * 0.8), HOME = home ? { p: home.p.map((v, i) => full && i === 1 ? v + mid : v), t: home.t.map((v, i) => full && i === 1 ? v + mid : v) } : full ? { p: [(x0 + X1) / 2 - deep0 * 0.4, mid + deep0 * 0.6, (z0 + Z1) / 2 + deep0 * 0.86], t: [(x0 + X1) / 2, mid, (z0 + Z1) / 2 + deep0 * 0.04] } : { p: [-1080, 860 + mid, 1420], t: [0, 30 + mid, 40] };
  camera.position.set(...HOME.p); controls.target.set(...HOME.t);
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.12, maxPolarAngle: 1.5, minDistance: 30, maxDistance: full ? 26000 : 3600, zoomToCursor: true, screenSpacePanning: false, autoRotateSpeed: 0.55 });
  controls.listenToKeyEvents(canvas); controls.keyPanSpeed = 24;

  // ---- light: a fixed studio light, or the real sun
  const hemi = new THREE.HemisphereLight(new THREE.Color(0.8, 0.88, 1), new THREE.Color(0.16, 0.18, 0.2), 1.5), sun = new THREE.DirectionalLight(new THREE.Color(1, 0.97, 0.92), 2.6), STUDIO = new THREE.Vector3(-1100, 1150, 700).normalize(), aim = STUDIO.clone();
  sun.castShadow = true; sun.shadow.mapSize.setScalar(lite ? 2048 : 4096); sun.shadow.bias = -0.0006; scene.add(hemi, sun, sun.target);
  const U = { night: { value: 0 }, level: { value: 0 }, detail: { value: 1 } }; let lit = null, shade = { x: 1e9, z: 1e9, r: 0 };
  function setSun(s) {
    lit = s;
    if (!s) { aim.copy(STUDIO); sun.intensity = 2.6; sun.color.setRGB(1, 0.97, 0.92); hemi.intensity = 1.5; hemi.color.setRGB(0.8, 0.88, 1); sky.copy(C.paper); U.night.value = 0; }
    else {
      const a = Math.max(1.5, s.alt) * Math.PI / 180, z = s.az * Math.PI / 180, up = Math.max(0, Math.min(1, (s.alt + 1) / 12)), dusk = Math.max(0, 1 - Math.abs(s.alt - 1) / 11), day = Math.max(0, Math.min(1, (s.alt + 6) / 14));
      aim.set(Math.sin(z) * Math.cos(a), Math.sin(a), -Math.cos(z) * Math.cos(a)); sun.intensity = 3.2 * up; sun.color.setRGB(1, 0.97 - 0.33 * dusk, 0.92 - 0.6 * dusk); hemi.intensity = 0.34 + 1.35 * day; hemi.color.setRGB(0.62 + 0.2 * day, 0.72 + 0.17 * day, 1);
      sky.copy(C.paper).lerp(C['sky-day'], day * 0.85).lerp(C['sky-low'], dusk * 0.55); U.night.value = 1 - Math.max(0, Math.min(1, (s.alt + 5) / 8));
    }
    shade.r = 0; draw();
  }
  /** Shadows cover what the camera is looking at, so they are redrawn only when the view has moved on. */
  function shadows() {
    const t = eye ? camera.position : controls.target, d = eye ? 260 : camera.position.distanceTo(controls.target), r = Math.max(260, Math.min(full ? 3200 : 1250, d * 0.85)); if (Math.hypot(t.x - shade.x, t.z - shade.z) < shade.r * 0.3 && r < shade.r * 1.25 && r > shade.r * 0.6) return;
    shade = { x: t.x, z: t.z, r }; const y = height(t.x, t.z), k = r * 2 + 2600; sun.target.position.set(t.x, y, t.z); sun.position.copy(aim).multiplyScalar(k).add(sun.target.position); Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 10, far: k * 2 }); sun.shadow.camera.updateProjectionMatrix(); sun.shadow.normalBias = Math.max(0.15, r / 1100); renderer.shadowMap.needsUpdate = true;
  }

  // ---- ground: tiles that can be skipped when out of view, painted from the land-use map
  const ground = new THREE.Group(), water = new THREE.Group(); scene.add(ground, water);
  const paper = document.createElement('canvas'), INK = Object.fromEntries(['land', 'park', 'wood', 'grass', 'scrub', 'pitch', 'cemetery', 'learn', 'health', 'trade', 'work', 'homes', 'farm', 'bare', 'paved', 'water'].map((k) => [k, css('--city-' + k)]));
  const wide = X1 - x0, deep = Z1 - z0, SIDE = Math.min(renderer.capabilities.maxTextureSize, full ? lite ? 2048 : 4096 : 2048); paper.width = Math.round(SIDE * Math.min(1, wide / deep)); paper.height = Math.round(SIDE * Math.min(1, deep / wide)); const skin = new THREE.CanvasTexture(paper); skin.colorSpace = THREE.SRGBColorSpace; skin.anisotropy = 8; skin.flipY = false;
  let woods = true;
  function paintGround() {
    const g = paper.getContext('2d'), k = paper.width / wide; g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = INK.land; g.fillRect(0, 0, paper.width, paper.height); g.setTransform(k, 0, 0, k, -x0 * k, -z0 * k);
    const trace = (r, s) => { for (let i = 0; i < r.length; i += 2) g[i ? 'lineTo' : 'moveTo'](r[i] * s, r[i + 1] * s); g.closePath(); }, areas = city.areas || city.parks.map((p) => ['park', '', p.p]), s = city.areas ? 0.1 : 1;
    const lay = (ok) => { for (const [kind, , ...rings] of areas) { if (!ok(kind)) continue; g.beginPath(); for (const r of rings) trace(r, s); g.fillStyle = INK[kind] || INK.land; g.fill('evenodd'); } }; lay((q) => q !== 'water');
    const T = city.trees; if (T && woods) { const im = new ImageData(T.nx, T.nz), px = new Uint32Array(im.data.buffer), a = pack(C['tree-1']) & 0xffffff; for (let i = 0; i < px.length; i++) if (T.h[i]) px[i] = (Math.min(215, 90 + T.h[i] * 9) << 24 | a) >>> 0; const c = document.createElement('canvas'); c.width = T.nx; c.height = T.nz; c.getContext('2d').putImageData(im, 0, 0); g.imageSmoothingEnabled = true; g.drawImage(c, T.x0, T.z0, T.nx * T.cell, T.nz * T.cell); }
    lay((q) => q === 'water'); const L = city.lakes || []; if (!city.areas && L.length) { g.fillStyle = INK.water; for (let i = 0; i < L.length; i += 2) g.fillRect(x0 + (L[i] % nx - 0.5) * cell, z0 + (Math.floor(L[i] / nx) - 0.5) * cell, L[i + 1] * cell, cell); }
    skin.needsUpdate = true;
  }
  paintGround();
  const gMat = new THREE.MeshLambertMaterial({ map: skin }), wMat = new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.84, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }); wMat.color.copy(C['city-flood']);
  const seaTone = { value: C['city-sea'].clone().lerp(C['city-flood'], 0.35) };
  wMat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uLevel: U.level, uSea: seaTone });
    s.vertexShader = 'attribute vec2 flow; uniform float uLevel; varying float vNeed;\n' + s.vertexShader.replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0., 1., 0.);').replace('#include <begin_vertex>', 'vNeed = flow.y; vec3 transformed = vec3(position.x, flow.x + uLevel, position.z);');
    s.fragmentShader = 'uniform float uLevel; uniform vec3 uSea; varying float vNeed;\n' + s.fragmentShader.replace('#include <color_fragment>', 'if (vNeed >= uLevel && vNeed > -2.5) discard; if (vNeed <= -2.5) diffuseColor.rgb = uSea;');
  };
  {
    const T = full ? 50 : 80, step = lite && full ? 2 : 1, quads = new Map(), floor = Math.min(-40, terrain.reduce((a, v) => Math.min(a, v), 1e9) / 100 - (full ? 260 : 40));
    const top = (c) => full && terrain[c] <= -300 ? -0.5 : terrain[c] / 100; // a whole city paints its sea from the mapped shore, so the bed is drawn just below the surface
    const at = (i, j) => top(Math.max(0, Math.min(nz - 1, j)) * nx + Math.max(0, Math.min(nx - 1, i)));
    for (let J = 0; J < nz - 1; J += T) for (let I = 0; I < nx - 1; I += T) {
      const is = [], js = []; for (let i = I; i < Math.min(I + T, nx - 1); i += step) is.push(i); is.push(Math.min(I + T, nx - 1)); for (let j = J; j < Math.min(J + T, nz - 1); j += step) js.push(j); js.push(Math.min(J + T, nz - 1));
      const w = is.length, h = js.length, pos = new Float32Array(w * h * 3), nor = new Int8Array(w * h * 4), uv = new Float32Array(w * h * 2), flow = new Float32Array(w * h * 2); let k = 0, damp = false;
      for (const j of js) for (const i of is) { const c = j * nx + i, x = x0 + i * cell, z = z0 + j * cell, a = at(i - 1, j) - at(i + 1, j), b = at(i, j - 1) - at(i, j + 1), l = Math.hypot(a, 2 * cell, b); pos.set([x, top(c), z], k * 3); nor.set([a / l * 127, 2 * cell / l * 127, b / l * 127], k * 4); uv.set([(x - x0) / wide, (z - z0) / deep], k * 2); const need = Math.min(99, m.spill[c] / 100); if (need < 12) damp = true; flow.set([m.drain[c] / 100, need], k * 2); k++; }
      const key = w + 'x' + h; if (!quads.has(key)) { const ix = new Uint16Array((w - 1) * (h - 1) * 6); let q = 0; for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) { const a = j * w + i; ix.set([a, a + w, a + 1, a + 1, a + w, a + w + 1], q); q += 6; } quads.set(key, new THREE.BufferAttribute(ix, 1)); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('flow', new THREE.BufferAttribute(flow, 2)); g.setIndex(quads.get(key));
      const tile = new THREE.Mesh(g, gMat); tile.receiveShadow = true; ground.add(tile); if (damp) { const s = new THREE.Mesh(g, wMat); s.renderOrder = 2; s.receiveShadow = true; water.add(s); }
    }
    // The cut sides, so the model reads as a block lifted out of the ground.
    const side = [], edge = (a, b) => { const p = (c) => [x0 + c % nx * cell, top(c), z0 + Math.floor(c / nx) * cell], A = p(a), D = p(b); side.push(...A, A[0], floor, A[2], ...D, ...D, A[0], floor, A[2], D[0], floor, D[2]); };
    for (let i = 0; i < nx - 1; i++) { edge(i + 1, i); edge((nz - 1) * nx + i, (nz - 1) * nx + i + 1); } for (let j = 0; j < nz - 1; j++) { edge(j * nx, (j + 1) * nx); edge((j + 1) * nx + nx - 1, j * nx + nx - 1); }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(side, 3)); sg.computeVertexNormals(); scene.add(new THREE.Mesh(sg, new THREE.MeshLambertMaterial({ color: C['city-plinth'], side: THREE.DoubleSide })));
  }
  function setWater(level) { U.level.value = level; water.visible = level > 0 || (!full && m.sea.length > 0); draw(); }

  // ---- paint: one texel per building and per street, so recolouring a whole city is one small upload
  const sheet = (n) => { const w = 1024, h = Math.max(1, Math.ceil(n / w)), px = new Uint32Array(w * h).fill(0xffffffff), t = new THREE.DataTexture(new Uint8Array(px.buffer), w, h); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return { px, t }; };
  const bInk = sheet(B.length), sInk = sheet(city.segs.length), mInk = sheet(city.segs.length);
  const inked = (ink, extra = {}) => (s) => { s.uniforms.uInk = { value: ink.t }; s.uniforms.uNight = U.night; s.uniforms.uDetail = U.detail; s.vertexShader = `attribute float bid; uniform sampler2D uInk; varying vec3 vInk;${extra.vh || ''}\n` + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n int id = int(bid + .5); vInk = texelFetch(uInk, ivec2(id % 1024, id / 1024), 0).rgb;${extra.v || ''}`); s.fragmentShader = `uniform float uNight; uniform float uDetail; varying vec3 vInk;${extra.fh || ''}\n` + s.fragmentShader.replace('#include <color_fragment>', `diffuseColor.rgb = vInk;${extra.f || ''}`).replace('#include <emissivemap_fragment>', extra.e || ''); };
  // Storeys and windows are drawn by rule, one row per 3.2 m. They show scale, they are not surveyed.
  const bMat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, flatShading: true }); bMat.onBeforeCompile = inked(bInk, {
    vh: ' attribute float foot; varying vec3 vAt; varying float vFoot; varying float vId;', v: ' vAt = vec3(position.x, position.y - foot, position.z) * .1; vFoot = foot; vId = bid;', fh: ' varying vec3 vAt; varying float vFoot; varying float vId; float spot(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }',
    f: ` float glow = 0.; { vec3 w = normalize(cross(dFdx(vAt), dFdy(vAt))); if (abs(w.y) < .5 && uDetail > .5) { float turn = floor(atan(-w.z, w.x) * 64. + .5) / 64.; vec2 q = vec2(dot(vAt.xz, vec2(cos(turn), sin(turn))) / 3.1, vAt.y / 3.2), a = fwidth(q); float near = 1. - smoothstep(.18, .5, max(a.x, a.y)); vec2 c = fract(q), f = smoothstep(vec2(.2, .28) - a, vec2(.2, .28) + a, c) * (1. - smoothstep(vec2(.8, .82) - a, vec2(.8, .82) + a, c)); float pane = f.x * f.y * near; if (vAt.y < .4) pane = 0.; float on = step(.58, spot(vec3(floor(q), mod(vId, 977.)))); diffuseColor.rgb *= 1. - pane * .3; glow = mix(.3, pane * on, near); } }`,
    e: ' totalEmissiveRadiance += vec3(1., .74, .4) * glow * uNight * .95;' });
  const chunkOf = city.chunks ? null : 800, chunks = [];
  if (city.chunks) { let s = 0; for (const n of city.chunks.count) { if (n) chunks.push(Array.from({ length: n }, (_, i) => s + i)); s += n; } }
  else { const by = new Map(); B.forEach((b, i) => { const k = Math.floor(b.c[0] / chunkOf) + ',' + Math.floor(b.c[1] / chunkOf); (by.get(k) || by.set(k, []).get(k)).push(i); }); chunks.push(...by.values()); }
  const built = new THREE.Group(); scene.add(built);
  const foot = (b) => { let lo = 1e9; for (const q of b.poly) for (let i = 0; i < q[0].length; i += 2) lo = Math.min(lo, height(q[0][i], q[0][i + 1])); return lo; };
  function raise(list) {
    const pos = [], ids = [], feet = [], ix = []; let cx = 0, cz = 0, base = 1e9; for (const i of list) { const c = B[i].c; cx += c[0]; cz += c[1]; base = Math.min(base, B[i].g); } cx = Math.round(cx / list.length); cz = Math.round(cz / list.length); base = Math.round(base);
    for (const i of list) {
      const b = B[i], sh = city.shapes?.get(i); if (sh?.part === 2) continue; const lift = sh?.lift || 0, g = b.g, lo = lift ? g + lift : Math.min(foot(b), g) - 1, hi = g + b.h, f = Math.round((g - base) * 10), put = (x, y, z) => { pos.push(Math.round((x - cx) * 10), Math.round((y - base) * 10), Math.round((z - cz) * 10)); ids.push(i); feet.push(f); return ids.length - 1; };
      for (const poly of b.poly) {
        const rings = poly.map((r, k) => { let a = 0; for (let p = 0, q = r.length - 2; p < r.length; q = p, p += 2) a += r[q] * r[p + 1] - r[p] * r[q + 1]; if (a < 0 === (k === 0)) { const o = []; for (let p = r.length - 2; p >= 0; p -= 2) o.push(r[p], r[p + 1]); return o; } return r; });
        let top = () => hi; if (sh?.roof === 2 && sh.rise) { const a = sh.turn * Math.PI / 180, ux = Math.sin(a), uz = -Math.cos(a), r = rings[0]; let p0 = 1e9, p1 = -1e9; for (let p = 0; p < r.length; p += 2) { const v = r[p] * ux + r[p + 1] * uz; p0 = Math.min(p0, v); p1 = Math.max(p1, v); } top = (x, z) => hi - sh.rise * (x * ux + z * uz - p0) / (p1 - p0 || 1); } else if (sh?.roof === 1 && sh.rise) top = () => hi - sh.rise;
        const roof = [], start = ids.length; for (const r of rings) { const n = r.length / 2, s = ids.length; for (let p = 0; p < r.length; p += 2) { put(r[p], lo, r[p + 1]); roof.push(put(r[p], top(r[p], r[p + 1]), r[p + 1])); } for (let p = 0; p < n; p++) { const a = s + p * 2, d = s + (p + 1) % n * 2; ix.push(a, a + 1, d, d, a + 1, d + 1); } }
        if (sh?.roof === 1 && sh.rise) { const r = rings[0], n = r.length / 2; let ax = 0, az = 0; for (let p = 0; p < r.length; p += 2) { ax += r[p] / n; az += r[p + 1] / n; } const tip = put(ax, hi, az); for (let p = 0; p < n; p++) ix.push(start + p * 2 + 1, tip, start + (p + 1) % n * 2 + 1); }
        else if (rings.length === 1 && rings[0].length === 6) ix.push(roof[0], roof[2], roof[1]);
        else { const V = (r) => { const o = []; for (let p = 0; p < r.length; p += 2) o.push(new THREE.Vector2(r[p], r[p + 1])); return o; }; for (const t of THREE.ShapeUtils.triangulateShape(V(rings[0]), rings.slice(1).map(V))) ix.push(roof[t[0]], roof[t[2]], roof[t[1]]); }
      }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Int16Array(pos), 3)); g.setAttribute('foot', new THREE.BufferAttribute(new Int16Array(feet), 1)); g.setAttribute('bid', new THREE.BufferAttribute(new Float32Array(ids), 1)); g.setIndex(new THREE.BufferAttribute(ids.length > 65535 ? new Uint32Array(ix) : new Uint16Array(ix), 1)); g.computeBoundingSphere();
    const o = new THREE.Mesh(g, bMat); o.position.set(cx, base, cz); o.scale.setScalar(0.1); o.castShadow = o.receiveShadow = true; o.updateMatrixWorld(); o.matrixAutoUpdate = false; built.add(o);
  }
  // The city goes up from the middle of the view outwards, a few blocks each frame, so the page never freezes.
  const order = chunks.map((l) => { const c = B[l[l.length >> 1]].c; return { l, d: Math.hypot(c[0] - HOME.t[0], c[1] - HOME.t[2]) }; }).sort((a, b) => a.d - b.d); let raised = 0, done; const ready = new Promise((r) => { done = r; });
  function grow(budget) { const t = performance.now(); while (raised < order.length && performance.now() - t < budget) { raise(order[raised].l); order[raised++].l = null; } if (raised < order.length) { shade.r = 0; draw(); } else if (done) { shade.r = 0; done(); done = null; } return raised / order.length; }
  const tones = Array.from({ length: 33 }, (_, i) => C['city-build'].clone().lerp(C['city-build-hi'], i / 32)), plain = (i) => tones[Math.min(32, Math.round(B[i].h / (full ? 70 : 260) * 32))];

  // ---- streets and mains: ribbons laid on the ground
  const roads = { big: new THREE.Group(), small: new THREE.Group(), path: new THREE.Group() }, pipes = new THREE.Group(); pipes.visible = false; scene.add(...Object.values(roads), pipes);
  // A bridge runs from bank to bank: its deck joins the ground at the two ends in a line, instead of dipping to the water.
  const deck = new Map(); if (full) {
    const by = new Map(), fixed = new Set(); city.segs.forEach((s, i) => { if (s.lv > 0) for (const [n, o] of [[s.a, s.b], [s.b, s.a]]) (by.get(n) || by.set(n, []).get(n)).push([o, 1 / Math.max(1, s.l), i]); });
    for (const [n, l] of by) { const s = city.segs[l[0][2]], e = s.a === n ? 0 : s.p.length - 2; deck.set(n, height(s.p[e], s.p[e + 1])); if (m.adj[n].some(([, j]) => city.segs[j].lv <= 0)) fixed.add(n); }
    const free = [...by.keys()].filter((n) => !fixed.has(n)); for (let k = 0; k < 300; k++) { let far = 0; for (const n of k % 2 ? free : free.reverse()) { let y = 0, w = 0; for (const [o, g] of by.get(n)) { y += deck.get(o) * g; w += g; } y /= w; far = Math.max(far, Math.abs(y - deck.get(n))); deck.set(n, y); } if (far < 0.02) break; }
  }
  const REACH = full ? 14 : 8, ramp = (s, d, y) => { if (s.lv <= 0) return 0; if (!full) return 4; const t = d / s.l; return Math.max(6 * Math.min(1, Math.min(d, s.l - d) / 45 + 0.15), deck.get(s.a) * (1 - t) + deck.get(s.b) * t - y); };
  function spread(p, w, lift, up = () => 0, least = -1e9) {
    const pts = []; let run = 0; for (let k = 2; k < p.length; k += 2) { const ax = p[k - 2], az = p[k - 1], dx = p[k] - ax, dz = p[k + 1] - az, l = Math.hypot(dx, dz), n = Math.max(1, Math.ceil(l / REACH)); for (let q = k === 2 ? 0 : 1; q <= n; q++) pts.push([ax + dx * q / n, az + dz * q / n, run + l * q / n]); run += l; }
    return pts.map((p, i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1, ox = -dz / l * w / 2, oz = dx / l * w / 2, y = Math.max(height(p[0] + ox, p[1] + oz), height(p[0], p[1]), height(p[0] - ox, p[1] - oz), least), h = y + lift + up(p[2], y); return [p[0] + ox, h, p[1] + oz, p[0] - ox, h, p[1] - oz]; });
  }
  function ribbons(group, mat, wide, lift, ok) {
    const T = full ? 2000 : 1e6, by = new Map(); city.segs.forEach((s, i) => { if (!ok(s)) return; const k = Math.floor(s.p[0] / T) + ',' + Math.floor(s.p[1] / T); (by.get(k) || by.set(k, []).get(k)).push(i); });
    for (const list of by.values()) {
      const pos = [], ids = [], ix = []; for (const i of list) { const s = city.segs[i], L = spread(s.p, wide(s), lift, (d, y) => ramp(s, d, y), full ? -1e9 : s.lv > 0 ? 6 : 0.4), v = ids.length; for (const q of L) { pos.push(...q); ids.push(i, i); } for (let k = 0; k < L.length - 1; k++) { const a = v + k * 2; ix.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } }
      const g = new THREE.BufferGeometry(), nor = new Int8Array(ids.length * 4); for (let k = 1; k < nor.length; k += 4) nor[k] = 127; g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true)); g.setAttribute('bid', new THREE.Float32BufferAttribute(ids, 1)); g.setIndex(ids.length > 65535 ? new THREE.Uint32BufferAttribute(ix, 1) : new THREE.Uint16BufferAttribute(ix, 1));
      const o = new THREE.Mesh(g, mat); o.receiveShadow = true; group.add(o);
    }
  }
  const sMat = (k, e) => { const q = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -k, polygonOffsetUnits: -k * 2 }); q.onBeforeCompile = inked(sInk, { e: ` totalEmissiveRadiance += vec3(1., .68, .34) * uNight * ${e} * mix(1., 4., smoothstep(1200., 9000., length(vViewPosition)));` }); return q; };
  ribbons(roads.big, sMat(3, '.085'), (s) => s.w, 0.5, (s) => s.lv >= 0 && BIG.has(s.k)); ribbons(roads.small, sMat(2, '.022'), (s) => s.w, 0.42, (s) => s.lv >= 0 && !BIG.has(s.k) && !PATHS.has(s.k)); ribbons(roads.path, sMat(2, '.004'), (s) => s.w, 0.35, (s) => s.lv >= 0 && PATHS.has(s.k));
  const mMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10 }); mMat.onBeforeCompile = inked(mInk, {}); let laid = false;
  const layPipes = () => { if (!laid) { laid = true; ribbons(pipes, mMat, () => 3, 1.1, m.isMain); } };
  const tone = (s) => BIG.has(s.k) ? C['city-road'] : PATHS.has(s.k) ? C['city-path'] : C['city-street'];

  // ---- lines over the city: what an event did to the streets, a route, a measurement
  const flat = (o) => new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: o }), oMesh = new THREE.Mesh(new THREE.BufferGeometry(), flat(0.85)); oMesh.renderOrder = 8; oMesh.frustumCulled = false; oMesh.visible = false; scene.add(oMesh);
  const band = (list) => { const pos = [], col = [], ix = []; for (const { L, c } of list) { const v = col.length / 3; for (const q of L) { pos.push(...q); col.push(c.r, c.g, c.b, c.r, c.g, c.b); } for (let k = 0; k < L.length - 1; k++) { const a = v + k * 2; ix.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(ix); return g; };
  function overlay(list) { oMesh.visible = list.length > 0; oMesh.geometry.dispose(); if (list.length) oMesh.geometry = band(list.map(([i, c]) => ({ L: spread(city.segs[i].p, Math.max(city.segs[i].w, 6), 1.5, (d, y) => ramp(city.segs[i], d, y)), c }))); }
  const drawn = new Map(); // id -> { pts, colour, mesh, w }
  function line(id, pts, colour, thick = 1) { const old = drawn.get(id); if (old) { scene.remove(old.mesh); old.mesh.geometry.dispose(); drawn.delete(id); } if (pts?.length > 1) { const mesh = new THREE.Mesh(new THREE.BufferGeometry(), flat(0.95)); mesh.renderOrder = 9; mesh.frustumCulled = false; scene.add(mesh); drawn.set(id, { p: pts.flat(), colour, mesh, w: 0, thick }); } draw(); }
  const span = () => eye ? 60 : camera.position.distanceTo(controls.target);
  function lines() { const d = span(); for (const q of drawn.values()) { const w = Math.max(3, d * 0.0055) * q.thick; if (q.w && Math.abs(w / q.w - 1) < 0.2) continue; q.w = w; q.mesh.geometry.dispose(); q.mesh.geometry = band([{ L: spread(q.p, w, 2), c: q.colour }]); } }

  // ---- thin things: rails, streams, power lines, edges of the quarters
  const thin = {}; let rims = false;
  function laces(id, list, w, colour, lift) { const L = list.filter((p) => p.length > 3).map((p) => ({ L: spread(p.map((v) => v / 10), w, lift), c: colour })); if (!L.length) return; const g = band(L), nor = new Float32Array(g.attributes.position.count * 3); for (let i = 1; i < nor.length; i += 3) nor[i] = 1; g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); const o = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 })); o.visible = false; thin[id] = o; scene.add(o); }
  if (city.lines) {
    laces('rail', city.lines.rail, 4.5, C.rail, 0.7); laces('stream', city.lines.stream, 7, C['city-flood'], 0.45);
    const wire = [], P = 30; for (const l of city.lines.power) for (let k = 0; k < l.length; k += 2) { const x = l[k] / 10, z = l[k + 1] / 10, y = height(x, z); wire.push(x, y, z, x, y + P, z); for (const [a, b] of [[-5, 0], [5, 0]]) wire.push(x - a, y + P - 4, z, x + a, y + P - 4, z); if (k) { const X = l[k - 2] / 10, Z = l[k - 1] / 10, Y = height(X, Z), sag = Math.min(9, Math.hypot(x - X, z - Z) / 30); let last = [X, Y + P - 4, Z]; for (let q = 1; q <= 6; q++) { const t = q / 6, p = [X + (x - X) * t, Y + (y - Y) * t + P - 4 - sag * 4 * t * (1 - t), Z + (z - Z) * t]; wire.push(...last, ...p); last = p; } } }
    if (wire.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3)); thin.power = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: C.line })); thin.power.visible = false; scene.add(thin.power); }
    const rim = []; for (const q of city.quarters) if (q.rank !== 2) { const r = q.ring; for (let k = 0; k < r.length; k += 2) { const a = [r[k] / 10, r[k + 1] / 10], b = [r[(k + 2) % r.length] / 10, r[(k + 3) % r.length] / 10], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 40)); for (let t = 0; t < n; t++) for (const f of [t / n, (t + 1) / n]) { const x = a[0] + (b[0] - a[0]) * f, z = a[1] + (b[1] - a[1]) * f; rim.push(x, height(x, z) + 6, z); } } }
    if (rim.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(rim, 3)); thin.quarters = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: C.quarter, transparent: true, opacity: 0.55, depthTest: false })); thin.quarters.renderOrder = 5; thin.quarters.visible = false; scene.add(thin.quarters); }
  }

  // ---- trees: one per 10 m square where the canopy survey saw something 3 m or taller, drawn at its measured height near the camera
  const crown = (() => { const p = [0, 1, 0], n = 6, ring = (r, y, t) => Array.from({ length: n }, (_, i) => [Math.cos((i + t) / n * 6.283) * r, y, Math.sin((i + t) / n * 6.283) * r]), A = ring(0.27, 0.78, 0), D = ring(0.4, 0.46, 0.5), E = [0, 0.16, 0], v = [], tri = (a, b, c) => v.push(...a, ...b, ...c); for (let i = 0; i < n; i++) { const j = (i + 1) % n; tri(p, A[j], A[i]); tri(A[i], A[j], D[i]); tri(A[j], D[j], D[i]); tri(D[i], D[j], E); } const T = ring(0.035, 0.2, 0).filter((_, i) => i % 2 === 0), F = ring(0.05, -0.03, 0).filter((_, i) => i % 2 === 0); for (let i = 0; i < 3; i++) { const j = (i + 1) % 3; tri(T[i], T[j], F[i]); tri(T[j], F[j], F[i]); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.computeVertexNormals(); return g; })();
  const MOST = lite ? 9000 : 42000, woodsMesh = city.trees ? new THREE.InstancedMesh(crown, new THREE.MeshLambertMaterial({ flatShading: true }), MOST) : null; let stand0 = null;
  if (woodsMesh) { woodsMesh.count = 0; woodsMesh.castShadow = woodsMesh.receiveShadow = true; woodsMesh.frustumCulled = false; woodsMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 3), 3); scene.add(woodsMesh); }
  function plant() {
    if (!woodsMesh || !woods) return; const d = span(), t = eye ? camera.position : controls.target, far = full ? 5200 : 5000, R = d > far ? 0 : Math.min(lite ? 800 : 1500, Math.max(420, d * 0.75)); if (stand0 && Math.hypot(t.x - stand0.x, t.z - stand0.z) < stand0.R * 0.18 && Math.abs(R - stand0.R) < stand0.R * 0.25 + 1) return; if (stand0 && !R && !stand0.R) return;
    const T = city.trees, list = [], i0 = Math.max(0, Math.floor((t.x - R - T.x0) / T.cell)), i1 = Math.min(T.nx - 1, Math.floor((t.x + R - T.x0) / T.cell)), j0 = Math.max(0, Math.floor((t.z - R - T.z0) / T.cell)), j1 = Math.min(T.nz - 1, Math.floor((t.z + R - T.z0) / T.cell)); stand0 = { x: t.x, z: t.z, R };
    if (R) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * T.nx + i; if (T.h[k] && Math.hypot(T.x0 + (i + 0.5) * T.cell - t.x, T.z0 + (j + 0.5) * T.cell - t.z) < R) list.push(k); }
    const keep = Math.min(1, MOST / (list.length || 1)), grow = Math.min(1.6, 1 / Math.sqrt(keep)), a = woodsMesh.instanceMatrix.array, c = woodsMesh.instanceColor.array, p = C['tree-1'], q = C['tree-2']; let n = 0;
    for (const k of list) { const r = hash(k); if (r > keep || n >= MOST) continue; const x = T.x0 + (k % T.nx + 0.5 + (hash(k * 3 + 1) - 0.5) * 0.5) * T.cell, z = T.z0 + (Math.floor(k / T.nx) + 0.5 + (hash(k * 5 + 2) - 0.5) * 0.5) * T.cell, h = T.h[k] * (0.92 + 0.16 * r), w = Math.min(h, 5 + h * 0.45) * grow * (0.85 + 0.3 * hash(k * 7 + 3)) * Math.min(1, T.cell / 7), y = height(x, z), s = hash(k * 11 + 4) * 6.283, cs = Math.cos(s) * w, sn = Math.sin(s) * w, o = n * 16; a[o] = cs; a[o + 2] = -sn; a[o + 5] = h; a[o + 8] = sn; a[o + 10] = cs; a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1; const f = hash(k * 13 + 5); c[n * 3] = p.r + (q.r - p.r) * f; c[n * 3 + 1] = p.g + (q.g - p.g) * f; c[n * 3 + 2] = p.b + (q.b - p.b) * f; n++; }
    woodsMesh.count = n; woodsMesh.instanceMatrix.needsUpdate = woodsMesh.instanceColor.needsUpdate = true; shade.r = 0;
  }

  // ---- cars: make-believe traffic on real streets, at the speed set for each street
  const CARS = lite ? 160 : 420, carMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 1.5, 4.6).translate(0, 0.95, 0), new THREE.MeshLambertMaterial(), CARS); carMesh.visible = false; carMesh.frustumCulled = false; carMesh.count = 0; scene.add(carMesh); let cars = null, clock0 = 0; const M4 = new THREE.Matrix4(), Q4 = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), ONE = new THREE.Vector3();
  carMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CARS * 3), 3); for (let i = 0; i < CARS; i++) { const c = [C['city-build-hi'], C.asset, C['ramp-3'], C.cut][Math.floor(hash(i + 91) * 3.3)]; carMesh.instanceColor.setXYZ(i, c.r, c.g, c.b); }
  const lanes = new Map(), lane = (i) => { let q = lanes.get(i); if (!q) { const p = city.segs[i].p, r = [0]; for (let k = 2; k < p.length; k += 2) r.push(r.at(-1) + Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1])); lanes.set(i, q = { p, r }); } return q; };
  function drop() { const t = eye ? camera.position : controls.target, R = Math.max(500, Math.min(3500, span() * 0.9)), near = []; city.segs.forEach((s, i) => { if (s.v > 0 && s.lv >= 0 && s.k !== 'pedestrian' && s.k !== 'service' && Math.hypot(s.p[0] - t.x, s.p[1] - t.z) < R) for (let k = 0; k < (BIG.has(s.k) ? 4 : 1); k++) near.push(i); }); cars = near.length ? { x: t.x, z: t.z, R, near, l: Array.from({ length: CARS }, () => { const i = near[Math.floor(Math.random() * near.length)], s = city.segs[i]; return { i, d: Math.random() * s.l, w: s.o || Math.random() < 0.5 ? 1 : -1 }; }) } : { x: t.x, z: t.z, R, near, l: [] }; }
  function drive(now) {
    const dt = Math.min(0.1, (now - clock0) / 1000); clock0 = now; const t = eye ? camera.position : controls.target; if (!cars || Math.hypot(t.x - cars.x, t.z - cars.z) > cars.R * 0.5 || span() * 0.9 < cars.R * 0.4 || Math.min(3500, span() * 0.9) > cars.R * 1.8) drop(); const big = Math.max(1, Math.min(7, span() / 420));
    cars.l.forEach((c, n) => { let s = city.segs[c.i]; c.d += dt * s.v / 3.6; if (c.d > s.l) { const end = c.w > 0 ? s.b : s.a, next = m.adj[end].filter(([, j]) => { const q = city.segs[j]; return j !== c.i && q.v > 0 && q.lv >= 0 && q.k !== 'service' && q.k !== 'pedestrian' && !(q.o && q.a !== end); }); if (next.length) { const [, j] = next[Math.floor(Math.random() * next.length)]; c.i = j; c.w = city.segs[j].a === end ? 1 : -1; } else { c.i = cars.near[Math.floor(Math.random() * cars.near.length)]; c.w = 1; } c.d = 0; s = city.segs[c.i]; } const { p, r } = lane(c.i), at = c.w > 0 ? c.d : s.l - c.d; let k = 1; while (k < r.length - 1 && r[k] < at) k++; const f = Math.max(0, Math.min(1, (at - r[k - 1]) / (r[k] - r[k - 1] || 1))), dx = (p[k * 2] - p[k * 2 - 2]) * c.w, dz = (p[k * 2 + 1] - p[k * 2 - 1]) * c.w, l = Math.hypot(dx, dz) || 1, off = s.o ? 0 : s.w / 4, x = p[k * 2 - 2] + (p[k * 2] - p[k * 2 - 2]) * f + dz / l * off, z = p[k * 2 - 1] + (p[k * 2 + 1] - p[k * 2 - 1]) * f - dx / l * off; const y = height(x, z); M4.compose(ONE.set(x, y + 0.6 + ramp(s, at, y), z), Q4.setFromAxisAngle(UP, Math.atan2(dx, dz)), new THREE.Vector3(big, big, big)); carMesh.setMatrixAt(n, M4); });
    carMesh.count = cars.l.length; carMesh.instanceMatrix.needsUpdate = true;
  }

  // ---- point assets: screen-sized discs with a small drawing in each
  const discs = new Map(), disc = (kind) => { if (!discs.has(kind)) { const c = document.createElement('canvas'), n = 64; c.width = c.height = n; const x = c.getContext('2d'); x.fillStyle = 'white'; x.beginPath(); x.arc(32, 32, 30, 0, 7); x.fill(); if (ICON[kind]) { x.setTransform(2.6, 0, 0, 2.6, 11.2, 11.2); x.strokeStyle = 'black'; x.lineWidth = 1.9; x.lineJoin = x.lineCap = 'round'; x.globalAlpha = 0.86; x.stroke(new Path2D(ICON[kind])); } const t = new THREE.CanvasTexture(c); t.anisotropy = 4; discs.set(kind, t); } return discs.get(kind); };
  // Markers are drawn a little closer than they stand, so slopes and roofs do not slice them in half.
  // From the pavement only the near ones show, and in front of everything.
  const pinFar = { value: 1e9 };
  const nearer = (s) => { s.uniforms.uPinFar = pinFar; s.vertexShader = 'uniform float uPinFar;\n' + s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n mvPosition.xyz *= .965; gl_Position = -mvPosition.z > uPinFar ? vec4(2., 2., 2., 1.) : projectionMatrix * mvPosition;'); };
  const pins = (low) => { pinFar.value = low ? 500 : 1e9; for (const L of Object.values(layers)) L.obj.material.depthTest = !low; };
  const layers = {}, dpr = renderer.getPixelRatio();
  function points(kind, list, size, lift = 3, colour = C.asset) {
    if (layers[kind]) { scene.remove(layers[kind].obj); layers[kind].obj.geometry.dispose(); }
    const pos = new Float32Array(list.length * 3); list.forEach((o, i) => pos.set([o.x, (full ? height(o.x, o.z) : Math.max(0.5, height(o.x, o.z))) + lift, o.z], i * 3));
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(list.length * 3), 3));
    const obj = new THREE.Points(g, new THREE.PointsMaterial({ size: size * dpr, map: disc(kind), alphaTest: 0.35, transparent: true, vertexColors: true, sizeAttenuation: false, fog: false })); obj.material.onBeforeCompile = nearer; obj.renderOrder = 6; obj.visible = layers[kind]?.obj.visible ?? false; scene.add(obj);
    layers[kind] = { obj, list, size, colour }; list.forEach((_, i) => tintPoint(kind, i, colour)); return layers[kind];
  }
  const tintPoint = (kind, i, c) => { const a = layers[kind].obj.geometry.attributes.color; if (a.getX(i) === Math.fround(c.r) && a.getY(i) === Math.fround(c.g) && a.getZ(i) === Math.fround(c.b)) return; a.setXYZ(i, c.r, c.g, c.b); a.needsUpdate = true; };
  const SIZE = { hydrant: 8, basin: 6, subway: 16, substation: 18, fire: 18, hospital: 18, police: 16, school: 15 };
  for (const k in SIZE) points(k, city.assets[k], SIZE[k], k in { hydrant: 1, basin: 1 } ? 2 : 14);
  if (full) { for (const k in city.places) points(k, city.places[k], 16, 14, token('--' + k)); for (const k in city.spots) if (k !== 'pylon') points(k, city.spots[k], { stop: 13, solar: 8, signal: 9, view: 16 }[k] || 13, { solar: 10, signal: 6 }[k] || 8, k === 'solar' ? token('--solar') : C.asset); }

  // ---- picking: walk along the line of sight, square by square, and test only the buildings standing there
  const S = 60, gx = Math.ceil(wide / S) + 1, gz = Math.ceil(deep / S) + 1, start = new Int32Array(gx * gz + 1); let tall = 0, member;
  {
    const box = new Float32Array(B.length * 4), each = (f) => { for (let i = 0; i < B.length; i++) { const k = i * 4; for (let u = Math.max(0, Math.floor((box[k] - x0) / S)); u <= Math.min(gx - 1, Math.floor((box[k + 1] - x0) / S)); u++) for (let v = Math.max(0, Math.floor((box[k + 2] - z0) / S)); v <= Math.min(gz - 1, Math.floor((box[k + 3] - z0) / S)); v++) f(v * gx + u, i); } };
    B.forEach((b, i) => { let a = 1e9, e = -1e9, c = 1e9, d = -1e9; for (const q of b.poly) for (let k = 0; k < q[0].length; k += 2) { a = Math.min(a, q[0][k]); e = Math.max(e, q[0][k]); c = Math.min(c, q[0][k + 1]); d = Math.max(d, q[0][k + 1]); } box.set([a, e, c, d], i * 4); tall = Math.max(tall, b.g + b.h); });
    each((c) => { start[c + 1]++; }); for (let c = 0; c < gx * gz; c++) start[c + 1] += start[c]; member = new Int32Array(start[gx * gz]); const fill = start.slice(); each((c, i) => { member[fill[c]++] = i; }); terrain.forEach((v) => { tall = Math.max(tall, v / 100); });
  }
  const inside = (r, x, z) => { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > z) !== (r[j + 1] > z) && x < (r[j] - r[i]) * (z - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; };
  const within = (b, x, z) => b.poly.some((q) => inside(q[0], x, z) && !q.slice(1).some((h) => inside(h, x, z)));
  const standing = (x, z) => { const u = Math.floor((x - x0) / S), v = Math.floor((z - z0) / S); if (u < 0 || v < 0 || u >= gx || v >= gz) return -1; for (let k = start[v * gx + u]; k < start[v * gx + u + 1]; k++) if (within(B[member[k]], x, z)) return city.whole ? city.whole[member[k]] : member[k]; return -1; };
  function hitBuilding(i, o, d, best) {
    const b = B[i], sh = city.shapes?.get(i); if (sh?.part === 2) return best; const hi = b.g + b.h, lo = sh?.lift ? b.g + sh.lift : b.g - 25; let t = best; if (d.y < 0) { const q = (hi - o.y) / d.y; if (q > 0 && q < t && within(b, o.x + d.x * q, o.z + d.z * q)) t = q; }
    for (const poly of b.poly) for (const r of poly) for (let k = 0, j = r.length - 2; k < r.length; j = k, k += 2) { const ex = r[k] - r[j], ez = r[k + 1] - r[j + 1], den = d.x * ez - d.z * ex; if (Math.abs(den) < 1e-12) continue; const wx = r[j] - o.x, wz = r[j + 1] - o.z, q = (wx * ez - wz * ex) / den, u = (wx * d.z - wz * d.x) / den; if (q > 0 && q < t && u >= 0 && u <= 1) { const y = o.y + d.y * q; if (y >= lo && y <= hi) t = q; } } return t;
  }
  /** First thing along a ray: { t, i } for a building, { t } for the ground, null for the sky. */
  function cast(o, d) {
    let t = 0; if (o.y > tall + 1) { if (d.y >= 0) return null; t = (tall + 1 - o.y) / d.y; } const lim = 60000;
    for (const [p, q, a, b] of [[o.x, d.x, x0, X1], [o.z, d.z, z0, Z1]]) { if (Math.abs(q) < 1e-9) { if (p < a || p > b) return null; } else t = Math.max(t, Math.min((a - p) / q, (b - p) / q) + 0.01); }
    let u = Math.floor((o.x + d.x * t - x0) / S), v = Math.floor((o.z + d.z * t - z0) / S), last = t; const su = Math.sign(d.x), sv = Math.sign(d.z), next = (p, q, c, s, a) => s ? ((c + (s > 0 ? 1 : 0)) * S + a - p) / q : Infinity;
    while (u >= 0 && v >= 0 && u < gx && v < gz && t < lim) {
      const tu = next(o.x, d.x, u, su, x0), tv = next(o.z, d.z, v, sv, z0), out = Math.min(tu, tv, lim); let best = out + 1e-6, who = -1; if (built.visible) for (let k = start[v * gx + u]; k < start[v * gx + u + 1]; k++) { const q = hitBuilding(member[k], o, d, best); if (q < best) { best = q; who = member[k]; } }
      const n = Math.max(1, Math.ceil((Math.min(best, out) - last) / 15)), len = (Math.min(best, out) - last) / n; let a = last; for (let k = 1; k <= n; k++) { const q = last + len * k; if (o.y + d.y * q < height(o.x + d.x * q, o.z + d.z * q)) { let lo = a, hi = q; for (let r = 0; r < 14; r++) { const c = (lo + hi) / 2; if (o.y + d.y * c < height(o.x + d.x * c, o.z + d.z * c)) hi = c; else lo = c; } if (hi < best - 0.02) return { t: hi, i: -1 }; } a = q; }
      if (who >= 0) return { t: best, i: city.whole ? city.whole[who] : who }; last = t = out; if (tu < tv) u += su; else v += sv;
    }
    return null;
  }
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), v3 = new THREE.Vector3();
  const sight = (cx, cy) => { const r = canvas.getBoundingClientRect(), px = cx - r.left, py = cy - r.top; ndc.set(px / r.width * 2 - 1, 1 - py / r.height * 2); ray.setFromCamera(ndc, camera); return { r, px, py, hit: cast(ray.ray.origin, ray.ray.direction) }; };
  /** The spot on the ground (or the building) under the pointer. */
  function spot(cx, cy) { const { hit } = sight(cx, cy); if (!hit) return null; const { origin: o, direction: d } = ray.ray; return { x: o.x + d.x * hit.t, z: o.z + d.z * hit.t, y: o.y + d.y * hit.t, building: hit.i }; }
  function pick(cx, cy) {
    const { r, px, py, hit } = sight(cx, cy); let best = null, bd = 12, far = hit ? hit.t : 1e9;
    for (const [kind, L] of Object.entries(layers)) { if (!L.obj.visible || kind === 'pin') continue; const a = L.obj.geometry.attributes.position.array, reach = Math.max(9, L.obj.material.size / dpr / 2 + 3); for (let i = 0; i < a.length; i += 3) { v3.set(a[i], a[i + 1], a[i + 2]); const q = v3.distanceTo(camera.position); if (q > pinFar.value || (!eye && q > far + 40)) continue; v3.project(camera); if (v3.z > 1) continue; const d = Math.hypot((v3.x + 1) / 2 * r.width - px, (1 - v3.y) / 2 * r.height - py); if (d < Math.min(bd, reach)) { bd = d; best = { kind, i: i / 3 }; } } }
    if (best) return best; if (!hit) return null; if (hit.i >= 0) return { kind: 'building', i: hit.i };
    const { origin: o, direction: d } = ray.ray, x = o.x + d.x * hit.t, z = o.z + d.z * hit.t, slack = Math.max(1.5, hit.t * 0.0035), q = m.near(x, z, (s) => s.lv >= 0 && (PATHS.has(s.k) ? roads.path.visible : roads.big.visible), 40); return q.seg >= 0 && q.d <= city.segs[q.seg].w / 2 + slack ? { kind: 'street', i: q.seg } : null;
  }
  let down = null, hoverT = 0, held = 0; const fingers = new Set();
  canvas.addEventListener('pointerdown', (e) => { fingers.add(e.pointerId); if (fingers.size > 1) { down = null; return; } down = [e.clientX, e.clientY]; fly = null; if (eye) { canvas.setPointerCapture(e.pointerId); eye.drag = [e.clientX, e.clientY, eye.yaw, eye.pitch]; } });
  const lift = (e) => { fingers.delete(e.pointerId); if (eye) eye.drag = null; }; canvas.addEventListener('pointercancel', (e) => { lift(e); down = null; });
  canvas.addEventListener('pointerup', (e) => { lift(e); if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) onPick(pick(e.clientX, e.clientY), e.clientX, e.clientY); down = null; });
  canvas.addEventListener('pointermove', (e) => {
    if (eye?.drag) { const [x, y, a, b] = eye.drag, k = camera.fov / canvas.clientHeight * Math.PI / 180; eye.yaw = a + (e.clientX - x) * k; eye.pitch = Math.max(-1.2, Math.min(1.2, b + (e.clientY - y) * k)); draw(); return; }
    if (e.pointerType === 'touch' || down || performance.now() - hoverT < 50 + held * 4) return; hoverT = performance.now(); const p = pick(e.clientX, e.clientY); held = performance.now() - hoverT; canvas.style.cursor = canvas.dataset.aim ? 'crosshair' : p ? 'pointer' : 'grab'; onHover(p, e.clientX, e.clientY);
  });
  canvas.addEventListener('pointerleave', () => onHover(null));

  // ---- standing in the street
  let eye = null; const keys = new Set(), STEP = { ArrowUp: [0, 1], w: [0, 1], ArrowDown: [0, -1], s: [0, -1], ArrowLeft: [-1, 0], a: [-1, 0], ArrowRight: [1, 0], d: [1, 0] };
  function standAt(x, z, yaw, pitch = 0.02) { const back = eye?.back || { p: camera.position.toArray(), q: controls.target.toArray() }; eye = { yaw: yaw ?? Math.atan2(controls.target.x - camera.position.x, controls.target.z - camera.position.z) + Math.PI, pitch, back, drag: null }; pins(true); fly = null; controls.enabled = false; controls.autoRotate = false; camera.position.set(x, height(x, z) + 1.7, z); camera.fov = 66; stand0 = null; shade.r = 0; resize(); canvas.focus({ preventScroll: true }); draw(); }
  function leave() { if (!eye) return; const { back } = eye, p = camera.position.clone(); eye = null; pins(false); controls.enabled = true; camera.fov = 38; stand0 = null; shade.r = 0; resize(); const o = new THREE.Vector3(...back.p).sub(new THREE.Vector3(...back.q)).normalize().multiplyScalar(420); controls.target.set(p.x, p.y, p.z); camera.position.set(p.x + o.x, p.y + Math.max(160, o.y), p.z + o.z); controls.update(); draw(); }
  const move = (f, r, dist) => { const s = Math.sin(eye.yaw), c = Math.cos(eye.yaw), x = Math.max(x0 + 5, Math.min(X1 - 5, camera.position.x - (s * f - c * r) * dist)), z = Math.max(z0 + 5, Math.min(Z1 - 5, camera.position.z - (c * f + s * r) * dist)); if (standing(x, z) >= 0 && standing(camera.position.x, camera.position.z) < 0) return; camera.position.set(x, height(x, z) + 1.7, z); };
  canvas.addEventListener('keydown', (e) => { if (eye && STEP[e.key]) { e.preventDefault(); keys.add(e.key); draw(); } }); canvas.addEventListener('keyup', (e) => keys.delete(e.key)); canvas.addEventListener('blur', () => keys.clear());
  canvas.addEventListener('wheel', (e) => { if (!eye) return; e.preventDefault(); move(-Math.sign(e.deltaY), 0, Math.min(6, Math.abs(e.deltaY) / 12)); draw(); }, { passive: false });

  // ---- draw only when something changed
  let queued = false, fly = null, lastT = 0; const still = matchMedia('(prefers-reduced-motion: reduce)');
  function draw() { if (!queued) { queued = true; requestAnimationFrame(frame); } }
  function frame(t) {
    queued = false; const dt = Math.min(0.1, (t - lastT) / 1000); lastT = t;
    if (raised < order.length) grow(lite ? 10 : 22);
    if (fly) { fly.t0 ??= t; const k = Math.min(1, (t - fly.t0) / fly.ms), e = k < 0.5 && fly.arc ? 4 * k ** 3 : fly.arc ? 1 - (-2 * k + 2) ** 3 / 2 : 1 - (1 - k) ** 4; camera.position.lerpVectors(fly.p0, fly.p1, e); controls.target.lerpVectors(fly.q0, fly.q1, e); camera.position.y += Math.sin(Math.PI * e) * fly.arc; if (k === 1) { fly.end?.(); fly = null; } else draw(); }
    if (eye) { if (keys.size) { let f = 0, r = 0; for (const k of keys) { r += STEP[k][0]; f += STEP[k][1]; } move(f, r, dt * 7); draw(); } camera.rotation.set(eye.pitch, eye.yaw, 0, 'YXZ'); }
    else { controls.autoRotate = turning && !still.matches; if (controls.update(dt)) draw(); const least = height(camera.position.x, camera.position.z) + 6; if (camera.position.y < least) camera.position.y = least; if (controls.autoRotate) draw(); }
    if (thin.quarters) thin.quarters.visible = rims && !eye; const d = span(), up = Math.max(1, camera.position.y - height(camera.position.x, camera.position.z)); camera.near = eye ? 0.25 : Math.max(0.6, Math.min(d * 0.08, up * 0.3, 120)); camera.far = full ? 60000 : 9000; camera.updateProjectionMatrix(); if (full) { scene.fog.near = eye ? 900 : 2500 + d * 1.7; scene.fog.far = eye ? 9000 : 13000 + d * 4; } else if (eye) { scene.fog.near = 900; scene.fog.far = 2600; } else { scene.fog.near = 2600; scene.fog.far = 5200; }
    roads.small.visible = roads.big.visible && (!full || d < (lite ? 7000 : 11000)); const s = Math.max(0.45, Math.min(1.1, 2600 / d + 0.2)); for (const k in layers) if (layers[k].obj.visible) layers[k].obj.material.size = layers[k].size * dpr * (full ? s : 1);
    if (full && lite) for (const o of built.children) o.visible = Math.hypot(o.position.x - (eye ? camera.position : controls.target).x, o.position.z - (eye ? camera.position : controls.target).z) < Math.max(2600, d * 1.3); plant(); lines(); shadows(); if (carMesh.visible) { drive(t); draw(); }
    renderer.render(scene, camera); onMove();
  }
  let turning = false; controls.addEventListener('change', draw); controls.addEventListener('start', () => { turning = false; onTurn?.(false); }); let onTurn = null;
  function go(p, q, ms = 700, end) { if (eye) { eye = null; controls.enabled = true; camera.fov = 38; stand0 = null; resize(); } const p1 = new THREE.Vector3(...p), far = p1.distanceTo(camera.position), arc = far > 2500 ? Math.min(2600, far * 0.16) : 0; p1.y = Math.max(p1.y, height(p1.x, p1.z) + 12); fly = { p0: camera.position.clone(), p1, q0: controls.target.clone(), q1: new THREE.Vector3(...q), ms: still.matches ? 1 : arc ? Math.min(3200, 900 + far * 0.22) : ms, arc: still.matches ? 0 : arc, end }; draw(); }
  function focus(x, y, z, size = 80, low = 1.05) { const d = camera.position.clone().sub(controls.target).setY(0); if (d.lengthSq() < 1) d.set(-0.6, 0, 0.8); d.normalize(); const k = Math.max(260, size * 3.2); go([x + d.x * k * 0.8, y + k * low, z + d.z * k * 0.8], [x, y, z]); }
  function zoom(f) { if (eye) return; const o = camera.position.clone().sub(controls.target).multiplyScalar(f), l = o.length(); if (l > controls.maxDistance || l < controls.minDistance) return; go(controls.target.clone().add(o).toArray(), controls.target.toArray(), 260); }
  function resize() { const w = canvas.parentElement.clientWidth, h = canvas.parentElement.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = eye ? 66 : w < h ? 52 : 38; camera.updateProjectionMatrix(); draw(); }
  const place = (kind, i) => {
    if (kind === 'building') { const b = B[i], c = b.c; return [c[0], b.g + b.h, c[1]]; }
    if (kind === 'street') { const p = city.segs[i].p, k = Math.floor(p.length / 4) * 2, a = Math.max(0, k - 2), x = (p[a] + p[k]) / 2, z = (p[a + 1] + p[k + 1]) / 2; return [x, (full ? height(x, z) : Math.max(0, height(x, z))) + 2, z]; }
    const a = layers[kind].obj.geometry.attributes.position; return [a.getX(i), a.getY(i), a.getZ(i)];
  };
  const screen = (p) => { v3.set(...p); const far = v3.distanceTo(camera.position); v3.project(camera); return { x: (v3.x + 1) / 2 * canvas.clientWidth, y: (1 - v3.y) / 2 * canvas.clientHeight, far, on: v3.z < 1 && Math.abs(v3.x) < 1.02 && Math.abs(v3.y) < 1.02 }; };

  // ---- a building that does not exist yet
  const ghost = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshLambertMaterial({ color: C.plan, transparent: true, opacity: 0.86 })); ghost.castShadow = ghost.receiveShadow = true; ghost.visible = false; scene.add(ghost);
  function plan(q) { ghost.visible = !!q; if (q) { ghost.position.set(q.x, height(q.x, q.z), q.z); ghost.scale.set(q.w, q.h, q.d); ghost.rotation.y = -q.turn * Math.PI / 180; } shade.r = 0; draw(); }

  new ResizeObserver(resize).observe(canvas.parentElement); resize(); setSun(null); setWater(0);
  const swap = (o) => (v) => { o.visible = v; shade.r = 0; draw(); };
  return { C, THREE, plain, draw, overlay, setWater, focus, go, zoom, home: () => go(HOME.p, HOME.t), place, screen, layers, points, tintPoint, height, ready, line, spot, plan, setSun, standAt, leave, stride: (f, r) => { if (eye) { move(f, r, 8); draw(); } }, standing, tone, span, lite, camera, controls, get eye() { return !!eye; }, turn: (v, f) => { turning = v; onTurn = f; draw(); }, stats: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, trees: woodsMesh?.count || 0, raised: raised / order.length }),
    paintBuilding: (i, c) => { bInk.px[i] = pack(c); }, paintStreet: (i, c) => { sInk.px[i] = pack(c); }, paintMain: (i, c) => { mInk.px[i] = pack(c); }, painted: () => { bInk.t.needsUpdate = sInk.t.needsUpdate = mInk.t.needsUpdate = true; },
    show: { buildings: swap(built), streets: (v) => { roads.big.visible = roads.small.visible = v; draw(); }, mains: (v) => { if (v) layPipes(); pipes.visible = v; draw(); }, paths: swap(roads.path), ...(woodsMesh && { trees: (v) => { woods = v; woodsMesh.visible = v; stand0 = null; paintGround(); shade.r = 0; draw(); } }), cars: (v) => { carMesh.visible = v; cars = null; clock0 = performance.now(); draw(); }, windows: (v) => { U.detail.value = v ? 1 : 0; draw(); }, ...Object.fromEntries(Object.entries(thin).map(([k, o]) => [k, (v) => { o.visible = v; if (k === 'quarters') rims = v; draw(); }])) } };
}
