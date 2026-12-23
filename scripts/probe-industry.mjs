// Checks for shops, job sites, travel and local, and publishers: each firing, and each staying quiet on the
// honest case nearest to it. Fixture databases and a local server for the news sitemap. No outside network.
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { dbPathFor } from '../dist/core/paths.js';
import { fetchSitemapUrls } from '../dist/core/sitemap.js';
import { amounts, shownAmounts } from '../dist/core/amounts.js';
import { extractPage } from '../dist/core/extract.js';
import { CLOSED, endOf, gtinFault, INDUSTRY_CHECKS, titleFaults } from '../dist/audit/checks-industry.js';
import { CHECKS } from '../dist/audit/checks.js';
import { WORKSTREAMS, workstreamOf } from '../dist/audit/workstreams.js';

let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)?.slice(0, 900)}`); } };
const dirs = [], B = 'https://site.test', NOW = '2026-12-20';
/** A site from a list of pages: [path, markup nodes, text, more columns]. */
function site(pages, prep = () => {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'industry-')); dirs.push(dir);
  const adb = new AuditDatabase(dbPathFor(dir, 'sc-domain:site.test')), db = adb.db; adb.upsertProperty('sc-domain:site.test', 'apex');
  db.prepare("INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status, started_at) VALUES ('c', ?, 'site.test', 'completed', ?)").run(B, `${NOW} 10:00:00`);
  const add = db.prepare("INSERT INTO pages (crawl_id, url, url_key, status_code, content_type, is_internal, indexable, canonical_key, title, h1, word_count, inlink_count, json_ld, body_chunks, shown_amounts) VALUES ('c', @u, @u, 200, 'text/html', 1, @idx, @canon, @t, @h1, @w, @links, @j, @b, @s)");
  for (const [p, nodes, body, o = {}] of pages) add.run({ u: B + p, idx: o.idx ?? 1, canon: o.canon ?? B + p, t: o.h1 ?? p, h1: o.h1 ?? null, w: (body ?? '').split(/\s+/).length, links: o.links ?? 1, j: nodes ? JSON.stringify([].concat(nodes).map(n => JSON.stringify(n))) : null, b: body == null ? null : JSON.stringify(o.chunks ?? [{ heading: o.h1 ?? null, level: 1, text: body }]), s: body == null || o.s === null ? null : JSON.stringify(shownAmounts(body)) });
  prep(db);
  const found = id => INDUSTRY_CHECKS.find(c => c.id === id).run({ db, gscMaxDate: NOW, siteUrl: 'sc-domain:site.test' });
  return { found, urls: id => found(id).map(f => f.urlKey?.slice(B.length) ?? null).join(' '), close: () => adb.close() };
}
const offer = (o = {}) => ({ '@type': 'Offer', price: '49.99', priceCurrency: 'GBP', availability: 'https://schema.org/InStock', ...o }), prod = (o = {}) => ({ '@type': 'Product', name: 'Boot', offers: offer(), ...o });

// 1. The small rules.
ok('barcode numbers: right, mistyped, wrong length, a link', gtinFault('4006381333931') === null && gtinFault('00012345600012') === null && /last digit/.test(gtinFault('4006381333932')) && /5 digits/.test(gtinFault('12345')) && gtinFault('https://id.gs1.org/01/1') === 'not a number' && gtinFault('') === null);
ok('amounts in any style', [['£1,299.00', 1299], ['1.299,00 €', 1299], ['1 299 kr', 1299], ['only 49.99 now', 49.99], ['49,99 €', 49.99]].every(([s, n]) => amounts(s).includes(n)), amounts('1.299,00 €'));
ok('amounts that are not a price of their own', amounts('v1.2.3').every(n => n < 100) && amounts('40k - 50K a year').join() === '40000,50000' && shownAmounts([...Array(700).keys()].join(' ; ')) === null, amounts('v1.2.3'));
{ const s = extractPage('<body><header><b>£1,529</b><sup>99</sup></header><aside>£20</aside><main><h1>Card</h1><p>Text</p><script>var x = 777</script></main></body>', 'https://a.test/x', 'a.test').detail.shown; ok('prices in a header or side column are read, and scripts are not', s.numbers.includes(20) && s.prices.length >= 1 && !s.numbers.includes(777), s); }
ok('a date with no time lasts all day, everywhere', endOf('2026-12-20') > Date.parse('2026-12-21T08:00:00Z') && endOf('soon') === null);
ok('job titles: what does not belong', titleFaults('Nurse £30k - Ref 12345', 'Acme Health').join() === 'a salary,a job code' && titleFaults('Chef at Acme Foods!!', 'Acme Foods').join() === 'the company name,advertising words or symbols');
ok('job titles that only look odd are left alone', ['C# Developer (.NET 8)', 'Engineer II', 'Year 6 Teacher', 'Nurse, Band 5', 'Hiring Manager', '24/7 Support Agent'].every(t => titleFaults(t, 'Hays').length === 0));
ok('closed wording, and wording that is not', ['This job is no longer available', 'The position has been filled.', 'Applications are now closed', 'We are no longer accepting applications'].every(s => CLOSED.test(s)) && !['Applications close on 5 May', 'This role is available now', 'Filled with energy? Apply', 'The office is closed on Sundays'].some(s => CLOSED.test(s)));

// 2. Shops.
{
  const s = site([
    ['/ok', prod({ gtin13: '4006381333931' }), 'Boot for £49.99 today'], ['/drift', prod({ name: 'Shoe', gtin13: '4006381333932' }), 'Shoe now £59.99, was £70'],
    ['/script', prod({ name: 'Hat' }), 'Hat made of wool'], ['/before', prod({ name: 'Cap' }), 'Cap £10', { s: null }], ['/variants', { '@type': 'ProductGroup', name: 'Coat', productGroupID: 'G1', variesBy: 'https://schema.org/size', hasVariant: [prod({ name: 'Coat S', offers: offer({ price: 80 }) }), prod({ name: 'Coat L', offers: offer({ price: 90 }) })] }, 'Coat £90.00'],
    ['/copy', prod({ name: 'Blue lamp', gtin: '4006381333931' }), null], ['/ok-again', prod({ name: 'boot', gtin14: '04006381333931' }), null],
    ['/bare-group', { '@type': 'ProductGroup', name: 'Sock', hasVariant: [prod()] }, null], ['/other-group', { '@type': 'ProductGroup', name: 'Garden table', productGroupID: 'G1', variesBy: 'color' }, null], ['/coat-red', { '@type': 'ProductGroup', name: 'Coat red', productGroupID: 'G1', variesBy: 'color' }, null],
    ['/gone', prod({ name: 'Vase', offers: offer({ availability: 'OutOfStock' }) }), null], ['/gone-quiet', prod({ name: 'Jug', offers: offer({ availability: 'OutOfStock' }) }), null], ['/half', prod({ name: 'Pan', offers: [offer({ availability: 'OutOfStock' }), offer()] }), null],
    ['/', { '@type': 'Store', name: 'Shop', aggregateRating: { ratingValue: 4.9, reviewCount: 9 } }, null], ['/partners/bob', { '@type': 'Plumber', name: 'Bob', url: `${B}/partners/bob`, aggregateRating: { ratingValue: 4 } }, null], ['/rated', prod({ name: 'Mug', aggregateRating: { ratingValue: 4 } }), null],
  ], db => { const g = db.prepare("INSERT INTO gsc_page_totals (date, page, page_key, clicks, impressions, ctr, position) VALUES (?, ?, ?, ?, 100, 0, 5)"); for (let d = 1; d <= 28; d++) for (const [p, n] of [['/gone', 2], ['/half', 2], ['/ok', 5]]) g.run(`2026-12-${String(Math.min(20, d)).padStart(2, '0')}`.replace(/.*/, x => new Date(Date.parse(NOW) - (d - 1) * 864e5).toISOString().slice(0, 10)), B + p, B + p, n); });
  ok('a price that is not on the page; not one written by a script, from an older crawl, or shared by a variant', s.urls('product-price-not-on-page') === '/drift', s.found('product-price-not-on-page'));
  ok('only the mistyped barcode number', s.urls('gtin-invalid') === '/drift');
  ok('one number on two products, but not on two pages for one product', s.found('gtin-duplicate').length === 1 && s.found('gtin-duplicate')[0].evidence.products.map(p => p.name).join() === 'Boot,Blue lamp', s.found('gtin-duplicate'));
  ok('a group with no ID, and two products under one ID; a colour of the same coat is fine', s.found('variant-markup-incomplete').length === 2 && s.found('variant-markup-incomplete')[0].evidence.missing === 'productGroupID, variesBy' && s.found('variant-markup-incomplete')[1].evidence.products.map(p => p.name).join() === 'Coat,Garden table', s.found('variant-markup-incomplete'));
  ok('delivery and returns missing across the shop is one finding', s.found('delivery-returns-not-marked-up').length === 1 && s.found('delivery-returns-not-marked-up')[0].evidence.missing === 'delivery and returns');
  ok('out of stock matters only with clicks and with nothing left to sell', s.urls('out-of-stock-with-clicks') === '/gone' && s.found('out-of-stock-with-clicks')[0].evidence.clicks === 56, s.found('out-of-stock-with-clicks'));
  ok('stars on your own business, not on one you list or a product', s.urls('self-serving-reviews') === '/', s.found('self-serving-reviews')); s.close();
  const ban = site([...Array(6)].map((_, i) => [`/b${i}`, prod({ name: `B${i}` }), i ? 'Free delivery over £500' : 'Free delivery over £500. Now £20']));
  ok('a delivery banner is not the price', ban.urls('product-price-not-on-page') === '/b0' && ban.found('product-price-not-on-page')[0].evidence.pricesOnPage === '£20', ban.found('product-price-not-on-page')); ban.close();
  const set = site([...Array(6)].map((_, i) => [`/p${i}`, prod({ name: `P${i}` }), null]).concat([['/', { '@type': 'OnlineStore', name: 'S', hasMerchantReturnPolicy: { merchantReturnDays: 30 }, hasShippingService: { name: 'Post' } }, null]]));
  ok('set once on the shop itself is enough', set.found('delivery-returns-not-marked-up').length === 0); set.close();
}
// 3. Jobs.
{
  const job = (o = {}) => ({ '@type': 'JobPosting', title: 'Welder', hiringOrganization: { '@type': 'Organization', name: 'Acme' }, jobLocation: { address: { addressCountry: 'GB' } }, validThrough: '2027-02-01', ...o });
  const s = site([
    ['/open', job(), 'Welder needed. £30,000 a year', { h1: 'Welder' }], ['/closed', job(), 'Sorry, this job is no longer available', { h1: 'Welder' }], ['/closed-right', job({ validThrough: '2026-12-01' }), 'This job has expired', { h1: 'Welder', links: 0 }], ['/closed-unmarked', null, 'This job has expired'],
    ['/old', job({ validThrough: '2026-12-10' }), 'Welder', { h1: 'Welder' }], ['/today', job({ validThrough: NOW }), 'Welder', { h1: 'Welder' }], ['/list', [job(), job({ title: 'Painter' })], 'Jobs'], ['/twice', [job(), job()], 'Welder', { h1: 'Welder' }],
    ['/remote', job({ jobLocationType: 'TELECOMMUTE', jobLocation: undefined }), 'Welder', { h1: 'Welder' }], ['/remote-ok', job({ jobLocationType: 'TELECOMMUTE', jobLocation: undefined, applicantLocationRequirements: { name: 'UK' } }), 'Welder', { h1: 'Welder' }], ['/hybrid', job({ jobLocationType: 'TELECOMMUTE' }), 'Welder', { h1: 'Welder (hybrid)' }],
    ['/pay', job({ baseSalary: { value: { minValue: 40000, maxValue: 50000 } } }), 'Welder, pay to be agreed', { h1: 'Welder' }], ['/pay-k', job({ baseSalary: { value: { minValue: 40000, maxValue: 50000 } } }), 'Welder, 40k - 50k', { h1: 'Welder' }], ['/other', job({ title: 'Senior pipeline welder' }), 'We need somebody', { h1: 'Come and join us' }],
    ['/none', null, '0 jobs found'], ['/none-closed', null, 'No vacancies found', { idx: 0 }], ['/some', null, 'We found 20 jobs for you'], ['/chat', null, 'There are no results without effort'],
  ], db => db.prepare("INSERT INTO sitemap_urls (url_key, url) VALUES (?, ?)").run(`${B}/old`, `${B}/old`));
  ok('a page that says closed while the markup says open', s.urls('job-closed-still-marked-up') === '/closed', s.found('job-closed-still-marked-up'));
  ok('expired jobs still listed; the last day is not past, and an unlinked one is finished with', s.found('expired-jobs-still-listed').length === 1 && s.found('expired-jobs-still-listed')[0].evidence.sample.map(x => x.url.slice(B.length)).join() === '/old' && s.found('expired-jobs-still-listed')[0].evidence.inSitemap === 1, s.found('expired-jobs-still-listed'));
  ok('several jobs on a page, but not one job marked up twice', s.urls('jobs-marked-up-on-a-list') === '/list');
  ok('remote needs a country, and hybrid is not remote', s.urls('job-remote-markup') === '/remote /hybrid', s.found('job-remote-markup'));
  ok('a salary or title the page never shows', s.urls('job-markup-not-on-page') === '/pay /other', s.found('job-markup-not-on-page'));
  ok('empty lists Google can index', s.urls('empty-listing-indexable') === '/none', s.found('empty-listing-indexable')); s.close();
}
// 4. Events, places, trips, seasons.
{
  const ev = (o) => ({ '@type': 'MusicEvent', name: 'Gig', location: 'Hall', ...o }), rent = o => ({ '@type': 'VacationRental', name: 'Cabin', identifier: 'c1', image: Array(8).fill('x'), latitude: '51.12345', longitude: '-1.12345', containsPlace: { occupancy: { value: 4 } }, ...o });
  const same = 'our friendly team fixes boilers taps drains and showers every day of the week with no call out charge and a full guarantee on all work we do for homes and shops alike'.split(' '), page = p => `${p} plumbers. ${[...same, ...same.map(w => `${w}s`), ...same.map(w => `re${w}`)].join(' ')} in ${p}`;
  const place = (p, body) => [`/${p}`, { '@type': 'Plumber', name: 'Fixit', address: { addressLocality: p } }, body];
  const s = site([
    ['/past', ev({ startDate: '2026-10-01', endDate: '2026-10-02' }), null], ['/next', [ev({ startDate: '2026-10-01' }), ev({ startDate: '2027-10-01' })], null], ['/just', ev({ startDate: '2026-12-18' }), null], ['/vague', ev({ startDate: 'October' }), null],
    place('Leeds', page('Leeds')), place('York', page('York')), place('Hull', page('Hull')), place('Bath', `Bath ${[...Array(100)].map((_, i) => `word${i}`).join(' ')}`),
    ['/room?currency=USD', null, null], ['/room?currency=EUR', null, null, { canon: `${B}/room`, idx: 0 }], ['/room?currency=any', null, null], ['/r-ok', rent(), null], ['/r-bad', rent({ image: ['x'], containsPlace: {}, latitude: 51.1, longitude: -1.1 }), null],
  ]);
  { const e = (type, o) => ({ '@type': type, name: 'X', ...o }), t = site([['/expo', e('ExhibitionEvent', { startDate: '2026-10-01' }), null], ['/gig', e('MusicEvent', { startDate: '2026-10-01' }), null], ['/unclear', e('MusicEvent', { startDate: '2026-10-01', endDate: 'Spring' }), null]]);
    ok('an event with no end date is over only when its kind lasts a day', t.found('past-events-open')[0]?.evidence.sample.map(x => x.url.slice(B.length)).join() === '/gig', t.found('past-events-open')); t.close(); }
  ok('only pages whose events are all over by a week', s.found('past-events-open')[0]?.evidence.sample.map(x => x.url.slice(B.length)).join() === '/past', s.found('past-events-open'));
  ok('three towns with one text are one finding; the town with its own text is not in it', s.found('location-pages-alike').length === 1 && s.found('location-pages-alike')[0].evidence.places.map(p => p.place).sort().join() === 'Hull,Leeds,York', s.found('location-pages-alike'));
  ok('a currency copy without a canonical', s.found('currency-pages-indexable')[0]?.evidence.sample.join() === `${B}/room?currency=USD`);
  ok('rental markup: what is missing', s.urls('vacation-rental-incomplete') === '/r-bad' && s.found('vacation-rental-incomplete')[0].evidence.missing === 'containsPlace.occupancy.value, 8 photos (it has 1), latitude and longitude to 5 decimal places', s.found('vacation-rental-incomplete')); s.close();
  const news = d => ({ '@type': 'NewsArticle', headline: 'x', datePublished: d });
  const year = (days) => site([['/a', null, null], ['/fell', null, null], ['/old-news', news('2025-12-01'), null], ['/old-guide', news('2022-01-01'), null], ['/hidden', null, null, { idx: 0 }], ['/season', null, null], ['/same-rank', null, null], ['/small', null, null], ['/unseen', null, null]], db => { const g = db.prepare("INSERT INTO gsc_page_totals (date, page, page_key, clicks, impressions, ctr, position) VALUES (?, ?, ?, ?, 100, 0, ?)"); db.transaction(() => { for (let d = 0; d < days; d++) { const day = new Date(Date.parse(NOW) - d * 864e5).toISOString().slice(0, 10), old = d >= 364; for (const [p, c, pos] of [['/fell', old ? 10 : 2, old ? 3 : 8], ['/season', d < 28 || old ? 5 : 90, 3], ['/same-rank', old ? 10 : 2, 3], ['/gone', old ? 10 : 0, old ? 3 : 8], ['/hidden', old ? 10 : 1, old ? 3 : 8], ['/old-news', old ? 10 : 1, old ? 3 : 8], ['/old-guide', old ? 9 : 2, old ? 3 : 8], ['/small', old ? 1 : 0, 5]]) g.run(day, B + p, B + p, c, pos); } })(); });
  const y = year(400), short = year(200);
  ok('a fall against the same weeks last year, with a lower rank; not a page that is gone or hidden, news from then, a season, a small page, or a fall in interest', y.urls('clicks-down-on-last-year') === '/fell /old-guide' && y.found('clicks-down-on-last-year')[0].evidence.clicks === 224, y.found('clicks-down-on-last-year'));
  ok('with less than a year of figures it says nothing', short.found('clicks-down-on-last-year').length === 0); y.close(); short.close();
}
// 5. Publishers.
{
  const art = (o = {}) => ({ '@type': 'NewsArticle', headline: 'H', author: { '@type': 'Person', name: 'Ann Lee', url: `${B}/ann` }, ...o }), pay = p => art({ isAccessibleForFree: false, hasPart: p });
  const s = site([
    ['/1', art(), null], ['/2', art({ author: 'By Bob Ray' }), null], ['/3', art({ author: { '@type': 'Person', name: 'Cy Dee and Flo Gee', url: 'x' } }), null], ['/4', art({ author: { '@type': 'Person', name: 'Admin', url: 'x' } }), null], ['/5', art({ author: { '@type': 'Person', name: 'Hal Ink' } }), null], ['/6', art({ author: undefined }), null],
    ['/7', { '@graph': [art({ author: { '@id': '#p' } }), { '@type': 'Person', '@id': '#p', name: 'Jo Kay', sameAs: 'https://x.test' }] }, null], ['/8', art({ author: { '@type': 'Organization', name: 'News Desk' } }), null],
    ['/9', { '@graph': [art({ author: { '@id': '#q', name: 'Lu May' } }), { '@type': 'Person', '@id': '#q', name: 'Lu May', url: `${B}/lu` }] }, null],
    ['/p-ok', pay({ isAccessibleForFree: 'False', cssSelector: '.paywall' }), null], ['/p-none', pay(undefined), null], ['/p-id', pay({ isAccessibleForFree: false, cssSelector: '#paywall' }), null], ['/p-free', art({ isAccessibleForFree: true }), null],
  ]);
  const a = s.found('article-authors-unclear')[0]?.evidence;
  ok('author names: each fault named, clear ones left alone', a && a.articlesWithNoAuthor === 1 && a.authors.map(x => x.author).sort().join() === 'Admin,By Bob Ray,Cy Dee and Flo Gee,Hal Ink', a);
  ok('a paywall must say which part, by class', s.urls('paywall-markup-incomplete') === '/p-none /p-id', s.found('paywall-markup-incomplete')); s.close();
  const iso = h => new Date(Date.now() - h * 36e5).toISOString(), item = (i, d, o = '') => `<url><loc>${'BASE'}/n${i}</loc><news:news><news:publication><news:name>N</news:name><news:language>en</news:language></news:publication><news:publication_date>${d}</news:publication_date>${o || '<news:title>T</news:title>'}</news:news></url>`;
  const xml = items => `<?xml version="1.0"?><urlset xmlns:news="x">${items.join('')}</urlset>`, maps = { '/good.xml': [item(1, iso(3)), item(2, iso(47)), item(3, iso(47).slice(0, 10))], '/old.xml': [item(4, iso(1)), item(5, iso(90)), item(6, iso(2), ' ')], '/plain.xml': ['<url><loc>BASE/x</loc></url>'] };
  const server = http.createServer((q, r) => { const o = `http://127.0.0.1:${server.address().port}`; if (q.url === '/robots.txt') return r.end(Object.keys(maps).map(m => `Sitemap: ${o}${m}`).join('\n')); const m = maps[q.url]; if (!m) { r.statusCode = 404; return r.end(); } r.end(xml(m).replaceAll('BASE', o)); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const got = await fetchSitemapUrls(`http://127.0.0.1:${server.address().port}`, 'probe', { hostForm: 'asis' }), of = m => got.files.find(f => f.url.endsWith(m)).news; server.closeAllConnections(); server.close();
  ok('a news sitemap is read as one, and a plain one is not', of('/plain.xml') === null && of('/good.xml').entries === 3 && of('/good.xml').old === 0 && of('/good.xml').incomplete === 0, got.files);
  ok('old articles and missing tags are counted', of('/old.xml').old === 1 && of('/old.xml').incomplete === 1 && of('/old.xml').missing.join() === 'title', of('/old.xml'));
  const n = site([['/', null, null]], db => { const f = db.prepare("INSERT INTO sitemap_files (url, source, outcome, news) VALUES (?, 'robots', 'ok', ?)"); f.run('good', JSON.stringify(of('/good.xml'))); f.run('old', JSON.stringify(of('/old.xml'))); f.run('big', JSON.stringify({ ...of('/good.xml'), entries: 1001 })); f.run('plain', null); });
  ok('the finding names each rule broken', n.found('news-sitemap-rules').map(f => `${f.evidence.sitemap}:${f.evidence.problems.length}`).sort().join() === 'big:1,old:2', n.found('news-sitemap-rules')); n.close();
}
// 6. All of them, on a site with nothing to say, and in the registry.
{
  const s = site([['/', null, 'Hello there'], ['/broken', null, null]]), db = s;
  ok('nothing fires on a plain site', INDUSTRY_CHECKS.every(c => db.found(c.id).length === 0), INDUSTRY_CHECKS.filter(c => db.found(c.id).length).map(c => c.id)); s.close();
  ok('each is registered once and belongs to a job of work', INDUSTRY_CHECKS.every(c => CHECKS.filter(x => x.id === c.id).length === 1 && WORKSTREAMS.some(w => w.id === workstreamOf(c.id, c.category))));
  ok('judgement is labelled, and never at full certainty', INDUSTRY_CHECKS.every(c => !c.labels.includes('N') || c.certainty < 1));
}
console.log(`\n${pass} passed, ${fail} failed`);
for (const d of dirs) try { rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* Windows may still hold a file */ }
process.exit(fail ? 1 : 0);
