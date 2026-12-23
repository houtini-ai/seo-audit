/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { AuditDatabase } from '../AuditDatabase.js';
import { parseJsonLdNodes } from '../../audit/templates.js';
import { typesOf } from '../../audit/schemaTypes.js';
import { GoogleError } from '../googleApi.js';
import { day, Merchant, MOST_PRODUCTS, stepFor, type FeedProduct, type Step } from '../MerchantClient.js';
import { hostFormForProperty, urlKey } from '../url-key.js';
import { notes, round, short, type Ask, type RunCtx, type View } from './base.js';
import { withSite } from './lists.js';
import { DASH_NOTE, type Cell, type Payload } from './types.js';

/** Google Merchant Center beside the crawl: what stops a product from showing, and where the feed and the site disagree. */
const DAYS = 28;
export interface PageOffer { ids: string[]; price: number | null; high: number | null; currency: string | null; stock: string | null }
export interface ShopPage { url: string; status: number | null; indexable: boolean; why: string | null; links: number; offers: PageOffer[] }

/** One word for each state of stock, from schema.org's names and Merchant Center's. */
export function stockOf(x: string | null | undefined): 'in' | 'out' | 'later' | null {
  const s = String(x ?? '').replace(/^https?:\/\/schema\.org\//i, '').replace(/[^a-z]/gi, '').toLowerCase();
  return /^(?:instock|limitedavailability|onlineonly|instoreonly)$/.test(s) ? 'in' : /^(?:outofstock|soldout|discontinued)$/.test(s) ? 'out' : /^(?:preorder|presale|backorder|madetoorder)$/.test(s) ? 'later' : null;
}
const STOCK = { in: 'In stock', out: 'Out of stock', later: 'Order ahead' } as const;
const list = (v: unknown): any[] => (Array.isArray(v) ? v : v == null ? [] : [v]);
const num = (v: unknown): number | null => { const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+(?:\.\d+)?\s*$/.test(v) ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };
/** The offers a page's own markup makes, its variants included. */
export function offersOf(jsonLd: string | null): PageOffer[] {
  const out: PageOffer[] = [];
  const ids = (n: any): string[] => ['sku', 'productID', 'mpn', 'gtin', 'gtin8', 'gtin12', 'gtin13', 'gtin14'].map(k => n?.[k]).filter(x => typeof x === 'string' || typeof x === 'number').map(x => String(x).toLowerCase());
  for (const p of parseJsonLdNodes(jsonLd)) {
    if (!typesOf(p).some(t => t === 'product' || t === 'productgroup')) continue;
    for (const v of [p, ...list(p.hasVariant)]) for (const o of list(v?.offers)) {
      const spec = list(o?.priceSpecification).find(s => s?.price != null), many = typesOf(o).includes('aggregateoffer');
      if (many && list(o.offers).length) { for (const i of list(o.offers)) out.push({ ids: [...ids(v), ...ids(i)], price: num(i?.price), high: null, currency: i?.priceCurrency ?? o.priceCurrency ?? null, stock: i?.availability ?? null }); continue; }
      out.push({ ids: [...ids(v), ...ids(o)], price: num(many ? o.lowPrice : o?.price ?? spec?.price), high: many ? num(o.highPrice) : null, currency: o?.priceCurrency ?? spec?.priceCurrency ?? null, stock: o?.availability ?? null });
    }
  }
  return out;
}
/** Where a product's feed entry and its page say different things. Unknown on either side is not a difference. */
export function differences(p: FeedProduct, page: ShopPage): { what: 'Price' | 'Stock'; feed: string; page: string }[] {
  const mine = new Set([p.offerId, ...p.gtins].map(x => x.toLowerCase())), named = page.offers.filter(o => o.ids.some(i => mine.has(i))), offers = named.length ? named : page.offers, out: { what: 'Price' | 'Stock'; feed: string; page: string }[] = [];
  const feed = [p.price, p.sale].filter((x): x is number => x != null), same = offers.filter(o => o.price != null && (!o.currency || !p.currency || o.currency === p.currency));
  // One cent, or half a percent, is rounding.
  const near = (x: number, y: number): boolean => Math.abs(x - y) <= Math.max(0.011, y * 0.005);
  if (feed.length && same.length && !same.some(o => feed.some(f => (o.high != null ? f >= o.price! - 0.011 && f <= o.high + 0.011 : near(o.price!, f))))) out.push({ what: 'Price', feed: feed.map(f => f.toFixed(2)).join(', on sale '), page: [...new Set(same.map(o => o.price!.toFixed(2)))].slice(0, 4).join(', ') });
  const want = stockOf(p.stock), says = new Set(offers.map(o => stockOf(o.stock)).filter(Boolean));
  // Several unnamed variants that differ prove nothing about this one.
  if (want && says.size === 1 && !says.has(want)) out.push({ what: 'Stock', feed: STOCK[want], page: STOCK[[...says][0]!] });
  return out;
}

function shopPages(adb: AuditDatabase): { pages: Map<string, ShopPage>; crawled: string | null } {
  const links = new Map((adb.db.prepare(`SELECT target_key k, COUNT(DISTINCT source_key) n FROM links WHERE is_internal = 1 AND source_key <> target_key GROUP BY target_key`).all() as { k: string; n: number }[]).map(r => [r.k, r.n])), pages = new Map<string, ShopPage>();
  for (const r of adb.db.prepare(`SELECT url_key k, url, status_code s, indexable i, indexable_reason r, canonical_key c, json_ld j FROM pages WHERE is_internal IS NOT 0`).iterate() as Iterable<{ k: string; url: string; s: number | null; i: number | null; r: string | null; c: string | null; j: string | null }>)
    pages.set(r.k, { url: r.url, status: r.s, indexable: r.i === 1, why: r.s !== 200 ? (r.s ? `Answers ${r.s}` : 'Did not answer') : r.i === 1 ? null : /noindex/i.test(r.r ?? '') ? 'Marked noindex' : /robots/i.test(r.r ?? '') ? 'Blocked by robots.txt' : r.c && r.c !== r.k ? `Points Google to ${r.c}` : 'Kept out of Google', links: links.get(r.k) ?? 0, offers: offersOf(r.j) });
  const crawled = (adb.db.prepare(`SELECT MAX(started_at) d FROM crawl_metadata WHERE status = 'completed'`).get() as { d: string | null }).d;
  return { pages, crawled };
}

const STEPS: [Step, string, string][] = [
  ['key', 'Connect a Google service account', 'Settings says how. It is the same one that reads Search Console.'],
  ['api', 'Turn on "Merchant API" in its Google Cloud project', 'Search for Merchant API in the Google Cloud console, and choose Enable. Wait a few minutes.'],
  ['person', 'Add the service account to Merchant Center', 'In Merchant Center: Settings, Access and services, Add person. Paste the address above. Give it Admin for now: Google needs that for the next step only.'],
  ['register', 'Register the project, once', 'Google wants a person to contact about the project. Type the address of an Admin of this Merchant Center below. Google may email them an invitation, which they must accept.'],
  ['reports', 'Lower its access', 'In Merchant Center, change it from Admin to read only, plus Performance and insights. This console only reads.'],
];
/** What is done, and what to do next. Everything before the step that failed has worked. */
export function setupPayload(at: Step, email: string | null, account: string | null, why: string | null): Payload {
  const i = STEPS.findIndex(s => s[0] === at);
  return {
    verdict: `Merchant Center is not connected yet. Next: ${STEPS[i][1].charAt(0).toLowerCase()}${STEPS[i][1].slice(1)}.`,
    facts: email ? [{ label: 'The address to add', value: email, kind: 'text' }] : [], charts: [],
    tables: [{ id: 'setup', label: 'Set it up', read: true, columns: [{ key: 'step', label: 'Step', kind: 'text' }, { key: 'state', label: 'State', kind: 'text' }, { key: 'how', label: 'How', kind: 'text' }], rows: STEPS.map((s, n) => [s[1], n < i ? 'Done' : n === i ? 'Do this next' : 'Later', s[2]]) }],
    ...(at === 'register' && account ? { register: { account } } : {}),
    notes: notes(why && `Google said: ${why}`, 'Nothing in your feed is ever changed. Agencies: Google asks you to use your own sign-in for clients\' accounts, which this does not offer yet, so ask the client to add the address themselves.', 'Press "Build it again" after each step. Google can take five minutes to notice.'),
  };
}

const shopHost = (s: string): string => { try { return new URL(/^https?:/i.test(s) ? s : `https://${s}`).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
async function run(a: Ask, ctx: RunCtx): Promise<Payload> {
  const g = ctx.merchant; if (!g) return setupPayload('key', null, null, null);
  const m = new Merchant(g), site = a.siteUrl!, host = shopHost(site.replace(/^sc-domain:/, '')); let account: string | null = null;
  const setup = (e: unknown): Payload => { const s = stepFor(e); if (!s) throw e instanceof GoogleError ? new Error(`Merchant Center could not be read: ${e.message}`) : e; return setupPayload(s, g.email, account, e instanceof Error ? e.message : null); };
  ctx.say('Looking for your Merchant Center account');
  let accounts; try { accounts = await m.accounts(); } catch (e) { return setup(e); }
  if (!accounts.length) return setupPayload('person', g.email, null, 'No Merchant Center account has this address on it.');
  const fit = accounts.filter(x => x.site && (shopHost(x.site) === host || shopHost(x.site).endsWith(`.${host}`)));
  if (!fit.length) throw new Error(`None of the ${accounts.length} Merchant Center ${accounts.length === 1 ? 'accounts' : 'accounts'} you can see belongs to ${host}. ${accounts.length > 1 ? 'They are' : 'It is'} for ${accounts.slice(0, 5).map(x => (x.site ? shopHost(x.site) : x.name)).join(', ')}.`);
  const mine = fit[0].id; account = mine;
  let got; try { got = await m.products(mine, n => ctx.say(`Reading your products: ${n.toLocaleString('en-GB')}`)); } catch (e) { return setup(e); }
  const { products, more } = got; if (!products.length) throw new Error('This Merchant Center account holds no products.');
  const end = new Date(Date.now() - 86400000), from = new Date(end.getTime() - (DAYS - 1) * 86400000), iso = (d: Date): string => d.toISOString().slice(0, 10), refused: string[] = [];
  const report = async (label: string, view: string, q: string): Promise<any[] | null> => { ctx.say(`Reading ${label}`); try { return await m.report(account!, view, q); } catch (e) { const s = stepFor(e); refused.push(`${label.charAt(0).toUpperCase()}${label.slice(1)}: not available for this account${s === 'person' || s === 'reports' ? '. Add "Performance and insights" to its access in Merchant Center, if Google offers this report to you' : e instanceof Error ? ` (${e.message})` : ''}.`); return null; } };
  const perf = await report('clicks', 'productPerformanceView', `SELECT offer_id, marketing_method, clicks, impressions FROM product_performance_view WHERE date BETWEEN '${iso(from)}' AND '${iso(end)}'`);
  const prices = await report('prices against the market', 'priceCompetitivenessProductView', 'SELECT id, offer_id, title, price, benchmark_price, report_country_code FROM price_competitiveness_product_view');
  const country = [...products.reduce((c, p) => (/^[A-Z]{2}$/.test(p.label) ? c.set(p.label, (c.get(p.label) ?? 0) + 1) : c), new Map<string, number>())].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null;
  const best = country ? await report('best sellers', 'bestSellersProductClusterView', `SELECT report_date, report_granularity, report_country_code, report_category_id, rank, previous_rank, relative_demand, relative_demand_change, title, brand, category_l1, inventory_status FROM best_sellers_product_cluster_view WHERE report_granularity = 'MONTHLY' AND report_country_code = '${country}' ORDER BY rank`) : null;
  const cat = best?.reduce((c: Map<string, number>, b: any) => (b.inventoryStatus === 'IN_STOCK' ? c.set(String(b.reportCategoryId), (c.get(String(b.reportCategoryId)) ?? 0) + 1) : c), new Map<string, number>()), top = cat ? [...cat].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null : null, topName = best?.find((b: any) => String(b.reportCategoryId) === top)?.categoryL1 ?? null;
  const rivals = top && /^\d+$/.test(top) ? await report('shops seen beside yours', 'competitiveVisibilityCompetitorView', `SELECT report_country_code, report_category_id, traffic_source, domain, is_your_domain, rank, page_overlap_rate, higher_position_rate, relative_visibility FROM competitive_visibility_competitor_view WHERE date BETWEEN '${iso(from)}' AND '${iso(end)}' AND report_country_code = '${country}' AND report_category_id = ${top} AND traffic_source = 'ORGANIC' ORDER BY rank`) : null;
  ctx.say('Comparing with your site');
  const shop = withSite(ctx.dataDir, site, shopPages), hostForm = hostFormForProperty(site) ?? 'asis';
  // Free listings and adverts are different traffic. Only the free kind is worth judging here.
  const free = new Map<string, { c: number; i: number }>(); let adClicks = 0;
  for (const r of perf ?? []) { if (r.marketingMethod === 'ADS') { adClicks += Number(r.clicks ?? 0); continue; } if (r.marketingMethod !== 'ORGANIC') continue; const k = String(r.offerId).toLowerCase(), x = free.get(k) ?? { c: 0, i: 0 }; x.c += Number(r.clicks ?? 0); x.i += Number(r.impressions ?? 0); free.set(k, x); }
  const seen = (p: FeedProduct): { c: number; i: number } | null => (perf ? free.get(p.offerId.toLowerCase()) ?? { c: 0, i: 0 } : null);
  /** The page a product points to. A variant's address (?variant=) is often not crawled, and its page is. */
  const pageOf = (p: FeedProduct): ShopPage | null => { for (const u of [p.link, p.canonical]) { if (!u) continue; const k = urlKey(u, { hostForm }), x = shop?.pages.get(k) ?? shop?.pages.get(k.split('?')[0]); if (x) return x; } return null; };
  const problems = new Map<string, { what: string; sev: string; n: Set<string>; clicks: number; attribute: string | null; help: string | null; mine: boolean; eg: string }>(), RANK: Record<string, string> = { DISAPPROVED: 'Not shown', DEMOTED: 'Shown less', NOT_IMPACTED: 'No effect yet' };
  const clash: { p: FeedProduct; page: ShopPage; d: ReturnType<typeof differences>[number]; i: number }[] = [], blocked: { p: FeedProduct; page: ShopPage; i: number }[] = [], alone = new Map<string, { p: FeedProduct; page: ShopPage | null; n: number; i: number }>(), ignored: { p: FeedProduct; i: number }[] = [];
  for (const p of products) {
    const s = seen(p), page = pageOf(p), i = s?.i ?? 0;
    for (const x of p.issues) { const k = `${x.code}\t${x.severity}`, o = problems.get(k) ?? { what: x.what, sev: x.severity, n: new Set<string>(), clicks: 0, attribute: x.attribute, help: x.help, mine: x.mine, eg: p.title }; if (!o.n.has(p.offerId)) o.clicks += s?.c ?? 0; o.n.add(p.offerId); problems.set(k, o); }
    if (page) { for (const d of page.status === 200 ? differences(p, page) : []) clash.push({ p, page, d, i }); if (p.approved && page.why) blocked.push({ p, page, i }); }
    if (p.approved && shop?.pages.size && p.link && (!page || !page.links)) { const k = p.group ?? p.offerId, x = alone.get(k); if (x) { x.n++; x.i += i; } else alone.set(k, { p, page, n: 1, i }); }
    if (s && s.i >= 200 && !s.c) ignored.push({ p, i });
  }
  const sev = ['DISAPPROVED', 'DEMOTED', 'NOT_IMPACTED'], bad = [...problems.values()].sort((x, y) => sev.indexOf(x.sev) - sev.indexOf(y.sev) || y.clicks - x.clicks || y.n.size - x.n.size);
  const down = products.filter(p => !p.approved).length, dear = (prices ?? []).map((r: any) => { const p = Number(r.price?.amountMicros) / 1e6, b = Number(r.benchmarkPrice?.amountMicros) / 1e6, s = free.get(String(r.offerId).toLowerCase()); return { r, p, b, gap: p && b ? (p - b) / b * 100 : null, i: s?.i ?? 0 }; }).filter(x => x.gap != null && x.r.price?.currencyCode === x.r.benchmarkPrice?.currencyCode).sort((x, y) => y.i - x.i || y.gap! - x.gap!);
  const miss = (best ?? []).filter((b: any) => b.inventoryStatus === 'NOT_IN_INVENTORY' || b.inventoryStatus === 'OUT_OF_STOCK'), WORDS: Record<string, string> = { VERY_HIGH: 'Very high', HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low', VERY_LOW: 'Very low', RISER: 'Rising', SINKER: 'Falling', FLAT: 'Steady' };
  const first = bad.find(b => b.sev === 'DISAPPROVED'), clicks = perf ? [...free.values()].reduce((s, x) => s + x.c, 0) : null, prod = (n: number): string => `${short(n)} ${n === 1 ? 'product' : 'products'}`;
  const COUNT = 500, cut = [clash, blocked, [...alone.values()], ignored, dear, miss].filter(l => l.length > COUNT).length;
  return {
    verdict: `${down ? `${short(down)} of ${prod(products.length)} can't be shown.` : `All ${prod(products.length)} can be shown.`} ${first ? `Fix first: ${first.what} (${prod(first.n.size)}).` : blocked.length ? `But ${prod(blocked.length)} lead to a page Google can't use.` : clash.length ? `But ${prod(new Set(clash.map(c => c.p.offerId)).size)} say something different on your site.` : 'Your feed and your site agree.'}`,
    facts: [{ label: 'Products', value: products.length, kind: 'num' }, { label: "Can't be shown", value: down, kind: 'num' }, { label: 'Feed and site disagree', value: shop ? new Set(clash.map(c => c.p.offerId)).size : null, kind: 'num' }, { label: `Clicks from free listings, ${DAYS} days`, value: clicks, kind: 'num', note: adClicks ? `and ${short(adClicks)} from adverts` : undefined }],
    charts: [],
    tables: [
      { id: 'problems', label: 'Problems', facet: 'effect', about: 'As Merchant Center reports them, worst first.', empty: 'Merchant Center reports none.', columns: [{ key: 'what', label: 'Problem', kind: 'text' }, { key: 'effect', label: 'Effect', kind: 'text' }, { key: 'n', label: 'Products', kind: 'num' }, { key: 'clicks', label: `Their clicks, ${DAYS} days`, kind: 'num' }, { key: 'attribute', label: 'In the feed', kind: 'text' }, { key: 'who', label: 'Who can fix it', kind: 'text' }, { key: 'eg', label: 'For example', kind: 'text' }, { key: 'help', label: "Google's help", kind: 'url' }],
        rows: bad.map((b): Cell[] => [b.what, RANK[b.sev], b.n.size, perf ? b.clicks : null, b.attribute, b.mine ? 'You' : 'Google is still checking', b.eg, b.help]) },
      { id: 'clash', label: 'Feed and site disagree', facet: 'what', about: 'Google may stop showing a product whose page says something else.', empty: shop ? 'None found.' : 'This site has not been crawled, so its pages could not be compared.', columns: [{ key: 'title', label: 'Product', kind: 'text' }, { key: 'what', label: 'What differs', kind: 'text' }, { key: 'feed', label: 'Merchant Center says', kind: 'text' }, { key: 'page', label: "Your page's markup says", kind: 'text' }, { key: 'shown', label: 'Times shown', kind: 'num' }, { key: 'url', label: 'Page', kind: 'url' }],
        rows: clash.sort((x, y) => y.i - x.i).slice(0, COUNT).map(c => [c.p.title, c.d.what, c.d.feed, c.d.page, perf ? c.i : null, c.page.url]) },
      { id: 'blocked', label: "Page Google can't use", about: 'Approved in Merchant Center, but the page fails or is kept out of Google.', empty: 'None found.', columns: [{ key: 'title', label: 'Product', kind: 'text' }, { key: 'why', label: 'The page', kind: 'text' }, { key: 'shown', label: 'Times shown', kind: 'num' }, { key: 'url', label: 'Page', kind: 'url' }], rows: blocked.sort((x, y) => y.i - x.i).slice(0, COUNT).map(b => [b.p.title, b.page.why, perf ? b.i : null, b.page.url]) },
      { id: 'alone', label: 'Not linked on your site', about: 'In your feed, but no page of yours links to it.', empty: shop ? 'None found.' : 'This site has not been crawled.', columns: [{ key: 'title', label: 'Product', kind: 'text' }, { key: 'state', label: 'In the crawl', kind: 'text' }, { key: 'n', label: 'Variants', kind: 'num' }, { key: 'shown', label: 'Times shown', kind: 'num' }, { key: 'url', label: 'Page', kind: 'url' }], rows: [...alone.values()].sort((x, y) => y.i - x.i).slice(0, COUNT).map(x => [x.p.title, x.page ? 'Found, with no links to it' : 'Not found', x.n, perf ? x.i : null, x.p.link]) },
      { id: 'ignored', label: 'Shown, never clicked', about: `Shown at least 200 times in free listings in ${DAYS} days. Look at the picture, the title and the price.`, empty: perf ? 'None.' : 'Not measured.', columns: [{ key: 'title', label: 'Product', kind: 'text' }, { key: 'shown', label: 'Times shown', kind: 'num' }, { key: 'price', label: 'Price', kind: 'num' }, { key: 'url', label: 'Page', kind: 'url' }], rows: ignored.sort((x, y) => y.i - x.i).slice(0, COUNT).map(x => [x.p.title, x.i, x.p.sale ?? x.p.price, x.p.link]) },
      { id: 'prices', label: 'Price against the market', about: "Beside Google's benchmark: what shoppers usually click on for the same product.", empty: prices ? 'Google holds no benchmark for your products.' : 'Not available for this account.', columns: [{ key: 'title', label: 'Product', kind: 'text' }, { key: 'country', label: 'Country', kind: 'text' }, { key: 'price', label: 'Your price', kind: 'num' }, { key: 'bench', label: 'Benchmark', kind: 'num' }, { key: 'gap', label: 'Above or below it, %', kind: 'num' }, { key: 'shown', label: 'Times shown', kind: 'num' }], rows: dear.slice(0, COUNT).map(x => [x.r.title ?? x.r.offerId, x.r.reportCountryCode, x.p, x.b, round(x.gap!, 1), perf ? x.i : null]) },
      { id: 'best', label: 'Best sellers you lack', about: best?.length ? `Google's most popular products in ${country}, ${day(best[0].reportDate) ?? 'latest month'}, that you do not have in stock.` : undefined, empty: best ? 'None.' : 'Not available for this account.', columns: [{ key: 'rank', label: 'Place', kind: 'num' }, { key: 'title', label: 'Product', kind: 'text' }, { key: 'brand', label: 'Brand', kind: 'text' }, { key: 'cat', label: 'Category', kind: 'text' }, { key: 'demand', label: 'Demand', kind: 'text' }, { key: 'change', label: 'Change', kind: 'text' }, { key: 'state', label: 'You', kind: 'text' }], rows: miss.slice(0, COUNT).map((b: any) => [Number(b.rank), b.title, b.brand ?? null, b.categoryL1 ?? null, WORDS[b.relativeDemand] ?? null, WORDS[b.relativeDemandChange] ?? null, b.inventoryStatus === 'OUT_OF_STOCK' ? 'Out of stock' : 'Do not sell it']) },
      { id: 'rivals', label: 'Shops beside yours', about: topName ? `In free listings for ${topName}, ${country}.` : undefined, empty: rivals ? 'None.' : 'Not available for this account.', domains: true, columns: [{ key: 'domain', label: 'Shop', kind: 'domain' }, { key: 'rank', label: 'Place', kind: 'num' }, { key: 'overlap', label: 'On the same page as you, %', kind: 'num' }, { key: 'higher', label: 'Above you when both show, %', kind: 'num' }, { key: 'vis', label: 'Shown compared with you', kind: 'num' }], rows: (rivals ?? []).filter((r: any) => !r.isYourDomain).slice(0, 100).map((r: any) => [r.domain, Number(r.rank), r.pageOverlapRate == null ? null : round(r.pageOverlapRate * 100, 1), r.higherPositionRate == null ? null : round(r.higherPositionRate * 100, 1), r.relativeVisibility == null ? null : round(r.relativeVisibility, 2)]) },
    ],
    notes: notes(`Merchant Center account ${account}, read just now. Nothing in it was changed.`, shop?.crawled ? `Your pages are as they were in the crawl of ${shop.crawled.slice(0, 10)}. Prices may have moved since: crawl again before you act on a small difference.` : 'This site has not been crawled here, so its pages could not be compared.', fit.length > 1 && `${fit.length} accounts belong to this site. This is the first.`,
      more && `Read the first ${short(MOST_PRODUCTS)} products. The account has more.`, cut > 0 && `Tables show up to ${COUNT} rows, the most often shown first.`, ...refused, 'Only the markup on your page is compared with the feed, not the price a shopper reads.', "Best sellers, benchmarks and shops beside yours are Google's own estimates.", DASH_NOTE),
  };
}

export const merchant: View = {
  id: 'merchant', group: 'By industry', label: 'Merchant Center', question: 'What stops my products from showing on Google?', free: true, needsSite: true, fields: [],
  title: a => String(a.siteUrl).replace(/^sc-domain:|^https?:\/\/|\/$/g, ''), plan: () => [], seconds: () => 60, run,
};
