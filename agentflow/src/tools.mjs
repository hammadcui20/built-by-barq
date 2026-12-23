import { now, newId } from './db.mjs';
import { callOut } from './net.mjs';

/** A refusal the agent is meant to read and act on. Anything else thrown is a fault. */
export class ToolError extends Error {}
const S = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const str = (description) => ({ type: 'string', description }), int = (description) => ({ type: 'integer', description });
const LINES = { type: 'array', description: 'One entry per product', items: S({ sku: str('Product code from check_stock'), quantity: int('Whole number, 1 or more') }) };

export const money = (cents, currency) => new Intl.NumberFormat('en', { style: 'currency', currency }).format(cents / 100);
const unitFor = (p, q) => JSON.parse(p.breaks).reduce((u, [n, price]) => q >= n ? price : u, p.unit);
const product = (db, sku) => db.get('select * from products where sku = ?', String(sku).toUpperCase()) || fail(`There is no product with code ${sku}. Use check_stock to find the right one.`);
const fail = (m) => { throw new ToolError(m); };
const parse = (r, ...k) => { if (r) for (const x of k) r[x] = r[x] ? JSON.parse(r[x]) : null; return r; };
export const quoteOf = (db, id) => parse(db.get('select * from quotes where id = ?', id), 'lines');
export const orderOf = (db, id) => parse(db.get('select * from orders where id = ?', id), 'lines');
const openQuote = (db, id, run) => { const q = quoteOf(db, id); if (!q || q.run_id !== run.id) fail(`There is no quotation ${id} in this run.`); if (q.status !== 'draft') fail(`Quotation ${id} is ${q.status}, so it cannot be sent.`); return q; };
const openOrder = (db, id, run) => { const o = orderOf(db, id); if (!o || o.run_id !== run.id) fail(`There is no purchase order ${id} in this run.`); if (o.status !== 'draft') fail(`Purchase order ${id} is ${o.status}.`); return o; };
const lines = (list) => { if (!list.length) fail('Add at least one line.'); if (list.length > 40) fail('A document can hold 40 lines at most.'); const by = new Map(); for (const l of list) { if (!(l.quantity >= 1 && l.quantity <= 100000)) fail(`${l.quantity} is not a quantity that can be supplied.`); const k = String(l.sku).toUpperCase(); by.set(k, (by.get(k) || 0) + l.quantity); } return [...by].map(([sku, quantity]) => ({ sku, quantity })); };
const text = (v, max, what) => { const t = String(v).trim(); if (!t) fail(`The ${what} is empty.`); if (t.length > max) fail(`The ${what} is longer than ${max} characters.`); return t; };
const sender = (run) => run.request.email || fail('This run did not come from a customer, so there is nobody to reply to.');
const post = (db, ctx, m) => { const id = newId('msg'); db.insert('outbox', { id, run_id: ctx.run.id, approval_id: ctx.approval, recipient: m.to, subject: m.subject, body: m.body, attachment: m.attachment || null, about: m.about || m.attachment || null, status: ctx.mail ? 'queued' : 'held', created: now() }); return { to: m.to, message_id: id, in_outbox: true, ...(ctx.mail ? { note: 'Passed to the email service.' } : { note: 'Placed in the outbox. No email service is connected, so it has not been sent. Do not say that it was.' }) }; };
/** Called when a message has really gone out: by the email service, or because a person says they sent it. Only now do the records change. */
export function released(db, m) {
  if (!m.about) return; if (/^Q-/.test(m.about) && m.attachment) return db.run("update quotes set status = 'sent' where id = ?", m.about);
  const o = m.attachment && orderOf(db, m.about); if (o) { if (o.status !== 'approved') return; for (const l of o.lines) db.run('update products set on_order = on_order + ? where sku = ?', l.quantity, l.sku); return db.run("update orders set status = 'sent' where id = ?", o.id); }
  db.run('update invoices set reminded = ? where id = ?', now(), m.about);
}
/** Quantity already asked for in orders that have not gone out yet: approved, or waiting for a person. */
const pending = (db, sku, except = '') => db.all("select id, lines from orders o where id != ? and (status = 'approved' or (status = 'draft' and exists (select 1 from approvals a join steps s on s.id = a.step_id where a.status = 'waiting' and a.tool = 'send_order' and json_extract(s.input, '$.order_id') = o.id)))", except).reduce((n, o) => n + JSON.parse(o.lines).filter((l) => l.sku === sku).reduce((k, l) => k + l.quantity, 0), 0);
const chasing = (db, invoice, step = 0) => !!db.get("select 1 x from outbox where about = ? and status in ('held', 'queued', 'failed')", invoice) || !!db.get("select 1 x from approvals a join steps s on s.id = a.step_id where a.status = 'waiting' and a.tool = 'send_reminder' and s.id != ? and json_extract(s.input, '$.invoice_id') = ?", step, invoice);
const short = (db, q) => q.lines.map((l) => [l, product(db, l.sku).on_hand]).filter(([l, have]) => have < l.quantity);

