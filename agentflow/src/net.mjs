import http from 'node:http';
import https from 'node:https';
import { lookup as dns } from 'node:dns';
import { BlockList, isIP } from 'node:net';

// Addresses inside a network. An agent must not be able to reach them through a connection.
const block = new BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]]) block.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['::', 127], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) block.addSubnet(a, n, 'ipv6');
export function isPrivate(ip) { const m = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]+):([0-9a-f]+))$/i.exec(ip); if (m) ip = m[1] || [parseInt(m[2], 16) >> 8, parseInt(m[2], 16) & 255, parseInt(m[3], 16) >> 8, parseInt(m[3], 16) & 255].join('.'); return block.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4'); }
const allowPrivate = () => process.env.AGENTFLOW_ALLOW_PRIVATE === '1';

export class AddressError extends Error {}
export function checkUrl(value) {
  let u; try { u = new URL(value); } catch { throw new AddressError('Enter a full address, starting with https://'); }
  if (!/^https?:$/.test(u.protocol)) throw new AddressError('The address must start with https://'); if (u.username || u.password) throw new AddressError('Take the password out of the address. Use an environment variable instead.');
  const host = u.hostname.replace(/^\[|\]$/g, ''); if (!allowPrivate() && (isIP(host) ? isPrivate(host) : /(^|\.)(localhost|local|internal)$/i.test(host))) throw new AddressError('That address is inside your own network, so agents may not call it.');
  if (u.protocol === 'http:' && !allowPrivate()) throw new AddressError('Use https:// so the data is encrypted on the way.'); return u;
}

/** The address is checked as it is dialled, so a name cannot be swapped to an inside address after the check. */
export function request(url, { method = 'GET', headers = {}, body, timeout = 10000, max = 200000 } = {}) {
  return new Promise((ok, no) => {
    const u = checkUrl(url), lib = u.protocol === 'https:' ? https : http;
    const lookup = (host, o, cb) => dns(host, { ...o, all: true }, (e, list) => { if (e) return cb(e); const good = allowPrivate() ? list : list.filter((a) => !isPrivate(a.address)); if (!good.length) return cb(new Error('That address is inside your own network, so agents may not call it.')); return o.all ? cb(null, good) : cb(null, good[0].address, good[0].family); });
    const q = lib.request(u, { method, headers, lookup, signal: AbortSignal.timeout(timeout) }, (r) => { const parts = []; let n = 0; r.on('data', (d) => { n += d.length; if (n > max) { q.destroy(new Error('The answer was too large.')); return; } parts.push(d); }); r.on('end', () => ok({ status: r.statusCode, body: Buffer.concat(parts).toString('utf8') })); r.on('error', no); });
    q.on('error', (e) => no(e.name === 'TimeoutError' || e.name === 'AbortError' ? new Error(`No answer within ${timeout / 1000} seconds.`) : e)); q.end(body);
  });
}
export async function callOut(c, input) {
  const u = new URL(c.url); for (const { name, value } of input.query || []) u.searchParams.append(name, value);
  const headers = { accept: 'application/json', 'user-agent': 'AgentFlow' };
  if (c.auth_env) { const v = process.env[c.auth_env]; if (!v) throw new Error(`The environment variable ${c.auth_env} is not set on the server.`); headers[(c.auth_header || 'authorization').toLowerCase()] = v; }
  if (c.method !== 'GET') headers['content-type'] = 'application/json';
  const r = await request(u.href, { method: c.method, headers, body: c.method === 'GET' ? undefined : input.body });
  if (r.status >= 400) throw new Error(`${u.host} answered ${r.status}.`); return { status: r.status, body: r.body.slice(0, 20000) };
}
