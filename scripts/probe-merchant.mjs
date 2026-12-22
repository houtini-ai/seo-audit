// Merchant Center: setup steps from Google's refusals, feed against site, and what each table holds.
// Google is a stand-in that accepts only fields in its published definitions. No network, no key.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { googleError, googleFromEnv, GoogleError } from '../dist/core/googleApi.js';
import { feedProduct, stepFor } from '../dist/core/MerchantClient.js';
import { differences, offersOf, stockOf } from '../dist/core/research/merchant.js';
import { researchHandlers } from '../dist/core/research/service.js';
import { google, ld, refusal, shop, site, state } from './fixtures/merchant/stand-in.mjs';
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
const h = researchHandlers({ dataDir: () => dir, google: () => (state.none ? null : google) });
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
  state.fail = { accounts: refusal(403, 'SERVICE_DISABLED') }; const off = await run();
  ok('setup shows what is done and the next step', off.state === 'done' && off.p.tables[0].rows.map(x => x[1]).join() === 'Done,Do this next,Later,Later,Later' && off.p.facts[0].value === google.email && !off.p.register, off.error ?? off.p?.tables[0].rows);
  state.fail = { products: refusal(401, 'GCP_NOT_REGISTERED') }; const reg = await run();
  ok('an unregistered project asks for a contact', reg.p.register?.account === '42' && reg.p.tables[0].rows[3][1] === 'Do this next', reg.p);
  state.fail = {}; state.none = true; ok('no key: connect one first', (await run()).p.tables[0].rows[0][1] === 'Do this next'); state.none = false;
  const keep = state.accounts; state.accounts = []; ok('no account: add the address', (await run()).p.tables[0].rows[2][1] === 'Do this next');
  state.accounts = [keep[0]]; ok('an account for another website is refused by name', /None of the 1 .* other\.test/.test((await run()).error)); state.accounts = keep;
  state.fail = { products: refusal(503, 'UNAVAILABLE', 'busy') }; ok('a broken service is said, not blamed on setup', /could not be read: busy/.test((await run()).error)); state.fail = {};
}
// 4. The one write.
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
