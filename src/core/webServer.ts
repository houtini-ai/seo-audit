/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { A4Report } from './reportA4.js';
import { saveUpload } from './uploads.js';
import { postedWorkbook, storedWorkbook, writeResearchWorkbook } from './research/workbooks.js';
import { writeDataExportAsync } from './dataExport.js';
import { WINDOW_DAYS } from './dashboardData.js';
import http from 'node:http';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { lstat, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { listLocalProperties } from './properties.js';
import { PACKAGE_VERSION, pinnedPackage } from './version.js';
import { PAID_CALLS } from './research/types.js';

/**
 * Local dashboard webserver — the "Phase 2" delivery surface. Serves the built dashboard
 * UI at http://127.0.0.1:PORT with live data from the property SQLite DBs, so the report
 * lives in a real browser tab: no MCP-App host cache, no iframe sandbox, native file
 * downloads, and a property switcher.
 *
 * Localhost-only by design. Binds 127.0.0.1 by default; a container sets
 * SAC_DASHBOARD_BIND=0.0.0.0 (so a published `127.0.0.1:PORT->PORT` host mapping can reach it)
 * and SAC_DASHBOARD_PORT to a fixed, publishable port. The Host-header allowlist below defeats DNS
 * rebinding from a browser, but it is NOT access control: bound to 0.0.0.0, any client that can
 * reach the port and sends `Host: localhost` is answered, so publish the port to 127.0.0.1 only
 * (`-p 127.0.0.1:8788:8788`). The advertised URL host stays 127.0.0.1 (SAC_DASHBOARD_URL_HOST
 * to override) — that is the address the user's browser actually reaches.
 */

/** Named server-side handlers the web UI may invoke via POST /api/call (allowlist). */
export type WebCallHandlers = Record<string, (args: Record<string, unknown>) => Promise<Record<string, unknown>>>;

export interface WebServerOptions {
  dataDir: () => string;
  /** Returns the built dashboard.html template (read per-request so rebuilds show without restart). */
  uiHtml: () => string;
  call: WebCallHandlers;
  /** Write the A4 report for one property (GET /report). Null = no data. Omitted = no report button. */
  report?: (siteUrl: string) => Promise<A4Report | null>;
  port?: number;
}

/** `server` is null when we adopted a dashboard another process already serves on the fixed port. */
interface RunningServer { server: http.Server | null; port: number; url: string }
let running: RunningServer | null = null;
/** Reports being written, by property. */
const reports = new Map<string, Promise<A4Report | null>>();
/** Headers of a download named after the domain and today's date. */
const downloadHeaders = (type: string, bytes: number, domain: string, what: string, ext: string): http.OutgoingHttpHeaders => ({
  'content-type': type, 'content-length': bytes, 'cache-control': 'no-store',
  'content-disposition': `attachment; filename="${domain.replace(/[^a-z0-9.-]/gi, '-')}-${what}-${new Date().toISOString().slice(0, 10)}${ext}"`,
});
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const EXPORT_FOLDER = 'seo-audit-export-';
/** A program closed part-way through a download leaves its folder, with a copy of the data in it. Those over a day old go. */
export async function sweepExports(dir = tmpdir()): Promise<void> {
  for (const f of await readdir(dir).catch(() => [] as string[])) {
    if (!f.startsWith(EXPORT_FOLDER)) continue;
    const p = path.join(dir, f);
    try { const s = await lstat(p); if (s.isDirectory() && Date.now() - s.mtimeMs > 86_400_000) await rm(p, { recursive: true, force: true }); } catch { /* another user's, or in use */ }
  }
}
/** Writes a file into its own folder, gone once sent: a second download can't touch this one, and no copy of the data stays behind. */
async function sendFile(res: http.ServerResponse, make: (dir: string) => Promise<{ file: string; name: string; what: string } | null>, none: object): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), EXPORT_FOLDER));
  try {
    const x = await make(dir);
    if (!x) return json(res, 409, none);
    const ext = path.extname(x.file);
    res.writeHead(200, downloadHeaders(ext === '.xlsx' ? XLSX : 'application/zip', statSync(x.file).size, x.name, x.what, ext));
    await pipeline(createReadStream(x.file), res);
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined); }
}
let starting: Promise<{ url: string; port: number }> | null = null;

