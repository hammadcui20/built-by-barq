// Plain-language commands. A fixed set of patterns, not a language model: it does what it recognises and says so when it does not.
const norm = (s) => (s || '').toLowerCase().replace(/[’']/g, '').replace(/\bst\b\.?/g, 'street').replace(/\bave?\b\.?/g, 'avenue').replace(/\bpl\b\.?/g, 'place').replace(/\bsq\b\.?/g, 'square').replace(/\bbway\b/g, 'broadway').replace(/[^a-z0-9. ]+/g, ' ').replace(/\s+/g, ' ').trim();
const THINGS = { hospital: /hospital/, school: /school/, fire: /fire ?(station|house)/, police: /police/, substation: /substation/, subway: /subway/, hydrant: /hydrant/, basin: /basin|drain/, building: /building|home|propert|office/, street: /street|road/ };

export function buildIndex(city, name) {
  const out = [], streets = new Map();
  city.buildings.forEach((b, i) => out.push({ kind: 'building', i, label: name('building', i), key: norm([b.n, b.a].filter(Boolean).join(' ')), note: b.n && b.a ? b.a : 'Building', rank: b.n ? 2 : 1 }));
  city.segs.forEach((s, i) => { if (s.n) (streets.get(s.n) || streets.set(s.n, []).get(s.n)).push(i); });
  for (const [n, segs] of streets) out.push({ kind: 'street', i: segs[segs.length >> 1], label: n, key: norm(n), note: 'Street', segs, rank: 3 });
  for (const [k, note] of [['fire', 'Fire station'], ['hospital', 'Hospital'], ['police', 'Police'], ['substation', 'Substation'], ['school', 'School'], ['subway', 'Subway'], ['hydrant', 'Hydrant'], ['basin', 'Catch basin']]) city.assets[k].forEach((o, i) => out.push({ kind: k, i, label: o.n, key: norm(o.n), note, rank: k === 'hydrant' || k === 'basin' ? 0 : 2.5 }));
  return out;
}
export function search(index, q, n = 8) {
  const k = norm(q); if (!k) return []; const words = k.split(' ');
  return index.map((e) => { if (!words.every((w) => e.key.includes(w))) return null; return { e, s: (e.key === k ? 10 : e.key.startsWith(k) ? 6 : new RegExp('\\b' + words[0].replace(/\./g, '\\.')).test(e.key) ? 3 : 0) + e.rank - e.key.length / 200 }; }).filter(Boolean).sort((a, b) => b.s - a.s).slice(0, n).map((r) => r.e);
}
const metres = (t) => { const x = t.match(/(\d+(?:\.\d+)?)\s*(m\b|metres?|meters?|ft\b|feet|foot)/); if (!x) return null; const v = +x[1] * (/^f/.test(x[2]) ? 0.3048 : 1); return Math.max(0, Math.round(v * 100) / 100); };
export const TOP = 5;
const CAUSE = [['power', /power|electric|black ?out/], ['mains', /mains|(without|no|lose|lost|losing) water/], ['cutoff', /cut off|reach/], ['closed', /closed?|shut|blocked/], ['flood', /flood|wet|under ?water|water in|hit|sandy/]];

/** Turns typed text into one intent, or null when nothing matches. */
export function parse(text, index) {
  const t = norm(text), asked = metres(t), lvl = asked === null ? null : Math.min(TOP, asked), capped = asked > TOP; if (!t) return null;
  const top = (s, kinds) => search(index.filter((e) => kinds.includes(e.kind)), s, 1)[0];
  if (/^(clear|reset|undo|start again|stop)( everything| all| the city| the map)?$/.test(t)) return { do: 'clear' };
  const ask = /^(how many|which|what|where|is|are|does|will|when|list)\b/.test(t) || /\?\s*$/.test(text);
  if (ask) {
    if (/tide|water level|harbou?r/.test(t) && !/flood|wet|under water/.test(t)) return { do: 'tide' };
    const one = t.match(/^(?:is|are)\s+(?:the )?(.+?)\s+(?:closed|open|shut|blocked|flooded)$/), st = one && top(one[1], ['street']); if (st) return { do: 'status', street: st };
    // The thing being asked about is the one named first: "buildings lose power" is about buildings.
    const kind = Object.keys(THINGS).map((k) => [k, t.search(THINGS[k])]).filter((x) => x[1] >= 0).sort((a, b) => a[1] - b[1])[0]?.[0], cause = CAUSE.find((c) => c[1].test(t))?.[0];
    if (/lowest|first/.test(t) && (cause === 'flood' || !cause)) return { do: 'first', kind: kind || 'building' };
    if (kind && cause && (kind === 'building' || cause === 'flood' || (kind === 'street' && cause === 'closed') || (kind === 'hydrant' && cause === 'mains'))) return { do: 'count', kind, cause, level: lvl, capped, sandy: /sandy/.test(t) };
    return null;
  }
  if (/sandy/.test(t)) return { do: /peak|height|worst/.test(t) ? 'peak' : 'sandy' };
  if (lvl !== null && /flood|water|level|surge|tide|ri[sz]e|raise|harbou?r|sea/.test(t)) return { do: 'level', level: lvl, capped };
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
export const between = (city, segs, [a, b]) => { const A = norm(a), B = norm(b); return segs.filter((i) => { const f = norm(city.segs[i].f), t = norm(city.segs[i].t); return (f.includes(A) && t.includes(B)) || (f.includes(B) && t.includes(A)); }); };