/*
 * sensitive: nothing leaves until a person says yes, whatever the agent or its instructions say.
 * limit:     the action has an amount, so its owner may let small ones through.
 * review():  worked out here from the records, never from what the agent claims.
 */
export const TOOLS = {
  find_customer: {
    label: 'Look up the customer', about: 'Reads the customer list', group: 'Customers',
    description: 'Look up the person who sent this request in the customer list. Returns their company, agreed discount and payment terms, or says they are not on file.',
    schema: S({}), run(_, { db, run }) { const email = sender(run), c = db.get('select * from customers where email = ?', email.toLowerCase()); return c ? { on_file: true, email, name: c.name, company: c.company, agreed_discount_percent: c.discount, payment_terms_days: c.terms } : { on_file: false, email, name: run.request.name || null }; },
  },
  check_stock: {
    label: 'Check stock and price', about: 'Reads the stock list', group: 'Stock',
    description: 'Search the stock list by product code or words from the name. Returns the code, stock on hand, unit price, quantity price breaks and lead time in days. An empty search returns everything.',
    schema: S({ search: str('Product code or words from its name, such as "task chair"') }),
    run({ search }, { db }) {
      const w = search.toLowerCase().replace(/[^a-z0-9 -]/g, ' ').split(/\s+/).filter(Boolean).map((x) => x.length > 3 ? x.replace(/s$/, '') : x), cur = db.setting('company').currency;
      const hit = db.all('select * from products order by name').filter((p) => p.sku.toLowerCase() === search.trim().toLowerCase() || w.every((x) => `${p.sku} ${p.name}`.toLowerCase().includes(x)));
      return { products: hit.slice(0, 20).map((p) => ({ sku: p.sku, name: p.name, on_hand: p.on_hand, unit_price: money(p.unit, cur), price_breaks: JSON.parse(p.breaks).map(([n, u]) => `${n} or more: ${money(u, cur)}`), lead_time_days: p.lead_days })) };
    },
  },
  create_quote: {
    label: 'Prepare a quotation', about: 'Writes a draft that only your team can see', group: 'Sales',
    description: 'Prepare a draft quotation for the person who sent this request. Prices, price breaks, tax and totals come from the stock list and cannot be set. This sends nothing. Making a new one replaces the draft before it in this run.',
    schema: S({ lines: LINES, discount_percent: { type: 'number', description: 'Discount on the subtotal. Use the agreed discount from find_customer, or 0. Only go higher when a reviewer has asked for it.' }, note: str('A short note printed on the quotation, or an empty string') }),
    run(i, ctx) {
      const { db, run } = ctx, email = sender(run), co = db.setting('company'), c = db.get('select * from customers where email = ?', email.toLowerCase());
      if (!(i.discount_percent >= 0 && i.discount_percent <= 50)) fail('A discount must be between 0 and 50 percent.');
      const ls = lines(i.lines).map(({ sku, quantity }) => { const p = product(db, sku), unit = unitFor(p, quantity); return { sku: p.sku, name: p.name, quantity, unit, list: p.unit, total: unit * quantity }; });
      const subtotal = ls.reduce((n, l) => n + l.total, 0), discount = Math.round(subtotal * i.discount_percent / 100), tax = Math.round((subtotal - discount) * co.tax / 100), id = db.nextNumber('Q-', 'quotes', 1001);
      db.run("update quotes set status = 'replaced' where run_id = ? and status = 'draft'", run.id);
      db.insert('quotes', { id, run_id: run.id, email, name: c?.name || run.request.name || null, company: c?.company || null, known: c ? 1 : 0, lines: JSON.stringify(ls), subtotal, discount_pct: i.discount_percent, discount, tax_pct: co.tax, tax, total: subtotal - discount + tax, currency: co.currency, valid_until: new Date(Date.now() + co.validDays * 864e5).toISOString().slice(0, 10), note: i.note.trim().slice(0, 500) || null, status: 'draft', created: now() });
      const q = quoteOf(db, id); return { quote_id: id, total: money(q.total, q.currency), subtotal: money(subtotal, q.currency), discount: money(discount, q.currency), tax: money(tax, q.currency), valid_until: q.valid_until, lines: ls.map((l) => ({ sku: l.sku, name: l.name, quantity: l.quantity, unit_price: money(l.unit, q.currency) })), short_of_stock: short(db, q).map(([l, have]) => ({ sku: l.sku, wanted: l.quantity, on_hand: have })) };
    },
  },
  send_quote: {
    label: 'Send the quotation', about: 'Emails the quotation to the customer', group: 'Sales', sensitive: true, limit: true,
    description: 'Email a draft quotation to the person who sent this request. A person in the business may have to approve it first, and may send it back with a note. The quotation is attached, so do not repeat every line in the message.',
    schema: S({ quote_id: str('From create_quote, such as Q-1001'), subject: str('Email subject'), message: str('Plain text email to the customer') }),
    review(i, { db, run }) {
      const q = openQuote(db, i.quote_id, run), c = db.get('select discount from customers where email = ?', q.email.toLowerCase()), agreed = c?.discount || 0, must = [];
      if (!q.known) must.push('This customer is not on file.');
      if (q.discount_pct > agreed) must.push(`The ${q.discount_pct}% discount is above the ${agreed}% agreed with this customer.`);
      for (const [l, have] of short(db, q)) must.push(`${l.name}: ${l.quantity} asked for, ${have} in stock.`);
      return { to: q.email, amount: q.total, currency: q.currency, must, quote: q };
    },
    run(i, ctx) { const q = openQuote(ctx.db, i.quote_id, ctx.run); ctx.db.run("update quotes set status = 'approved' where id = ?", q.id); return post(ctx.db, ctx, { to: q.email, subject: text(i.subject, 200, 'subject'), body: text(i.message, 5000, 'message'), attachment: q.id }); },
  },
  send_reply: {
    label: 'Reply to the customer', about: 'Emails the person who wrote in', group: 'Customers', sensitive: true,
    description: 'Email the person who sent this request, for example to ask which product they mean or to say that something cannot be supplied. It can only go to them. A person in the business approves it first.',
    schema: S({ subject: str('Email subject'), message: str('Plain text email') }),
    review: (_, { run }) => ({ to: sender(run), must: [] }),
    run: (i, ctx) => post(ctx.db, ctx, { to: sender(ctx.run), subject: text(i.subject, 200, 'subject'), body: text(i.message, 5000, 'message') }),
  },
  low_stock: {
    label: 'Find low stock', about: 'Reads the stock list', group: 'Stock',
    description: 'List products at or below their reorder level, counting stock already on order or waiting to be ordered, with the supplier and the quantity needed to reach the target level.',
    schema: S({}), run: (_, { db }) => ({ products: db.all('select * from products order by supplier, name').map((p) => ({ ...p, on_order: p.on_order + pending(db, p.sku) })).filter((p) => p.on_hand + p.on_order <= p.reorder_at).map((p) => ({ sku: p.sku, name: p.name, on_hand: p.on_hand, on_order: p.on_order, reorder_level: p.reorder_at, suggested_quantity: p.reorder_to - p.on_hand - p.on_order, supplier: p.supplier })).filter((p) => p.suggested_quantity > 0) }),
  },
  draft_order: {
    label: 'Draft a purchase order', about: 'Writes a draft that only your team can see', group: 'Stock',
    description: 'Prepare a draft purchase order for one supplier. This sends nothing.',
    schema: S({ supplier: str('Supplier name from low_stock'), lines: LINES }),
    run(i, { db, run }) {
      const s = db.get('select * from suppliers where name = ?', i.supplier) || fail(`There is no supplier called ${i.supplier}.`), ls = lines(i.lines).map(({ sku, quantity }) => { const p = product(db, sku); if (p.supplier !== s.name) fail(`${p.name} is supplied by ${p.supplier}, not ${s.name}.`); return { sku: p.sku, name: p.name, quantity }; }), id = db.nextNumber('PO-', 'orders', 501);
      db.insert('orders', { id, run_id: run.id, supplier: s.name, email: s.email, lines: JSON.stringify(ls), status: 'draft', created: now() }); return { order_id: id, supplier: s.name, lines: ls };
    },
  },
  send_order: {
    label: 'Send the purchase order', about: 'Emails the order to the supplier', group: 'Stock', sensitive: true,
    description: 'Email a draft purchase order to its supplier. A person in the business approves it first.',
    schema: S({ order_id: str('From draft_order, such as PO-501'), subject: str('Email subject'), message: str('Plain text email to the supplier') }),
    review(i, { db, run }) { const o = openOrder(db, i.order_id, run), must = []; for (const l of o.lines) { const p = product(db, l.sku), coming = p.on_order + pending(db, l.sku, o.id); if (coming && p.on_hand + coming + l.quantity > p.reorder_to) must.push(`${p.name}: ${coming} already on order or waiting to be ordered. This would go above your target of ${p.reorder_to}.`); } return { to: o.email, must, order: o }; },
    run(i, ctx) { const o = openOrder(ctx.db, i.order_id, ctx.run); ctx.db.run("update orders set status = 'approved' where id = ?", o.id); return post(ctx.db, ctx, { to: o.email, subject: text(i.subject, 200, 'subject'), body: text(i.message, 5000, 'message'), attachment: o.id }); },
  },
  overdue_invoices: {
    label: 'Find overdue invoices', about: 'Reads the invoice list', group: 'Finance',
    description: 'List unpaid invoices past their due date that have had no reminder in the last 7 days.',
    schema: S({}), run: (_, { db }) => ({ invoices: db.all('select i.*, c.name, c.company from invoices i left join customers c on c.email = i.email where paid = 0 and due < ? and (reminded is null or reminded < ?) order by due', now().slice(0, 10), new Date(Date.now() - 7 * 864e5).toISOString()).filter((r) => !chasing(db, r.id)).map((r) => ({ invoice_id: r.id, customer: r.name, company: r.company, amount: money(r.amount, db.setting('company').currency), due: r.due, days_late: Math.floor((Date.now() - Date.parse(r.due)) / 864e5) })) }),
  },
  send_reminder: {
    label: 'Send a payment reminder', about: 'Emails the customer on the invoice', group: 'Finance', sensitive: true,
    description: 'Email a payment reminder to the customer on an invoice. A person in the business approves it first.',
    schema: S({ invoice_id: str('From overdue_invoices, such as INV-2041'), subject: str('Email subject'), message: str('Plain text email') }),
    review(i, { db, step }) { const v = db.get('select * from invoices where id = ?', i.invoice_id) || fail(`There is no invoice ${i.invoice_id}.`); if (v.paid) fail(`Invoice ${v.id} has been paid. Do not chase it.`); const must = []; if (chasing(db, v.id, step)) must.push('Another reminder for this invoice is already waiting.'); if (v.reminded && Date.now() - Date.parse(v.reminded) < 7 * 864e5) must.push(`This customer was already reminded on ${v.reminded.slice(0, 10)}.`); return { to: v.email, amount: v.amount, currency: db.setting('company').currency, must, invoice: v }; },
    run(i, ctx) { const { to } = this.review(i, ctx); return post(ctx.db, ctx, { to, about: i.invoice_id, subject: text(i.subject, 200, 'subject'), body: text(i.message, 5000, 'message') }); },
  },
  create_task: {
    label: 'Leave a task for a person', about: 'Adds to your team’s task list', group: 'Team',
    description: 'Leave a task for a person in the business when something needs their judgement or cannot be done with the other tools.',
    schema: S({ title: str('What needs doing, in one line'), detail: str('What the person needs to know') }),
    run(i, { db, run }) { const id = newId('task'); db.insert('tasks', { id, run_id: run.id, department: run.agent.department, title: text(i.title, 160, 'title'), detail: i.detail.trim().slice(0, 2000), created: now() }); return { task_id: id }; },
  },
};

