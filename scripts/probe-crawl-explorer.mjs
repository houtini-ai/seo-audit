// The crawl explorer, the page-detail checks, the jobs that group issues, and the data export, against
// a small site served from this machine (no network beyond 127.0.0.1, nothing paid).
// Run: node scripts/probe-crawl-explorer.mjs   (after npm run build:server)
import http from 'node:http';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { inflateRawSync, crc32 } from 'node:zlib';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { Crawler } from '../dist/core/Crawler.js';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { dbPathFor } from '../dist/core/paths.js';
import { extractPage } from '../dist/core/extract.js';
import { crawlExplorer, EXPLORER_GROUPS, explorerOverview, explorerRows, explorerStream } from '../dist/core/crawlExplorer.js';
import { CHECKS } from '../dist/audit/checks.js';
import { runAudit } from '../dist/audit/engine.js';
import { diffLatest, latestTwoCrawls } from '../dist/audit/drift.js';
import { NAMED_CHECKS, WORKSTREAMS, workstreamOf } from '../dist/audit/workstreams.js';
import { writeDataExport } from '../dist/core/dataExport.js';
import { gscFreshness } from '../dist/core/gscFreshness.js';

let pass = 0, fail = 0;
const check = (name, cond, detail) => { if (cond) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`FAIL  ${name} :: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); } };

/** Every file in a zip, checked against its stored CRC. */
function unzip(file) {
  const b = readFileSync(file), out = new Map();
  let end = b.length - 22; while (b.readUInt32LE(end) !== 0x06054b50) end--;
  let p = b.readUInt32LE(end + 16);
  for (let i = 0; i < b.readUInt16LE(end + 10); i++) {
    const [method, crc, size, nameLen, extra, comment, at] = [b.readUInt16LE(p + 10), b.readUInt32LE(p + 16), b.readUInt32LE(p + 20), b.readUInt16LE(p + 28), b.readUInt16LE(p + 30), b.readUInt16LE(p + 32), b.readUInt32LE(p + 42)];
    const name = b.toString('utf8', p + 46, p + 46 + nameLen);
    const start = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28);
    const raw = b.subarray(start, start + size), data = method === 8 ? inflateRawSync(raw) : raw;
    if (crc32 && crc32(data) !== crc) throw new Error(`bad CRC in ${name}`);
    out.set(name, data.toString('utf8'));
    p += 46 + nameLen + extra + comment;
  }
  return out;
}

const words = 'This page describes the same product in the same words as its twin so a visitor or a search engine cannot tell the two apart at all. '.repeat(6);
const html = (o = {}) => `<!doctype html><html lang="en"><head><title>${o.title ?? 'Fixture page with a title'}</title>${o.head ?? ''}</head><body><main><h1>${o.h1 ?? 'Heading'}</h1>${o.body ?? '<p>Text.</p>'}</main></body></html>`;
let origin = '';
const pages = {
  '/': () => html({ title: 'Home', body: ['two-titles', 'late-canonical', 'header-canonical', 'refresh', 'dup-a', 'dup-b', 'lorem', 'images', 'gone'].map(p => `<a href="/${p}/">${p}</a>`).join(' ') + '<a href="/dup-a/" aria-label="Email us"><svg></svg></a><a href="/dup-b/"><svg></svg></a><a href="/images/"><img src="/logo.png" alt="Logo alt"></a>' }),
  '/two-titles/': () => html({ head: '<title>Second title</title><meta name="description" content="One"><meta name="description" content="Two">' }),
  '/late-canonical/': () => html({ head: `<div>banner</div><link rel="canonical" href="${origin}/late-canonical/">` }),
  '/header-canonical/': () => html({ head: `<link rel="canonical" href="${origin}/header-canonical/">` }),
  '/refresh/': () => html({ head: '<meta http-equiv="refresh" content="0; url=/dup-a/">' }),
  '/dup-a/': () => html({ title: 'Twin A', body: `<p>${words}</p>` }),
  '/dup-b/': () => html({ title: 'Twin B', body: `<p>${words}</p>` }),
  '/lorem/': () => html({ body: '<p>Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p>' }),
  '/images/': () => html({ body: '<p>=1+1 formula text</p><img src="/a.jpg"><img src="/b.jpg" alt=""><img data-src="/lazy.jpg" src="data:image/gif;base64,R0" alt="Lazy" width="10" height="10"><img src="data:x" srcset="data:image/gif;base64,AAA 1w" data-srcset="/lazy-set.jpg 100w" alt="Set" width="10" height="10"><picture><source srcset="/pic.jpg 1x"><img alt="Picture" width="10" height="10"></picture><img src="/missing.jpg" alt="Missing">' }),
};
const server = http.createServer((req, res) => {
  const p = new URL(req.url, origin).pathname;
  if (/\.(jpg|png)$/.test(p) && p !== '/missing.jpg') { res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': p === '/a.jpg' ? 204800 : 2048 }); return res.end(Buffer.alloc(p === '/a.jpg' ? 204800 : 2048)); }
  if (!pages[p]) { res.writeHead(404, { 'content-type': 'text/html' }); return res.end('<h1>404</h1>'); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...(p === '/header-canonical/' ? { link: `<${origin}/dup-a/>; rel="canonical"` } : {}) });
  res.end(pages[p]());
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
origin = `http://127.0.0.1:${server.address().port}`;
const site = `${origin}/`, dir = mkdtempSync(path.join(tmpdir(), 'sac-explorer-'));
const crawl = maxPages => new Crawler(dir).run(site, { maxPages, delayMs: 0, maxConcurrency: 2 }, () => {}, new AbortController().signal);

try {
  await crawl(50);
  const store = new AuditDatabase(dbPathFor(dir, site));
  const db = store.db;

  console.log('\nExplorer');
  const o = explorerOverview(db);
  const count = id => o.groups.flatMap(g => g.views).find(v => v.id === id)?.count;
  const wrong = [];
  for (const v of o.groups.flatMap(g => g.views)) {
    if (v.count == null) { wrong.push(`${v.id} says it was never measured`); continue; }
    const r = explorerRows(db, v.id, { limit: 1000 });
    const streamed = [...explorerStream(db, v.id).rows].length;
    if (r.total !== v.count || r.rows.length !== v.count || streamed !== v.count || r.rows.some(x => x.length !== r.columns.length)) wrong.push(`${v.id}: count ${v.count}, total ${r.total}, rows ${r.rows.length}, streamed ${streamed}`);
  }
  check('every view runs, and its count is the number of rows behind it', !wrong.length, wrong.slice(0, 5));
  const ids = o.groups.flatMap(g => g.views.map(v => v.id));
  check('view ids are unique', new Set(ids).size === ids.length, ids);
  check('paging gives the next rows', JSON.stringify(explorerRows(db, 'pages.all', { offset: 2, limit: 3 }).rows) === JSON.stringify(explorerRows(db, 'pages.all', { limit: 10 }).rows.slice(2, 5)), 'offset');
  // Sorting covers the whole list, not the page of it on screen, and keeps blanks last both ways.
  const by = (column, desc) => { const r = explorerRows(db, 'pages.all', { limit: 1000, sort: { column, desc } }); const c = r.columns.findIndex(x => x.key === column); return r.rows.map(x => x[c]); };
  const ordered = (list, cmp) => { const v = list.filter(x => x != null && x !== ''); return list.slice(0, v.length).every(x => x != null && x !== '') && v.every((x, k) => !k || cmp(v[k - 1], x)); };
  const numKey = explorerRows(db, 'pages.all').columns.find(c => c.kind === 'num' && c.key !== 'clicks').key;
  check(`a list sorts by a number (${numKey}), both ways`, ordered(by(numKey, true), (a, b) => a >= b) && ordered(by(numKey, false), (a, b) => a <= b), by(numKey, true));
  check('and by text, blanks last', ordered(by('title', false), (a, b) => a.toLowerCase() <= b.toLowerCase()), by('title', false));
  check('a sorted page is the same page of the whole sorted list', JSON.stringify(explorerRows(db, 'pages.all', { offset: 2, limit: 2, sort: { column: 'url', desc: true } }).rows) === JSON.stringify(explorerRows(db, 'pages.all', { limit: 1000, sort: { column: 'url', desc: true } }).rows.slice(2, 4)), 'offset');
  check('a column that does not exist keeps the usual order', JSON.stringify(explorerRows(db, 'pages.all', { sort: { column: '1; DROP TABLE pages', desc: true } }).rows) === JSON.stringify(explorerRows(db, 'pages.all').rows), 'order');
  let sortable = true;
  for (const g of EXPLORER_GROUPS) for (const w of g.views) for (const c of explorerRows(db, `${g.id}.${w.id}`, { limit: 1 }).columns) {
    try { explorerRows(db, `${g.id}.${w.id}`, { limit: 5, sort: { column: c.key, desc: true } }); } catch (e) { sortable = `${g.id}.${w.id} by ${c.key}: ${e.message}`; }
  }
  check('every column of every list sorts', sortable === true, sortable);
  check('a view that does not exist is refused', (() => { try { explorerRows(db, 'pages.nope'); return false; } catch { return true; } })(), 'no error');
  check('the dashboard call answers an overview and a page of rows', crawlExplorer(dir, site, {}).groups.length === EXPLORER_GROUPS.length && crawlExplorer(dir, site, { view: 'pages.all', limit: 2 }).rows.length === 2, 'shape');

  db.prepare("INSERT INTO sitemap_urls (url, url_key) VALUES ('https://x.test/old', 'https://x.test/old'), ('https://x.test/unseen', 'https://x.test/unseen')").run();
  db.prepare("INSERT INTO redirect_sources (url_key, url, status, final_url) VALUES ('https://x.test/old', 'https://x.test/old', 301, 'https://x.test/new')").run();
  const smap = id => explorerRows(db, `sitemaps.${id}`).rows.map(r => r[0]);
  check('a sitemap address that redirects is not called unreached', smap('redirecting').join() === 'https://x.test/old' && smap('not-crawled').join() === 'https://x.test/unseen', [smap('redirecting'), smap('not-crawled')]);

  console.log('\nWhat the crawl records');
  const imgs = db.prepare('SELECT url, alt FROM page_images').all();
  const alt = n => imgs.find(i => i.url.endsWith(n))?.alt;
  check('missing and empty alt are told apart', alt('/a.jpg') === null && alt('/b.jpg') === '', imgs);
  check('a lazy-loaded image is recorded by its real address', alt('/lazy.jpg') === 'Lazy' && alt('/lazy-set.jpg') === 'Set' && alt('/pic.jpg') === 'Picture', imgs);
  check('the explorer counts them', count('images.no-alt') === 1 && count('images.heavy') === 1 && count('images.broken') === 1, ['no-alt', 'heavy', 'broken'].map(x => count(`images.${x}`)));
  const labels = db.prepare("SELECT target_url u, img_alt a FROM links WHERE anchor_text = '' ORDER BY rowid").all().map(r => r.a);
  check('a link is named by its image alt or aria-label, and by nothing when it has neither', JSON.stringify(labels) === JSON.stringify(['Email us', null, 'Logo alt']), labels);
  check('only the link with no name at all is listed', count('links.no-text') === 1, count('links.no-text'));
  const insecure = u => extractPage('<html><body><form action="http://x.test/a"><input></form></body></html>', u, 'x.test')?.detail?.insecureForms;
  check('a form sending over http counts on an https page', insecure('https://x.test/') === 1, insecure('https://x.test/'));

  console.log('\nChecks');
  runAudit(dir, site, { includeJudgement: false });
  const found = id => db.prepare('SELECT url_key k FROM findings WHERE check_id = ? ORDER BY url_key').all(id).map(r => new URL(r.k).pathname.replace(/\/$/, ''));
  for (const [id, want] of [['multiple-title', '/two-titles'], ['multiple-meta-description', '/two-titles'], ['head-tag-in-body', '/late-canonical'], ['canonical-header-conflict', '/header-canonical'], ['meta-refresh-redirect', '/refresh'], ['placeholder-text', '/lorem']]) check(`${id} fires on its page and no other`, found(id).join() === want, found(id));
  check('exact-duplicate-content gives one finding for the pair', found('exact-duplicate-content').length === 1 && /^\/dup-/.test(found('exact-duplicate-content')[0]), found('exact-duplicate-content'));

  console.log('\nJobs');
  const known = new Set(CHECKS.map(c => c.id)), jobs = new Set(WORKSTREAMS.map(w => w.id));
  check('every check named in a job exists', NAMED_CHECKS.every(id => known.has(id)), NAMED_CHECKS.filter(id => !known.has(id)));
  check('every check belongs to a job', CHECKS.every(c => jobs.has(workstreamOf(c.id, c.category))), CHECKS.filter(c => !jobs.has(workstreamOf(c.id, c.category))).map(c => c.id));
  check('no em dash in a title or fix', CHECKS.every(c => !/—/.test(c.title) && !/—/.test(c.fix ?? '')), CHECKS.filter(c => /—/.test(`${c.title}${c.fix ?? ''}`)).map(c => c.id));

  console.log('\nExport');
  store.db.prepare("INSERT INTO search_analytics (date, query, page, page_key, clicks, impressions, ctr, position) VALUES (date('now','-3 day'), '=cmd()', ?, ?, 3, 30, 0.1, 4), (date('now','-3 day'), 'quiet', ?, ?, 0, 9, 0, 40)").run(site, site, `${site}zzz`, `${site}zzz`);
  const x = writeDataExport(dir, site, 'xlsx', 28, dir), files = unzip(x.file);
  const book = files.get('xl/workbook.xml') ?? '', sheets = [...book.matchAll(/<sheet [^>]*name="([^"]+)"/g)].map(m => m[1]);
  check('the workbook has a file for every tab, all intact', sheets.length > 10 && sheets.every((_, i) => files.has(`xl/worksheets/sheet${i + 1}.xml`)), sheets);
  check('tab names are unique and short enough for Excel', new Set(sheets).size === sheets.length && sheets.every(s => s.length <= 31), sheets);
  check('no cell is a formula', ![...files.values()].some(t => /<f>/.test(t)), 'formula cell');
  const z = writeDataExport(dir, site, 'csv', 28, dir), csvs = unzip(z.file);
  check('the CSV zip holds the same tables', JSON.stringify(z.counts) === JSON.stringify(x.counts), [x.counts, z.counts]);
  const text = [...csvs.values()].join('\n');
  check('a query that starts like a formula is neutralised in CSV', text.includes("'=cmd()") && !/(^|,)"?=cmd/m.test(text), text.match(/.{0,20}=cmd.{0,10}/)?.[0]);
  const sheet = name => [...csvs].find(([f]) => f.endsWith(` ${name}.csv`))?.[1].split('\r\n').slice(1) ?? [];
  check('queries by page start with the most-clicked', /cmd/.test(sheet('Google queries by page')[0] ?? ''), sheet('Google queries by page').slice(0, 2));
  const top10 = db.prepare('SELECT check_id id, SUM(priority) p FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY check_id ORDER BY priority DESC) r FROM findings) WHERE r <= 10 GROUP BY 1 ORDER BY p DESC LIMIT 1').get().id;
  check('issues are ranked by their ten best findings', sheet('Issues')[0]?.startsWith(`"${CHECKS.find(c => c.id === top10).title}"`), [top10, sheet('Issues')[0]]);
  check('a property with no data has no export', writeDataExport(dir, 'https://never-seen.test/', 'csv', 28, dir) === null, 'exported');

  console.log('\nComparable crawls');
  await crawl(50);
  check('two full crawls are compared', latestTwoCrawls(db).length === 2, latestTwoCrawls(db));
  await crawl(2);
  check('a crawl cut short is not compared with a full one', latestTwoCrawls(db).length === 1, latestTwoCrawls(db));
  const jump = diffLatest(db).sizeJump;
  check('and the drop in pages is reported', jump?.to === 2 && jump.from > 5, jump);
  await crawl(50);
  const pair = latestTwoCrawls(db).map(c => db.prepare('SELECT COUNT(*) n FROM page_snapshots WHERE crawl_id = ?').get(c.crawl_id).n);
  check('the next full crawl is compared with the last full one, past the short one', pair.length === 2 && pair[0] === pair[1], pair);
  check('Search Console freshness reads the newest day', !!gscFreshness(db), gscFreshness(db));
  store.close();
} finally {
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