/** DNS-rebinding / CSRF guard: only ever answer requests addressed to localhost itself.
 * A malicious page that rebinds its domain to 127.0.0.1 arrives with a foreign Host. */
function isLocalHostHeader(host: string | undefined): boolean {
  if (!host) return false;
  const bare = host.replace(/:\d+$/, '').toLowerCase();
  return bare === '127.0.0.1' || bare === 'localhost' || bare === '[::1]';
}

/** What the user replaces with their own volume: a process inside the container can see /data,
 * but never the name of the Docker volume mounted there. */
export const VOLUME_PLACEHOLDER = '<your-data-volume>';

/**
 * The one-line standalone dashboard container (README "Opening the dashboard"), on the same volume,
 * pinned to this server's version: an unpinned npx installs whatever is latest, which can be a
 * different release from the server and the job runner. --init forwards a stop signal to node.
 */
export function dashboardSidecarCmd(version: string | null = PACKAGE_VERSION, volume = VOLUME_PLACEHOLDER): string {
  return `docker run -d --init --name seo-audit-dashboard --restart unless-stopped -p 127.0.0.1:8788:8788 -e SAC_DATA_DIR=/data -e SAC_DASHBOARD_BIND=0.0.0.0 -e SAC_DASHBOARD_PORT=8788 -v ${volume}:/data node:22-slim npx -y -p ${pinnedPackage(version)} seo-audit-dashboard`;
}

export interface ContainerProbe { env: NodeJS.ProcessEnv; exists: (p: string) => boolean; read: (p: string) => string | null }
const realProbe = (): ContainerProbe => ({
  env: process.env,
  exists: (p) => { try { return existsSync(p); } catch { return false; } },
  read: (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } },
});

/** True when this process runs inside a container: Docker's /.dockerenv, Podman's
 * /run/.containerenv, or a container cgroup for PID 1. SAC_DATA_DIR=/data is deliberately NOT a
 * signal: a bare-metal Linux install may use /data too, and would then lose its working link. */
export function inContainer(probe: ContainerProbe = realProbe()): boolean {
  if (probe.exists('/.dockerenv') || probe.exists('/run/.containerenv')) return true;
  const cg = probe.read('/proc/1/cgroup');
  return !!cg && /docker|containerd|kubepods|libpod|lxc/i.test(cg);
}

/**
 * Can the user's browser open the advertised dashboard URL? On bare metal, always (it is the host's
 * own 127.0.0.1). Inside a container, only when the operator published a fixed port: bound to
 * 0.0.0.0 (SAC_DASHBOARD_BIND) on SAC_DASHBOARD_PORT, or named the reachable host explicitly
 * (SAC_DASHBOARD_URL_HOST). Otherwise the server sits on a random port inside the container (the
 * Docker MCP gateway's worker), and 127.0.0.1:<port> on the host reaches nothing.
 */
export function dashboardReachable(probe: ContainerProbe = realProbe()): boolean {
  if (!inContainer(probe)) return true;
  const e = probe.env;
  if (e.SAC_DASHBOARD_URL_HOST) return true;
  return e.SAC_DASHBOARD_BIND === '0.0.0.0' && Number(e.SAC_DASHBOARD_PORT) > 0;
}

