/*
 * The built-in planner, used when no Claude key is set. It is fixed rules, not AI, and the interface says so.
 * Each playbook is a generator that asks for one tool call at a time. After a pause or a restart it is replayed
 * from the recorded results, so it always picks up where it stopped.
 */
const WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, dozen: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100 };
const one = (w) => w.length > 3 ? w.replace(/(sh|ch|x)es$/, '$1').replace(/ves$/, 'f').replace(/s$/, '') : w;
const UNIT = /^(cm|mm|m|percent|days?|weeks?|months?|am|pm|people|staff|drawers?|doors?)$/, MONTH = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/, FILL = new Set(['x', 'of', 'your', 'the', 'more', 'new', 'and', 'with', 'units', 'unit', 'pcs']);

const date = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
/** Finds "12 oak desks 160 cm" style orders. Returns products it is sure of, and phrases it is not. */
export function readOrder(text, products) {
  const t = text.toLowerCase().replace(/(\d),(\d{3})\b/g, '$1$2').replace(/(\d)(cm|mm|x)\b/g, '$1 $2').match(/[a-z]+-\d+|[a-z]+-[a-z]+|\d+(?:\.\d+)?%?|[a-z]+|[.,;:!?\n]/g) || [];
  const cat = products.map((p) => ({ p, words: new Set(p.name.toLowerCase().match(/[a-z]+|\d+/g).map(one)), noun: one(p.noun) })), skus = new Map(products.map((p) => [p.sku.toLowerCase(), p]));
  const qty = (i) => { const w = t[i], next = t[i + 1] || ''; if (w === undefined) return 0; if (/^\d+$/.test(w)) return UNIT.test(next) || MONTH.test(next) || /^(cm|mm)$/.test(next) ? 0 : +w; return ['a', 'an'].includes(w) ? (WORDS[next] > 1 ? 0 : 1) : WORDS[w] || 0; };
  const sure = new Map(), unsure = [];
  for (let i = 0; i < t.length; i++) {
    const n = qty(i); if (!n || n > 100000) continue; const said = [], raw = [];
    for (let j = i + 1; j < t.length && raw.length < 8; j++) { if (/^[.,;:!?\n]$/.test(t[j])) break; if (t[j] === 'and' || t[j] === 'plus') break; if (qty(j) && !['a', 'an', 'four', 'one'].includes(t[j])) break; raw.push(t[j]); if (!FILL.has(t[j])) said.push(one(t[j])); }
    const code = said.find((w) => skus.has(w)); let best = [];
    if (code) best = [skus.get(code)];
    else { const like = cat.filter((c) => said.includes(c.noun)).map((c) => ({ p: c.p, hit: said.filter((w) => c.words.has(w)).length })), top = Math.max(0, ...like.map((c) => c.hit)); best = like.filter((c) => c.hit === top).map((c) => c.p); if (!like.length && n > 1 && raw.length && !/^(or|to|days?|weeks?|years?|%)/.test(raw[0])) unsure.push({ quantity: n, said: raw.slice(0, 3).join(' '), options: [] }); }
    if (best.length === 1) sure.set(best[0].sku, { sku: best[0].sku, quantity: (sure.get(best[0].sku)?.quantity || 0) + n }); else if (best.length) unsure.push({ quantity: n, said: raw.slice(0, 4).join(' '), options: best.map((p) => p.name) });
    if (best.length) i += 1;
  }
  return { lines: [...sure.values()], unsure };
}
const first = (n) => (n || '').trim().split(/\s+/)[0] || 'there', list = (a) => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`;

function* quotes({ request, products, company }) {
  const who = yield ['find_customer', {}], asked = readOrder(request.text, products), hi = `Hello ${first(who.name || request.name)},`, bye = `\n\nKind regards,\n${company.name}`, subject = `Re: ${request.subject || 'your request'}`;
  if (!asked.lines.length || asked.unsure.length) {
    const q = asked.unsure.map((u) => u.options.length ? `For the ${u.quantity} ${u.said}, did you mean ${u.options.length > 2 ? list(u.options.slice(0, -1)) + ' or ' + u.options.at(-1) : u.options.join(' or ')}?` : `We could not match “${u.quantity} ${u.said}” to anything we sell. Could you describe it another way?`);
    const r = yield ['send_reply', { subject, message: `${hi}\n\nThank you for getting in touch. Before we send a price, ${q.length ? `we would like to be sure of what you need.\n\n${q.join('\n')}` : 'could you tell us which products you need, and how many of each?'}${bye}` }];
    return r.error ? 'The reply was not sent.' : 'Asked the customer which products they need.';
  }
  let lines = asked.lines, pct = who.agreed_discount_percent || 0; for (const l of lines) yield ['check_stock', { search: l.sku }];
  const off = /(\d+(?:\.\d+)?)\s*(?:%|percent)/.exec(request.text), extra = off && +off[1] > pct ? `Customer asked for ${off[1]}% off.` : '';
  for (let round = 0; round < 6; round++) {
    const q = yield ['create_quote', { lines, discount_percent: pct, note: '' }]; if (q.error) break;
    const short = q.short_of_stock.map((s) => { const p = products.find((x) => x.sku === s.sku); return `We have ${s.on_hand} of the ${s.wanted} ${p.name} in stock. The rest would take about ${p.lead_days} days.`; });
    const sent = yield ['send_quote', { quote_id: q.quote_id, subject: `Quotation ${q.quote_id} from ${company.name}`, message: `${hi}\n\nThank you for your request. Quotation ${q.quote_id} is attached. The total is ${q.total}${who.agreed_discount_percent && pct === who.agreed_discount_percent ? `, with your ${pct}% discount included` : pct ? `, with a ${pct}% discount included` : ''}, and the price is held until ${date(q.valid_until)}.${short.length ? `\n\n${short.join('\n')}` : ''}\n\nReply to this email if you would like to go ahead or change anything.${bye}` }];
    if (!sent.error) return `Put quotation ${q.quote_id} for ${q.total} in the outbox.${extra ? ` ${extra}` : ''}`; if (!sent.sent_back) break;
    const d = /(\d+(?:\.\d+)?)\s*(?:%|percent)/.exec(sent.note), change = readOrder(sent.note, products).lines;
    if (!d && !change.length) { yield ['create_task', { title: `Finish quotation ${q.quote_id} by hand`, detail: `The reviewer wrote: ${sent.note}\n\nThe built-in rules can change a discount or a quantity, but not this.` }]; return `Left quotation ${q.quote_id} for a person, because the note needs judgement.`; }
    if (d) pct = +d[1]; for (const c of change) lines = lines.some((l) => l.sku === c.sku) ? lines.map((l) => l.sku === c.sku ? c : l) : [...lines, c];
  }
  yield ['create_task', { title: 'A quotation could not be finished', detail: request.text }]; return 'Left the request for a person to finish.';
}
function* restock({ company }) {
  const { products } = yield ['low_stock', {}]; if (!products.length) return 'Nothing is low, so no orders were needed.';
  const by = Map.groupBy(products, (p) => p.supplier), done = [];
  for (const [supplier, ps] of by) { const o = yield ['draft_order', { supplier, lines: ps.map((p) => ({ sku: p.sku, quantity: p.suggested_quantity })) }]; if (o.error) continue; const r = yield ['send_order', { order_id: o.order_id, subject: `Purchase order ${o.order_id} from ${company.name}`, message: `Hello,\n\nPlease supply the items on purchase order ${o.order_id}, attached, and confirm the delivery date.\n\nKind regards,\n${company.name}` }]; if (!r.error) done.push(o.order_id); else if (r.sent_back) yield ['create_task', { title: `Change purchase order ${o.order_id}`, detail: `The reviewer wrote: ${r.note}` }]; }
  return done.length ? `Put ${list(done)} in the outbox.` : 'No orders were approved.';
}
function* reminders({ company }) {
  const { invoices } = yield ['overdue_invoices', {}]; if (!invoices.length) return 'No invoices need a reminder.'; let n = 0;
  for (const v of invoices) { const r = yield ['send_reminder', { invoice_id: v.invoice_id, subject: `Invoice ${v.invoice_id} is past its due date`, message: `Hello ${first(v.customer)},\n\nInvoice ${v.invoice_id} for ${v.amount} was due on ${date(v.due)}. If you have already paid it, thank you, and please ignore this note. If not, could you let us know when to expect payment?\n\nKind regards,\n${company.name}` }]; if (!r.error) n++; else if (r.sent_back) yield ['create_task', { title: `Chase invoice ${v.invoice_id} by hand`, detail: `The reviewer wrote: ${r.note}` }]; if (v.days_late > 60) yield ['create_task', { title: `Call about invoice ${v.invoice_id}`, detail: `${v.days_late} days late.` }]; }
  return `Put ${n} of ${invoices.length} ${invoices.length === 1 ? 'reminder' : 'reminders'} in the outbox.`;
}
function* handover({ request, run }) { yield ['create_task', { title: `Request for ${run.agent.name}`, detail: request.text || 'Started by hand.' }]; return 'Left a task, because the built-in rules only know the three starting playbooks. Connect Claude to run your own instructions.'; }
const PLANS = { quotes, restock, reminders };

export function rulesBrain({ db }) {
  return { id: 'rules', async next(run, steps, save) {
    // The plan is replayed from the start each time, so it has to see the product list it began with, not today's.
    const [kept] = run.messages, products = kept?.products || db.all('select sku, name, noun, lead_days from products'); if (!kept) save([{ products }]);
    const plan = (PLANS[run.agent.playbook] || handover)({ request: run.request, run, company: db.setting('company'), products });
    let r = plan.next(); for (const s of steps) { if (r.done || r.value[0] !== s.tool) throw new Error('This run no longer matches its own record, so it was stopped.'); r = plan.next(s.output); } if (r.done) return { text: r.value, calls: [] };
    // A tool the owner has switched off is a refusal the plan can react to, not a crash.
    return { calls: [{ id: `r${steps.length + 1}`, name: r.value[0], input: r.value[1] }] };
  } };
}
