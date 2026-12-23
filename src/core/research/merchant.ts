/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { AuditDatabase } from '../AuditDatabase.js';
import { parseJsonLdNodes } from '../../audit/templates.js';
import { typesOf } from '../../audit/schemaTypes.js';
import { GoogleError } from '../googleApi.js';
import { day, Merchant, MOST_PRODUCTS, refusedBy, stepFor, type FeedProduct, type Step } from '../MerchantClient.js';
import { hostFormForProperty, urlKey } from '../url-key.js';
import { notes, round, short, type Ask, type RunCtx, type View } from './base.js';
import { withSite } from './lists.js';
import { REREAD_MS, reread } from './reread.js';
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

/** The country most products are shown in. A feed label is often the shop's own code, so it counts only when Google names no country. */
export function countryOf(products: FeedProduct[]): string | null {
  const n = new Map<string, number>(); for (const p of products) for (const c of p.countries) n.set(c, (n.get(c) ?? 0) + 1);
  if (!n.size) for (const p of products) if (/^[A-Z]{2}$/.test(p.label)) n.set(p.label, (n.get(p.label) ?? 0) + 1);
  return [...n].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0]?.[0] ?? null;
}
const LEVELS = ['categoryL1', 'categoryL2', 'categoryL3', 'categoryL4', 'categoryL5'], catFields = 'category_l1, category_l2, category_l3, category_l4, category_l5';
const catOf = (r: any): string[] => { const l = LEVELS.map(k => String(r?.[k] ?? '').trim()), end = l.indexOf(''); return end < 0 ? l : l.slice(0, end); };
const gtin = (x: unknown): string => String(x).replace(/^0+/, '');
/**
 * Google ranks whole departments ("Hardware"), which is the market and not the shop. What counts is a product in a
 * category the shop has products in, two levels down or more, that it does not already have.
 */
