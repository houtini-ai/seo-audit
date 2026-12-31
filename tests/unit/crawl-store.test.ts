import Database from 'better-sqlite3';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditDatabase } from '../../src/core/AuditDatabase.js';
import { Crawler, type CrawlOptions, type CrawlResult } from '../../src/core/Crawler.js';
import { explorerOverview } from '../../src/core/crawlExplorer.js';
import { getDataFreshness } from '../../src/core/dataFreshness.js';
import { dbPathFor } from '../../src/core/paths.js';
import { robotsVerdict } from '../../src/core/robots.js';
import { tmpDir } from './tmp.js';

beforeAll(() => { vi.unstubAllGlobals(); });
const dir = tmpDir('crawl-store'), open: http.Server[] = [];
afterEach(() => { for (const s of open.splice(0)) { s.closeAllConnections(); s.close(); } });
const page = (title: string, links: string[]): string => `<!doctype html><html lang=en><title>${title}</title><main><h1>${title}</h1>${links.map(l => `<a href="${l}">${l}</a>`).join(' ')}</main></html>`;
/** A site of its own; `answer` returns true when it has dealt with the request. No robots.txt or sitemap unless it says so. */
async function site(answer: (q: http.IncomingMessage, r: http.ServerResponse) => boolean | void, links = (_: string): string[] => []): Promise<string> {
  const s = http.createServer((q, r) => {
    if (answer(q, r)) return;
    if (/robots\.txt|\.xml/.test(q.url!)) { r.writeHead(404); r.end(); return; }
    r.writeHead(200, { 'content-type': 'text/html' }); r.end(page(q.url!, links(q.url!)));
  });
  open.push(s); await new Promise<void>(d => s.listen(0, '127.0.0.1', d));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}
const crawl = (url: string, o: CrawlOptions = {}, stop = new AbortController(), on: (p: Record<string, unknown>) => void = () => { /* not followed */ }): Promise<CrawlResult> =>
  new Crawler(dir).run(url, { delayMs: 1, checkExternal: false, siteProbes: false, ...o }, on, stop.signal);
const ask = <T = any>(url: string, sql: string): T[] => { const d = new AuditDatabase(dbPathFor(dir, url)); try { return d.db.prepare(sql).all() as T[]; } finally { d.close(); } };
const count = (url: string, t = 'pages'): number => ask<{ n: number }>(url, `SELECT COUNT(*) n FROM ${t}`)[0].n;
const last = (url: string): any => ask(url, 'SELECT * FROM crawl_metadata ORDER BY rowid DESC LIMIT 1')[0];
const change = (url: string, sql: string): void => { const d = new AuditDatabase(dbPathFor(dir, url)); d.db.exec(sql); d.close(); };
const xml = (r: http.ServerResponse, body: string): true => { r.writeHead(200, { 'content-type': 'text/xml' }); r.end(body); return true; };
const forty = Array.from({ length: 40 }, (_, i) => `/p${i}`);

