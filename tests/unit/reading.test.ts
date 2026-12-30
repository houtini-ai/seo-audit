import http from 'node:http';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { hasOrganizationSchema, hasWebSiteSchema, schemaTypePresence, typesOf, WEBSITE_TYPES } from '../../src/audit/schemaTypes.js';
import { validateJsonLdColumn } from '../../src/audit/schema-validate.js';
import { patternMatcher, robotsTokenFor, robotsUnreachable, robotsVerdict, rulesFromText } from '../../src/core/robots.js';

const col = (...o: unknown[]): string => JSON.stringify(o.map(x => JSON.stringify(x))), C = { '@context': 'https://schema.org' };
describe('structured data on a page', () => {
  it('finds the site\'s own organisation, nested, prefixed or in any case', () => {
    expect(hasOrganizationSchema(col({ ...C, '@type': 'WebPage', mainEntity: { '@type': 'Corporation' } }))).toBe(true);
    expect(hasOrganizationSchema(col({ ...C, '@graph': [{ '@type': ['Thing', 'schema:LegalService'] }] }))).toBe(true);
    expect(hasWebSiteSchema(col({ ...C, '@type': 'WebPage', isPartOf: { '@type': 'Website' } }))).toBe(true);
    expect(typesOf({ '@type': 'https://schema.org/Product' })).toEqual(['product']);
  });
  it('does not take a seller, a brand or a reviewer for it', () => { for (const k of ['seller', 'brand', 'manufacturer', 'review', 'offers']) expect(hasOrganizationSchema(col({ ...C, '@type': 'Product', [k]: { '@type': 'Organization' } })), k).toBe(false); });
  it('says unknown, not absent, when there is too much to read', () => { let deep: unknown = { '@type': 'WebSite' }; for (let i = 0; i < 40; i++) deep = { '@type': 'WebPage', mainEntity: deep }; expect(schemaTypePresence(col(deep), WEBSITE_TYPES)).toBe('unknown'); });
  const wrong = (o: unknown): string[] => validateJsonLdColumn(col({ ...C, ...(o as object) })).map(i => `${i.kind}:${i.fields?.join() ?? ''}`);
  const offer = { '@type': 'Offer', price: '10.00', priceCurrency: 'GBP' };
  it('passes a good product, and one with a price range', () => { expect(wrong({ '@type': 'Product', name: 'A', offers: offer })).toEqual([]); expect(wrong({ '@type': 'Product', name: 'A', offers: { '@type': 'AggregateOffer', lowPrice: 5, priceCurrency: 'GBP' } })).toEqual([]); });
  it('names what is missing or written wrongly', () => {
    expect(wrong({ '@type': 'Product', name: 'A', offers: { '@type': 'Offer', price: '10' } })).toEqual(['required:offers.priceCurrency']);
    expect(wrong({ '@type': 'Product', name: 'A', offers: { ...offer, price: '£10', priceCurrency: 'gbp' } })).toEqual(['value:price', 'value:priceCurrency']);
    expect(validateJsonLdColumn(JSON.stringify(['{"a":1,}'])).map(i => i.kind)).toEqual(['parse']);
  });
  it('does not fault a second, partial copy of a complete item', () => expect(validateJsonLdColumn(col({ ...C, '@type': 'Product', name: 'A', offers: offer }, { ...C, '@type': 'Product', name: 'A' }))).toEqual([]));
});

