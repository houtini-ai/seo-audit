import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkAgentReadiness } from '../../src/core/agentReadiness.js';
import { guardedFetch } from '../../src/core/guardedFetch.js';
import { allowPrivateAddressesForTests, mayReach, ownSiteAgent } from '../../src/core/netGuard.js';
import { probeUrls } from '../../src/core/probeUrls.js';
import { fetchOwnPage } from '../../src/core/reconFetch.js';
import { closeRenderer, pdfFromHtml, rendererAvailable, RendererUnavailableError, renderHtml } from '../../src/core/render.js';
import { fetchRobotsTxt } from '../../src/core/robots.js';
import { tmpDir } from './tmp.js';

// The property is on 127.0.0.1, which the user asked for. `localhost` is another name for this computer, so it
// stands for a private address that only a redirect, or the page itself, points to.
const reached: string[] = [];
const inside = http.createServer((q, r) => { reached.push(q.url!); r.writeHead(200, { 'content-type': 'text/html', 'access-control-allow-origin': '*' }); r.end('<title>PRIVATE</title><p>PRIVATE'); });
inside.on('upgrade', (q, s) => { reached.push(`ws ${q.url}`); s.destroy(); });
const site = http.createServer((q, r) => {
  const to = (l: string): void => { r.writeHead(302, { location: l }); r.end(); };
  if (q.url!.startsWith('/ok')) { r.setHeader('content-type', 'text/html'); r.end('<title>Mine</title><p id=a>before</p><script src="/own.js"></script>'); return; }
  if (q.url === '/own.js') { r.setHeader('content-type', 'text/javascript'); r.end("fetch('/data').then(x => x.text()).then(t => { a.textContent = t; })"); return; }
  if (q.url === '/data') { r.end('after'); return; }
  if (q.url === '/hop-ok') return to('/ok');
  if (q.url === '/loop') return to('/loop');
  if (q.url === '/file') return to('file:///etc/hosts');
  if (q.url === '/two') return to('/hop');
  if (q.url === '/page') { r.setHeader('content-type', 'text/html'); r.end(page()); return; }
  return to(`${inner('localhost')}/redirected`);
});
const port = (s: http.Server): number => (s.address() as AddressInfo).port, inner = (h: string): string => `http://${h}:${port(inside)}`, O = (): string => `http://127.0.0.1:${port(site)}`;
const page = (): string => { const l = inner('localhost'), six = inner('[::1]'); return `<body><p id=a>nothing</p><img src="${l}/img"><img src="${six}/img6"><link rel=stylesheet href="${l}/css"><iframe src="${l}/frame"></iframe><script src="${l}/js"></script><img src="/hop"><script>
  fetch('${l}/fetch').then(r => r.text()).then(t => { a.textContent = t; }); new WebSocket('ws://localhost:${port(inside)}/socket'); navigator.sendBeacon('${l}/beacon', 'x'); new EventSource('${l}/events'); fetch('/hop'); fetch('http://2130706434:${port(inside)}/number'); </script>`; };
beforeAll(async () => { vi.unstubAllGlobals(); await new Promise<void>(r => inside.listen(0, '::', r)); await new Promise<void>(r => site.listen(0, '127.0.0.1', r)); });
afterAll(async () => { await closeRenderer(); for (const s of [inside, site]) { s.closeAllConnections(); s.close(); } });

