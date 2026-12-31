import { writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { AuditDatabase } from '../../src/core/AuditDatabase.js';
import { shownAmounts } from '../../src/core/amounts.js';
import { Crawler } from '../../src/core/Crawler.js';
import { extractPage, MAX_LINKS_PER_PAGE } from '../../src/core/extract.js';
import { pageReader } from '../../src/core/extractSafely.js';
import { readingEase, refreshTarget } from '../../src/core/pageDetail.js';
import { dbPathFor } from '../../src/core/paths.js';
import { fetchSitemapUrls } from '../../src/core/sitemap.js';
import { tmpDir } from './tmp.js';

// Pages and files a stranger wrote to be slow to read. Each of these took from ten seconds to hours; one quick read is enough.
const timed = <T>(f: () => T): { got: T; ms: number } => { const t = performance.now(), got = f(); return { got, ms: performance.now() - t }; };
const read = (body: string, head = '') => timed(() => extractPage(`<!doctype html><html><head><title>A page</title>${head}</head><body>${body}</body></html>`, 'https://e.test/p', 'e.test', { hostForm: 'apex' }));
const QUICK = 9000; // a slow computer with other tests running; before, each of these took far longer or never ended

describe('a page written to be slow', () => {
  it.each<[string, string, string]>([
    ['a row of exclamation marks', `<p>${'!'.repeat(200_000)}x</p>`, ''],
    ['font rules that never end', '', `<style>${'@font-face{'.repeat(60_000)}</style>`],
    ['addresses in addresses', '', `<style>@font-face{${'url('.repeat(100_000)}}</style>`],
    ['one address and a lot of space', '', `<style>@font-face{src:url(${' '.repeat(100_000)}}</style>`],
    ['backgrounds that never end', `<div style="url(;${'background:'.repeat(60_000)}">x</div>`, ''],
    ['a price with a tail', `<p>$1${'.'.repeat(300_000)}1 $1${'.'.repeat(300_000)}1</p>`, ''],
    ['wrappers in wrappers, round many links', `${Array.from({ length: 500 }, (_, i) => `<div data-href=/q${i}>`).join('')}${'<a href=/x>a</a>'.repeat(2500)}`, ''],
    ['an item made of thousands of parts', `<div itemscope itemtype="https://schema.org/Product" itemref="${Array.from({ length: 8000 }, (_, i) => `i${i}`).join(' ')}"></div>${Array.from({ length: 8000 }, (_, i) => `<br id=z${i}>`).join('')}`, ''],
  ])('%s', (_, body, head) => { const { got, ms } = read(body, head); expect(got.title).toBe('A page'); expect(ms).toBeLessThan(QUICK); });
  it('a refresh that is mostly space', () => expect(timed(() => refreshTarget(`0${' '.repeat(300_000)}x`, 'https://e.test/')).ms).toBeLessThan(QUICK));
});
describe('and an ordinary one is read as before', () => {
  it('sentences', () => { expect(readingEase(['It is a good day!!! Will it stay so?! We do not know... Ask us again. No.']).sentences).toBe(4); });
  it('refreshes', () => { for (const [c, to] of [['0;url=/new', '/new'], ['5; URL = "/new"', '/new'], [' 0 , url=/new', '/new'], ['0 url=/new', '/new'], ['url=/new', '/new']]) expect(refreshTarget(c, 'https://e.test/a'), c).toBe(`https://e.test${to}`); expect(refreshTarget('30', 'https://e.test/')).toBeNull(); });
  it('fonts, backgrounds and prices', () => {
    const { got } = read('<div style="color:red; background: #fff url( \'/b.png\' ) no-repeat">x</div><p>From $1,299.00.</p>', '<style>@font-face { font-family:a; src: url("/a.woff2") format("woff2"), url( /b.woff ) }</style>');
    expect(got.resources.filter(r => r.type === 'font').map(r => r.url)).toEqual(['https://e.test/a.woff2', 'https://e.test/b.woff']);
    expect(got.detail.images.map(i => i.url)).toEqual(['https://e.test/b.png']); expect(shownAmounts('From $1,299.00.')?.prices).toEqual(['$1,299.00']);
  });
  it('a wrapper round a real link to the same place is not reported, and one beside it is', () => {
    const { got } = read('<li data-href="/a"><b><a href="https://www.e.test/a/">A</a></b></li><li data-href="/b"></li><a href="/b">B</a>');
    expect(got.nonCrawlableLinks?.items.map(i => i.target)).toEqual(['https://e.test/b']);
  });
  it('an item that takes parts from elsewhere', () => { const m = JSON.parse(JSON.parse(read('<div itemscope itemtype="https://schema.org/Product" itemref="x"></div><p id=x><b itemprop=name>One</b><b itemprop=name>Two</b><b itemprop=name>Three</b></p>').got.microdata!)[0]); expect(m.name).toEqual(['One', 'Two', 'Three']); });
});

describe('robots.txt and sitemaps written to be slow', () => {
  const N = 1_500_000, files: Record<string, string> = {};
  const site = http.createServer((q, r) => { const b = files[q.url!]; if (b === undefined) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': 'text/xml', 'content-encoding': 'gzip' }); r.end(gzipSync(b)); });
  afterAll(() => { site.close(); });
  const get = async (f: Record<string, string>) => {
    vi.unstubAllGlobals(); if (!site.listening) await new Promise<void>(ok => site.listen(0, '127.0.0.1', ok));
    for (const k of Object.keys(files)) delete files[k]; Object.assign(files, f);
    const o = `http://127.0.0.1:${(site.address() as AddressInfo).port}`, t = performance.now(), r = await fetchSitemapUrls(o, 'test', {}); return { r, o, ms: performance.now() - t };
  };
  it('are read at once, and what is real in them is kept', async () => {
    const lines = await get({ '/robots.txt': `Sitemap: /a.xml\n${'\n'.repeat(400_000)}`, '/a.xml': '<urlset><url><loc>https://e.test/1</loc></url></urlset>' }); expect(lines.ms).toBeLessThan(QUICK); expect(lines.r.urls.map(u => u.url)).toEqual(['https://e.test/1']);
    for (const never of ['<url>', '<![CDATA[']) { const { r, ms } = await get({ '/sitemap.xml': `<urlset><url><loc>https://e.test/1</loc></url>${never.repeat(N / never.length)}` }); expect(ms, never).toBeLessThan(QUICK); expect(r.urls.map(u => u.url)).toEqual(['https://e.test/1']); }
  });
  it('robots.txt is read no further than Google reads it, and still counts', async () => { const { r } = await get({ '/robots.txt': `Sitemap: /a.xml\n${'# note\n'.repeat(90_000)}Sitemap: /b.xml\n` }); expect(r.sources.map(s => new URL(s).pathname)).toEqual(['/a.xml']); });
  it('one character code that does not exist costs that address, not every sitemap', async () => { const { r } = await get({ '/sitemap.xml': '<urlset><url><loc>https://e.test/&#x110000;</loc></url><url><loc><![CDATA[https://e.test/a?x=1]]></loc></url><url><loc>https://e.test/&#233;</loc><lastmod>2026-01-02</lastmod></url></urlset>' }); expect(r.urls.map(u => u.url)).toEqual(expect.arrayContaining(['https://e.test/a?x=1', 'https://e.test/é'])); expect(r.urls.find(u => u.url.endsWith('é'))?.lastmod).toBe('2026-01-02'); });
});

describe('a page with far too many links', () => {
  it('keeps the first of them, counts them all, and the crawl says so', async () => {
    vi.unstubAllGlobals(); const n = MAX_LINKS_PER_PAGE + 700, dir = tmpDir('links');
    const s = http.createServer((q, r) => { if (q.url !== '/') { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': 'text/html' }); r.end(`<title>A</title>${'<a href="/">x</a>'.repeat(n)}`); }); await new Promise<void>(ok => s.listen(0, '127.0.0.1', ok));
    const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}/`;
    try { await new Crawler(dir).run(url, { delayMs: 0, maxPages: 2, checkExternal: false, siteProbes: false }, () => {}, new AbortController().signal); } finally { s.closeAllConnections(); s.close(); }
    const a = new AuditDatabase(dbPathFor(dir, url));
    try {
      expect(a.db.prepare('SELECT COUNT(*) FROM links').pluck().get()).toBe(MAX_LINKS_PER_PAGE); expect(a.db.prepare('SELECT internal_links FROM pages').pluck().get()).toBe(n);
      expect(a.db.prepare("SELECT error_message FROM errors WHERE error_type = 'links-cut'").pluck().get()).toContain(`${n} links`);
    } finally { a.close(); }
  });
});

describe('the thread pages are read on', () => {
  // A stand-in for the real reader: a page that says "slow" never ends, one that says "gone" ends the thread.
  const file = path.join(tmpDir('reader'), 'reader.mjs');
  writeFileSync(file, "import { parentPort as p } from 'node:worker_threads'; p.on('message', ([h]) => { if (h === 'slow') for (;;) /(a+)+$/.test('a'.repeat(28) + 'b'); if (h === 'gone') process.exit(3); p.postMessage(h === 'bad' ? { error: 'bad page' } : { page: { title: h } }); });");
  it('is ended when a page takes too long, and the pages after it are read', async () => {
    const readPage = pageReader(pathToFileURL(file), 700), ask = (h: string) => readPage(h, '', '', {}).then(p => p.title, e => (e as Error).message);
    expect(await Promise.all(['one', 'slow', 'two', 'gone', 'three', 'bad', 'four'].map(ask))).toEqual(['one', expect.stringMatching(/could not be read: it was not finished/), 'two', expect.stringMatching(/could not be read: its reader stopped/), 'three', 'bad page', 'four']);
  });
});
