// Merchant Center: setup steps from Google's refusals, feed against site, and what each table holds.
// Google is a stand-in that accepts only fields in its published definitions. No network, no key.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { googleError, googleFromEnv, GoogleError } from '../dist/core/googleApi.js';
import { feedProduct, stepFor } from '../dist/core/MerchantClient.js';
import { countryOf, differences, lacking, offersOf, stockOf } from '../dist/core/research/merchant.js';
import { researchHandlers } from '../dist/core/research/service.js';
import { google, ld, live, page as html, refusal, shop, site, state, visit, visited } from './fixtures/merchant/stand-in.mjs';
import { PAID_CALLS } from '../dist/core/research/types.js';

let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)?.slice(0, 900)}`); } };
const dir = mkdtempSync(path.join(os.tmpdir(), 'merchant-'));

// 1. Which step a refusal means.
{
  const serviceOff = googleError({ response: { status: 403, data: { error: { code: 403, status: 'PERMISSION_DENIED', message: 'off', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED' }] } } } });
  ok('each refusal leads to its own step', [serviceOff, refusal(401, 'GCP_NOT_REGISTERED'), refusal(401, 'PERMISSION_DENIED_ACCOUNTS'), googleError({ response: { status: 400, data: { error: 'invalid_grant', error_description: 'x' } } })].map(stepFor).join() === 'api,register,person,key', [serviceOff, refusal(401, 'GCP_NOT_REGISTERED')].map(stepFor));
  ok('the older form of "not registered" is known by its words', stepFor(googleError({ response: { status: 401, data: { error: { code: 401, status: 'UNAUTHENTICATED', message: 'GCP project with id x and number 1 is not registered with the merchant account.' } } } })) === 'register');
  ok('a busy or broken service is not a setup step', stepFor(refusal(503, 'UNAVAILABLE')) === null && stepFor(new Error('x')) === null);
  const file = path.join(dir, 'k.json'); writeFileSync(file, '{"client_email":"a@b.test"}');
  ok('no key, a placeholder, a missing file and half a key are all "not connected"', [undefined, 'your-key-here', path.join(dir, 'none.json'), file].every(v => googleFromEnv({ GOOGLE_APPLICATION_CREDENTIALS: v }) === null));
}
// 2. Feed against page.
const P = (o, s = {}) => feedProduct({ offerId: 'A1', feedLabel: 'GB', productAttributes: { title: 'Boot', link: 'https://shop.test/products/boot', price: { amountMicros: '50000000', currencyCode: 'GBP' }, availability: 'IN_STOCK', ...o }, productStatus: { destinationStatuses: [{ reportingContext: 'FREE_LISTINGS', approvedCountries: ['GB'] }], itemLevelIssues: [], ...s } });
const page = j => ({ url: 'u', status: 200, indexable: true, why: null, links: 1, offers: offersOf(j) }), diff = (p, j) => differences(p, page(j)).map(d => `${d.what}:${d.feed}|${d.page}`).join(';');
{
  ok('the same price and stock is no difference', diff(P(), ld()) === '');
  ok('a different price, and a different state of stock, are', diff(P(), ld({ offers: { price: 55, priceCurrency: 'GBP', availability: 'OutOfStock' } })) === 'Price:50.00|55.00;Stock:In stock|Out of stock', diff(P(), ld({ offers: { price: 55, priceCurrency: 'GBP', availability: 'OutOfStock' } })));
  ok('a page showing the sale price agrees', diff(P({ salePrice: { amountMicros: '40000000', currencyCode: 'GBP' } }), ld({ offers: { price: 40, priceCurrency: 'GBP' } })) === '');
  ok('another currency, a price in words, and no markup are unknown, not wrong', diff(P(), ld({ offers: { price: 60, priceCurrency: 'EUR' } })) === '' && diff(P(), ld({ offers: { price: 'from 60', priceCurrency: 'GBP' } })) === '' && diff(P(), null) === '');
  const variants = JSON.stringify([JSON.stringify({ '@type': 'ProductGroup', hasVariant: [{ '@type': 'Product', sku: 'A1', offers: { price: 50, priceCurrency: 'GBP', availability: 'InStock' } }, { '@type': 'Product', sku: 'B2', offers: { price: 70, priceCurrency: 'GBP', availability: 'OutOfStock' } }] })]);
  ok('a variant is compared with its own offer', diff(P(), variants) === '' && diff({ ...P(), offerId: 'B2' }, variants) === 'Price:50.00|70.00;Stock:In stock|Out of stock');
  ok('unnamed variants that differ prove nothing about stock', diff({ ...P(), offerId: 'ZZ' }, variants) === '');
  ok('a price range holds any price inside it', diff(P(), ld({ offers: { '@type': 'AggregateOffer', lowPrice: 30, highPrice: 60, priceCurrency: 'GBP' } })) === '' && diff(P(), ld({ offers: { '@type': 'AggregateOffer', lowPrice: 60, highPrice: 90, priceCurrency: 'GBP' } })) !== '');
  ok('stock names from both sides mean the same', stockOf('http://schema.org/SoldOut') === 'out' && stockOf('LIMITED_AVAILABILITY') === 'in' && stockOf('BACKORDER') === 'later' && stockOf('whatever') === null);
}
// 3. The view.
shop(dir);
const h = researchHandlers({ dataDir: () => dir, google: () => (state.none ? null : google), visit });
const run = async (siteUrl = site) => { const q = await h.research_quote({ view: 'merchant', input: { siteUrl }, fresh: true }), { runId } = await h.research_run({ quoteId: q.quoteId }); let r; do { await new Promise(r => setTimeout(r, 10)); r = await h.research_progress({ runId }); } while (r.state === 'running'); const p = r.resultId ? (await h.research_result({ id: r.resultId })).payload : null; return { ...r, p, rows: k => p.tables.find(t => t.id === k).rows }; };
{
  const r = await run();
  ok('the account is chosen by its website', r.state === 'done' && r.p.notes.some(n => /account 42/.test(n)), r.error);
  ok('every row fits its columns, and archived products are left out', r.p.tables.every(t => t.rows.every(x => x.length === t.columns.length)) && r.p.facts[0].value === 7, r.p?.facts);
  ok('one problem seen in two places is one problem, counted by product', r.rows('problems').length === 1 && r.rows('problems')[0][2] === 1 && r.rows('problems')[0][1] === 'Not shown' && /Fix first: Image too small/.test(r.p.verdict), r.rows('problems'));
  ok('only the shoe disagrees with its page, and a variant address finds its page', r.rows('clash').length === 1 && r.rows('clash')[0].slice(0, 4).join() === 'shoe,Price,50.00,99.00', r.rows('clash'));
  ok('an approved product on a hidden page is listed', r.rows('blocked').length === 1 && r.rows('blocked')[0][1] === 'Marked noindex', r.rows('blocked'));
  ok('products no page links to are listed once per group', r.rows('alone').map(x => `${x[0]}:${x[1]}:${x[2]}`).sort().join() === 'lonely:Found, with no links to it:1,nowhere:Not found:2', r.rows('alone'));
  ok('free clicks and adverts are not mixed', r.p.facts[3].value === 9 && /50 from adverts/.test(r.p.facts[3].note) && r.rows('ignored').map(x => x[0]).join() === 'shoe', r.p.facts[3]);
  ok('prices need a benchmark; best sellers you stock are left out; your own shop is not a rival', r.rows('prices').length === 1 && r.rows('prices')[0][4] === 25 && r.rows('best').map(x => x[1]).join() === 'Hot sandal' && r.rows('rivals').map(x => x[0]).join() === 'rival.test');
  ok('it only ever reads', state.sent.every(s => s.method === 'GET' || /reports:search$/.test(s.p)) && state.sent.every(s => s.scope === 'https://www.googleapis.com/auth/content'));
  state.fail = { product_performance_view: refusal(403, 'PERMISSION_DENIED_ACCOUNT'), best_sellers_product_cluster_view: refusal(403, 'NOT_ELIGIBLE') };
  const s = await run();
  ok('a report Google refuses is "not available", and never zero', s.state === 'done' && s.p.facts[3].value === null && s.rows('best').length === 0 && s.p.notes.some(n => /^Clicks: not available/.test(n)) && s.rows('clash')[0][4] === null, s.error ?? s.p.notes);
  const empty = (x, k) => x.p.tables.find(t => t.id === k).empty;
  ok('refused says refused; what hangs on it says it was not asked for', /^Not available for this account/.test(empty(s, 'best')) && /^Not asked for: it needs the number of your main category/.test(empty(s, 'rivals')), [empty(s, 'best'), empty(s, 'rivals')]);
  state.fail = { best_sellers_product_cluster_view: refusal(503, 'UNAVAILABLE', 'busy') }; const busy = await run(); ok('a report that failed is not called refused', /^Could not be read just now: busy/.test(empty(busy, 'best')), empty(busy, 'best'));
  state.fail = { product_view: refusal(403, 'PERMISSION_DENIED_ACCOUNT') }; const blind = await run(), asked = state.sent.slice(-6).map(x => x.body?.query ?? '').join(); ok('with no categories of yours, the whole market is not shown', /^Not asked for/.test(empty(blind, 'best')) && /^Not asked for/.test(empty(blind, 'rivals')) && !/best_sellers/.test(asked), empty(blind, 'best'));
  state.fail = { accounts: refusal(403, 'SERVICE_DISABLED') }; const off = await run();
  ok('setup shows what is done and the next step', off.state === 'done' && off.p.tables[0].rows.map(x => x[1]).join() === 'Done,Do this next,Later,Later,Later' && off.p.facts[0].value === google.email && !off.p.register, off.error ?? off.p?.tables[0].rows);
  state.fail = { products: refusal(401, 'GCP_NOT_REGISTERED') }; const reg = await run();
  ok('an unregistered project asks for a contact', reg.p.register?.account === '42' && reg.p.tables[0].rows[3][1] === 'Do this next', reg.p);
  state.fail = {}; state.none = true; ok('no key: connect one first', (await run()).p.tables[0].rows[0][1] === 'Do this next'); state.none = false;
  const keep = state.accounts; state.accounts = []; ok('no account: add the address', (await run()).p.tables[0].rows[2][1] === 'Do this next');
  state.accounts = [keep[0]]; ok('an account for another website is refused by name', /None of the 1 .* other\.test/.test((await run()).error)); state.accounts = keep;
  state.fail = { products: refusal(503, 'UNAVAILABLE', 'busy') }; ok('a broken service is said, not blamed on setup', /could not be read: busy/.test((await run()).error)); state.fail = {};
}
// 4. A real account's shape: its own feed labels, and a market it mostly does not stock.
{
  const f = (o, label = 'AAA_999999999999') => feedProduct({ offerId: 'x', feedLabel: label, productStatus: { destinationStatuses: [o] } }), empty = (x, k) => x.p.tables.find(t => t.id === k).empty;
  ok('the country is the one Google approved, never read out of a label', countryOf([f({ approvedCountries: ['AU'] }), f({ approvedCountries: ['AU', 'NZ'] })]) === 'AU' && countryOf([f({}), f({})]) === null && countryOf([f({}, 'GB')]) === 'GB' && countryOf([f({ approvedCountries: ['AU'] }, 'GB')]) === 'AU' && countryOf([f({ disapprovedCountries: ['AU'] })]) === 'AU');
  const row = (rank, title, cats, o = {}) => ({ rank: String(rank), title, reportCategoryId: '166', categoryL1: cats[0], categoryL2: cats[1] ?? '', categoryL3: cats[2] ?? '', inventoryStatus: 'NOT_IN_INVENTORY', reportDate: { year: 2026, month: 11, day: 1 }, ...o });
  state.products = p => ({ ...p, feedLabel: 'AAA_999999999999', productAttributes: { ...p.productAttributes, gtins: ['0012345678905'] } });
  state.best = [row(1, 'Phone', ['Electronics', 'Phones'], { reportCategoryId: '222' }), row(2, 'Shirt', ['Clothing', 'Tops']), row(3, 'Some shoe', ['Clothing', 'Shoes']), row(4, 'Winter boot', ['Clothing', 'Shoes', 'Boots']), row(5, 'A boot you have', ['Clothing', 'Shoes', 'Boots'], { variantGtins: ['12345678905'] })];
  const n = state.sent.length, r = await run(), q = state.sent.slice(n).map(x => x.body?.query ?? '');
  ok('a label like AAA_999 still gets its best sellers, for the approved country', q.some(x => /best_sellers.*report_country_code = 'GB'/.test(x)) && !q.some(x => /AAA/.test(x)), q);
  ok('nothing in stock among them: only categories the shop sells in are listed, with how many it has there', r.rows('best').map(x => `${x[1]}|${x[3]}|${x[4]}`).join() === 'Winter boot|Clothing > Shoes > Boots|2', r.rows('best'));
  ok('the shops beside yours are asked for by the main department', q.some(x => /competitive_visibility.*report_category_id = 166 /.test(x)) && r.rows('rivals').length === 1, q);
  state.best = state.best.slice(0, 2); const none = await run(); ok('none in your categories is said, with how many were looked at', none.rows('best').length === 0 && /^None of the 2 products Google ranks/.test(empty(none, 'best')), empty(none, 'best'));
  state.best = [state.best[0]]; const far = await run(); ok('a department that matches nothing is not guessed at', /^Not asked for: it needs your main category, and none/.test(empty(far, 'rivals')) && far.rows('rivals').length === 0, empty(far, 'rivals'));
  state.products = p => ({ ...p, feedLabel: 'AAA_9', productStatus: {} }); const lost = await run(); ok('no country at all: both tables say it was not asked for', ['best', 'rivals'].every(k => /^Not asked for: Google names no country/.test(empty(lost, k))), empty(lost, 'best'));
  ok('one broad category is not enough to pick from the market', lacking([row(1, 'Shirt', ['Clothing', 'Tops'])], [{ categoryL1: 'Clothing' }], new Set()).known === false);
  state.products = state.best = null;
}
// 5. The crawl is old and the feed is not.
{
  const was = { ...live }, fact = r => r.p.facts.find(f => f.label === 'Feed and site disagree');
  let r = await run(); ok('a difference still there today is claimed, and says when it was read', fact(r).value === 1 && r.rows('clash')[0][5] === 'Just now' && r.rows('blocked')[0][3] === 'Just now', r.rows('clash'));
  state.products = p => ({ ...p, productStatus: { destinationStatuses: [{ approvedCountries: ['GB'] }], itemLevelIssues: [] } });
  live['/products/shoe'] = html(ld({ sku: 'S1' })); live['/products/hidden'] = html(null); r = await run();
  ok('pages put right since the crawl are not reported', r.rows('clash').length === 0 && r.rows('blocked').length === 0 && fact(r).value === 0 && !/But|may differ/.test(r.p.verdict) && r.p.notes.some(n => /^2 products looked wrong in the crawl of 2026-12-20, so we read their pages again: 2 are fine now\.$/.test(n)), [r.p.verdict, r.p.notes]);
  live['/products/hidden'] = html(null, '<link rel="canonical" href="https://shop.test/products/boot">'); r = await run();
  ok('a page that names another address is a hint, not a block, and the note adds up', / But 1 product leads to a page that points Google to another address\.$/.test(r.p.verdict) && !/can't use/.test(r.p.verdict) && r.rows('blocked').map(x => x[1]).join() === 'Points Google to https://shop.test/products/boot' && r.p.notes.some(n => /^2 products looked wrong .*: 1 is fine now, 1 still needs a look\.$/.test(n)), [r.p.verdict, r.p.notes]);
  live['/products/hidden'] = html(null, '<meta name="robots" content="noindex">'); r = await run(); ok('a page kept out of Google is still said plainly', /lead(?:s)? to a page Google can't use\.$/.test(r.p.verdict), r.p.verdict);
  live['/products/shoe'] = live['/products/hidden'] = 'busy'; r = await run();
  ok('a page that could not be read again stays, marked, and is never claimed', r.rows('clash')[0][5] === 'Crawl of 2026-12-20, not confirmed' && fact(r).value === null && /^1 more not confirmed/.test(fact(r).note) && /2 products may differ from your site, but/.test(r.p.verdict) && !/something different|can't use/.test(r.p.verdict), [r.p.verdict, r.rows('clash'), fact(r)]);
  ok('and says the site asked us to slow down', r.p.notes.some(n => /2 could not be read again because the site asked us to slow down\. Try again later\.$/.test(n)), r.p.notes);
  live['/products/shoe'] = html(null); r = await run(); ok('a page with no price in it any more settles nothing', r.rows('clash')[0]?.[5] === 'Crawl of 2026-12-20, not confirmed' && fact(r).value === null, r.rows('clash'));
  live['/products/shoe'] = 404; live['/products/hidden'] = html(null); r = await run();
  ok('a page gone since is told as gone, not as a price', r.rows('clash').length === 0 && r.rows('blocked').map(x => `${x[0]} ${x[1]} ${x[3]}`).join() === 'shoe Answers 404 Just now', r.rows('blocked'));
  live['/products/shoe'] = html(ld({ sku: 'S1', offers: { price: 99, priceCurrency: 'GBP' } })); live['/products/shoe?variant=2'] = html(ld({ sku: 'S1' })); const all = state.products; state.products = p => { const x = all(p); return p.offerId === 'S1' ? { ...x, productAttributes: { ...x.productAttributes, link: 'https://shop.test/products/shoe?variant=2' } } : x; }; r = await run();
  ok("a variant's own address settles it", r.rows('clash').length === 0 && visited.includes('/products/shoe?variant=2'), r.rows('clash'));
  live['/robots.txt'] = 'User-agent: Googlebot\nDisallow: /products/hidden'; r = await run(); ok("Googlebot's own rules are the ones that count", r.rows('blocked').map(x => x[1]).join() === 'Blocked by robots.txt', r.rows('blocked'));
  for (const k of Object.keys(live)) delete live[k]; Object.assign(live, was); state.products = null;
}
// 6. The one write.
{
  const no = async a => { try { await h.merchant_register(a); return ''; } catch (e) { return e.message; } }, n = state.sent.length;
  ok("the service account's own address, no address and no account are refused before anything is sent", /person's address/.test(await no({ account: '42', email: google.email })) && /person's address/.test(await no({ account: '42', email: 'x' })) && /Nothing chosen/.test(await no({ account: '../1', email: 'a@b.test' })) && state.sent.length === n);
  await h.merchant_register({ account: '42', email: 'a@b.test' }); const s = state.sent.at(-1);
  ok('registering sends the address and nothing else', s.p === '/accounts/v1/accounts/42/developerRegistration:registerGcp' && JSON.stringify(s.body) === '{"developerEmail":"a@b.test"}', s);
  state.fail = { register: refusal(403, 'PERMISSION_DENIED_ADMIN') }; ok('a refusal says which role is missing', /Admin role/.test(await no({ account: '42', email: 'a@b.test' })));
  ok('it runs only from the dashboard\'s own page', PAID_CALLS.has('merchant_register'));
  ok('a refusal keeps no more than Google said', new GoogleError('x', 1, null).message === 'x' && googleError(new Error('net')).status === null);
}
console.log(`\n${pass} passed, ${fail} failed`);
try { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* Windows may still hold a file */ }
process.exit(fail ? 1 : 0);