/** Built-in tools plus one per connection. A connection that writes is always sensitive. */
export function toolbox(db) {
  const all = Object.assign(Object.create(null), TOOLS); // no inherited names, so "constructor" is not a tool
  for (const c of db.all('select * from connections order by name')) {
    const write = c.method !== 'GET';
    all[`api_${c.slug}`] = {
      label: c.name, about: `${c.method} ${new URL(c.url).host}`, group: 'Your connections', sensitive: write, connection: c.id,
      description: `${c.about} ${write ? 'This changes something in another system, so a person approves it first.' : 'Read only.'}`,
      schema: write ? S({ body: str('The JSON body to send, as text') }) : S({ query: { type: 'array', description: 'Query parameters, or an empty list', items: S({ name: str('Parameter name'), value: str('Parameter value') }) } }),
      review: (i) => { try { JSON.parse(i.body); } catch { fail('The body is not valid JSON.'); } return { to: new URL(c.url).host, must: [], body: i.body, call: `${c.method} ${c.url}`, connection: c.id }; },
      run: (i) => callOut(c, i).catch((e) => { throw new ToolError(e.message); }), slow: true,
    };
  }
  return all;
}

/** The API checks inputs against the schema too, but the server never relies on it. */
export function check(schema, v, at = 'input') {
  const t = schema.type, bad = (m) => fail(`${at} ${m}`);
  if (t === 'object') { if (!v || typeof v !== 'object' || Array.isArray(v)) bad('must be an object.'); for (const k of schema.required) if (!Object.hasOwn(v, k)) bad(`is missing "${k}".`); for (const k of Object.keys(v)) { if (!Object.hasOwn(schema.properties, k)) bad(`has an unknown field "${k}".`); check(schema.properties[k], v[k], k); } }
  else if (t === 'array') { if (!Array.isArray(v)) bad('must be a list.'); v.forEach((x, i) => check(schema.items, x, `${at} ${i + 1}`)); }
  else if (t === 'integer') { if (!Number.isInteger(v)) bad('must be a whole number.'); } else if (t === 'number') { if (typeof v !== 'number' || !Number.isFinite(v)) bad('must be a number.'); } else if (typeof v !== t) bad(`must be ${t === 'string' ? 'text' : t}.`);
}
