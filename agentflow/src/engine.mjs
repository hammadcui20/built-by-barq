import { now, newId } from './db.mjs';
import { createHash } from 'node:crypto';
import { toolbox, check, ToolError, released } from './tools.mjs';
import { explain } from './claude.mjs';
import { request as http } from './net.mjs';

export const MAX_TURNS = 24, MAX_CALLS = 60;
export class Conflict extends Error {}

export function createEngine({ db, brain, notify = () => {}, mailHook = process.env.AGENTFLOW_MAIL_WEBHOOK }) {
  const busy = new Set(), queue = [], calling = new Set(), mail = !!mailHook; let active = 0;
  const box = () => toolbox(db);
  const run = (id) => { const r = db.get('select * from runs where id = ?', id); if (r) for (const k of ['agent', 'request', 'messages']) r[k] = JSON.parse(r[k]); return r; };
  const steps = (id) => db.all('select * from steps where run_id = ? order by id', id).map((s) => ({ ...s, input: JSON.parse(s.input), output: s.output && JSON.parse(s.output) }));
  const setRun = (id, v) => { const k = Object.keys(v); db.run(`update runs set ${k.map((x) => `${x} = ?`).join(', ')}, updated = ? where id = ?`, ...k.map((x) => v[x]), now(), id); };
  const finish = (s, output) => db.run('update steps set status = ?, output = ?, finished = ? where id = ?', output.error ? 'refused' : 'done', JSON.stringify(output), now(), s.id);
  const live = (id) => db.get('select status from runs where id = ?', id)?.status === 'running';

  function start(agentId, request, { source, by, externalId = null }) {
    const id = newId('run'); let made = id;
    db.tx(() => {
      const a = db.get('select * from agents where id = ? and archived = 0', agentId); if (!a) throw new Conflict('That agent no longer exists.'); if (!a.active) throw new Conflict(`${a.name} is paused. Turn it on first.`);
      const dup = externalId && db.get('select id from runs where agent_id = ? and external_id = ?', agentId, externalId); if (dup) { made = dup.id; return; }
      db.insert('runs', { id, agent_id: a.id, agent: JSON.stringify({ name: a.name, department: a.department, playbook: a.playbook, instructions: a.instructions, tools: JSON.parse(a.tools) }), status: 'running', request: JSON.stringify(request), source, external_id: externalId, brain: brain.id, created: now(), updated: now() });
      db.log(by.kind, by.name, source === 'schedule' ? 'started a scheduled run' : source === 'webhook' ? 'sent a request' : 'started a run', { subject: a.name, run: id, detail: request.text ? { from: request.email, subject: request.subject } : null });
    });
    if (made === id) advance(id); notify(); return made;
  }
  function advance(id) { if (busy.has(id) || queue.includes(id)) return; queue.push(id); pump(); }
  function pump() { while (active < 4 && queue.length) { const id = queue.shift(); active++; busy.add(id); work(id).catch((e) => fail(id, e)).finally(() => { active--; busy.delete(id); notify(); if (live(id) && ready(id)) advance(id); pump(); }); } }
  const ready = (id) => !steps(id).some((s) => s.status === 'asking' || calling.has(s.id));
  function fail(id, e) { db.tx(() => { if (!live(id)) return; const why = explain(e); setRun(id, { status: 'failed', outcome: why }); db.log('system', 'AgentFlow', 'stopped a run after a fault', { subject: run(id).agent.name, run: id, detail: { reason: why } }); }); }

  async function work(id) {
    for (;;) {
      if (!live(id)) return; const r = run(id);
      for (const s of steps(id).filter((x) => x.status === 'todo' || (x.status === 'started' && !calling.has(x.id)))) { if (!live(id)) return; await take(r, s); notify(); }
      const all = steps(id); if (all.some((s) => s.status === 'asking')) { db.tx(() => { if (live(id)) setRun(id, { status: 'waiting' }); }); return; } if (all.some((s) => calling.has(s.id))) return; // an approved call is still on its way back
      if (r.turns >= MAX_TURNS || all.length >= MAX_CALLS) throw new Error('This run used every step it is allowed, so it was stopped.');
      const next = await brain.next(r, all, (m) => { r.messages = m; });
      db.tx(() => {
        if (!live(id)) return; setRun(id, { turns: r.turns + 1, messages: JSON.stringify(r.messages), agent: JSON.stringify(r.agent) });
        for (const c of next.calls) db.insert('steps', { run_id: id, turn: r.turns + 1, call_id: c.id, tool: c.name, input: JSON.stringify(c.input ?? {}), status: 'todo', created: now() });
        if (!next.calls.length) { setRun(id, { status: 'done', outcome: next.text || 'Finished.' }); db.log('agent', r.agent.name, 'finished a run', { run: id, detail: { outcome: next.text } }); }
      }); notify();
    }
  }

  /** The gate. Every tool call passes through here, whichever planner made it. */
  async function take(r, s) {
    const t = box()[s.tool], granted = Object.hasOwn(r.agent.tools, s.tool) && r.agent.tools[s.tool], log = (action, detail) => db.log('agent', r.agent.name, action, { subject: t?.label || s.tool, run: r.id, detail });
    if (s.status === 'started') return db.tx(() => { finish(s, { error: 'The server stopped during this call, so nobody knows whether it went through. Check the other system before trying again.' }); log('lost track of a call', { input: s.input }); });
    const ctx = { db, run: r, approval: null, mail, step: s.id };
    try {
      if (!t || !granted) throw new ToolError('This agent is not allowed to use that tool.'); check(t.schema, s.input);
      if (t.sensitive) {
        const v = t.review(s.input, ctx), now_ = JSON.parse(db.get('select tools from agents where id = ?', r.agent_id).tools)[s.tool] || { mode: 'ask' };
        // The stricter of the rule when the run began and the rule now. Anything unusual always asks.
        const under = t.limit && [granted, now_].every((p) => p.mode === 'over' && v.amount < p.limit), reasons = [...v.must, ...(under ? [] : [granted, now_].some((p) => p.mode !== 'over') ? [] : [`The total is at or above the limit set for ${r.agent.name}.`])];
        if (v.must.length || !under) return db.tx(() => { const id = newId('apr'); db.insert('approvals', { id, run_id: r.id, step_id: s.id, tool: s.tool, review: JSON.stringify({ ...v, must: reasons }), status: 'waiting', created: now() }); db.run("update steps set status = 'asking' where id = ?", s.id); log('asked for approval', { to: v.to, reasons }); });
        if (!t.slow) { db.tx(() => { finish(s, t.run(s.input, ctx)); log('acted under its limit', { input: s.input, to: v.to }); }); return deliver(); }
      }
      if (t.slow) { db.tx(() => db.run("update steps set status = 'started' where id = ?", s.id)); const out = await t.run(s.input, ctx); return db.tx(() => { finish(s, out); log('used a tool', { input: s.input }); }); }
      db.tx(() => { finish(s, t.run(s.input, ctx)); log('used a tool', { input: s.input }); });
    } catch (e) { if (!(e instanceof ToolError)) throw e; db.tx(() => { finish(s, { error: e.message }); log('was refused', { input: s.input, reason: e.message }); }); }
  }

  /** What a reviewer is deciding on, worked out now. `seen` changes if anything they would be shown changes. */
  function look(a) {
    const t = box()[a.tool]; if (!t) throw new ToolError('This connection has been removed, so the call cannot be made.'); const input = JSON.parse(db.get('select input from steps where id = ?', a.step_id).input), v = t.review(input, { db, run: run(a.run_id), step: a.step_id });
    return { v, seen: createHash('sha256').update(JSON.stringify([v, input])).digest('base64url') };
  }
  /** One decision per approval. The words can be edited by the person; the amount and the recipient cannot. */
  async function decide(id, by, { decision, note = '', subject, message, seen }) {
    const a = db.get('select * from approvals where id = ?', id); if (!a) throw new Conflict('That approval no longer exists.');
    const s = steps(a.run_id).find((x) => x.id === a.step_id), r = run(a.run_id), t = box()[a.tool]; let slow = null; note = String(note).trim().slice(0, 1000);
    if (!['approve', 'back', 'reject'].includes(decision)) throw new Conflict('Choose approve, send back or reject.'); if (decision === 'back' && !note) throw new ToolError('Say what should change.');
    db.tx(() => {
      const claim = db.run("update approvals set status = ?, decided_by = ?, decided = ?, note = ? where id = ? and status = 'waiting'", { approve: 'approved', back: 'sent back', reject: 'rejected' }[decision], by, now(), note || null, id);
      if (claim.changes !== 1) throw new Conflict(`Already ${db.get('select status from approvals where id = ?', id).status}${a.decided_by ? ` by ${a.decided_by}` : ''}.`);
      const label = t?.label || a.tool, input = { ...s.input }, edits = {};
      if (decision === 'approve') {
        const at = look(a); if (at.seen !== seen) throw new Conflict('Something here changed after you opened it. Look at it again, then decide.');
        for (const [k, v] of Object.entries({ subject, message })) if (typeof v === 'string' && k in input && v.trim() !== input[k].trim()) { edits[k] = { from: input[k], to: v.trim() }; input[k] = v.trim(); }
        const ctx = { db, run: r, approval: id, mail, step: s.id }; db.run('update approvals set review = ? where id = ?', JSON.stringify({ ...at.v, must: [...at.v.must, ...JSON.parse(a.review).must.filter((m) => /limit set for/.test(m))] }), id);
        db.log('person', by, 'approved', { subject: label, run: r.id, detail: { to: at.v.to, amount: at.v.amount, call: at.v.call, note: note || undefined, ...(Object.keys(edits).length && { edits }) } });
        if (t.slow) { db.run("update steps set status = 'started' where id = ?", s.id); calling.add(s.id); slow = { input, ctx }; } else finish(s, t.run(input, ctx));
      } else {
        db.log('person', by, decision === 'back' ? 'sent back' : 'rejected', { subject: label, run: r.id, detail: note ? { note } : null });
        finish(s, decision === 'back' ? { error: 'A reviewer sent this back. Make the change they ask for, then try again.', sent_back: true, note } : { error: 'A reviewer rejected this.', note });
      }
      if (decision === 'reject') { withdraw(r.id); setRun(r.id, { status: 'rejected', outcome: note ? `Rejected by ${by}: ${note}` : `Rejected by ${by}.` }); }
      else if (r.status === 'waiting') setRun(r.id, { status: 'running' });
    });
    let error = null; if (slow) { let out; try { out = await t.run(slow.input, slow.ctx); } catch (e) { out = { error: e.message }; } calling.delete(s.id); error = out.error || null; db.tx(() => { finish(s, out); db.log('agent', r.agent.name, out.error ? 'was refused' : 'used a tool', { subject: t.label, run: r.id, detail: out.error ? { reason: out.error } : { input: slow.input } }); }); }
    deliver(); if (live(r.id)) advance(r.id); notify(); return { error, released: db.get('select count(*) n from outbox where run_id = ?', r.id).n };
  }
  const withdraw = (runId) => { db.run("update approvals set status = 'withdrawn' where run_id = ? and status = 'waiting'", runId); db.run("update steps set status = 'refused', output = ?, finished = ? where run_id = ? and status in ('asking', 'todo')", JSON.stringify({ error: 'The run was stopped.' }), now(), runId); };
  function stop(id, by) { db.tx(() => { const r = run(id); if (!r || !['running', 'waiting'].includes(r.status)) throw new Conflict('This run has already finished.'); withdraw(id); setRun(id, { status: 'stopped', outcome: `Stopped by ${by}.` }); db.log('person', by, 'stopped a run', { subject: r.agent.name, run: id }); }); notify(); }
  function retry(id, by) { db.tx(() => { const r = run(id); if (r?.status !== 'failed') throw new Conflict('Only a run that failed can be tried again.'); setRun(id, { status: 'running', outcome: null }); db.log('person', by, 'tried a run again', { subject: r.agent.name, run: id }); }); advance(id); notify(); }

  /** Approved messages go to the outbox. Those approved while an email service was connected are queued for it; the rest are held until a person says what to do. */
  let sending = false;
  async function deliver() {
    if (!mailHook || sending) return; sending = true;
    try { for (let m; (m = db.get("select * from outbox where status = 'queued' order by created, id limit 1"));) {
      const attachment = m.attachment && (db.get('select * from quotes where id = ?', m.attachment) || db.get('select * from orders where id = ?', m.attachment)); let status = 'delivered', error = null;
      try { const r = await http(mailHook, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': m.id }, body: JSON.stringify({ id: m.id, to: m.recipient, subject: m.subject, text: m.body, attachment: attachment && { ...attachment, lines: JSON.parse(attachment.lines) } }) }); if (r.status >= 300) throw new Error(`The email service answered ${r.status}.`); } catch (e) { status = 'failed'; error = e.message; }
      db.tx(() => { db.run('update outbox set status = ?, error = ? where id = ?', status, error, m.id); if (status === 'delivered') released(db, m); db.log('system', 'AgentFlow', status === 'delivered' ? 'passed a message to the email service' : 'could not deliver a message', { subject: m.recipient, run: m.run_id, detail: error ? { error } : null }); });
    } } finally { sending = false; notify(); }
  }
  function settle(id, by, what) {
    db.tx(() => {
      const m = db.get('select * from outbox where id = ?', id); if (!m) throw new Conflict('That message no longer exists.'); if (!['held', 'failed'].includes(m.status)) throw new Conflict('This message has already been dealt with.'); if (what === 'send' && !mail) throw new Conflict('No email service is connected.');
      db.run('update outbox set status = ?, error = null where id = ?', { send: 'queued', sent: 'by hand', discard: 'discarded' }[what], id); if (what === 'sent') released(db, m);
      if (what === 'discard' && m.attachment) for (const t of ['quotes', 'orders']) db.run(`update ${t} set status = 'discarded' where id = ?`, m.attachment);
      db.log('person', by, { send: 'released a message', sent: 'marked a message as sent by hand', discard: 'discarded a message' }[what], { subject: m.recipient, run: m.run_id, detail: { subject: m.subject } });
    }); deliver(); notify();
  }
  function tick(d = new Date()) {
    deliver();
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, time = d.toTimeString().slice(0, 5);
    for (const a of db.all('select * from agents where active = 1 and archived = 0 and daily is not null and daily <= ? and (last_daily is null or last_daily < ?)', time, day)) { db.run('update agents set last_daily = ? where id = ?', day, a.id); start(a.id, { text: '' }, { source: 'schedule', by: { kind: 'system', name: 'AgentFlow' } }); }
  }
  const resume = () => { for (const r of db.all("select id from runs where status = 'running'")) advance(r.id); deliver(); };
  const idle = async () => { while (active || queue.length || sending) await new Promise((r) => setTimeout(r, 5)); };
  return { start, decide, look, settle, stop, retry, tick, resume, idle, run, steps, box, deliver, mail };
}