describe('a finished crawl', () => {
  it('is kept while the next one runs, and when that one is cancelled', async () => {
    let word = 'first'; const o = await site((q, r) => { if (q.url !== '/about') return; r.writeHead(200, { 'content-type': 'text/html' }); r.end(page(word, [])); return true; }, u => (u === '/' ? ['/about', ...forty] : ['/']));
    const url = `${o}/`; await crawl(url); const was = ask(url, 'SELECT crawl_id, url_key, title, ipr, inlink_count FROM pages ORDER BY id'), links = count(url, 'links');
    expect(was).toHaveLength(42); word = 'second';
    const stop = new AbortController(); let during = -1;
    const r = await crawl(url, {}, stop, p => { if (during < 0 && Number(p.crawled) >= 20) { const d = new Database(dbPathFor(dir, url), { readonly: true }); during = (d.prepare('SELECT COUNT(*) n FROM pages').get() as { n: number }).n; d.close(); stop.abort(); } });
    expect(during).toBe(42); expect(r.keptPrevious).toBe(true); expect(last(url).status).toBe('cancelled');
    expect(ask(url, 'SELECT crawl_id, url_key, title, ipr, inlink_count FROM pages ORDER BY id')).toEqual(was); expect(count(url, 'links')).toBe(links);
    const d = new AuditDatabase(dbPathFor(dir, url)); const f = getDataFreshness(d.db); d.close();
    expect(f.shownCrawl).toMatchObject({ crawlId: was[0].crawl_id, partial: false });
    // Run to the end, it takes the old one's place whole: pages, links, their search index and the link counts.
    const done = await crawl(url); expect(done.keptPrevious).toBeUndefined(); expect(ask(url, `SELECT title FROM pages WHERE url LIKE '%/about'`)).toEqual([{ title: 'second' }]);
    expect(ask(url, 'SELECT DISTINCT crawl_id c FROM pages UNION SELECT DISTINCT crawl_id FROM links')).toEqual([{ c: done.crawlId }]);
    expect([count(url), count(url, 'links'), count(url, 'pages_fts'), count(url, 'links_fts')]).toEqual([42, links, 42, links]);
    expect(ask(url, `SELECT inlink_count n, ipr > 0 i FROM pages WHERE url LIKE '%/'`)).toEqual([{ n: 40, i: 1 }]); expect(count(url, 'page_snapshots')).toBe(84);
  });
  it('is kept when the database refuses the new one, which is then a failed crawl', async () => {
    const url = `${await site(() => { /* plain */ }, () => forty)}/`; await crawl(url);
    change(url, `CREATE TRIGGER full BEFORE INSERT ON links BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    await expect(crawl(url)).rejects.toThrow('disk full'); expect(count(url)).toBe(41); expect(last(url)).toMatchObject({ status: 'failed', error: 'disk full' });
  });
  it('is kept when not one page answers, and the new crawl is not called finished', async () => {
    let down = false; const url = `${await site((q, r) => { if (down && !/robots|xml/.test(q.url!)) { r.writeHead(302, { location: 'http://[' }); r.end(); return true; } return false; })}/`; await crawl(url); const kept = ask(url, 'SELECT last_crawl_id c FROM property_meta'); down = true;
    await expect(crawl(url)).rejects.toThrow(/No page could be read/);
    expect(last(url).status).toBe('failed'); expect(count(url)).toBe(1); expect(ask(url, 'SELECT last_crawl_id c FROM property_meta')).toEqual(kept);
  });
  it('with none to keep, a cancelled first crawl leaves what it read', async () => {
    const url = `${await site(() => { /* plain */ }, () => forty)}/`, stop = new AbortController();
    const r = await crawl(url, {}, stop, p => { if (Number(p.crawled) >= 10) stop.abort(); });
    expect(r.keptPrevious).toBeUndefined(); expect(count(url)).toBeGreaterThanOrEqual(10); expect(count(url)).toBeLessThan(41); expect(last(url).status).toBe('cancelled');
    await crawl(url); expect(count(url)).toBe(41);
  });
});
describe('a write the database refuses', () => {
  it('ends the crawl as failed: never the program, and never as a finished crawl with pages missing', async () => {
    const url = `${await site(() => { /* plain */ }, () => Array.from({ length: 120 }, (_, i) => `/p${i}`))}/`, stray: unknown[] = [], on = (e: unknown): void => { stray.push(e); };
    change(url, `CREATE TRIGGER one BEFORE INSERT ON pages WHEN NEW.url LIKE '%/p30' BEGIN SELECT RAISE(ABORT, 'disk full'); END; CREATE TRIGGER too BEFORE INSERT ON errors BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    process.on('unhandledRejection', on); try { await expect(crawl(url)).rejects.toThrow('disk full'); await new Promise(r => setTimeout(r, 50)); } finally { process.off('unhandledRejection', on); }
    expect(stray).toEqual([]); expect(last(url)).toMatchObject({ status: 'failed', error: 'disk full' });
  });
});
describe('what is crawled', () => {
  it('a property for a folder keeps to it: links and redirects that leave are recorded, not followed', async () => {
    const asked: string[] = []; const o = await site((q, r) => {
      asked.push(q.url!); if (q.url === '/sitemap.xml') return xml(r, `<urlset><url><loc>${o}/blog/b</loc></url><url><loc>${o}/shop/s</loc></url></urlset>`);
      if (q.url === '/blog/moved') { r.writeHead(301, { location: '/shop/new' }); r.end(); return true; }
      return false;
    }, () => ['/', '/blog/a', '/blog/moved', '/shop/x', '/blogger']);
    const url = `${o}/blog/`; await crawl(url);
    expect(asked.filter(u => !/robots|xml/.test(u)).sort()).toEqual(['/blog/', '/blog/a', '/blog/b', '/blog/moved']);
    expect(ask(url, `SELECT COUNT(*) n FROM links WHERE target_url LIKE '%/shop/x'`)[0].n).toBeGreaterThan(0);
    expect(ask(url, `SELECT status_code s, indexable_reason r FROM pages WHERE url LIKE '%/blog/moved'`)).toEqual([{ s: 301, r: 'redirect' }]); expect(count(url, 'sitemap_urls')).toBe(1);
    const whole = `${o}/`; await crawl(whole); expect(asked).toContain('/shop/x');
  });
  it('the page limit: clicked pages first, and a crawl that left any out says so', async () => {
    const o = await site((q, r) => {
      if (q.url === '/robots.txt') { r.writeHead(200); r.end('User-agent: *\nDisallow: /private'); return true; }
      if (q.url === '/sitemap.xml') return xml(r, `<urlset>${['/private1', '/private2', ...forty].map(p => `<url><loc>${o}${p}</loc></url>`).join('')}</urlset>`);
      return false;
    }), url = `${o}/`;
    change(url, `INSERT INTO gsc_page_totals (date, page, page_key, clicks, impressions) VALUES ('2026-06-01', '${o}/less', 'k1', 3, 9), ('2026-06-01', '${o}/most', 'k2', 80, 90), ('2026-06-01', '${o}/seen', 'k3', 0, 90)`);
    const r = await crawl(url, { maxPages: 20 }); expect(r.crawled).toBeLessThan(20); expect(r.capped).toBe(true); expect(last(url)).toMatchObject({ status: 'completed', capped: 1 });
    expect(ask<{ url: string }>(url, 'SELECT url FROM pages').map(p => new URL(p.url).pathname)).toEqual(expect.arrayContaining(['/most', '/less']));
    const all = await crawl(url, { maxPages: 100 }); expect(all.capped).toBeUndefined(); expect(last(url).capped).toBe(0);
  });
  it('a page whose connection drops half-way is asked for again', async () => { // after the ten seconds the crawl waits
    let n = 0; const url = `${await site((q, r) => { if (q.url !== '/a' || n++) return; r.writeHead(200, { 'content-type': 'text/html', 'content-length': '5000' }); r.write('<html>'); setTimeout(() => r.destroy(), 30); return true; }, () => ['/a'])}/`;
    expect(await crawl(url)).toMatchObject({ crawled: 2, failed: 0 }); expect(n).toBe(2);
  }, 30_000);
  it('one robots.txt that fails is asked for again before the crawl gives up', async () => {
    let n = 0; const url = `${await site((q, r) => { if (q.url !== '/robots.txt' || n++) return; r.writeHead(500); r.end(); return true; })}/`;
    expect((await crawl(url)).crawled).toBe(1);
  });
});
it('robots.txt: a line Google ignores does not split a group of user-agents', () => {
  for (const between of ['Crawl-delay: 10', 'Sitemap: https://shop.example/sitemap.xml']) expect(robotsVerdict(`User-agent: *\n${between}\nUser-agent: GPTBot\nDisallow: /`, 'googlebot').allowed).toBe(false);
  expect(robotsVerdict('User-agent: *\nDisallow: /tmp\nUser-agent: GPTBot\nDisallow: /', 'googlebot').allowed).toBe(true);
});
it('pages missing from the sitemap are not counted when a sitemap file could not be read', () => {
  const d = new AuditDatabase(dbPathFor(dir, 'sc-domain:maps.example')), n = (): number | null | undefined => explorerOverview(d.db).groups.find(g => g.id === 'sitemaps')?.views.find(v => v.id === 'sitemaps.missing')?.count;
  d.db.exec(`INSERT INTO crawl_metadata (crawl_id, base_url, base_domain) VALUES ('c', 'x', 'x'); INSERT INTO pages (crawl_id, url, url_key, status_code, indexable, content_type) VALUES ('c', 'https://maps.example/a', 'https://maps.example/a', 200, 1, 'text/html');
    INSERT INTO sitemap_urls (url_key, url) VALUES ('https://maps.example/', 'https://maps.example/'); INSERT INTO sitemap_files (url, source, outcome) VALUES ('https://maps.example/1.xml', 'index', 'ok'), ('https://maps.example/sitemap.xml', 'conventional', 'http-error')`);
  expect(n()).toBe(1); d.db.exec(`INSERT INTO sitemap_files (url, source, outcome) VALUES ('https://maps.example/2.xml', 'index', 'http-error')`); expect(n()).toBeNull(); d.close();
});