/** What to say instead of an openable link when the dashboard runs where the host can't reach it. */
export function containerDashboardNote(siteUrl?: string, containerUrl?: string | null): string {
  const inner = containerUrl ? ` (${containerUrl})` : '';
  const target = siteUrl ? ` for ${siteUrl}` : '';
  const open = `http://127.0.0.1:8788/dashboard${siteUrl ? `?siteUrl=${encodeURIComponent(siteUrl)}` : ''}`;
  return `Running in a container: this link only works inside it${inner}. Run the dashboard sidecar on the same data volume, then open ${open}. Replace ${VOLUME_PLACEHOLDER} with the volume this MCP server mounts at /data (a process inside the container can't see its name):\n${dashboardSidecarCmd()}\nOr run get_dashboard${target} to see the dashboard in chat.`;
}

export { isGscProperty, isOwnedGscProperty, listLocalProperties } from './properties.js';

/** Is an Origin header (sent by a browser on every POST) one of this server's own localhost origins? */
function isLocalOrigin(origin: string): boolean {
  try { return isLocalHostHeader(new URL(origin).host); } catch { return false; }
}

/**
 * Identity proof for adopting a dashboard on the fixed port. The secret lives in the data dir
 * (0600), so only a process of the same user serving the SAME data dir can answer a nonce with the
 * right HMAC. Answering `/api/properties` with a list, the old test, adopted any service on the port,
 * and every dashboardUrl the MCP handed out then pointed at it.
 */
const SECRET_FILE = '.dashboard-secret';
function dashboardSecret(dataDir: string): Buffer {
  const file = path.join(dataDir, SECRET_FILE);
  try { const s = readFileSync(file); if (s.length >= 32) return s; } catch { /* create it */ }
  try { writeFileSync(file, randomBytes(32), { mode: 0o600, flag: 'wx' }); } catch { /* another process won the race */ }
  return readFileSync(file);
}
export const identityProof = (dataDir: string, nonce: string): string => createHmac('sha256', dashboardSecret(dataDir)).update(`seo-audit-dashboard:${nonce}`).digest('hex');

const json = (res: http.ServerResponse, status: number, body: unknown): void => {
  const s = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(s);
};

