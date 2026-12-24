import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildIndex, search, parse, between } from '../js/command.js';
const city = JSON.parse(readFileSync(new URL('./fixtures/lower-manhattan.json', import.meta.url)));
const ix = buildIndex(city, (k, i) => k === 'building' ? city.buildings[i].n || city.buildings[i].a || city.buildings[i].id : k === 'street' ? city.segs[i].n : city.assets[k][i].n);
const cases = [
  ['flood 3 m', { do: 'level', level: 3 }], ['flood the city to 10 ft', { do: 'level', level: 3.05 }], ['raise the water level to 2.5 metres', { do: 'level', level: 2.5 }], ['flood sandy peak', { do: 'peak' }], ['replay sandy', { do: 'sandy' }],
  ['how many buildings flood at 2 m?', { do: 'count', kind: 'building', level: 2 }], ['which hospitals flood in sandy', { do: 'count', kind: 'hospital', sandy: true }], ['what is the tide', { do: 'tide' }], ['which building floods first?', { do: 'first' }], ['clear', { do: 'clear' }],
];
for (const [t, want] of cases) test(`understands: ${t}`, () => { const got = parse(t, ix); assert.ok(got, 'no match'); for (const k in want) assert.equal(got[k], want[k], k); });
for (const [t, d, label] of [['close Wall Street', 'close', 'Wall Street'], ['close broadway', 'close', 'Broadway'], ['shut the wall st', 'close', 'Wall Street'], ['reopen Water St', 'open', 'Water Street'], ['burst the main under wall street', 'burst', 'Wall Street'], ['burst a main under Broadway', 'burst', 'Broadway'], ['water main break on Pearl Street', 'burst', 'Pearl Street']]) test(`understands: ${t}`, () => { const g = parse(t, ix); assert.equal(g?.do, d); assert.equal(g.street.label, label); });
test('asks about the right thing', () => {
  const p = (t) => parse(t, ix); assert.deepEqual([p('how many buildings lose power?').kind, p('how many buildings lose power?').cause], ['building', 'power']); assert.equal(p('is Wall Street closed?').do, 'status'); assert.equal(p('is Wall Street closed?').street.label, 'Wall Street');
  assert.deepEqual(p('which hospital floods first?'), { do: 'first', kind: 'hospital' }); assert.equal(p('clear Wall Street'), null); assert.equal(p('raise harbour to 3m').level, 3); assert.equal(p('flood 10 m').level, 5); assert.equal(p('flood 10 m').capped, true); assert.equal(p('how many homes are without water?').cause, 'mains'); assert.equal(p('how many schools lose power?'), null, 'not modelled, so not answered');
});
test('substations and fires', () => { assert.match(city.assets.substation[parse('cut power to seaport substation', ix).i].n, /Seaport/); assert.match(city.assets.substation[parse('take the cliff street substation offline', ix).i].n, /Cliff/); assert.match(city.buildings[parse('fire at Woolworth', ix).i].n, /Woolworth/); });
test('unknown places are refused, not guessed', () => { assert.equal(parse('close Oxford Street', ix).do, 'miss'); assert.equal(parse('fire at Buckingham Palace', ix).do, 'miss'); });
test('nonsense is not a command', () => { for (const t of ['make me a sandwich', '', '???', 'who is the mayor?']) assert.equal(parse(t, ix), null, t); });
test('search finds names, addresses and abbreviations', () => { assert.match(search(ix, 'one world')[0].label, /One World/); assert.equal(search(ix, 'wall st')[0].label, 'Wall Street'); assert.ok(search(ix, '233 broadway').length); });
test('a block between two streets', () => { const w = parse('close wall street between broad street and william street', ix); const s = between(city, w.street.segs, w.between); s.forEach((i) => assert.equal(city.segs[i].n, 'Wall Street')); });
