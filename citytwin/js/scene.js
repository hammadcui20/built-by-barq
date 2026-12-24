import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/OrbitControls.js';

const swatch = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
/** A CSS colour token as a three.js colour, so the stylesheet stays the only place colours live. */
export function token(name) {
  swatch.canvas.width = swatch.canvas.height = 1; swatch.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(name).trim(); swatch.fillRect(0, 0, 1, 1);
  const [r, g, b] = swatch.getImageData(0, 0, 1, 1).data; return new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
}

export function createScene(canvas, m, { onPick, onHover, onMove, home }) {
  const { city, terrain, nx, nz, cell, x0, z0 } = m;
  const C = Object.fromEntries(['paper', 'accent'].map((k) => [k, token('--color-' + k)]).concat(['city-land', 'city-park', 'city-sea', 'city-street', 'city-plinth', 'city-build', 'city-build-hi', 'city-flood', 'wet-1', 'wet-2', 'wet-3', 'cut', 'nowater', 'nopower', 'unknown', 'main', 'asset', 'ramp-1', 'ramp-2', 'ramp-3', 'ramp-4', 'ramp-5'].map((k) => [k, token('--' + k)])));
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setClearColor(C.paper);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = true;
  const scene = new THREE.Scene(); scene.fog = new THREE.Fog(C.paper, 2600, 5200);
  const camera = new THREE.PerspectiveCamera(38, 1, 5, 9000);
  const mid = [...city.buildings].map((b) => b.g).sort((a, b) => a - b)[city.buildings.length >> 1] || 0, HOME = home || { p: [-1080, 860 + mid, 1420], t: [0, 30 + mid, 40] };
  camera.position.set(...HOME.p);
  const controls = new OrbitControls(camera, canvas); controls.target.set(...HOME.t);
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.12, maxPolarAngle: 1.45, minDistance: 60, maxDistance: 3600, zoomToCursor: true, screenSpacePanning: false });
  controls.listenToKeyEvents(canvas); controls.keyPanSpeed = 24;
  scene.add(new THREE.HemisphereLight(new THREE.Color(0.8, 0.88, 1), new THREE.Color(0.16, 0.18, 0.2), 1.5));
  const sun = new THREE.DirectionalLight(new THREE.Color(1, 0.97, 0.92), 2.6); sun.position.set(-1100, 1150, 700); sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -1250, right: 1250, top: 1250, bottom: -1250, near: 100, far: 3600 }); sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 1.2; scene.add(sun);

  const height = (x, z) => {
    const fx = Math.max(0, Math.min(nx - 1.001, (x - x0) / cell)), fz = Math.max(0, Math.min(nz - 1.001, (z - z0) / cell)), i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, g = (a, b) => terrain[b * nx + a] / 100;
    return (g(i, j) * (1 - u) + g(i + 1, j) * u) * (1 - v) + (g(i, j + 1) * (1 - u) + g(i + 1, j + 1) * u) * v;
  };

  // ---- ground, with a plinth so the model reads as a cut block
  {
    const pos = new Float32Array(nx * nz * 3), col = new Float32Array(nx * nz * 3), idx = [];
    const parks = city.parks.map((p) => { const xs = p.p.filter((_, i) => i % 2 === 0), zs = p.p.filter((_, i) => i % 2); return { p: p.p, b: [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)] }; });
    const inPark = (x, z) => parks.some(({ p, b }) => { if (x < b[0] || x > b[1] || z < b[2] || z > b[3]) return false; let c = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if ((p[i + 1] > z) !== (p[j + 1] > z) && x < (p[j] - p[i]) * (z - p[i + 1]) / (p[j + 1] - p[i + 1]) + p[i]) c = !c; return c; });
    const still = C['city-sea'].clone().lerp(C['city-flood'], 0.35), lake = new Uint8Array(nx * nz); for (let i = 0; i < (city.lakes?.length || 0); i += 2) lake.fill(1, city.lakes[i], city.lakes[i] + city.lakes[i + 1]);
    for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++, k++) {
      const x = x0 + i * cell, z = z0 + j * cell, h = terrain[k] / 100; pos.set([x, h, z], k * 3);
      const c = lake[k] ? still : h <= -3 ? C['city-sea'] : inPark(x, z) ? C['city-park'] : C['city-land']; col.set([c.r, c.g, c.b], k * 3);
      if (i < nx - 1 && j < nz - 1) idx.push(k, k + nx, k + 1, k + 1, k + nx, k + nx + 1);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true })); mesh.receiveShadow = true; mesh.name = 'ground'; scene.add(mesh);
    const side = [], FLOOR = -40, edge = (a, b) => { const p = (k) => [pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]], A = p(a), B = p(b); side.push(...A, A[0], FLOOR, A[2], ...B, ...B, A[0], FLOOR, A[2], B[0], FLOOR, B[2]); };
    for (let i = 0; i < nx - 1; i++) { edge(i + 1, i); edge((nz - 1) * nx + i, (nz - 1) * nx + i + 1); }
    for (let j = 0; j < nz - 1; j++) { edge(j * nx, (j + 1) * nx); edge((j + 1) * nx + nx - 1, j * nx + nx - 1); }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(side, 3)); sg.computeVertexNormals();
    scene.add(new THREE.Mesh(sg, new THREE.MeshLambertMaterial({ color: C['city-plinth'], side: THREE.DoubleSide })));
  }

  // ---- water: one sheet, masked to the cells the flood reached
  const wData = new Uint8Array(nx * nz * 4), wTex = new THREE.DataTexture(wData, nx, nz); wTex.magFilter = wTex.minFilter = THREE.LinearFilter; wTex.colorSpace = THREE.SRGBColorSpace;
  const wMesh = new THREE.Mesh(new THREE.PlaneGeometry((nx - 1) * cell, (nz - 1) * cell).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: wTex, transparent: true, depthWrite: false }));
  { const uv = wMesh.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i)); }
  wMesh.position.set(x0 + (nx - 1) * cell / 2, 0, z0 + (nz - 1) * cell / 2); wMesh.renderOrder = 2; wMesh.receiveShadow = true; scene.add(wMesh);
  const rgb8 = (c) => { const o = c.clone().convertLinearToSRGB(); return [o.r, o.g, o.b].map((v) => Math.round(v * 255)); };
  const seaPx = rgb8(C['city-sea'].clone().lerp(C['city-flood'], 0.35)), floodPx = rgb8(C['city-flood']);
  function setWater(level, wet) {
    for (let c = 0; c < nx * nz; c++) { const sea = terrain[c] <= -300, on = sea || (wet && wet[c]); wData.set(sea ? seaPx : floodPx, c * 4); wData[c * 4 + 3] = on ? (sea ? 235 : 205) : 0; }
    wTex.needsUpdate = true; wMesh.position.y = level; draw();
  }

  // ---- buildings: one mesh, one colour range each
  const bRange = [], bPos = [], bNor = [];
  city.buildings.forEach((b) => {
    const start = bPos.length / 3, lo = b.poly.reduce((a, q) => { for (let i = 0; i < q[0].length; i += 2) a = Math.min(a, height(q[0][i], q[0][i + 1]) - 1); return a; }, b.g - 4), hi = b.g + b.h;
    for (const poly of b.poly) {
      const rings = poly.map((r) => { const o = []; for (let i = 0; i < r.length; i += 2) o.push(new THREE.Vector2(r[i], r[i + 1])); return o; });
      rings.forEach((r, k) => { if (THREE.ShapeUtils.isClockWise(r) === (k === 0)) r.reverse(); });
      for (const r of rings) r.forEach((p, i) => {
        const q = r[(i + 1) % r.length], dx = q.x - p.x, dz = q.y - p.y, l = Math.hypot(dx, dz) || 1, nX = dz / l, nZ = -dx / l;
        bPos.push(p.x, lo, p.y, p.x, hi, p.y, q.x, lo, q.y, q.x, lo, q.y, p.x, hi, p.y, q.x, hi, q.y); for (let v = 0; v < 6; v++) bNor.push(nX, 0, nZ);
      });
      const flat = rings.flat(); for (const t of THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1))) for (const v of [t[0], t[2], t[1]]) { bPos.push(flat[v].x, hi, flat[v].y); bNor.push(0, 1, 0); }
    }
    bRange.push([start, bPos.length / 3 - start]);
  });
  const bGeo = new THREE.BufferGeometry(); bGeo.setAttribute('position', new THREE.Float32BufferAttribute(bPos, 3)); bGeo.setAttribute('normal', new THREE.Float32BufferAttribute(bNor, 3)); bGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(bPos.length), 3));
  const bMesh = new THREE.Mesh(bGeo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })); bMesh.castShadow = bMesh.receiveShadow = true; scene.add(bMesh);
  const paint = (geo, [s, n], c) => { const a = geo.attributes.color.array; for (let i = s * 3; i < (s + n) * 3; i += 3) { a[i] = c.r; a[i + 1] = c.g; a[i + 2] = c.b; } geo.attributes.color.needsUpdate = true; };
  const find = (ranges, v) => { let a = 0, b = ranges.length - 1; while (a < b) { const k = (a + b + 1) >> 1; if (ranges[k][0] <= v) a = k; else b = k - 1; } return a; };
  const plain = city.buildings.map((b) => C['city-build'].clone().lerp(C['city-build-hi'], Math.min(1, b.h / 260)));

  // ---- streets and mains: ribbons laid on the ground
  function ribbons(width, lift, filter) {
    const pos = [], ranges = [];
    city.segs.forEach((s, si) => {
      const start = pos.length / 3; ranges.push([start, 0]); if (!filter(s)) return;
      const pts = []; for (let k = 2; k < s.p.length; k += 2) { const ax = s.p[k - 2], az = s.p[k - 1], dx = s.p[k] - ax, dz = s.p[k + 1] - az, n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 8)); for (let q = k === 2 ? 0 : 1; q <= n; q++) pts.push([ax + dx * q / n, az + dz * q / n]); }
      const w = width(s) / 2, L = pts.map((p, i) => {
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1, ox = -dz / l * w, oz = dx / l * w;
        const y = Math.max(height(p[0] + ox, p[1] + oz), height(p[0], p[1]), height(p[0] - ox, p[1] - oz), s.lv > 0 ? 6 : 0.4) + lift + (s.lv > 0 ? 4 : 0); return [p[0] + ox, y, p[1] + oz, p[0] - ox, y, p[1] - oz];
      });
      for (let i = 1; i < L.length; i++) { const a = L[i - 1], b = L[i]; pos.push(a[0], a[1], a[2], b[0], b[1], b[2], a[3], a[4], a[5], a[3], a[4], a[5], b[0], b[1], b[2], b[3], b[4], b[5]); }
      ranges[si][1] = pos.length / 3 - start;
    });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pos.length), 3));
    const nor = new Float32Array(pos.length); for (let i = 1; i < nor.length; i += 3) nor[i] = 1; g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    return { g, ranges };
  }
  const street = ribbons((s) => s.w, 0.5, (s) => s.lv >= 0), main = ribbons(() => 3, 1.1, m.isMain);
  const sMesh = new THREE.Mesh(street.g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })); sMesh.receiveShadow = true; scene.add(sMesh);
  const mMesh = new THREE.Mesh(main.g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })); mMesh.visible = false; mMesh.renderOrder = 3; scene.add(mMesh);

  // ---- what an event did to the streets, drawn over the buildings so it is never hidden behind them
  const oMesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.85 })); oMesh.renderOrder = 8; oMesh.frustumCulled = false; oMesh.visible = false; scene.add(oMesh);
  function overlay(list) {
    const src = street.g.attributes.position.array, pos = [], col = [];
    for (const [i, c] of list) { const [s, n] = street.ranges[i]; for (let v = s; v < s + n; v++) { pos.push(src[v * 3], src[v * 3 + 1] + 1, src[v * 3 + 2]); col.push(c.r, c.g, c.b); } }
    oMesh.visible = pos.length > 0; if (!pos.length) return; oMesh.geometry.dispose(); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); oMesh.geometry = g;
  }

  // ---- point assets: screen-sized discs
  const disc = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); x.fillStyle = 'white'; x.beginPath(); x.arc(32, 32, 29, 0, 7); x.fill(); return new THREE.CanvasTexture(c); })();
  const layers = {};
  function points(kind, list, size, lift = 3) {
    if (layers[kind]) { scene.remove(layers[kind].obj); layers[kind].obj.geometry.dispose(); }
    const pos = new Float32Array(list.length * 3); list.forEach((o, i) => pos.set([o.x, Math.max(0.5, height(o.x, o.z)) + lift, o.z], i * 3));
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(list.length * 3), 3));
    const obj = new THREE.Points(g, new THREE.PointsMaterial({ size, map: disc, alphaTest: 0.5, transparent: true, vertexColors: true, sizeAttenuation: false })); obj.renderOrder = 4; obj.visible = layers[kind]?.obj.visible ?? false; scene.add(obj);
    layers[kind] = { obj, list, size }; list.forEach((_, i) => tintPoint(kind, i, C.asset)); return layers[kind];
  }
  const tintPoint = (kind, i, c) => { const a = layers[kind].obj.geometry.attributes.color; a.setXYZ(i, c.r, c.g, c.b); a.needsUpdate = true; };
  const SIZE = { hydrant: 5, basin: 4, subway: 8, substation: 14, fire: 14, hospital: 14, police: 12, school: 10 };
  for (const k in SIZE) points(k, city.assets[k], SIZE[k], k in { hydrant: 1, basin: 1 } ? 2 : 8);

  // ---- picking
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), v3 = new THREE.Vector3();
  function pick(cx, cy) {
    const r = canvas.getBoundingClientRect(), px = cx - r.left, py = cy - r.top; ndc.set(px / r.width * 2 - 1, 1 - py / r.height * 2); ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects([bMesh, sMesh, scene.getObjectByName('ground')].filter((o) => o.visible)), solid = hits[0]; let best = null, bd = 11;
    for (const [kind, L] of Object.entries(layers)) { if (!L.obj.visible) continue; const a = L.obj.geometry.attributes.position; for (let i = 0; i < a.count; i++) { v3.fromBufferAttribute(a, i); const far = v3.distanceTo(camera.position); if (solid && far > solid.distance + 12) continue; v3.project(camera); if (v3.z > 1) continue; const d = Math.hypot((v3.x + 1) / 2 * r.width - px, (1 - v3.y) / 2 * r.height - py); if (d < bd) { bd = d; best = { kind, i }; } } }
    if (best) return best; if (!solid) return null;
    if (solid.object === bMesh) return { kind: 'building', i: find(bRange, solid.faceIndex * 3) };
    const st = hits.find((h) => h.object === sMesh); if (st && st.distance < solid.distance + 6) return { kind: 'street', i: owner[st.faceIndex * 3] };
    return null;
  }
  const owner = new Int32Array(street.g.attributes.position.count); street.ranges.forEach(([s, n], i) => owner.fill(i, s, s + n));
  let down = null, hoverT = 0;
  canvas.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; fly = null; });
  canvas.addEventListener('pointerup', (e) => { if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) onPick(pick(e.clientX, e.clientY)); down = null; });
  canvas.addEventListener('pointermove', (e) => { if (e.pointerType === 'touch' || down || performance.now() - hoverT < 50) return; hoverT = performance.now(); const p = pick(e.clientX, e.clientY); canvas.style.cursor = p ? 'pointer' : 'grab'; onHover(p, e.clientX, e.clientY); });
  canvas.addEventListener('pointerleave', () => onHover(null));

  // ---- draw only when something changed
  let queued = false, fly = null; const still = matchMedia('(prefers-reduced-motion: reduce)');
  function draw() { if (!queued) { queued = true; requestAnimationFrame(frame); } }
  function frame(t) {
    queued = false;
    if (fly) { fly.t0 ??= t; const k = Math.min(1, (t - fly.t0) / fly.ms), e = 1 - (1 - k) ** 4; camera.position.lerpVectors(fly.p0, fly.p1, e); controls.target.lerpVectors(fly.q0, fly.q1, e); if (k === 1) fly = null; else draw(); }
    if (controls.update()) draw();
    renderer.render(scene, camera); onMove();
  }
  controls.addEventListener('change', draw);
  function go(p, q, ms = 700) { fly = { p0: camera.position.clone(), p1: new THREE.Vector3(...p), q0: controls.target.clone(), q1: new THREE.Vector3(...q), ms: still.matches ? 1 : ms }; draw(); }
  function focus(x, y, z, size = 80) { const d = camera.position.clone().sub(controls.target).setY(0).normalize(), k = Math.max(260, size * 3.2); go([x + d.x * k * 0.8, y + k * 1.05, z + d.z * k * 0.8], [x, y, z]); }
  function zoom(f) { const o = camera.position.clone().sub(controls.target).multiplyScalar(f); const l = o.length(); if (l > controls.maxDistance || l < controls.minDistance) return; const p = controls.target.clone().add(o); go(p.toArray(), controls.target.toArray(), 260); }
  function resize() { const w = canvas.parentElement.clientWidth, h = canvas.parentElement.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = w < h ? 52 : 38; camera.updateProjectionMatrix(); draw(); }
  new ResizeObserver(resize).observe(canvas.parentElement); resize();
  const place = (kind, i) => {
    if (kind === 'building') { const b = city.buildings[i]; return [b.c[0], b.g + b.h, b.c[1]]; }
    if (kind === 'street') { const p = city.segs[i].p, k = Math.floor(p.length / 4) * 2, a = Math.max(0, k - 2); const x = (p[a] + p[k]) / 2, z = (p[a + 1] + p[k + 1]) / 2; return [x, Math.max(0, height(x, z)) + 2, z]; }
    const a = layers[kind].obj.geometry.attributes.position; return [a.getX(i), a.getY(i), a.getZ(i)];
  };
  const screen = (p) => { v3.set(...p).project(camera); const r = canvas.getBoundingClientRect(); return { x: (v3.x + 1) / 2 * r.width, y: (1 - v3.y) / 2 * r.height, on: v3.z < 1 && Math.abs(v3.x) < 1.02 && Math.abs(v3.y) < 1.02 }; };
  setWater(0, null);
  return { C, THREE, plain, draw, overlay, setWater, focus, zoom, home: () => go(HOME.p, HOME.t), place, screen, layers, points, tintPoint, height,
    paintBuilding: (i, c) => paint(bGeo, bRange[i], c), paintStreet: (i, c) => { if (street.ranges[i][1]) paint(street.g, street.ranges[i], c); }, paintMain: (i, c) => { if (main.ranges[i][1]) paint(main.g, main.ranges[i], c); },
    show: { buildings: (v) => { bMesh.visible = v; renderer.shadowMap.needsUpdate = true; }, streets: (v) => { sMesh.visible = v; }, mains: (v) => { mMesh.visible = v; } } };
}