describe('a page of the property', () => {
  const get = (p: string) => guardedFetch(O() + p, { ownHost: '127.0.0.1' });
  it('is read, and its own redirects are followed', async () => { const r = await get('/hop-ok'); expect(r.url).toBe(`${O()}/ok`); expect(await r.res.text()).toContain('Mine'); });
  it('a hop to a private address is refused, at any depth', async () => { for (const p of ['/hop', '/two']) await expect(get(p)).rejects.toThrow(); await expect(fetchOwnPage(`${O()}/hop`)).rejects.toThrow(); expect(reached).toEqual([]); });
  it('a hop to something that is not the web, and a loop, end there', async () => { await expect(get('/file')).rejects.toThrow(/not a web address/); await expect(get('/loop')).rejects.toThrow(/too many/); });
  it('agent readiness and robots.txt keep to the same rule', async () => { const r = await checkAgentReadiness(O()); expect(r.checks.find(c => c.id === 'llms-txt')?.present).toBe(false); expect((await fetchRobotsTxt(O(), 'x')).status).toBe(0); expect(reached).toEqual([]); });
  it('while one to somebody else\'s public site is followed', async () => {
    allowPrivateAddressesForTests(true); try { expect(await (await get('/hop')).res.text()).toContain('PRIVATE'); expect((await fetchRobotsTxt(O(), 'x')).status).toBe(200); } finally { allowPrivateAddressesForTests(false); } expect(reached.splice(0)).toEqual(['/redirected', '/redirected']);
  });
  it('the control: that address answers when it is asked for directly', async () => { expect(await (await guardedFetch(`${inner('localhost')}/control`, { ownHost: 'localhost' })).res.text()).toContain('PRIVATE'); expect(reached.splice(0)).toEqual(['/control']); });
});
describe('link-local and metadata addresses', () => {
  it('are refused even as the property itself, however they are written', () => { for (const a of ['169.254.169.254', 'fe80::1', '::ffff:169.254.169.254', '64:ff9b::a9fe:a9fe', 'fd00:ec2::254']) { expect(mayReach(a, 'own'), a).toBe(false); expect(mayReach(a, 'other'), a).toBe(false); } });
  it('while a property on this computer or a private network is the user\'s to read', () => { for (const a of ['127.0.0.1', '10.0.0.5', '192.168.1.10', '::1', 'fd12::1', '8.8.8.8']) expect(mayReach(a, 'own'), a).toBe(true); });
  it('nothing is sent to one', async () => {
    const h = 'http://169.254.169.254/latest/'; await expect(guardedFetch(h, { ownHost: '169.254.169.254' })).rejects.toMatchObject({ cause: { code: 'EBLOCKEDADDRESS' } });
    expect((await probeUrls([{ url: h }], '169.254.169.254'))[0].status).toBeNull(); expect((await fetchRobotsTxt(h, 'x')).status).toBe(0);
    await expect(ownSiteAgent().request({ origin: 'http://[fe80::1]', path: '/', method: 'GET' })).rejects.toMatchObject({ code: 'EBLOCKEDADDRESS' });
  });
});
describe('a page in the browser', async () => {
  const can = await rendererAvailable() && await renderHtml('data:text/html,x', 'x').then(() => true, e => !(e instanceof RendererUnavailableError));
  it.skipIf(!can)('runs its own scripts', async () => { expect(await renderHtml(`${O()}/ok`, 'x')).toContain('after'); expect(await renderHtml(`${O()}/hop-ok`, 'x')).toContain('after'); }, 60_000);
  it.skipIf(!can)('reaches nothing private: by redirect, by anything it loads, or by a socket', async () => {
    reached.length = 0; for (const p of ['/hop', '/two']) expect(await renderHtml(O() + p, 'x', 8000).catch(e => String(e))).not.toContain('<p>PRIVATE');
    expect(await renderHtml(`${O()}/page`, 'x', 8000).catch(e => String(e))).not.toContain('PRIVATE'); expect(reached).toEqual([]);
  }, 60_000);
  it.skipIf(!can)('the control: it reaches the same address as the property itself', async () => { expect(await renderHtml(`${inner('localhost')}/x`, 'x')).toContain('PRIVATE'); expect(reached.splice(0)).toContain('/x'); }, 60_000);
  it.skipIf(!can)('a report made into a PDF loads from public sites only', async () => {
    const out = path.join(tmpDir('pdf'), 'a.pdf'), html = `<link rel=stylesheet href="${inner('localhost')}/font"><p>x</p>`; reached.length = 0;
    await pdfFromHtml(html, out, 'x'); expect(reached).toEqual([]);
    allowPrivateAddressesForTests(true); try { await pdfFromHtml(html, out, 'x'); } finally { allowPrivateAddressesForTests(false); } expect(reached.splice(0)).toEqual(['/font']);
    expect(readFileSync(out).subarray(0, 5).toString()).toBe('%PDF-');
  }, 60_000);
  it('was checked in a real browser where one is expected', () => { if (process.env.SAC_EXPECT_BROWSER) expect(can).toBe(true); });
});

// Every place in the program that opens a connection, and what keeps it where it should be. A new one fails here
// until it is added with its reason: use guardedFetch for the property, publicOnlyAgent for anybody else's site.
const HOPS = 'each hop judged', FIXED = 'one service, address written in the program', LOCAL = 'this computer, on purpose';
const KNOWN: Record<string, [number, string]> = {
  'core/Crawler.ts': [2, HOPS],
  'core/CruxClient.ts': [1, FIXED],
  'core/CruxSync.ts': [1, FIXED],
  'core/DataForSeoClient.ts': [3, FIXED],
  'core/MajesticClient.ts': [2, FIXED],
  'core/externalLinks.ts': [1, HOPS],
  'core/googleAccount.ts': [2, 'Google, address checked, and no redirect is followed'],
  'core/guardedFetch.ts': [2, HOPS],
  'core/netGuard.ts': [1, 'makes the guarded agents'],
  'core/ownFetch.ts': [2, HOPS],
  'core/politeReader.ts': [1, HOPS],
  'core/probeUrls.ts': [2, HOPS],
  'core/reconResearch.ts': [2, HOPS],
  'core/render.ts': [1, 'through renderProxy.ts'],
  'core/renderProxy.ts': [2, HOPS],
  'core/research/alerts.ts': [1, HOPS],
  'core/research/connections.ts': [2, FIXED],
  'core/robots.ts': [1, HOPS],
  'core/sitemap.ts': [1, HOPS],
  'core/sources/SourceClient.ts': [3, FIXED],
  'core/sources/clickstream.ts': [1, FIXED],
  'core/tlsProbe.ts': [1, 'a handshake, address judged'],
  'core/webServer.ts': [1, LOCAL],
};
it('no request is made that is not on the list', () => {
  const root = path.resolve(import.meta.dirname, '../../src'), files = readdirSync(root, { recursive: true, encoding: 'utf8' }).map(f => f.replace(/\\/g, '/')).filter(f => /\.ts$/.test(f) && !f.startsWith('ui/'));
  const CALL = /\b(?:fetch|ufetch|hopFetch|fetchImpl|undiciFetch)\((?!\s*\))|\bfetchImpl \?\? fetch\b|\b(?:net|tls)\.connect\(|\bhttps?\.(?:get|request)\(|\bnew (?:WebSocket|EventSource|EnvHttpProxyAgent|ProxyAgent)\(|\bpage\.goto\(|\bnew Agent\(|\.request\(\{/g;
  const found: Record<string, number> = {};
  for (const f of files) {
    const code = readFileSync(path.join(root, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
    const n = [...code.matchAll(CALL)].length; if (n) found[f] = n;
  }
  expect(found).toEqual(Object.fromEntries(Object.entries(KNOWN).map(([f, [n]]) => [f, n])));
});
