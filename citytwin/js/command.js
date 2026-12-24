// Plain-language commands. A fixed set of patterns, not a language model: it does what it recognises and says so when it does not.
export const norm = (s) => (s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ı/g, 'i').replace(/[’']/g, '').replace(/\bst\b\.?/g, 'street').replace(/\bave?\b\.?/g, 'avenue').replace(/\bpl\b\.?/g, 'place').replace(/\bsq\b\.?/g, 'square').replace(/\bbway\b/g, 'broadway').replace(/[^\p{L}\p{N}. ]+/gu, ' ').replace(/\s+/g, ' ').trim();
const THINGS = { hospital: /hospital/, school: /school/, fire: /fire ?(station|house)/, police: /police/, substation: /substation/, subway: /subway|metro|underground|tube/, hydrant: /hydrant/, basin: /basin|drain/, building: /building|home|propert|office/, street: /street|road/ };

export function buildIndex(city, name) {
  const out = [], streets = new Map();
  city.buildings.forEach((b, i) => (b.n || b.l || b.a) && !(city.whole && city.whole[i] !== i) && out.push({ kind: 'building', i, label: name('building', i), key: norm([b.n, b.l, b.a].filter(Boolean).join(' ')), note: b.n && b.a ? b.a : 'Building', rank: b.n ? 2 : 1 }));
  city.segs.forEach((s, i) => { if (s.n) (streets.get(s.n) || streets.set(s.n, []).get(s.n)).push(i); });
  for (const [n, segs] of streets) out.push({ kind: 'street', i: segs[segs.length >> 1], label: n, key: norm([n, city.segs[segs[0]].l_].filter(Boolean).join(' ')), note: 'Street', segs, rank: 3 });
  for (const [k, note] of [['fire', 'Fire station'], ['hospital', 'Hospital'], ['police', 'Police'], ['substation', 'Substation'], ['school', 'School'], ['subway', 'Subway or metro'], ['hydrant', 'Hydrant'], ['basin', 'Catch basin']]) city.assets[k].forEach((o, i) => out.push({ kind: k, i, label: o.n, key: norm([o.n, o.l].filter(Boolean).join(' ')), note, rank: k === 'hydrant' || k === 'basin' ? 0 : 2.5 }));
  city.quarters?.forEach((o, i) => out.push({ kind: 'quarter', i, label: o.n, key: norm(o.n), note: 'Area', rank: 4 }));
  for (const k in city.places || {}) city.places[k].forEach((o, i) => out.push({ kind: k, i, label: o.n, key: norm(o.n), note: o.cat[0].toUpperCase() + o.cat.slice(1), rank: 1.5 }));
  return out;
}
export function search(index, q, n = 8) {
  const k = norm(q); if (!k) return []; const words = k.split(' ');
  return index.map((e) => { if (!words.every((w) => e.key.includes(w))) return null; return { e, s: (e.key === k ? 10 : e.key.startsWith(k) ? 6 : (' ' + e.key).includes(' ' + words[0]) ? 3 : 0) + e.rank - e.key.length / 200 }; }).filter(Boolean).sort((a, b) => b.s - a.s).slice(0, n).map((r) => r.e);
}
const metres = (t) => { const x = t.match(/(\d+(?:\.\d+)?)\s*(m\b|metres?|meters?|ft\b|feet|foot)/); if (!x) return null; const v = +x[1] * (/^f/.test(x[2]) ? 0.3048 : 1); return Math.max(0, Math.round(v * 100) / 100); };
export const TOP = 5;
const CAUSE = [['power', /power|electric|black ?out/], ['mains', /mains|(without|no|lose|lost|losing) water/], ['cutoff', /cut off|reach/], ['closed', /closed?|shut|blocked/], ['flood', /flood|wet|under ?water|water in|hit|sandy/]];

/** Turns typed text into one intent, or null when nothing matches. */
export function parse(text, index, most = TOP) {
  const t = norm(text), asked = metres(t), lvl = asked === null ? null : Math.min(most, asked), capped = asked > most; if (!t) return null;
  const top = (s, kinds) => search(index.filter((e) => kinds.includes(e.kind)), s, 1)[0];
  if (/^(clear|reset|undo|start again|stop)( everything| all| the city| the map)?$/.test(t)) return { do: 'clear' };
  const ask = /^(how many|which|what|where|is|are|does|will|when|list)\b/.test(t) || /\?\s*$/.test(text);
  if (ask) {
    if (/tide|(water|river|sea|lake|canal|stream) level|harbou?r/.test(t) && !/flood|wet|under water/.test(t)) return { do: 'tide' };
    const one = t.match(/^(?:is|are)\s+(?:the )?(.+?)\s+(?:closed|open|shut|blocked|flooded)$/), st = one && top(one[1], ['street']); if (st) return { do: 'status', street: st };
    // The thing being asked about is the one named first: "buildings lose power" is about buildings.
    const kind = Object.keys(THINGS).map((k) => [k, t.search(THINGS[k])]).filter((x) => x[1] >= 0).sort((a, b) => a[1] - b[1])[0]?.[0], cause = CAUSE.find((c) => c[1].test(t))?.[0];
    if (/lowest|first/.test(t) && (cause === 'flood' || !cause)) return { do: 'first', kind: kind || 'building' };
    if (kind && cause && (kind === 'building' || cause === 'flood' || (kind === 'street' && cause === 'closed') || (kind === 'hydrant' && cause === 'mains'))) return { do: 'count', kind, cause, level: lvl, capped, sandy: /sandy/.test(t) };
    return null;
  }
  if (/sandy/.test(t)) return { do: /peak|height|worst/.test(t) ? 'peak' : 'sandy' };
  if (lvl !== null && /flood|water|level|surge|tide|ri[sz]e|raise|harbou?r|sea|river|canal|lake|lagoon|bay|stream|nullah/.test(t)) return { do: 'level', level: lvl, capped };
  let x;
  if ((x = t.match(/^(re ?open|open|close|shut|block)\s+(?:the )?(.+?)(?:\s+between\s+(.+?)\s+and\s+(.+))?$/))) {
    const s = top(x[2], ['street']); if (!s) return { do: 'miss', what: 'street', q: x[2] };
    return { do: /open/.test(x[1]) ? 'open' : 'close', street: s, between: x[3] ? [x[3], x[4]] : null };
  }
  if ((x = t.match(/(?:burst|break|leak|rupture).*?\b(?:on|under|at|in|along)\s+(?:the )?(.+)$/)) && /main|pipe|water|burst|leak/.test(t)) { const s = top(x[1], ['street']); return s ? { do: 'burst', street: s } : { do: 'miss', what: 'street', q: x[1] }; }
  if ((x = t.match(/(?:fail|cut|trip|take|switch|turn|lose|black ?out)\s+(?:off |out |down )?(?:the )?(?:power )?(?:at |to |from |in )?(.+?)(?: offline| off| down)?$/)) && /substation|power|cut|trip|fail|black/.test(t)) { const s = top(x[1], ['substation']); return s ? { do: 'down', i: s.i } : { do: 'miss', what: 'substation', q: x[1] }; }
  if ((x = t.match(/fire\s+(?:at|in|on)\s+(?:the )?(.+)$/))) { const s = top(x[1], ['building']); return s ? { do: 'fire', i: s.i } : { do: 'miss', what: 'building', q: x[1] }; }
  return null;
}
/** Things to try first in a city that has no hand-written list. Each one is checked against the parser, so none leads nowhere. */
export function suggest(city, m, index, { word, most, fly }) {
  const out = [], by = new Map(), add = (cmd, label, ok) => { const x = parse(cmd, index, most); if (x && ok(x)) out.push([cmd, label]); return !!x && ok(x); };
  if (city.water && !city.water.unsure) { let lv = 1; while (lv < Math.min(most, city.full ? 4 : most) && m.wetAt.filter((w) => w < lv).length < Math.max(3, city.buildings.length * (city.full ? 0.01 : 0.04))) lv += 0.5; add(`raise the ${word} ${city.full ? 'by' : 'to'} ${lv} m`, `Raise the ${word} by ${lv} m`, (x) => x.do === 'level'); }
  city.segs.forEach((s) => { if (s.n && m.isMain(s)) by.set(s.n, (by.get(s.n) || 0) + s.l); });
  const streets = [...by].sort((a, b) => b[1] - a[1]).map((s) => s[0]), same = (n, d) => (x) => x.do === d && x.street?.label === n && !x.between; let k = 0;
  while (k < streets.length && !add(`close ${streets[k]}`, `Close ${streets[k]}`, same(streets[k], 'close'))) k++;
  for (k++; k < streets.length && !add(`burst the main under ${streets[k]}`, `Burst a main under ${streets[k]}`, same(streets[k], 'burst')); k++);
  const fed = new Int32Array(city.assets.substation.length); for (const f of m.feeder) if (f >= 0) fed[f]++;
  const load = [...fed].map((k, i) => [i, k]).filter((q) => q[1])
    .filter((q) => !city.full || /substation|power|energy|switching|\bgrid\b/i.test(city.assets.substation[q[0]].n)).sort((a, b) => b[1] - a[1]);
  if (!load.some(([i]) => add(`cut power to ${city.assets.substation[i].n}`, `Take ${city.assets.substation[i].n.replace(/^Substation/, 'the substation')} offline`, (x) => x.do === 'down' && x.i === i))) (fly || []).some((i) => add(`fire at ${city.buildings[i].n}`, `Start a fire at ${city.buildings[i].n}`, (x) => x.do === 'fire' && x.i === i));
  return out;
}
export const between = (city, segs, [a, b]) => { const A = norm(a), B = norm(b); return segs.filter((i) => { const f = norm(city.segs[i].f), t = norm(city.segs[i].t); return (f.includes(A) && t.includes(B)) || (f.includes(B) && t.includes(A)); }); };
