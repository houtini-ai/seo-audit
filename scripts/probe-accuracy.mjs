// Figures and findings that were wrong before the December 2026 code audit, each against a small
// fixture: page extraction, structured data, link counting, sync ranges, periods. No network, nothing paid.
// Run: node scripts/probe-accuracy.mjs   (after npm run build:server)
import path from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { dbPathFor } from '../dist/core/paths.js';
import { extractPage } from '../dist/core/extract.js';
import { finalizeLinkGraph } from '../dist/core/linkGraph.js';
import { planIncremental, planPageTotals } from '../dist/core/GscSync.js';
import { getDashboardData } from '../dist/core/dashboardData.js';
import { validateJsonLdColumn } from '../dist/audit/schema-validate.js';
import { CHECKS } from '../dist/audit/checks.js';
import { runAuditAsync } from '../dist/audit/runAuditAsync.js';
import { writeDataExport } from '../dist/core/dataExport.js';
import { listFindings } from '../dist/core/findingsQuery.js';

let pass = 0, fail = 0;
const check = (name, cond, detail) => { if (cond) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`FAIL  ${name} :: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); } };
const page = (body, head = '<title>T</title>') => extractPage(`<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`, 'https://ex.test/p/', 'ex.test', {});
const required = o => validateJsonLdColumn(JSON.stringify([JSON.stringify({ '@context': 'https://schema.org', ...o })])).filter(i => i.kind === 'required').map(i => i.detail);

console.log('\nPage extraction');
const filler = 'The same specification paragraph appears on both of these pages, word for word, so only the headings tell them apart. '.repeat(5);
const br = page('<h1>Racing<br>Rigs</h1><ul><li>one</li><li>two</li></ul><a href="/x"><div>Buy</div><div>now</div></a>');
check('a line break separates words in the H1', br.h1 === 'Racing Rigs', br.h1);
check('list items are counted as separate words', br.wordCount === 6, br.wordCount);
check('link text keeps its words apart', br.links[0]?.anchor === 'Buy now', br.links[0]?.anchor);
check('inline tags do not split a word', page('<h1>Ra<b>cing</b></h1>').h1 === 'Racing', '');
check('a title after a stray tag in <head> is read', page('x', '<div>x</div><title>Real</title>').title === 'Real', '');
check("an SVG's title is not the page's", page('<svg><title>Icon</title></svg>', '').title === null, page('<svg><title>Icon</title></svg>', '').title);
check('a description in any letter case is read', page('x', '<meta name="Description" content="Fine">').metaDescription === 'Fine', '');
check('different headings over the same text are different pages', page(`<main><h1>Red</h1><p>${filler}</p></main>`).detail.contentHash !== page(`<main><h1>Blue</h1><p>${filler}</p></main>`).detail.contentHash, '');
const cards = n => page(`<article><h2>Shared</h2><p>${filler}</p></article><article><h2>Other ${n}</h2><p>Card ${n}</p></article>`);
check('a list of article cards is read whole', cards(1).detail.contentHash !== cards(2).detail.contentHash && cards(1).bodyChunks.length === 2, cards(1).bodyChunks);
check('every image is queued for checking, lazy ones too', page(Array.from({ length: 20 }, (_, i) => `<img src="/${i}.jpg" alt="">`).join('') + '<img data-src="/lazy.jpg" alt="">').imageSrcs.length === 21, '');

console.log('\nStructured data');
const product = offers => required({ '@type': 'Product', name: 'P', offers });
check('a price range is a valid price', !product([{ '@type': 'AggregateOffer', lowPrice: '42.00', highPrice: '45.00', priceCurrency: 'GBP' }]).length, '');
check('a range with no low price is reported as that', /lowPrice/.test(product({ '@type': 'AggregateOffer', priceCurrency: 'GBP' })[0] ?? ''), '');
check('a price in priceSpecification counts', !product({ '@type': 'Offer', priceSpecification: [{ price: 5, priceCurrency: 'GBP' }] }).length, '');
check('an offer with no price is still reported', product({ '@type': 'Offer', priceCurrency: 'GBP' }).length === 1, '');
check('Article and Organization have nothing Google requires', !required({ '@type': 'Article', headline: 'H' }).length && !required({ '@type': 'Organization', name: 'O' }).length, '');

console.log('\nSync ranges');
const p = planIncremental('2026-03-31', '2026-07-01', '2026-09-28');
check('a sync after a long break starts where the data ends', p.startDate === '2026-03-27' && !p.noop, p);
const pt = planPageTotals({ min: '2026-01-01', max: '2026-03-31' }, '2026-01-01', '2026-07-01', '2026-09-28', false, new Date('2026-10-01'));
check('and so do the page totals', pt.startDate === '2026-03-27', pt);

const dir = mkdtempSync(path.join(tmpdir(), 'sac-accuracy-'));
let store;
const site = 'https://ex.test/', K = s => `https://ex.test${s}`;
try {
  store = new AuditDatabase(dbPathFor(dir, site));
  const db = store.db;
  db.prepare(`INSERT INTO property_meta (site_url, last_synced_at) VALUES (?, datetime('now'))`).run(site);
  const crawl = db.prepare(`INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status, urls_crawled, max_pages, started_at, finished_at) VALUES ('c1', ?, 'ex.test', 'completed', 5, ?, datetime('now'), datetime('now'))`);
  crawl.run(site, 100);
  const add = db.prepare(`INSERT INTO pages (crawl_id, url, url_key, status_code, content_type, indexable, indexable_reason, canonical_key, title, h1, body_chunks, redirects) VALUES ('c1', @k, @k, 200, 'text/html', @ix, @why, @canon, @title, @title, @chunks, @redir)`);
  const put = (k, o = {}) => add.run({ k: K(k), ix: 1, why: null, canon: null, title: 'Page', chunks: '[]', redir: null, ...o });
  put('/'); put('/new'); put('/product'); put('/alone');
  put('/c/product', { ix: 0, why: 'canonicalised', canon: K('/product') });
  db.prepare(`INSERT INTO redirect_sources (url_key, url, status, final_url, final_key, hops, crawl_id) VALUES (?, ?, 301, ?, ?, 1, 'c1')`).run(K('/old'), K('/old'), K('/new'), K('/new'));
  const link = db.prepare(`INSERT INTO links (crawl_id, source_url, source_key, target_url, target_key, is_internal, placement) VALUES ('c1', ?, ?, ?, ?, 1, 'body')`);
  for (const t of ['/old', '/c/product']) link.run(K('/'), K('/'), K(t), K(t));
  finalizeLinkGraph(db, 'c1', K('/'));
  const row = k => db.prepare('SELECT inlink_count n, click_depth d FROM pages WHERE url_key = ?').get(K(k));

  console.log('\nLinks that arrive indirectly');
  check('a link through a redirect counts for the page it ends at', row('/new').n === 1 && row('/new').d === 1, row('/new'));
  check('a link to a duplicate counts for its canonical page', row('/product').n === 1 && row('/product').d === 1, row('/product'));
  check('a page with no links still has none', row('/alone').n === 0 && row('/alone').d === null, row('/alone'));
  finalizeLinkGraph(db, 'c1', K('/'));
  check('counting again gives the same answer', row('/new').n === 1, row('/new'));

  // 217 days of page totals, a fifth of the clicks in the query rows; device rows stop 20 days early.
  const day = i => new Date(Date.UTC(2026, 8, 1) - i * 864e5).toISOString().slice(0, 10);
  const q = db.prepare(`INSERT INTO search_analytics (date, query, page, page_key, device, country, search_type, clicks, impressions, ctr, position) VALUES (@d, @q, @k, @k, '', '', 'web', @c, @i, 0, 5)`);
  const t = db.prepare(`INSERT INTO gsc_page_totals (date, page, page_key, search_type, clicks, impressions, ctr, position) VALUES (?, ?, ?, 'web', ?, ?, 0, 5)`);
  const seg = db.prepare(`INSERT INTO search_analytics_segments (date, query, page, page_key, device, country, search_type, clicks, impressions, ctr, position) VALUES (?, 'q', ?, ?, 'MOBILE', 'gbr', 'web', 3, 30, 0, 5)`);
  db.transaction(() => { for (let i = 0; i < 217; i++) { q.run({ d: day(i), q: 'clutch warranty', k: K('/new'), c: 2, i: 100 }); t.run(day(i), K('/new'), K('/new'), 10, 200); if (i >= 20) seg.run(day(i), K('/new'), K('/new')); } })();

  console.log('\nPeriods');
  const long = getDashboardData(dir, site, { days: 180 }), short = getDashboardData(dir, site);
  check('a long period uses the complete totals', long.summary.current.clicks === 1800, long.summary.current);
  check('with no earlier period there is no comparison', long.summary.prior === null && long.pagePerformance[0].prevClicks === null && long.pagePerformance[0].category === 'no earlier period', long.pagePerformance[0]);
  const dev = short.deviceBreakdown[0];
  check('device clicks compare two whole periods', dev.clicks === 84 && dev.prevClicks === 84, dev);
  check('an earlier period not held is empty, not nought', long.deviceBreakdown[0].prevClicks === null, long.deviceBreakdown[0]);
  const out = writeDataExport(dir, site, 'csv', 180, dir);
  check('the export is written for a period with nothing before it', !!out && out.counts['Google pages'] === 1, out?.counts);

  console.log('\nFindings');
  const run = id => CHECKS.find(c => c.id === id).run({ db, siteUrl: site, gscMaxDate: day(0), sitemapEnabled: true });
  const body = (text, title = 'Page') => db.prepare('UPDATE pages SET body_chunks = ?, title = ?, h1 = ? WHERE url_key = ?').run(JSON.stringify([{ heading: 'A', level: 2, text }]), title, title, K('/new'));
  body('short text about something else');
  check('terms missing from a page held whole are reported', run('body-missing-top-query').length === 1, run('body-missing-top-query'));
  body('x '.repeat(750));
  check('terms are not called missing when the stored text was cut', run('body-missing-top-query').length === 0, '');
  const query = v => db.prepare('UPDATE search_analytics SET query = ?').run(v);
  query('telefono'); body('x', 'Teléfono');
  check('accents do not hide a match', !run('title-missing-top-query').length && !run('h1-missing-top-query').length, '');
  query('цена tv'); body('x', 'Цена iPhone');
  check('Cyrillic words are compared', !run('title-missing-top-query').length, '');
  query('цена tv'); body('x', 'Something else');
  check('and a real miss is still reported', run('title-missing-top-query').length === 1, '');

  t.run(day(1), K('/alone'), K('/alone'), 1, 50);
  check('an orphan is reported after a complete crawl', run('orphan-with-impressions').some(f => f.urlKey === K('/alone')), run('orphan-with-impressions'));
  db.prepare('UPDATE crawl_metadata SET max_pages = 5').run();
  const orphan = CHECKS.find(c => c.id === 'orphan-with-impressions');
  check('and not after one that hit its page limit, which says why', !run('orphan-with-impressions').length && /page limit/.test(orphan.collected({ db, siteUrl: site }) ?? ''), '');
  db.prepare('UPDATE crawl_metadata SET max_pages = 100').run();

  for (let i = 0; i < 60; i++) put(`/go/${i}`, { ix: 0, why: 'redirect', redir: '[1]' });
  const waste = run('discover-crawl-waste')[0]?.evidence;
  check('a redirect to another site is wasted once', waste?.wasted === 61 && parseFloat(waste.wasteRatio) <= 100, waste);

  console.log('\nThe audit off the main thread');
  let ticks = 0; const timer = setInterval(() => ticks++, 5);
  const r = await runAuditAsync(dir, site, { topLimit: 1 });
  clearInterval(timer);
  check('the server keeps answering while it runs', ticks > 3 && r.total > 0, { ticks, total: r.total });
  const wrongSite = await runAuditAsync(dir, 'https://typo.test/').then(() => 'ran', e => e.message);
  check('a refusal reaches the caller in words', wrongSite !== 'ran' && /typo\.test/.test(wrongSite), wrongSite);

  console.log('\nSorting findings');
  const all = o => listFindings(dir, site, { limit: 500, ...o });
  for (const s of ['severity', 'issue', 'url', 'clicks', 'impressions', 'impact']) {
    const a = all({ sort: s, desc: true }), b = all({ sort: s, desc: false });
    check(`by ${s}, both ways, every finding`, a.total === b.total && a.rows.length === b.rows.length && a.rows.length > 1, { a: a.total, b: b.total });
  }
  const urls = all({ sort: 'url', desc: false }).rows.map(f => f.urlKey).filter(Boolean);
  check('in order', JSON.stringify(urls) === JSON.stringify([...urls].sort((x, y) => (x.toLowerCase() < y.toLowerCase() ? -1 : 1))), urls.slice(0, 5));
} catch (e) { fail++; console.log(`FAIL  the fixture stopped: ${e.stack}`); } finally { store?.close(); rmSync(dir, { recursive: true, force: true }); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