describe('robots.txt', () => {
  const txt = 'User-agent: *\nDisallow: /private\nAllow: /private/open\nDisallow: /*.pdf$\nDisallow: /café/\n\nUser-agent: GoodBot\nUser-agent: Other # a note\nDisallow: /only\n';
  const ok = (p: string, ua = 'anybot'): boolean => rulesFromText(txt, ua).isAllowed(p);
  it('the longest rule wins, and * and $ mean what Google says', () => expect(['/', '/private/x', '/private/open/x', '/a.pdf', '/a.pdf?x', '/caf%C3%A9/'].map(p => ok(p))).toEqual([true, false, true, false, true, false]));
  it('a bot with rules of its own follows only those', () => { expect(['/private/x', '/only'].map(p => ok(p, 'GoodBot'))).toEqual([true, false]); expect(robotsVerdict(txt, 'other')).toEqual({ named: true, allowed: true }); expect(robotsVerdict(txt, 'anybot').named).toBe(false); });
  it('reads stars and $ as a pattern would, on 20,000 made-up rules', () => {
    let seed = 7; const pick = (n: number): number => (seed = (seed * 48271) % 2147483647) % n, make = (letters: string, most: number): string => Array.from({ length: pick(most) }, () => letters[pick(letters.length)]).join('');
    const as = (p: string): RegExp => { const end = p.endsWith('$'); return new RegExp(`^${(end ? p.slice(0, -1) : p).split('*').map(x => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^]*')}${end ? '$' : ''}`); };
    let yes = 0;
    for (let i = 0; i < 20000; i++) { const rule = `/${make('ab.*', 7)}${pick(3) ? '' : '$'}`, path = `/${make('ab.', 9)}`, want = as(rule).test(path); if (want) yes++; expect(patternMatcher(rule)(path), `${rule} on ${path}`).toBe(want); }
    expect(yes).toBeGreaterThan(2000);
  });
  it('is not held up by a rule made of stars', () => {
    const began = performance.now(), rules = rulesFromText(`User-agent: *\nDisallow: /${'*a'.repeat(200)}*b`, 'x');
    expect(rules.isAllowed(`/${'a'.repeat(5000)}`)).toBe(true); expect(rules.isAllowed(`/${'a'.repeat(5000)}b`)).toBe(false);
    expect(performance.now() - began).toBeLessThan(500);
  });
  it('of two rules as long as each other, the one that allows wins', () => { for (const t of ['Disallow: /a\nAllow: /a', 'Allow: /a\nDisallow: /a']) expect(rulesFromText(`User-agent: *\n${t}`, 'x').isAllowed('/a')).toBe(true); });
  it('an empty rule, an empty file and a page of HTML forbid nothing', () => { for (const t of ['User-agent: *\nDisallow:', '', '<html><body>Not found</body></html>']) expect(rulesFromText(t, 'x').isAllowed('/a')).toBe(true); });
  it('no answer means keep out, not found means come in', () => expect([0, 429, 500, 503, 404, 403, 200].map(robotsUnreachable)).toEqual([true, true, true, true, false, false, false]));
  it('answers to the name it gives itself', () => expect([undefined, 'MyBot/1.0', 'Mozilla/5.0 (compatible; Googlebot/2.1)', 'Mozilla/5.0 (Windows NT 10.0) Chrome/120'].map(robotsTokenFor)).toEqual(['seo-audit-console', 'mybot', 'googlebot', 'seo-audit-console']));
});

describe('sitemaps', () => {
  const pages: Record<string, string | Buffer> = {}; let origin = ''; const asked: string[] = [];
  const server = http.createServer((q, r) => { asked.push(q.url!); const b = pages[q.url!]; r.statusCode = b ? 200 : 404; r.end(b ?? 'no'); });
  // The one test here that needs answers over HTTP: from a server on this computer, and nowhere else.
  beforeAll(async () => { vi.unstubAllGlobals(); await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`; });
  afterAll(() => { server.close(); });
  it('reads an index, a packed file and escaped addresses, once each, and reports the one that is broken', async () => {
    const { fetchSitemapUrls } = await import('../../src/core/sitemap.js');
    const set = (...u: string[]): string => `<?xml version="1.0"?><urlset>${u.map(x => `<url><loc>${x}</loc><lastmod>2026-01-02</lastmod></url>`).join('')}</urlset>`;
    pages['/robots.txt'] = 'Sitemap: /index.xml\nsitemap: /broken.xml';
    pages['/index.xml'] = `<sitemapindex><sitemap><loc>${origin}/a.xml.gz</loc></sitemap><sitemap><loc>${origin}/a.xml.gz</loc></sitemap></sitemapindex>`;
    pages['/a.xml.gz'] = gzipSync(set(`${origin}/p?a=1&amp;b=2`, `${origin}/q`)); pages['/broken.xml'] = '<html>Sorry</html>';
    const r = await fetchSitemapUrls(origin, 'test', {});
    expect(r.urls.map(u => u.url).sort()).toEqual([`${origin}/p?a=1&b=2`, `${origin}/q`]); expect(r.urls[0].lastmod).toBe('2026-01-02');
    expect(asked.filter(u => u === '/a.xml.gz')).toHaveLength(1); expect(r.files.find(f => f.url.endsWith('/broken.xml'))?.outcome).toBe('not-sitemap'); expect(r.capped).toBe(false);
  });
});
