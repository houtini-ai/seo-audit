// The site profile: what is saved and refused, the type suggested from the crawl, the audit leaving
// out checks for other kinds of site, and brand names in the branded split. Temporary databases only.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { dbPathFor } from '../dist/core/paths.js';
import { getSiteProfile, saveSiteProfile, siteProfileView, suggestSiteType } from '../dist/core/siteProfile.js';
import { SITE_TYPES, SITE_TYPE_LABEL, brandTokenOf } from '../dist/core/siteProfileStore.js';
import { loadBrandQueries } from '../dist/core/brand.js';
import { runAudit } from '../dist/audit/engine.js';
import { CHECKS } from '../dist/audit/checks.js';
import { buildWebCallHandlers } from '../dist/core/webHandlers.js';

let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)}`); } };
const refused = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };
const dir = mkdtempSync(path.join(os.tmpdir(), 'profile-'));
let n = 0;
const open = (site = `sc-domain:site${n++}.test`) => { const a = new AuditDatabase(dbPathFor(dir, site)); a.upsertProperty(site, 'apex'); return { a, site }; };
const ld = (...nodes) => JSON.stringify(nodes.map(x => JSON.stringify(x)));
function crawl(a, site, pages) {
  a.db.prepare(`INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status) VALUES ('c1', ?, ?, 'completed')`).run(`https://${site.slice(10)}`, site.slice(10));
  const ins = a.db.prepare(`INSERT INTO pages (crawl_id, url, url_key, status_code, indexable, json_ld) VALUES ('c1', ?, ?, 200, ?, ?)`);
  for (const [p, j, indexable = 1] of pages) ins.run(`https://${site.slice(10)}${p}`, `https://${site.slice(10)}${p === '/' ? '' : p}`, indexable, j);
}
const plain = (k, at = 0) => Array.from({ length: k }, (_, i) => [`/post-${at + i}`, ld({ '@type': 'BlogPosting' })]);
const suggest = (pages) => { const { a, site } = open(); crawl(a, site, pages); const s = suggestSiteType(a.db); a.close(); return s; };

// Saving
{
  const { a, site } = open('sc-domain:mine.com.au');
  const d = getSiteProfile(a, site);
  ok('nothing saved: no type, and the country from the domain ending', d.siteType === null && d.markets[0] === 2036 && d.updatedAt === null, d);
  const p = saveSiteProfile(a, site, { siteType: 'ecommerce', brandNames: [' Mine  Co ', 'mine co', ''], competitors: ['https://www.Rival.com/shop', 'mine.com.au'], topics: ['running shoes'], markets: ['Australia', 2840] });
  ok('names are tidied and not repeated', JSON.stringify(p.brandNames) === '["Mine Co"]', p.brandNames);
  ok('a competitor is stored as its domain, and the site itself is left out', JSON.stringify(p.competitors) === '["rival.com"]', p.competitors);
  ok('countries keep their order', JSON.stringify(p.markets) === '[2036,2840]', p.markets);
  const q = saveSiteProfile(a, site, { markets: [2826, 2036] });
  ok('one field can change alone', q.siteType === 'ecommerce' && q.topics.length === 1 && q.markets[0] === 2826);
  ok('the main country is the one paid lookups use', a.getDfsLocation(site) === 2826);
  ok('an unknown type is refused', refused(() => saveSiteProfile(a, site, { siteType: 'spaceship' }), /not a site type/));
  ok('a competitor that is no domain is refused by name', refused(() => saveSiteProfile(a, site, { competitors: ['nonsense'] }), /"nonsense" is not a domain/));
  ok('an unknown country is refused, never read as the US', refused(() => saveSiteProfile(a, site, { markets: ['Atlantis'] }), /Atlantis/) && refused(() => saveSiteProfile(a, site, { markets: [99] }), /99/));
  ok('no country is refused', refused(() => saveSiteProfile(a, site, { markets: [] }), /at least one/));
  ok('a two-letter brand name is refused', refused(() => saveSiteProfile(a, site, { brandNames: ['HP'] }), /too short/) && brandTokenOf('H&M') === null && brandTokenOf('Café 21') === 'cafe21');
  ok('too many topics are refused, not cut', refused(() => saveSiteProfile(a, site, { topics: Array.from({ length: 31 }, (_, i) => `t${i}`) }), /Up to 30/));
  ok('after refusals the saved profile is unchanged', getSiteProfile(a, site).competitors[0] === 'rival.com');
  ok('the type can be cleared', saveSiteProfile(a, site, { siteType: '' }).siteType === null);
  a.close();
}
// Suggesting
ok('no crawl: no suggestion', (() => { const { a } = open(); const s = suggestSiteType(a.db); a.close(); return s === null; })());
ok('every type has a label', SITE_TYPES.every(t => SITE_TYPE_LABEL[t]));
const offer = { '@type': 'Product', name: 'x', offers: { '@type': 'Offer', price: '1' } };
{
  const s = suggest([...plain(10), ...Array.from({ length: 5 }, (_, i) => [`/products/p${i}`, null])]);
  ok('shop addresses: online shop, with the count', s.type === 'ecommerce' && /5 of 15 pages/.test(s.reason), s);
}
ok('product markup with an offer: online shop', suggest([...plain(5), ...[1, 2, 3].map(i => [`/item-${i}`, ld(offer)])]).type === 'ecommerce');
ok('product reviews with no offer: not a shop', suggest([...plain(5), ...[1, 2, 3, 4].map(i => [`/review-${i}`, ld({ '@type': 'Product', name: 'x', review: {} })])]).type === 'general');
ok('two products on a small site: not a shop', suggest([...plain(5), ['/products/a', null], ['/products/b', null]]).type === 'general');
ok('three products among a hundred pages: not a shop', suggest([...plain(100), ...[1, 2, 3].map(i => [`/products/p${i}`, null])]).type === 'general');
ok('products kept out of the index do not count', suggest([...plain(5), ...[1, 2, 3].map(i => [`/products/p${i}`, null, 0])]).type === 'general');
ok('job adverts: jobs', suggest([...plain(5), ...[1, 2, 3].map(i => [`/job-${i}`, ld({ '@type': 'JobPosting' })])]).type === 'jobs');
ok('places to stay: travel', suggest([...plain(5), ...[1, 2, 3].map(i => [`/stay-${i}`, ld({ '@type': ['Hotel', 'Thing'] })])]).type === 'travel');
ok('mostly news articles: publisher', suggest([...plain(5), ...[1, 2, 3].map(i => [`/n-${i}`, ld({ '@type': 'NewsArticle' })])]).type === 'publisher');
ok('a few news articles: not a publisher', suggest([...plain(12), ...[1, 2, 3].map(i => [`/n-${i}`, ld({ '@type': 'NewsArticle' })])]).type === 'general');
ok('a home page that is a plumber: local', suggest([['/', ld({ '@type': 'Plumber', name: 'x' })], ...plain(4)]).type === 'local');
ok('a home page that is a company: general', suggest([['/', ld({ '@type': 'Corporation', name: 'x' })], ...plain(4)]).type === 'general');
ok('an inner page that is a plumber: not local', suggest([['/', null], ['/contact', ld({ '@type': 'Plumber', name: 'x' })], ...plain(4)]).type === 'general');