export function lacking(best: any[], own: any[], barcodes: Set<string>): { rows: { b: any; cat: string; n: number }[]; top: { id: string; name: string } | null; known: boolean } {
  const sells = new Map<string, number>(), first = new Map<string, number>(), at = (l: string[]): string => l.join('\t');
  for (const r of own) { const c = catOf(r); if (!c.length) continue; first.set(c[0], (first.get(c[0]) ?? 0) + 1); if (c.length > 1) sells.set(at(c), (sells.get(at(c)) ?? 0) + 1); }
  const rows: { b: any; cat: string; n: number }[] = [];
  for (const b of best) {
    if (b.inventoryStatus !== 'NOT_IN_INVENTORY' && b.inventoryStatus !== 'OUT_OF_STOCK') continue;
    // Google's own match can miss: a barcode in the feed settles it.
    if (b.inventoryStatus === 'NOT_IN_INVENTORY' && (b.variantGtins ?? []).some((x: unknown) => barcodes.has(gtin(x)))) continue;
    const c = catOf(b); for (let i = c.length; i > 1; i--) { const n = sells.get(at(c.slice(0, i))); if (n) { rows.push({ b, cat: c.slice(0, i).join(' > '), n }); break; } }
  }
  // The number of the shop's main department, learned from the rows ranked in it.
  let top: { id: string; name: string } | null = null;
  for (const [name] of [...first].sort((x, y) => y[1] - x[1])) {
    const ids = new Map<string, number>(); for (const b of best) if (b.categoryL1 === name && /^\d+$/.test(String(b.reportCategoryId))) ids.set(String(b.reportCategoryId), (ids.get(String(b.reportCategoryId)) ?? 0) + 1);
    const id = [...ids].sort((x, y) => y[1] - x[1])[0]?.[0]; if (id) { top = { id, name }; break; }
  }
  return { rows: rows.sort((x, y) => Number(x.b.rank) - Number(y.b.rank) || y.n - x.n), top, known: sells.size > 0 };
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
  const end = new Date(Date.now() - 86400000), from = new Date(end.getTime() - (DAYS - 1) * 86400000), iso = (d: Date): string => d.toISOString().slice(0, 10), refused: string[] = [], WHOLE = 50000;
  /** Why a report is missing: Google refused it, it failed, or it was never asked for. Each table says which. */
  const why: Record<string, string> = {};
  const report = async (id: string, label: string, view: string, q: string): Promise<any[] | null> => {
    ctx.say(`Reading ${label}`);
    try { return await m.report(mine, view, q, WHOLE); } catch (e) {
      const s = stepFor(e), said = e instanceof Error ? e.message : String(e); why[id] = refusedBy(e) ? 'Not available for this account: Google refused it.' : `Could not be read just now: ${said}`;
      refused.push(`${label.charAt(0).toUpperCase()}${label.slice(1)}: ${refusedBy(e) ? 'not available for this account' : 'could not be read just now'}${s === 'person' || s === 'reports' ? '. Add "Performance and insights" to its access in Merchant Center, if Google offers this report to you' : ` (${said})`}.`); return null;
    }
  };
  const perf = await report('perf', 'clicks', 'productPerformanceView', `SELECT offer_id, marketing_method, clicks, impressions FROM product_performance_view WHERE date BETWEEN '${iso(from)}' AND '${iso(end)}'`);
  const prices = await report('prices', 'prices against the market', 'priceCompetitivenessProductView', 'SELECT id, offer_id, title, price, benchmark_price, report_country_code FROM price_competitiveness_product_view');
  const country = countryOf(products), own = country ? await report('own', 'your products\' categories', 'productView', `SELECT id, offer_id, ${catFields} FROM product_view`) : null;
  const best = own ? await report('best', 'best sellers', 'bestSellersProductClusterView', `SELECT report_date, report_granularity, report_country_code, report_category_id, rank, previous_rank, relative_demand, relative_demand_change, title, brand, ${catFields}, variant_gtins, inventory_status FROM best_sellers_product_cluster_view WHERE report_granularity = 'MONTHLY' AND report_country_code = '${country}' ORDER BY rank`) : null;
  const lack = best && own ? lacking(best, own, new Set(products.flatMap(p => p.gtins.map(gtin)))) : null, top = lack?.top ?? null, noCountry = 'Not asked for: Google names no country your products are shown in, and this report needs one.';
  if (!country) why.best = why.rivals = noCountry;
  else if (!own) { why.best = `Not asked for: it is only useful for the categories you sell in, and those could not be read. ${why.own}`; why.rivals = `Not asked for: it needs your main category. ${why.own}`; }
  else if (!best) why.rivals = 'Not asked for: it needs the number of your main category, which comes from the best sellers.';
  else if (!top) why.rivals = 'Not asked for: it needs your main category, and none of Google\'s departments matched your products.';
  const rivals = top ? await report('rivals', 'shops seen beside yours', 'competitiveVisibilityCompetitorView', `SELECT report_country_code, report_category_id, traffic_source, domain, is_your_domain, rank, page_overlap_rate, higher_position_rate, relative_visibility FROM competitive_visibility_competitor_view WHERE date BETWEEN '${iso(from)}' AND '${iso(end)}' AND report_country_code = '${country}' AND report_category_id = ${top.id} AND traffic_source = 'ORGANIC' ORDER BY rank`) : null;
  ctx.say('Comparing with your site');
  const shop = withSite(ctx.dataDir, site, shopPages), hostForm = hostFormForProperty(site) ?? 'asis';
  // Free listings and adverts are different traffic. Only the free kind is worth judging here.
  const free = new Map<string, { c: number; i: number }>(); let adClicks = 0;
  for (const r of perf ?? []) { if (r.marketingMethod === 'ADS') { adClicks += Number(r.clicks ?? 0); continue; } if (r.marketingMethod !== 'ORGANIC') continue; const k = String(r.offerId).toLowerCase(), x = free.get(k) ?? { c: 0, i: 0 }; x.c += Number(r.clicks ?? 0); x.i += Number(r.impressions ?? 0); free.set(k, x); }
  const seen = (p: FeedProduct): { c: number; i: number } | null => (perf ? free.get(p.offerId.toLowerCase()) ?? { c: 0, i: 0 } : null);
  /** The page a product points to. A variant's address (?variant=) is often not crawled, and its page is. */
  const pageOf = (p: FeedProduct): ShopPage | null => { for (const u of [p.link, p.canonical]) { if (!u) continue; const k = urlKey(u, { hostForm }), x = shop?.pages.get(k) ?? shop?.pages.get(k.split('?')[0]); if (x) return x; } return null; };
  const problems = new Map<string, { what: string; sev: string; n: Set<string>; clicks: number; attribute: string | null; help: string | null; mine: boolean; eg: string }>(), RANK: Record<string, string> = { DISAPPROVED: 'Not shown', DEMOTED: 'Shown less', NOT_IMPACTED: 'No effect yet' };
  type Clash = { p: FeedProduct; page: ShopPage; d: ReturnType<typeof differences>[number]; i: number; live: boolean }; type Blocked = { p: FeedProduct; page: ShopPage; why: string; i: number; live: boolean };
  const old: { p: FeedProduct; page: ShopPage; i: number }[] = [], clash: Clash[] = [], blocked: Blocked[] = [], alone = new Map<string, { p: FeedProduct; page: ShopPage | null; n: number; i: number }>(), ignored: { p: FeedProduct; i: number }[] = [];
  for (const p of products) {
    const s = seen(p), page = pageOf(p), i = s?.i ?? 0;
    for (const x of p.issues) { const k = `${x.code}\t${x.severity}`, o = problems.get(k) ?? { what: x.what, sev: x.severity, n: new Set<string>(), clicks: 0, attribute: x.attribute, help: x.help, mine: x.mine, eg: p.title }; if (!o.n.has(p.offerId)) o.clicks += s?.c ?? 0; o.n.add(p.offerId); problems.set(k, o); }
    if (page && ((page.status === 200 && differences(p, page).length) || (p.approved && page.why))) old.push({ p, page, i });
    if (p.approved && shop?.pages.size && p.link && (!page || !page.links)) { const k = p.group ?? p.offerId, x = alone.get(k); if (x) { x.n++; x.i += i; } else alone.set(k, { p, page, n: 1, i }); }
    if (s && s.i >= 200 && !s.c) ignored.push({ p, i });
  }
  // The feed was read just now and the crawl was not, so what the crawl says is only a reason to look again.
  old.sort((x, y) => y.i - x.i); const until = Date.now() + REREAD_MS, fresh = await reread(ctx, site, old.map(o => o.page.url), until); let settled = 0, still = 0, left = 0, slowed = fresh.slowed;
  // A page that had a price and now shows none may have been a check for robots, so it settles nothing.
  const asNow = (o: (typeof old)[number], at: string): ShopPage | null => { const l = fresh.get(at) ?? again.get(at); return l && (l.why || !o.page.offers.length || offersOf(l.page?.jsonLd ?? null).length) ? { ...o.page, url: at, status: l.status, indexable: !l.why, why: l.why, offers: offersOf(l.page?.jsonLd ?? null) } : null; }, again = new Map<string, NonNullable<ReturnType<typeof fresh.get>>>();
  // A variant's own address can show its own price, and it is the one Google opens.
  const own2 = old.filter(o => { const n = asNow(o, o.page.url); return n && !n.why && o.p.link && o.p.link !== o.page.url && shopHost(o.p.link) === shopHost(o.page.url) && differences(o.p, n).length; });
  if (own2.length) { const more = await reread(ctx, site, own2.map(o => o.p.link!), until); slowed ||= more.slowed; for (const [k, v] of more) again.set(k, v); }
  for (const o of old) {
    const base = asNow(o, o.page.url), link = own2.includes(o) ? asNow(o, o.p.link!) : null, half = own2.includes(o) && !link, now = link ?? base, page = now ?? o.page, live = !!now && !half, was = clash.length + blocked.length;
    if (page.status === 200) for (const d of differences(o.p, page)) clash.push({ ...o, page, d, live });
    if (o.p.approved && page.why) blocked.push({ ...o, page, why: page.why, live });
    if (clash.length + blocked.length === was) settled++; else if (live) still++; else left++;
  }
  // Naming another address as the main one is a strong hint to Google, not a block.
  const hint = (b: Blocked): boolean => b.why.startsWith('Points Google to'), shut = blocked.filter(b => !hint(b)), points = blocked.filter(hint);
  const sure = <T extends { p: FeedProduct; live: boolean }>(l: T[], live = true): number => new Set(l.filter(x => x.live === live).map(x => x.p.offerId)).size, unread = new Set([...clash, ...blocked].filter(x => !x.live).map(x => x.p.offerId)).size, seenOn = shop?.crawled ? `Crawl of ${shop.crawled.slice(0, 10)}, not confirmed` : 'Last crawl, not confirmed', READ = { key: 'read', label: 'When we read the page', kind: 'text' as const };
  const sev = ['DISAPPROVED', 'DEMOTED', 'NOT_IMPACTED'], bad = [...problems.values()].sort((x, y) => sev.indexOf(x.sev) - sev.indexOf(y.sev) || y.clicks - x.clicks || y.n.size - x.n.size);
  const down = products.filter(p => !p.approved).length, dear = (prices ?? []).map((r: any) => { const p = Number(r.price?.amountMicros) / 1e6, b = Number(r.benchmarkPrice?.amountMicros) / 1e6, s = free.get(String(r.offerId).toLowerCase()); return { r, p, b, gap: p && b ? (p - b) / b * 100 : null, i: s?.i ?? 0 }; }).filter(x => x.gap != null && x.r.price?.currencyCode === x.r.benchmarkPrice?.currencyCode).sort((x, y) => y.i - x.i || y.gap! - x.gap!);
  const miss = lack?.rows ?? [], WORDS: Record<string, string> = { VERY_HIGH: 'Very high', HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low', VERY_LOW: 'Very low', RISER: 'Rising', SINKER: 'Falling', FLAT: 'Steady' };
  const first = bad.find(b => b.sev === 'DISAPPROVED'), clicks = perf ? [...free.values()].reduce((s, x) => s + x.c, 0) : null, prod = (n: number): string => `${short(n)} ${n === 1 ? 'product' : 'products'}`;
  const COUNT = 500, cut = [clash, blocked, [...alone.values()], ignored, dear, miss].filter(l => l.length > COUNT).length;
  return {
    verdict: `${down ? `${short(down)} of ${prod(products.length)} can't be shown.` : `All ${prod(products.length)} can be shown.`} ${first ? `Fix first: ${first.what} (${prod(first.n.size)}).` : sure(shut) ? `But ${prod(sure(shut))} ${sure(shut) === 1 ? 'leads' : 'lead'} to a page Google can't use.` : sure(clash) ? `But ${prod(sure(clash))} ${sure(clash) === 1 ? 'says' : 'say'} something different on your site.` : sure(points) ? `But ${prod(sure(points))} ${sure(points) === 1 ? 'leads' : 'lead'} to a page that points Google to another address.` : unread ? `${prod(unread)} may differ from your site, but the pages could not be read again to be sure.` : shop?.pages.size ? 'We found nothing on your site that disagrees with your feed.' : ''}`.trim(),
    facts: [{ label: 'Products', value: products.length, kind: 'num' }, { label: "Can't be shown", value: down, kind: 'num' }, { label: 'Feed and site disagree', value: !shop?.pages.size || (!sure(clash) && sure(clash, false)) ? null : sure(clash), kind: 'num', note: sure(clash, false) ? `${short(sure(clash, false))} more not confirmed` : undefined }, { label: `Clicks from free listings, ${DAYS} days`, value: clicks, kind: 'num', note: adClicks ? `and ${short(adClicks)} from adverts` : undefined }],
    charts: [],
    tables: [
      { id: 'problems', label: 'Problems', facet: 'effect', about: 'As Merchant Center reports them, worst first.', empty: 'Merchant Center reports none.', columns: [{ key: 'what', label: 'Problem', kind: 'text' }, { key: 'effect', label: 'Effect', kind: 'text' }, { key: 'n', label: 'Products', kind: 'num' }, { key: 'clicks', label: `Their clicks, ${DAYS} days`, kind: 'num' }, { key: 'attribute', label: 'In the feed', kind: 'text' }, { key: 'who', label: 'Who can fix it', kind: 'text' }, { key: 'eg', label: 'For example', kind: 'text' }, { key: 'help', label: "Google's help", kind: 'url' }],
        rows: bad.map((b): Cell[] => [b.what, RANK[b.sev], b.n.size, perf ? b.clicks : null, b.attribute, b.mine ? 'You' : 'Google is still checking', b.eg, b.help]) },
      { id: 'clash', label: 'Feed and site disagree', facet: 'what', about: 'Google may stop showing a product whose page says something else.', empty: shop?.pages.size ? 'None found.' : 'This site has not been crawled, so its pages could not be compared.', columns: [{ key: 'title', label: 'Product', kind: 'text' }, { key: 'what', label: 'What differs', kind: 'text' }, { key: 'feed', label: 'Merchant Center says', kind: 'text' }, { key: 'page', label: "Your page's markup says", kind: 'text' }, { key: 'shown', label: 'Times shown', kind: 'num' }, READ, { key: 'url', label: 'Page', kind: 'url' }],
        rows: clash.sort((x, y) => Number(y.live) - Number(x.live) || y.i - x.i).slice(0, COUNT).map(c => [c.p.title, c.d.what, c.d.feed, c.d.page, perf ? c.i : null, c.live ? 'Just now' : seenOn, c.page.url]) },
      { id: 'blocked', label: 'Page Google may not use', about: 'Approved in Merchant Center, but the page fails, is kept out of Google, or names another address as the main one. The last is a strong hint to Google, not a block.', empty: 'None found.', columns: [{ key: 'title', label: 'Product', kind: 'text' }, { key: 'why', label: 'The page', kind: 'text' }, { key: 'shown', label: 'Times shown', kind: 'num' }, READ, { key: 'url', label: 'Page', kind: 'url' }], rows: blocked.sort((x, y) => Number(y.live) - Number(x.live) || y.i - x.i).slice(0, COUNT).map(b => [b.p.title, b.why, perf ? b.i : null, b.live ? 'Just now' : seenOn, b.page.url]) },
      { id: 'alone', label: 'Not linked on your site', about: `In your feed, but no page of yours linked to it${shop?.crawled ? ` in the crawl of ${shop.crawled.slice(0, 10)}. A product added since then is here too` : ''}.`, empty: shop?.pages.size ? 'None found.' : 'This site has not been crawled.', columns: [{ key: 'title', label: 'Product', kind: 'text' }, { key: 'state', label: 'In the crawl', kind: 'text' }, { key: 'n', label: 'Variants', kind: 'num' }, { key: 'shown', label: 'Times shown', kind: 'num' }, { key: 'url', label: 'Page', kind: 'url' }], rows: [...alone.values()].sort((x, y) => y.i - x.i).slice(0, COUNT).map(x => [x.p.title, x.page ? 'Found, with no links to it' : 'Not found', x.n, perf ? x.i : null, x.p.link]) },
      { id: 'ignored', label: 'Shown, never clicked', about: `Shown at least 200 times in free listings in ${DAYS} days. Look at the picture, the title and the price.`, empty: perf ? 'None.' : 'Not measured.', columns: [{ key: 'title', label: 'Product', kind: 'text' }, { key: 'shown', label: 'Times shown', kind: 'num' }, { key: 'price', label: 'Price', kind: 'num' }, { key: 'url', label: 'Page', kind: 'url' }], rows: ignored.sort((x, y) => y.i - x.i).slice(0, COUNT).map(x => [x.p.title, x.i, x.p.sale ?? x.p.price, x.p.link]) },
      { id: 'prices', label: 'Price against the market', about: "Beside Google's benchmark: what shoppers usually click on for the same product.", empty: why.prices ?? 'Google holds no benchmark for your products.', columns: [{ key: 'title', label: 'Product', kind: 'text' }, { key: 'country', label: 'Country', kind: 'text' }, { key: 'price', label: 'Your price', kind: 'num' }, { key: 'bench', label: 'Benchmark', kind: 'num' }, { key: 'gap', label: 'Above or below it, %', kind: 'num' }, { key: 'shown', label: 'Times shown', kind: 'num' }], rows: dear.slice(0, COUNT).map(x => [x.r.title ?? x.r.offerId, x.r.reportCountryCode, x.p, x.b, round(x.gap!, 1), perf ? x.i : null]) },
      { id: 'best', label: 'Best sellers you lack', about: miss.length ? `Google's most popular products in ${country}, ${day(best![0].reportDate) ?? 'latest month'}, in categories you already sell in, that you do not have in stock.` : undefined, empty: why.best ?? (!best?.length ? `Google has no best sellers for ${country}.` : !lack!.known ? 'Google gives no detailed category for your products, so these could not be narrowed from the whole market.' : `None of the ${short(best.length)} products Google ranks is in a category you sell in.`), columns: [{ key: 'rank', label: 'Place in its department', kind: 'num' }, { key: 'title', label: 'Product', kind: 'text' }, { key: 'brand', label: 'Brand', kind: 'text' }, { key: 'cat', label: 'Category you sell in', kind: 'text' }, { key: 'n', label: 'Products you have there', kind: 'num' }, { key: 'demand', label: 'Demand', kind: 'text' }, { key: 'change', label: 'Change', kind: 'text' }, { key: 'state', label: 'You', kind: 'text' }], rows: miss.slice(0, COUNT).map(({ b, cat, n }) => [Number(b.rank), b.title, b.brand ?? null, cat, n, WORDS[b.relativeDemand] ?? null, WORDS[b.relativeDemandChange] ?? null, b.inventoryStatus === 'OUT_OF_STOCK' ? 'Out of stock' : 'Do not sell it']) },
      { id: 'rivals', label: 'Shops beside yours', about: rivals?.length ? `In free listings for ${top!.name}, ${country}: the department with most of your products.` : undefined, empty: why.rivals ?? 'Google names no other shop here.', domains: true, columns: [{ key: 'domain', label: 'Shop', kind: 'domain' }, { key: 'rank', label: 'Place', kind: 'num' }, { key: 'overlap', label: 'On the same page as you, %', kind: 'num' }, { key: 'higher', label: 'Above you when both show, %', kind: 'num' }, { key: 'vis', label: 'Shown compared with you', kind: 'num' }], rows: (rivals ?? []).filter((r: any) => !r.isYourDomain).slice(0, 100).map((r: any) => [r.domain, Number(r.rank), r.pageOverlapRate == null ? null : round(r.pageOverlapRate * 100, 1), r.higherPositionRate == null ? null : round(r.higherPositionRate * 100, 1), r.relativeVisibility == null ? null : round(r.relativeVisibility, 2)]) },
    ],
    notes: notes(`Merchant Center account ${account}, read just now. Nothing in it was changed.`, shop?.pages.size ? old.length > 0 && `${prod(old.length)} looked wrong in the crawl${shop.crawled ? ` of ${shop.crawled.slice(0, 10)}` : ''}, so we read ${old.length === 1 ? 'its page' : 'their pages'} again: ${short(settled)} ${settled === 1 ? 'is' : 'are'} fine now${still ? `, ${short(still)} still ${still === 1 ? 'needs' : 'need'} a look` : ''}${left ? `, and ${short(left)} ${slowed ? 'could not be read again because the site asked us to slow down. Try again later' : `could not be read again or ${left === 1 ? 'was' : 'were'} past the limit for one run`}` : ''}.` : 'This site has not been crawled here, so its pages could not be compared.',
      shop?.pages.size ? 'Only pages that looked wrong in the crawl are read again. A price that changed on your site since then can be missed: crawl again to be sure.' : false, fit.length > 1 && `${fit.length} accounts belong to this site. This is the first.`,
      more && `Read the first ${short(MOST_PRODUCTS)} products. The account has more.`, best != null && best.length >= WHOLE && `Google ranks more best sellers than this reads. These come from the ${short(WHOLE)} highest places.`, miss.length > 0 && products.some(p => !p.gtins.length) && 'Google finds your products by barcode. One without a barcode in the feed can be listed as a best seller you lack.', cut > 0 && `Tables show up to ${COUNT} rows, the most often shown first.`, ...refused, 'Only the markup on your page is compared with the feed, not the price a shopper reads.', "Best sellers, benchmarks and shops beside yours are Google's own estimates.", DASH_NOTE),
  };
}

export const merchant: View = {
  id: 'merchant', group: 'By industry', label: 'Merchant Center', question: 'What stops my products from showing on Google?', free: true, needsSite: true, fields: [],
  title: a => String(a.siteUrl).replace(/^sc-domain:|^https?:\/\/|\/$/g, ''), plan: () => [], seconds: () => 120, run,
};
