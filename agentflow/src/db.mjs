import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { seed } from './sample.mjs';

export const now = () => new Date().toISOString();
export const newId = (p) => `${p}_${randomBytes(6).toString('hex')}`;

const SCHEMA = `
create table if not exists settings (key text primary key, value text not null);
create table if not exists products (sku text primary key, name text not null, noun text not null, unit integer not null, on_hand integer not null, on_order integer not null default 0, reorder_at integer not null default 0, reorder_to integer not null default 0, lead_days integer not null default 0, breaks text not null default '[]', supplier text);
create table if not exists customers (email text primary key, name text not null, company text, discount real not null default 0, terms integer not null default 30);
create table if not exists suppliers (name text primary key, email text not null);
create table if not exists invoices (id text primary key, email text not null, amount integer not null, due text not null, paid integer not null default 0, reminded text);
create table if not exists agents (id text primary key, name text not null, department text not null, playbook text not null, instructions text not null, tools text not null, daily text, last_daily text, active integer not null default 1, archived integer not null default 0, token text not null, created text not null, updated text not null);
create table if not exists runs (id text primary key, agent_id text not null, agent text not null, status text not null, request text not null, source text not null, external_id text, brain text not null, messages text not null default '[]', turns integer not null default 0, outcome text, created text not null, updated text not null, unique (agent_id, external_id));
create table if not exists steps (id integer primary key autoincrement, run_id text not null, turn integer not null, call_id text not null, tool text not null, input text not null, status text not null, output text, created text not null, finished text, unique (run_id, call_id));
create table if not exists approvals (id text primary key, run_id text not null, step_id integer not null, tool text not null, review text not null, status text not null, decided_by text, decided text, note text, created text not null);
create table if not exists quotes (id text primary key, run_id text not null, email text not null, name text, company text, known integer not null, lines text not null, subtotal integer not null, discount_pct real not null, discount integer not null, tax_pct real not null, tax integer not null, total integer not null, currency text not null, valid_until text not null, note text, status text not null, created text not null);
create table if not exists orders (id text primary key, run_id text not null, supplier text not null, email text not null, lines text not null, status text not null, created text not null);
create table if not exists outbox (id text primary key, run_id text not null, approval_id text, recipient text not null, subject text not null, body text not null, attachment text, about text, status text not null, error text, created text not null);
create table if not exists tasks (id text primary key, run_id text, department text not null, title text not null, detail text, done integer not null default 0, created text not null);
create table if not exists connections (id text primary key, name text not null, slug text not null unique, method text not null, url text not null, about text not null, auth_header text, auth_env text, created text not null);
create table if not exists events (n integer primary key, at text not null, kind text not null, actor text not null, action text not null, subject text, run_id text, detail text, prev text not null, hash text not null);
create trigger if not exists events_no_update before update on events begin select raise(abort, 'The audit log cannot be changed'); end;
create trigger if not exists events_no_delete before delete on events begin select raise(abort, 'The audit log cannot be changed'); end;
create index if not exists steps_run on steps (run_id); create index if not exists events_run on events (run_id); create index if not exists approvals_status on approvals (status);
`;

const GENESIS = '0'.repeat(64);
const digest = (e) => createHash('sha256').update(JSON.stringify([e.n, e.at, e.kind, e.actor, e.action, e.subject, e.run_id, e.detail, e.prev])).digest('hex');

export function open(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const raw = new DatabaseSync(file);
  raw.exec('pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 3000;'); raw.exec(SCHEMA);
  const cache = new Map(), st = (sql) => cache.get(sql) || cache.set(sql, raw.prepare(sql)).get(sql);
  let depth = 0;
  const db = {
    raw,
    get: (sql, ...a) => st(sql).get(...a) || null, all: (sql, ...a) => st(sql).all(...a), run: (sql, ...a) => st(sql).run(...a),
    insert(table, row) { const k = Object.keys(row); return db.run(`insert into ${table} (${k.join(', ')}) values (${k.map(() => '?').join(', ')})`, ...k.map((x) => row[x] === undefined ? null : row[x])); },
    // Everything inside happens, or none of it does. Nested calls join the outer one.
    tx(fn) { if (depth) return fn(); depth++; raw.exec('begin immediate'); try { const v = fn(); raw.exec('commit'); return v; } catch (e) { raw.exec('rollback'); throw e; } finally { depth--; } },
    setting: (k) => { const r = db.get('select value from settings where key = ?', k); return r ? JSON.parse(r.value) : null; },
    set: (k, v) => db.run('insert into settings (key, value) values (?, ?) on conflict (key) do update set value = excluded.value', k, JSON.stringify(v)),
    // Each entry carries the fingerprint of the one before it, so a changed or missing entry breaks the chain.
    log(kind, actor, action, { subject = null, run = null, detail = null } = {}) {
      const last = db.get('select n, hash from events order by n desc limit 1');
      const e = { n: (last?.n || 0) + 1, at: now(), kind, actor, action, subject, run_id: run, detail: detail === null ? null : JSON.stringify(detail), prev: last?.hash || GENESIS };
      db.insert('events', { ...e, hash: digest(e) }); return e.n;
    },
    verify() {
      let prev = GENESIS, n = 0;
      for (const e of db.all('select * from events order by n')) { n++; if (e.n !== n || e.prev !== prev || digest(e) !== e.hash) return { ok: false, at: n, count: n - 1 }; prev = e.hash; }
      return { ok: true, count: n, head: prev };
    },
    nextNumber(prefix, table, from) { const r = db.get(`select max(cast(substr(id, ${prefix.length + 1}) as integer)) as n from ${table}`); return prefix + Math.max(from, (r?.n || 0) + 1); },
    close: () => raw.close(),
  };
  if (!db.all('pragma table_info(outbox)').some((c) => c.name === 'about')) raw.exec('alter table outbox add column about text'); // databases made before this column existed
  if (!db.setting('company')) db.tx(() => { seed(db); db.log('system', 'AgentFlow', 'started with sample data'); });
  return db;
}