// The audit
{
  const { a, site } = open(); crawl(a, site, plain(5)); a.close();
  const shop = CHECKS.filter(c => c.siteTypes).map(c => c.id);
  ok('industry checks are marked, and most checks are not', shop.includes('product-gone-404') && shop.length < 20, shop);
  const set = t => { const b = new AuditDatabase(dbPathFor(dir, site)); saveSiteProfile(b, site, { siteType: t }); b.close(); };
  const ran = r => { const b = new AuditDatabase(dbPathFor(dir, site)); const x = JSON.parse(b.db.prepare('SELECT check_ids FROM audit_runs WHERE run_id = ?').get(r.runId).check_ids).map(i => i.split('@')[0]); b.close(); return x; };
  const r0 = runAudit(dir, site);
  ok('no choice: industry checks run', ran(r0).includes('product-gone-404') && !r0.notForThisSite);
  set('publisher'); const r1 = runAudit(dir, site);
  ok('a publisher: product checks are left out and named', !ran(r1).includes('product-gone-404') && r1.notForThisSite?.includes('product-gone-404'), r1.notForThisSite);
  ok('every other check still runs', ran(r0).length - ran(r1).length === r1.notForThisSite.length);
  set('ecommerce'); ok('a shop: they run', ran(runAudit(dir, site)).includes('product-gone-404'));
}
// Brand names
{
  const { a, site } = open('sc-domain:acmewidgets.test');
  const ins = a.db.prepare(`INSERT INTO search_analytics (date, query, page, page_key, clicks, impressions, ctr, position, country, device) VALUES ('2026-12-01', ?, 'https://acmewidgets.test/', 'https://acmewidgets.test', ?, 10, 0, 1, NULL, NULL)`);
  for (const [q, c] of [['acme widgets', 5], ['acmewidgets', 5], ['turbo flange', 2], ['turboflange 3000', 1], ['flange', 1], ['turbo flanges', 1]]) ins.run(q, c);
  const branded = () => { const m = loadBrandQueries(a.db, site); return { m, q: a.db.prepare('SELECT q FROM temp.brand_query ORDER BY q').all().map(r => r.q) }; };
  ok('without names, only the domain is brand', branded().q.join() === 'acme widgets,acmewidgets', branded().q);
  saveSiteProfile(a, site, { brandNames: ['Turbo Flange'] });
  ok('a saved name counts, joined or spaced, on the same connection', branded().q.join() === 'acme widgets,acmewidgets,turbo flange,turboflange 3000', branded().q);
  ok('a part of the name, or its plural, does not', !branded().q.includes('flange') && !branded().q.includes('turbo flanges'));
  a.close();
}
// The page's handlers
{
  const h = buildWebCallHandlers({ dataDir: () => dir, apiKeys: () => ({ dataforseo: false, majestic: false }) });
  const v = await h.site_profile({ siteUrl: 'sc-domain:mine.com.au' });
  ok('the form gets the profile, the types and the countries', v.profile.competitors[0] === 'rival.com' && v.types.length === SITE_TYPES.length && v.countries.length > 10);
  const s = await h.save_site_profile({ siteUrl: 'sc-domain:mine.com.au', profile: { topics: ['a'] } });
  ok('and saves', s.profile.topics[0] === 'a');
  let e = null; try { await h.save_site_profile({ siteUrl: 'sc-domain:nobody.test', profile: {} }); } catch (x) { e = x; }
  ok('a site the console does not hold is refused', /^No data for .+ yet/.test(e?.message ?? ''));
  ok('and no database is made for it', siteProfileView(dir, 'sc-domain:nobody.test') === null);
}
rmSync(dir, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