const readBody = (req: http.IncomingMessage, limit = 256 * 1024): Promise<string> =>
  new Promise((resolve, reject) => {
    let size = 0; const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => { size += c.length; if (size > limit) { reject(new Error('body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

export async function startDashboardServer(opts: WebServerOptions): Promise<{ url: string; port: number }> {
  if (running?.server) return { url: running.url, port: running.port };
  // An adopted dashboard belongs to another process, which may have exited since: check it is still
  // there (and still ours) before handing its link out again; otherwise bind the port ourselves.
  if (running && !running.server) {
    if (await isOurDashboard(running.port, opts.dataDir())) return { url: running.url, port: running.port };
    running = null;
  }
  if (starting) return starting; // concurrent callers share one startup — never bind twice

  const server = http.createServer(async (req, res) => {
    try {
      if (!isLocalHostHeader(req.headers.host)) return json(res, 403, { error: 'forbidden' });
      const u = new URL(req.url ?? '/', 'http://localhost');
      const route = u.pathname;

      // One dashboard. "/" is the domains view (every owned property and watched domain) once
      // there's more than one property; /dashboard?siteUrl= is a property, /dashboard?domain= a
      // watched domain. The domain dropdown moves between them. The old /portfolio routes redirect.
      const serve = (boot: Record<string, unknown>): void => {
        const props = listLocalProperties(opts.dataDir());
        const shown = props.filter(p => !p.hidden);
        const full = { ...boot, properties: shown.filter(p => p.gsc).map(p => p.siteUrl), others: shown.filter(p => !p.gsc).map(p => p.siteUrl) };
        const inject = `<script>window.__SAC_WEB__=${JSON.stringify(full).replace(/</g, '\\u003c')};</script>`;
        // Replacement FUNCTION, not string — $-sequences in the payload must stay literal.
        const html = opts.uiHtml().replace(/<head([^>]*)>/i, (_m, attrs: string) => `<head${attrs}>${inject}`);
        // Never framed by another page (clickjacking the sidebar's actions). The page holds its own script and style, so
        // those can't be limited here; what can be is plug-ins, a changed base address and requests to other sites.
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'content-security-policy': "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; connect-src 'self'" });
        res.end(html);
      };
      const redirect = (to: string): void => { res.writeHead(302, { location: to }); res.end(); };

      if (req.method === 'GET' && route === '/portfolio') return redirect('/');
      if (req.method === 'GET' && route === '/portfolio/domain') {
        const d = u.searchParams.get('d');
        return redirect(d ? `/dashboard?domain=${encodeURIComponent(d)}` : '/');
      }
      if (req.method === 'GET' && (route === '/' || route === '/dashboard')) {
        const siteUrl = u.searchParams.get('siteUrl');
        const domain = u.searchParams.get('domain');
        if (siteUrl) return serve({ siteUrl });
        // A domain can be watched in several countries: `loc` says which one's row to open.
        const loc = Number(u.searchParams.get('loc'));
        if (domain) return serve({ siteUrl: '', domain, ...(Number.isInteger(loc) && loc > 0 ? { locationCode: loc } : {}) });
        const owned = listLocalProperties(opts.dataDir()).filter(p => p.gsc && !p.hidden);
        if (route === '/' && owned.length === 1 && !u.searchParams.has('all')) return redirect(`/dashboard?siteUrl=${encodeURIComponent(owned[0].siteUrl)}`);
        return serve({ siteUrl: '', view: 'domains' });
      }

      if (req.method === 'GET' && route === '/research') return serve({ siteUrl: '', view: 'research', forSite: u.searchParams.get('siteUrl') ?? undefined });
      if (req.method === 'GET' && route === '/settings') return serve({ siteUrl: '', view: 'settings', forSite: u.searchParams.get('siteUrl') ?? undefined });

      if (req.method === 'GET' && route === '/api/identity') {
        const nonce = u.searchParams.get('nonce') ?? '';
        if (!/^[0-9a-f]{32}$/.test(nonce)) return json(res, 400, { error: 'nonce must be 32 hex characters' });
        return json(res, 200, { app: 'seo-audit-dashboard', version: PACKAGE_VERSION, proof: identityProof(opts.dataDir(), nonce) });
      }

      // The A4 report, or all the data, for the property on screen, as a download. Both write a file (and
      // the report starts a browser), so another site's page may not trigger them (an <img src> would).
      if (req.method === 'GET' && (route === '/report' || route === '/export')) {
        const from = req.headers['sec-fetch-site'];
        if (from && from !== 'same-origin' && from !== 'none') return json(res, 403, { error: 'forbidden' });
        const siteUrl = u.searchParams.get('siteUrl') ?? '';
        const { report } = opts;
        if (!report || !listLocalProperties(opts.dataDir()).some(p => p.siteUrl === siteUrl)) return json(res, 404, { error: 'No such property here.' });
        const nothing = { error: 'This property holds no data yet: sync or crawl it first.' };
        if (route === '/export') {
          const format = u.searchParams.get('format') === 'csv' ? 'csv' : 'xlsx';
          const days = WINDOW_DAYS.find(d => d === Number(u.searchParams.get('days'))) ?? 28;
          return await sendFile(res, async dir => { const x = await writeDataExportAsync(opts.dataDir(), siteUrl, format, days, dir); return x && { file: x.file, name: x.domain, what: 'data' }; }, nothing);
        }
        let job = reports.get(siteUrl); // two clicks share one report
        if (!job) { job = report(siteUrl).finally(() => reports.delete(siteUrl)); reports.set(siteUrl, job); }
        const r = await job;
        if (!r) return json(res, 409, nothing);
        if (!r.pdfFile) return json(res, 503, { error: r.note });
        const pdf = readFileSync(r.pdfFile);
        res.writeHead(200, downloadHeaders('application/pdf', pdf.length, r.domain, 'seo-report', '.pdf'));
        res.end(pdf);
        return;
      }

      // One saved result, keyword list or outreach list, or every domain watched, as a workbook. Stored data only.
      if (req.method === 'GET' && route === '/export/research') {
        const from = req.headers['sec-fetch-site'];
        if (from && from !== 'same-origin' && from !== 'none') return json(res, 403, { error: 'forbidden' });
        const what = (['result', 'list', 'outreach', 'domains'] as const).find(k => u.searchParams.has(k)), id = Number(u.searchParams.get(what ?? ''));
        if (!what || (what !== 'domains' && !(Number.isInteger(id) && id > 0))) return json(res, 400, { error: 'Nothing to download.' });
        const gone = { error: 'That no longer exists.' };
        try {
          return await sendFile(res, async dir => {
            const w = storedWorkbook(opts.dataDir(), what, id);
            return w && { file: writeResearchWorkbook(w, dir).file, name: w.name.slice(0, 80), what };
          }, gone);
        } catch (e) { if (res.headersSent) throw e; return json(res, 404, { error: e instanceof Error ? e.message : gone.error }); }
      }

      // A table as it stands on the page, sent back as a workbook. Only from this dashboard's own page, like an upload.
      if (req.method === 'POST' && route === '/api/workbook') {
        if (!req.headers.origin || !isLocalOrigin(req.headers.origin)) return json(res, 403, { error: 'forbidden origin' });
        if (req.headers['content-type'] !== 'application/json') return json(res, 415, { error: 'content-type must be application/json' });
        try {
          const w = postedWorkbook(JSON.parse(await readBody(req, 100 * 1024 * 1024)));
          return await sendFile(res, async dir => ({ file: writeResearchWorkbook(w, dir).file, name: w.name.slice(0, 80), what: 'table' }), {});
        } catch (e) { if (res.headersSent) throw e; return json(res, 400, { error: e instanceof Error ? e.message : String(e) }); }
      }

      if (req.method === 'GET' && route === '/api/properties') {
        return json(res, 200, { properties: listLocalProperties(opts.dataDir()) });
      }

      // A file for a Research page. Only from this dashboard's own page: the type forces a cross-origin check first.
      if (req.method === 'POST' && route === '/api/upload') {
        if (!req.headers.origin || !isLocalOrigin(req.headers.origin)) return json(res, 403, { error: 'forbidden origin' });
        if (req.headers['content-type'] !== 'application/octet-stream') return json(res, 415, { error: 'content-type must be application/octet-stream' });
        try { return json(res, 200, { id: await saveUpload(opts.dataDir(), req) }); } catch (e) { return json(res, 400, { error: e instanceof Error ? e.message : String(e) }); }
      }

      if (req.method === 'POST' && route === '/api/call') {
        // Require a JSON content-type: cross-origin "simple" requests can only send
        // text/plain without a CORS preflight, so this blocks blind CSRF POSTs.
        if (!/^application\/json\b/i.test(String(req.headers['content-type'] ?? ''))) {
          return json(res, 415, { error: 'content-type must be application/json' });
        }
        // A browser sends Origin on every POST: refuse one from any page that isn't this server
        // (a sandboxed or file: page sends the literal "null").
        const origin = req.headers.origin;
        if (origin && !isLocalOrigin(origin)) return json(res, 403, { error: 'forbidden origin' });
        const body = JSON.parse((await readBody(req)) || '{}') as { name?: string; arguments?: Record<string, unknown> };
        // A paid call must prove it comes from this dashboard's page: no Origin, no spending.
        if (!origin && PAID_CALLS.has(String(body.name))) return json(res, 403, { error: 'forbidden origin' });
        // Own properties only: `constructor`, `toString` and the rest of the prototype chain are not handlers.
        const handler = typeof body.name === 'string' && Object.hasOwn(opts.call, body.name) ? opts.call[body.name] : undefined;
        if (!handler) return json(res, 404, { error: `unknown tool ${body.name ?? ''}` });
        try {
          const structuredContent = await handler(body.arguments ?? {});
          return json(res, 200, { structuredContent });
        } catch (e) {
          return json(res, 500, { error: e instanceof Error ? e.message : String(e) });
        }
      }

      json(res, 404, { error: 'not found' });
    } catch (e) {
      if (res.headersSent) { res.destroy(); return; } // a download that broke off part-way
      json(res, 500, { error: e instanceof Error ? e.message : String(e) });
    }
  });

  starting = (async () => {
    // Bind host: 127.0.0.1 by default (never expose the SQLite data on the network). A container
    // sets SAC_DASHBOARD_BIND=0.0.0.0 so a published 127.0.0.1:PORT->PORT host mapping can reach it;
    // the Host-header allowlist above still refuses anything not addressed to localhost.
    const bindHost = process.env.SAC_DASHBOARD_BIND || '127.0.0.1';
    // Port: explicit arg > SAC_DASHBOARD_PORT (a fixed, publishable port for Docker) > 0 (random).
    const wantPort = opts.port ?? (Number(process.env.SAC_DASHBOARD_PORT) || 0);
    // Advertised host is the address the user's browser reaches — 127.0.0.1 for a host-run process,
    // and also for a container whose port is published to the host's 127.0.0.1:PORT.
    const urlHost = process.env.SAC_DASHBOARD_URL_HOST || '127.0.0.1';
    let port: number;
    try {
      port = await new Promise<number>((resolve, reject) => {
        server.once('error', reject);
        server.listen(wantPort, bindHost, () => {
          const addr = server.address();
          resolve(typeof addr === 'object' && addr ? addr.port : wantPort);
        });
      });
    } catch (e) {
      // A fixed port from the env that's already taken: if a standalone `seo-audit-dashboard` holds
      // it (the bare-metal fixed-address setup), hand out its link rather than failing. Only when the
      // port came from the env: an explicit opts.port is the standalone process itself.
      const inUse = (e as NodeJS.ErrnoException).code === 'EADDRINUSE';
      if (!inUse || opts.port !== undefined || !(await isOurDashboard(wantPort, opts.dataDir()))) throw e;
      const url = `http://${urlHost}:${wantPort}`;
      running = { server: null, port: wantPort, url };
      return { url, port: wantPort };
    }
    server.unref(); // never keep the MCP process alive on our account
    const url = `http://${urlHost}:${port}`;
    running = { server, port, url };
    void sweepExports();
    return { url, port };
  })();
  try {
    return await starting;
  } finally {
    starting = null;
  }
}

export async function stopDashboardServer(): Promise<boolean> {
  if (!running) return false;
  const s = running.server;
  running = null;
  if (!s) return false; // adopted: another process owns that dashboard
  await new Promise<void>(resolve => s.close(() => resolve()));
  return true;
}

/** Is 127.0.0.1:port this app's dashboard serving THIS data dir? It must answer a fresh nonce
 *  with the HMAC of the data dir's secret (identityProof), which no other service can. */
async function isOurDashboard(port: number, dataDir: string): Promise<boolean> {
  try {
    const nonce = randomBytes(16).toString('hex');
    const r = await fetch(`http://127.0.0.1:${port}/api/identity?nonce=${nonce}`, { signal: AbortSignal.timeout(2000) });
    if (!r.ok) return false;
    const body = (await r.json()) as { app?: unknown; proof?: unknown };
    if (body.app !== 'seo-audit-dashboard' || typeof body.proof !== 'string') return false;
    const want = Buffer.from(identityProof(dataDir, nonce), 'hex');
    const got = Buffer.from(body.proof, 'hex');
    return got.length === want.length && timingSafeEqual(got, want);
  } catch {
    return false;
  }
}

export function dashboardServerUrl(): string | null {
  return running?.url ?? null;
}
