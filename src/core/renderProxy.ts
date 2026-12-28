/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// What a rendered page may reach. A page asks for scripts, images and data of its own accord, follows redirects
// and opens WebSockets, and the browser looks names up itself, so nothing checked beforehand holds. The browser
// is therefore given one way out: this proxy, on this computer, which judges the address it connects to.
import http from 'node:http';
import net from 'node:net';
import type { Duplex } from 'node:stream';
import { isInternalHost } from './extract.js';
import { guardedLookup, refusal, type Whose } from './netGuard.js';

export interface RenderProxy { server: string; /** Hosts refused, each once. */ refused: string[]; close: () => Promise<void> }

/** `ownHost`: the property's, reached wherever it is; null when the page belongs to nobody and may reach nothing private. */
export async function startRenderProxy(ownHost: string | null): Promise<RenderProxy> {
  const refused = new Set<string>(), open = new Set<Duplex>();
  const whose = (host: string): Whose => (ownHost && isInternalHost(host, ownHost) ? 'own' : 'other');
  const keep = (s: Duplex): void => { open.add(s); s.on('close', () => open.delete(s)); s.on('error', () => s.destroy()); };
  const note = (host: string, e: unknown): void => { if ((e as { code?: string }).code === 'EBLOCKEDADDRESS') refused.add(host); };
  const server = http.createServer((req, res) => {
    let u: URL; try { u = new URL(req.url ?? ''); } catch { res.writeHead(400).end(); return; }
    const host = u.hostname.replace(/^\[|\]$/g, ''), fail = (e: unknown): void => { note(host, e); if (!res.headersSent) res.writeHead(502); res.end(); };
    if (u.protocol !== 'http:') { res.writeHead(400).end(); return; }
    const no = refusal(host, whose(host)); if (no) { fail(no); return; }
    const headers = { ...req.headers }; delete headers['proxy-connection']; delete headers['proxy-authorization'];
    // A reply is whatever the site chose to send. Anything thrown in here would end the whole server, so each step answers 502 instead.
    let out: http.ClientRequest; try { out = http.request({ host, port: u.port || 80, path: u.pathname + u.search, method: req.method, headers, agent: false, lookup: guardedLookup(whose(host)) as net.LookupFunction }, r => {
      try { res.writeHead(r.statusCode ?? 502, r.rawHeaders); } catch (e) { r.destroy(); fail(e); return; } // a status such as 099
      r.pipe(res); r.on('error', () => res.destroy());
    }); } catch (e) { fail(e); return; }
    out.on('socket', keep); out.on('error', fail); res.on('close', () => out.destroy()); req.pipe(out);
  });
  // https and every WebSocket: a tunnel to the address judged, and the browser speaks to the site through it.
  server.on('connect', (req, client: Duplex, head: Buffer) => {
    keep(client);
    const m = /^(.+):(\d+)$/.exec(req.url ?? ''), host = m?.[1].replace(/^\[|\]$/g, '') ?? '', fail = (e: unknown): void => { note(host, e); client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); };
    if (!m || Number(m[2]) < 1 || Number(m[2]) > 65535) { fail({}); return; }
    const no = refusal(host, whose(host)); if (no) { fail(no); return; }
    const far = net.connect({ host, port: Number(m[2]), lookup: guardedLookup(whose(host)) as net.LookupFunction });
    let up = false; keep(far);
    far.on('error', e => { if (!up) fail(e); else client.destroy(); });
    far.on('connect', () => { up = true; client.write('HTTP/1.1 200 Connection Established\r\n\r\n'); if (head.length) far.write(head); far.pipe(client); client.pipe(far); });
    client.on('close', () => far.destroy()); far.on('close', () => client.destroy());
  });
  server.on('connection', keep);
  await new Promise<void>((ok, bad) => { server.once('error', bad); server.listen(0, '127.0.0.1', ok); });
  return {
    server: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`,
    get refused() { return [...refused]; },
    close: () => new Promise(done => { server.close(() => done()); for (const s of open) s.destroy(); }),
  };
}
