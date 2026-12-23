// A shop, its crawl, and a stand-in for Google's Merchant API that refuses fields its published definitions lack.
import { readFileSync } from 'node:fs';
import { AuditDatabase } from '../../../dist/core/AuditDatabase.js';
import { NotRead } from '../../../dist/core/politeReader.js';
import { googleError } from '../../../dist/core/googleApi.js';
import { dbPathFor } from '../../../dist/core/paths.js';

const FIELDS = JSON.parse(readFileSync(new URL('./report-fields.json', import.meta.url), 'utf8')).views;
export const refusal = (code, reason, message = 'no', extra = {}) => googleError({ response: { status: code, data: { error: { code, message, status: 'X', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'x', metadata: { REASON: reason, ...extra } }] } } } });
export const ld = o => JSON.stringify([JSON.stringify({ '@type': 'Product', sku: 'A1', name: 'Boot', offers: { '@type': 'Offer', price: '50.00', priceCurrency: 'GBP', availability: 'https://schema.org/InStock' }, ...o })]);
export const site = 'sc-domain:shop.test', B = 'https://shop.test';
export function shop(dir) {
  const adb = new AuditDatabase(dbPathFor(dir, site)), db = adb.db; adb.upsertProperty(site, 'apex'); db.prepare("UPDATE property_meta SET last_synced_at = '2026-12-01'").run();
  db.prepare("INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status, started_at) VALUES ('c', ?, 'shop.test', 'completed', '2026-12-20 10:00:00')").run(B);
  const add = db.prepare("INSERT INTO pages (crawl_id, url, url_key, status_code, is_internal, indexable, indexable_reason, json_ld) VALUES ('c', @u, @u, @s, 1, @i, @r, @j)"), link = db.prepare("INSERT INTO links (crawl_id, source_url, source_key, target_url, target_key, is_internal, placement) VALUES ('c', @s, @s, @t, @t, 1, 'body')");
  const pg = (p, j = null, s = 200, i = 1, r = null) => add.run({ u: B + p, s, i, r, j }); pg('/'); pg('/products/boot', ld()); pg('/products/shoe', ld({ sku: 'S1', offers: { price: 99, priceCurrency: 'GBP' } })); pg('/products/hidden', null, 200, 0, 'noindex-meta'); pg('/products/lonely', null);
  for (const t of ['boot', 'shoe', 'hidden']) link.run({ s: `${B}/`, t: `${B}/products/${t}` }); adb.close();
}
/** The site as it is today: what the crawl of 20 December saw, unless a case changes it. */
const html = (j, head = '') => `<html><head><title>x</title>${head}${j ? `<script type="application/ld+json">${JSON.parse(j)[0]}</script>` : ''}</head><body><p>Hello.</p></body></html>`;
export const live = { '/products/boot': html(ld()), '/products/shoe': html(ld({ sku: 'S1', offers: { price: 99, priceCurrency: 'GBP' } })), '/products/hidden': html(null, '<meta name="robots" content="noindex">'), '/robots.txt': 'User-agent: *\nAllow: /' }, visited = [];
export const page = html;
export const visit = async u => { const x = new URL(u), w = live[x.pathname + x.search] ?? live[x.pathname]; visited.push(x.pathname + x.search); if (w === 'busy') throw new NotRead('busy', 'http', 429); if (typeof w === 'number' || w == null) throw new NotRead('no', 'http', w ?? 404); return { url: u, status: 200, type: 'text/html', text: w }; };
const prod = (id, slug, o = {}, s = {}) => ({ offerId: id, feedLabel: 'GB', productAttributes: { title: slug, link: `${B}/products/${slug}`, price: { amountMicros: '50000000', currencyCode: 'GBP' }, availability: 'IN_STOCK', ...o }, productStatus: { destinationStatuses: [{ approvedCountries: ['GB'] }], itemLevelIssues: [], ...s } });
const bad = { destinationStatuses: [{ disapprovedCountries: ['GB'] }], itemLevelIssues: [{ code: 'image', description: 'Image too small', documentation: 'https://support.google.com/x', attribute: 'image link', severity: 'DISAPPROVED', resolution: 'merchant_action', reportingContext: 'FREE_LISTINGS' }, { code: 'image', description: 'Image too small', severity: 'DISAPPROVED', reportingContext: 'SHOPPING_ADS' }] };
const PRODUCTS = [prod('A1', 'boot', { link: `${B}/products/boot?variant=9` }), prod('S1', 'shoe'), prod('H1', 'hidden'), prod('L1', 'lonely'), prod('N1', 'nowhere', { itemGroupId: 'g' }), prod('N2', 'nowhere', { itemGroupId: 'g' }), prod('X1', 'boot', {}, bad), { ...prod('OLD', 'boot'), archived: true }];
export const state = { accounts: [{ accountId: '7', accountName: 'Other', homePageUri: 'https://other.test' }, { accountId: '42', accountName: 'Shop', homePageUri: 'https://www.shop.test/' }], fail: {}, sent: [] }, M = v => ({ amountMicros: String(v * 1e6), currencyCode: 'GBP' });
export const google = { email: 'robot@project.test', call: async (url, o) => {
  const u = new URL(url), p = u.pathname; state.sent.push({ method: o.method ?? 'GET', p, body: o.body, scope: o.scope });
  if (/\/accounts$/.test(p)) { if (state.fail.accounts) throw state.fail.accounts; return { accounts: state.accounts }; }
  if (/registerGcp$/.test(p)) { if (state.fail.register) throw state.fail.register; return {}; }
  if (/\/products$/.test(p)) { if (state.fail.products) throw state.fail.products; const at = Number(u.searchParams.get('pageToken') ?? 0); const LIST = state.products ? PRODUCTS.map(state.products) : PRODUCTS; return { products: LIST.slice(at, at + 5), ...(at + 5 < PRODUCTS.length ? { nextPageToken: String(at + 5) } : {}) }; }
  const q = /^SELECT (.+) FROM (\w+)(?: WHERE (.+?))?(?: ORDER BY (\w+))?$/.exec(o.body.query); if (!q || !FIELDS[q[2]]) throw new Error(`bad query ${o.body.query}`);
  const used = [...q[1].split(', '), ...[...(q[3] ?? '').matchAll(/(\w+) (?:=|BETWEEN)/g)].map(m => m[1])]; for (const f of used) if (!FIELDS[q[2]].includes(f)) throw new Error(`no field ${f} in ${q[2]}`);
  if (state.fail[q[2]]) throw state.fail[q[2]];
  const R = (k, l) => ({ results: l.map(x => ({ [k]: x })) });
  if (q[2] === 'product_performance_view') return R('productPerformanceView', [{ offerId: 'a1', marketingMethod: 'ORGANIC', clicks: '9', impressions: '300' }, { offerId: 'S1', marketingMethod: 'ORGANIC', clicks: '0', impressions: '400' }, { offerId: 'A1', marketingMethod: 'ADS', clicks: '50', impressions: '900' }]);
  if (q[2] === 'price_competitiveness_product_view') return R('priceCompetitivenessProductView', [{ offerId: 'A1', title: 'boot', reportCountryCode: 'GB', price: M(50), benchmarkPrice: M(40) }, { offerId: 'S1', title: 'shoe', reportCountryCode: 'GB', price: M(50) }]);
  if (q[2] === 'product_view') return R('productView', state.own ?? [['A1', 'Boots'], ['S1', 'Trainers'], ['H1', 'Boots']].map(([offerId, c]) => ({ offerId, categoryL1: 'Clothing', categoryL2: 'Shoes', categoryL3: c })));
  if (q[2] === 'best_sellers_product_cluster_view' && state.best) return R('bestSellersProductClusterView', state.best);
  if (q[2] === 'best_sellers_product_cluster_view') return R('bestSellersProductClusterView', [{ rank: '1', title: 'Hot boot', reportCategoryId: '166', categoryL1: 'Clothing', categoryL2: 'Shoes', categoryL3: 'Boots', inventoryStatus: 'IN_STOCK', reportDate: { year: 2026, month: 11, day: 1 } }, { rank: '2', title: 'Hot sandal', reportCategoryId: '166', categoryL1: 'Clothing', categoryL2: 'Shoes', categoryL3: 'Boots', relativeDemand: 'HIGH', relativeDemandChange: 'RISER', inventoryStatus: 'NOT_IN_INVENTORY' }]);
  return R('competitiveVisibilityCompetitorView', [{ domain: 'rival.test', rank: '1', isYourDomain: false, pageOverlapRate: 0.2, higherPositionRate: 0.5, relativeVisibility: 1.5 }, { domain: 'shop.test', rank: '2', isYourDomain: true }]);
} };
