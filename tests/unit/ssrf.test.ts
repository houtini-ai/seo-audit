import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { allowPrivateAddressesForTests, isPublicAddress } from '../../src/core/netGuard.js';

describe('which addresses a third party may send us to', () => {
  it('none on this computer or a private network', () => { for (const a of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::1', '[::1]', '2001:db8::1']) expect(isPublicAddress(a), a).toBe(false); });
  it('nor the same address wrapped in an IPv6 one', () => { for (const a of ['::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '64:ff9b::7f00:1', '64:ff9b::127.0.0.1', '64:FF9B::a9fe:a9fe', '64:ff9b::a00:1', '64:ff9b:1::8.8.8.8', '2002:7f00:1::', '2002:a9fe:a9fe::1', '2002:c0a8:101::1', '::127.0.0.1', '2001:0:1::1']) expect(isPublicAddress(a), a).toBe(false); });
  it('any on the open internet, wrapped or not', () => { for (const a of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8', '64:ff9b::808:808', '64:ff9b::8.8.8.8', '2002:808:808::1']) expect(isPublicAddress(a), a).toBe(true); });
  it('nothing that is not an address', () => { for (const a of ['', '2130706433', 'localhost', '127.1', '64:ff9b::zz']) expect(isPublicAddress(a), a).toBe(false); });
});

// GitHub issue 168: a site's robots.txt and sitemaps name addresses inside the network the crawler runs on.
describe('sitemaps that point inside the network', () => {
  const reached: string[] = [], xml = (r: http.ServerResponse, s: string): void => { r.end(s); };
  const inside = http.createServer((q, r) => { reached.push(q.url!); xml(r, '<urlset><url><loc>http://x.test/secret</loc></url></urlset>'); });
  const site = http.createServer((q, r) => {
    const o = `http://127.0.0.1:${(site.address() as AddressInfo).port}`, i = (inside.address() as AddressInfo).port;
    if (q.url === '/robots.txt') return xml(r, ['User-agent: *', `http://localhost:${i}/direct.xml`, `http://[::ffff:127.0.0.1]:${i}/mapped.xml`, 'http://169.254.169.254/latest/meta-data/', `${o}/index.xml`, `${o}/moved.xml`].join('\nSitemap: '));
    if (q.url === '/index.xml') return xml(r, `<sitemapindex><sitemap><loc>http://localhost:${i}/child.xml</loc></sitemap><sitemap><loc>${o}/own.xml</loc></sitemap></sitemapindex>`);
    if (q.url === '/own.xml') return xml(r, `<urlset><url><loc>${o}/page</loc></url></urlset>`);
    if (q.url === '/moved.xml') { r.writeHead(302, { location: `http://localhost:${i}/redirected.xml` }); r.end(); return; }
    r.writeHead(404); r.end();
  });
  beforeAll(async () => { vi.unstubAllGlobals(); for (const s of [inside, site]) await new Promise<void>(r => s.listen(0, '127.0.0.1', r)); });
  afterAll(() => { inside.close(); site.close(); });
  it('are never fetched, by any of the five ways in, while the site\'s own are', async () => {
    const { fetchSitemapUrls } = await import('../../src/core/sitemap.js'), port = (site.address() as AddressInfo).port;
    const r = await fetchSitemapUrls(`http://127.0.0.1:${port}`, 'test', {});
    expect(reached).toEqual([]); expect(r.urls.map(u => u.url)).toEqual([`http://127.0.0.1:${port}/page`]);
    expect(r.files.filter(f => f.outcome === 'no-response').map(f => new URL(f.url).pathname).sort()).toEqual(['/child.xml', '/direct.xml', '/latest/meta-data/', '/mapped.xml', '/moved.xml']);
    await fetch(`http://127.0.0.1:${(inside.address() as AddressInfo).port}/control`); expect(reached).toEqual(['/control']); // it was there to be reached
  });
  it('while a sitemap on somebody else\'s public host is read', async () => {
    const { fetchSitemapUrls } = await import('../../src/core/sitemap.js'); reached.length = 0; allowPrivateAddressesForTests(true);
    try { await fetchSitemapUrls(`http://127.0.0.1:${(site.address() as AddressInfo).port}`, 'test', {}); } finally { allowPrivateAddressesForTests(false); }
    expect(reached.sort()).toEqual(['/child.xml', '/direct.xml', '/redirected.xml']); // the mapped one has no server here
  });
});
