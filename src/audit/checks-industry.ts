/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * Checks for one kind of business each: shops, job sites, travel and local, publishers. Each fires only where
 * the site carries the markup or the wording it is about, so nobody has to say what kind of site they have.
 * Every rule that says "Google" is in the page linked from its fix, read in December 2026.
 */
import type { CheckContext, CheckDef, RawFinding } from './checks.js';
import { productNodes } from './checks-ecommerce.js';
import { parseJsonLdNodes } from './templates.js';
import { LOCAL_BUSINESS_TYPES, ORGANIZATION_TYPES, typesOf } from './schemaTypes.js';
import { HTML_CT } from '../core/sql.js';
import { CHUNK_CHARS, MAX_CHUNKS } from '../core/extract.js';
import { pageRowsFor, pageTotalsRange } from '../core/gscPageTotals.js';
import type { NewsSitemap } from '../core/sitemap.js';
import { isShown, MONEY, type Shown } from '../core/amounts.js';

const rows = (c: Pick<CheckContext, 'db'>, sql: string, ...args: unknown[]): any[] => c.db.prepare(sql).all(...args);
const DOCS = 'https://developers.google.com/search/docs/appearance/structured-data';
const LIVE = `status_code = 200 AND ${HTML_CT}`, IDX = `${LIVE} AND indexable = 1`;
const SAMPLE = 10, DAY = 86400000;
const list = (v: unknown): any[] => (Array.isArray(v) ? v : v == null ? [] : [v]);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : typeof (v as any)?.name === 'string' ? (v as any).name.trim() : '');
const host = (u: string): string => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const words = (s: string): string[] => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) ?? [];
/** When the pages were read: what "past" is measured against. */
export const crawledAt = (c: Pick<CheckContext, 'db' | 'gscMaxDate'>): number => { const d = rows(c, `SELECT MAX(started_at) d FROM crawl_metadata WHERE status = 'completed'`)[0]?.d as string | null, t = d ? Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(d) ? d : `${d.replace(' ', 'T')}Z`) : NaN; return Number.isFinite(t) ? t : Date.now(); };
/** A date with no time runs to the end of that day, in the last time zone to finish it. */
export const endOf = (v: unknown): number | null => { const s = text(v); if (!/^\d{4}-\d\d-\d\d/.test(s)) return null; const t = Date.parse(s.length === 10 ? `${s}T23:59:59-12:00` : s); return Number.isFinite(t) ? t : null; };
/** A page's text. `whole` is false when the crawl kept only part of it, so nothing can be called missing. */
export function pageText(chunks: string | null): { text: string; whole: boolean } | null {
  let l: { heading?: string | null; text?: string }[]; try { l = JSON.parse(chunks ?? 'null'); } catch { return null; }
  if (!Array.isArray(l) || !l.length) return null;
  return { text: l.map(x => `${x.heading ?? ''} ${x.text ?? ''}`).join(' ').replace(/\s+/g, ' '), whole: l.length < MAX_CHUNKS && l.every(x => (x.text ?? '').length < CHUNK_CHARS - 1) };
}
const shown = (j: string | null): Shown | null => { try { return j ? JSON.parse(j) : null; } catch { return null; } };
const shownCollected = (c: CheckContext): string | null => (rows(c, 'SELECT 1 FROM pages WHERE shown_amounts IS NOT NULL LIMIT 1').length ? null : 'Crawls record the amounts a page shows from 1.4.0 on. Re-crawl the property to check it.');

// ── Shops ────────────────────────────────────────────────────────────────────────────────────
/** GTIN-8, 12, 13 or 14 with a right check digit. Null = right; else what is wrong. */
export function gtinFault(v: unknown): string | null {
  const s = text(v).replace(/[\s-]/g, ''); if (!s) return null;
  if (!/^\d+$/.test(s)) return 'not a number';
  if (![8, 12, 13, 14].includes(s.length)) return `${s.length} digits: it must have 8, 12, 13 or 14`;
  const d = [...s].map(Number), check = d.pop()!, sum = d.reverse().reduce((t, x, i) => t + x * (i % 2 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10 === check ? null : 'the last digit does not match the others, so a digit is mistyped or it was made up';
}
const GTINS = ['gtin', 'gtin8', 'gtin12', 'gtin13', 'gtin14'] as const;
const gtinsOf = (p: any): string[] => [...new Set(GTINS.map(k => text(p?.[k]).replace(/[\s-]/g, '')).filter(Boolean))];
const PRODUCTS = `SELECT url_key k, url, json_ld j, shown_amounts s FROM pages WHERE ${IDX} AND json_ld LIKE '%Product%'`;
const offersOf = (p: any): any[] => list(p.offers).flatMap(o => (list(o?.offers).length ? list(o.offers) : [o])).filter(o => o && typeof o === 'object');

function priceNotOnPage(c: CheckContext): RawFinding[] {
  const out: RawFinding[] = [];
  const pages = rows(c, PRODUCTS).map(r => ({ ...r, s: shown(r.s) })), on = new Map<string, number>();
  for (const r of pages) for (const p of r.s?.prices ?? []) on.set(p, (on.get(p) ?? 0) + 1);
  // "Free delivery over $500" is on every page and says nothing about this product.
  const banner = (p: string): boolean => pages.length >= 5 && on.get(p)! > pages.length / 2;
  for (const r of pages) {
    const s: Shown | null = r.s, own = s?.prices.filter(p => !banner(p)) ?? []; if (!s || !own.length) continue; // no price in the HTML: a script may write it
    const prices = [...new Set(productNodes(r.j).flatMap(offersOf).flatMap(o => [o.price, ...list(o.priceSpecification).map(x => x?.price), o.lowPrice]).map(Number).filter(n => n > 0))];
    // Any one of the marked-up prices on the page is enough: variants show one at a time.
    if (!prices.length || prices.some(p => isShown(s, p))) continue;
    out.push({ urlKey: r.k, evidence: { markupPrice: prices.slice(0, 5).join(', '), pricesOnPage: own.join(', '), note: 'Judgement: the page may show the price with tax, or a script may change it after loading.' } });
  }
  return out;
}
function gtinInvalid(c: CheckContext): RawFinding[] {
  return rows(c, PRODUCTS).flatMap(r => {
    const bad = productNodes(r.j).flatMap(p => gtinsOf(p).map(g => ({ product: text(p.name) || null, gtin: g, problem: gtinFault(g) }))).filter(x => x.problem);
    return bad.length ? [{ urlKey: r.k, evidence: { gtins: bad.slice(0, SAMPLE), found: bad.length } }] : [];
  });
}
/** The language of a page, from its own tag or its hreflang, as two letters. */
function languages(c: CheckContext): (k: string) => string {
  const m = new Map<string, string>(rows(c, `SELECT url_key k, LOWER(COALESCE(lang, '')) l, url u, hreflang h FROM pages WHERE json_ld LIKE '%Product%'`).map(r => {
    let own = ''; try { const l = JSON.parse(r.h ?? '[]') as { lang?: string; href?: string }[]; own = l.find(x => x.href === r.u && x.lang !== 'x-default')?.lang?.toLowerCase() ?? ''; } catch { /* none */ }
    return [r.k, (own || r.l).slice(0, 2)] as [string, string];
  }));
  return k => m.get(k) ?? '';
}
function gtinDuplicate(c: CheckContext): RawFinding[] {
  const by = new Map<string, Map<string, { name: string; url: string; k: string }>>();
  for (const r of rows(c, PRODUCTS)) for (const p of productNodes(r.j)) for (const g of gtinsOf(p)) {
    const name = text(p.name); if (gtinFault(g) || !name) continue;
    const key = g.padStart(14, '0'), id = words(name).sort().join(' '), l = by.get(key) ?? new Map(); if (!l.has(id)) l.set(id, { name, url: r.url, k: r.k }); by.set(key, l);
  }
  // One product on two pages has one name. Two names on two pages is a copied code, unless one is the other in translation.
  const lang = languages(c);
  return [...by].filter(([, l]) => { const v = [...l.values()]; return v.some((x, i) => v.slice(i + 1).some(y => x.k !== y.k && lang(x.k) === lang(y.k))); }).map(([g, l]) => ({ urlKey: [...l.values()][0].k, evidence: { gtin: g.replace(/^0+/, ''), products: [...l.values()].slice(0, SAMPLE).map(({ name, url }) => ({ name, url })), found: l.size } }));
}
function variantMarkup(c: CheckContext): RawFinding[] {
  const out: RawFinding[] = [], ids = new Map<string, { name: string; k: string; url: string }[]>();
  for (const r of rows(c, PRODUCTS)) for (const g of parseJsonLdNodes(r.j).filter(n => typesOf(n).includes('productgroup'))) {
    const variants = list(g.hasVariant), missing: string[] = [], id = text(g.productGroupID) || variants.map(v => text(v?.inProductGroupWithID)).find(Boolean);
    if (!id) missing.push('productGroupID'); if (!list(g.variesBy).length) missing.push('variesBy');
    if (missing.length) out.push({ urlKey: r.k, evidence: { product: text(g.name) || null, missing: missing.join(', '), variants: variants.length } });
    if (id && text(g.name)) { const l = ids.get(id) ?? []; if (!l.some(x => x.name === text(g.name))) l.push({ name: text(g.name), k: r.k, url: r.url }); ids.set(id, l); }
  }
  // Variants on their own pages can carry the variant in the group's name, so only names that share little are two groups.
  const lang = languages(c);
  for (const [id, l] of ids) { const a = new Set(words(l[0].name)), other = l.find(x => { if (lang(x.k) !== lang(l[0].k)) return false; const b = words(x.name); return b.filter(w => a.has(w)).length < Math.min(a.size, b.length) / 2; }); if (other) out.push({ urlKey: l[0].k, evidence: { sharedGroupId: id, products: [l[0], other].map(({ name, url }) => ({ name, url })) } }); }
  return out;
}
function deliveryAndReturns(c: CheckContext): RawFinding[] {
  let pages = 0, shipping = 0, returns = 0; const eg: string[] = [];
  const has = (o: any, ...k: string[]): boolean => k.some(x => list(o?.[x]).length > 0);
  // Set once on the Organization, it covers every product.
  for (const r of rows(c, `SELECT json_ld j FROM pages WHERE ${LIVE} AND (json_ld LIKE '%hasMerchantReturnPolicy%' OR json_ld LIKE '%hasShippingService%')`)) for (const n of parseJsonLdNodes(r.j)) if (typesOf(n).some(t => ORGANIZATION_TYPES.has(t))) { if (has(n, 'hasMerchantReturnPolicy')) returns = Infinity; if (has(n, 'hasShippingService')) shipping = Infinity; }
  for (const r of rows(c, PRODUCTS)) { const o = productNodes(r.j).flatMap(offersOf).filter(x => x.price != null || x.priceSpecification); if (!o.length) continue; pages++; if (o.some(x => has(x, 'shippingDetails'))) shipping++; else if (eg.length < SAMPLE) eg.push(r.url); if (o.some(x => has(x, 'hasMerchantReturnPolicy'))) returns++; }
  const missing = [...(shipping ? [] : ['delivery']), ...(returns ? [] : ['returns'])];
  return pages >= 5 && missing.length ? [{ urlKey: null, evidence: { missing: missing.join(' and '), productPages: pages, sample: eg, note: 'Judgement: skip this if delivery and returns are set in Search Console or Merchant Center. This tool cannot see those settings.' } }] : [];
}
/** Clicks per page over the last 28 days with figures. */
function clicks28(c: CheckContext): Map<string, number> {
  if (!c.gscMaxDate) return new Map();
  return new Map(rows(c, `SELECT page_key k, SUM(clicks) n FROM ${pageRowsFor(c.db, c.gscMaxDate, 28).table} WHERE page_key IS NOT NULL AND date > date(?, '-28 days') AND date <= ? GROUP BY page_key`, c.gscMaxDate, c.gscMaxDate).map(r => [r.k, r.n]));
}
function outOfStockWithClicks(c: CheckContext): RawFinding[] {
  const clicks = clicks28(c); if (!clicks.size) return [];
  return rows(c, PRODUCTS).flatMap(r => {
    const n = clicks.get(r.k) ?? 0; if (n < 10) return [];
    const stock = productNodes(r.j).flatMap(offersOf).map(o => text(o.availability).replace(/^.*\//, '').toLowerCase()).filter(Boolean);
    return stock.length && stock.every(s => s === 'outofstock' || s === 'soldout' || s === 'discontinued') ? [{ urlKey: r.k, evidence: { url: r.url, stock: stock.includes('discontinued') ? 'Discontinued' : 'Out of stock', offers: stock.length, clicks: n, window: '28 days' } }] : [];
  }).sort((a, b) => b.evidence.clicks - a.evidence.clicks);
}
function selfReviews(c: CheckContext): RawFinding[] {
  const own = host(`https://${(c.siteUrl ?? '').replace(/^sc-domain:|^https?:\/\//, '')}`), out: RawFinding[] = [];
  for (const r of rows(c, `SELECT url_key k, url, json_ld j FROM pages WHERE ${IDX} AND (json_ld LIKE '%aggregateRating%' OR json_ld LIKE '%"review"%')`)) for (const n of parseJsonLdNodes(r.j)) {
    const t = typesOf(n).find(x => ORGANIZATION_TYPES.has(x)); if (!t || !(list(n.aggregateRating).length || list(n.review).length)) continue;
    // A directory may rate other businesses. This is about the site's own: its home page, or an entity whose address is the home page.
    const root = (u: string): boolean => { try { const x = new URL(u); return x.pathname.replace(/\/$/, '') === '' && (!own || host(u) === own || host(u) === host(r.url)); } catch { return false; } };
    if (root(r.url) || root(text(n.url))) { out.push({ urlKey: r.k, evidence: { business: text(n.name) || null, type: list(n['@type'])[0], rating: list(n.aggregateRating)[0]?.ratingValue ?? null } }); break; }
  }
  return out;
}

// ── Jobs ─────────────────────────────────────────────────────────────────────────────────────
interface Job { k: string; url: string; h1: string | null; body: ReturnType<typeof pageText>; shown: Shown | null; node: any; more: any[] }
function jobs(c: CheckContext): Job[] {
  return rows(c, `SELECT url_key k, url, h1, json_ld j, body_chunks b, shown_amounts s FROM pages WHERE ${LIVE} AND json_ld LIKE '%JobPosting%'`).flatMap(r => {
    const l = parseJsonLdNodes(r.j).filter(n => typesOf(n).includes('jobposting')); return l.length ? [{ k: r.k, url: r.url, h1: r.h1, body: pageText(r.b), shown: shown(r.s), node: l[0], more: l.slice(1) }] : [];
  });
}
export const CLOSED = /\b(?:this|the) (?:job|position|role|vacancy|posting|advert|listing) (?:has been filled|is (?:now )?(?:closed|filled|no longer (?:available|open|accepting))|has (?:now )?(?:closed|expired))|\bno longer accepting applications\b|\bapplications (?:for this (?:job|role|position|vacancy) )?(?:are|have) (?:now )?closed\b|\bthis (?:job|vacancy) (?:ad(?:vert)? )?has expired\b/i;
function jobClosedStillMarked(c: CheckContext): RawFinding[] {
  const now = crawledAt(c);
  return jobs(c).flatMap(j => { const said = CLOSED.exec(j.body?.text ?? '')?.[0], end = endOf(j.node.validThrough); return said && !(end != null && end < now) ? [{ urlKey: j.k, evidence: { job: text(j.node.title), pageSays: said, validThrough: text(j.node.validThrough) || 'not set' } }] : []; });
}
function jobsExpired(c: CheckContext): RawFinding[] {
  const now = crawledAt(c), old = jobs(c).filter(j => { const e = endOf(j.node.validThrough); return e != null && e < now; }); if (!old.length) return [];
  const inMap = new Set(rows(c, 'SELECT url_key k FROM sitemap_urls').map(r => r.k)), linked = new Map<string, number>(rows(c, `SELECT url_key k, inlink_count n FROM pages WHERE json_ld LIKE '%JobPosting%'`).map(r => [r.k, r.n ?? 0]));
  const still = old.filter(j => inMap.has(j.k) || (linked.get(j.k) ?? 0) > 0); if (!still.length) return [];
  return [{ urlKey: null, evidence: { expiredJobs: still.length, inSitemap: still.filter(j => inMap.has(j.k)).length, stillLinked: still.filter(j => (linked.get(j.k) ?? 0) > 0).length, sample: still.slice(0, SAMPLE).map(j => ({ job: text(j.node.title), url: j.url, expired: text(j.node.validThrough).slice(0, 10) })) } }];
}
export function titleFaults(title: string, company: string): string[] {
  const out: string[] = [], has = (s: string): boolean => (` ${words(title).join(' ')} `).includes(` ${words(s).join(' ')} `);
  if (MONEY.test(title) || /\b\d{2,3}k\b/i.test(title)) out.push('a salary');
  if (/\b(?:ref|req|job\s?id|vacancy no)\b[\s.:#-]*[a-z]*\d{2,}|#\d{3,}/i.test(title)) out.push('a job code');
  if (words(company).join('').length >= 4 && has(company)) out.push('the company name');
  if (/!{1,}|\*{2,}/.test(title) || /\b(?:apply now|urgent(?:ly)?|hiring now|immediate start)\b/i.test(title)) out.push('advertising words or symbols');
  return out;
}
function jobTitle(c: CheckContext): RawFinding[] {
  return jobs(c).flatMap(j => { const f = titleFaults(text(j.node.title), text(j.node.hiringOrganization)); return f.length ? [{ urlKey: j.k, evidence: { title: text(j.node.title), contains: f.join(', ') } }] : []; });
}
function jobsOnList(c: CheckContext): RawFinding[] {
  return jobs(c).filter(j => new Set([j.node, ...j.more].map(n => `${text(n.title)}|${text(n.identifier?.value ?? n.identifier)}`)).size > 1).map(j => ({ urlKey: j.k, evidence: { jobsMarkedUp: j.more.length + 1, titles: [j.node, ...j.more].slice(0, 5).map(n => text(n.title)).join('; ') } }));
}
function jobRemote(c: CheckContext): RawFinding[] {
  return jobs(c).flatMap(j => {
    const remote = /telecommute/i.test(text(j.node.jobLocationType)), where = list(j.node.applicantLocationRequirements).length > 0 || list(j.node.jobLocation).some(l => text(l?.address?.addressCountry)), says = `${text(j.node.title)} ${j.h1 ?? ''}`, out: string[] = [];
    if (remote && !where) out.push('marked as remote, with no country people can work from');
    if (remote && /[([]\s*hybrid\b|[-–|,:]\s*hybrid\s*(?:$|[-–|,)])|\bhybrid[\s-]+(?:work(?:ing)?|role|remote|position|job)\b/i.test(says)) out.push('marked as fully remote, but the title says hybrid');
    if (!remote && /\b(?:fully|100%) remote\b/i.test(says)) out.push('the title says fully remote, but the markup does not');
    return out.length ? [{ urlKey: j.k, evidence: { job: text(j.node.title), problem: out.join('; ') } }] : [];
  });
}
function jobMismatch(c: CheckContext): RawFinding[] {
  return jobs(c).flatMap(j => {
    if (j.more.length) return [];
    const out: Record<string, unknown> = {}, a = words(text(j.node.title)), b = new Set(words(`${j.h1 ?? ''} ${j.body?.text ?? ''}`));
    if (a.length && j.body?.whole && a.filter(w => b.has(w)).length < a.length / 2) Object.assign(out, { markupTitle: text(j.node.title), pageHeading: j.h1 });
    const v = list(j.node.baseSalary)[0]?.value, pay = [v?.minValue, v?.maxValue, v?.value, typeof v === 'object' ? null : v].map(Number).filter(n => n > 0);
    if (pay.length && j.shown && !pay.some(p => isShown(j.shown!, p))) out.markupSalary = pay.join(' to ');
    return Object.keys(out).length ? [{ urlKey: j.k, evidence: { ...out, note: out.markupSalary ? 'The salary in the markup is not written on the page.' : 'The job title in the markup is not on the page.' } }] : [];
  });
}
const EMPTY = /\b(?:0|no|zero) (?:(?:matching|current|open|live|available|search) )?(?:jobs?|vacanc(?:y|ies)|roles?|positions?|results?|products?|properties|listings?|events?|items)(?: (?:were |was |are |is )?(?:found|available|match(?:ed|ing)?|matched)|\s*(?:at the moment|currently|right now))/i;
function emptyListing(c: CheckContext): RawFinding[] {
  return rows(c, `SELECT url_key k, word_count w, body_chunks b FROM pages WHERE ${IDX} AND word_count < 300`).flatMap(r => { const m = EMPTY.exec(pageText(r.b)?.text ?? '')?.[0]; return m ? [{ urlKey: r.k, evidence: { pageSays: m, words: r.w, note: 'Judgement: the text may be a hidden message that shows only when a filter finds nothing.' } }] : []; });
}

// ── Events, places and trips ─────────────────────────────────────────────────────────────────
/** Over the day they start. Any other event without an end date, such as an exhibition or a class, may still be on. */
const ONE_OFF = new Set(['musicevent', 'sportsevent', 'theaterevent', 'comedyevent', 'danceevent', 'screeningevent', 'literaryevent', 'childrensevent', 'socialevent', 'publicationevent']);
function eventsPast(c: CheckContext): RawFinding[] {
  const now = crawledAt(c), old: { event: string; url: string; ended: string }[] = [];
  for (const r of rows(c, `SELECT url, json_ld j FROM pages WHERE ${IDX} AND json_ld LIKE '%startDate%'`)) {
    const l = parseJsonLdNodes(r.j).filter(n => typesOf(n).some(t => t === 'event' || /(?:event|festival)$/.test(t))), ends = l.map(e => (e.endDate != null && e.endDate !== '' ? endOf(e.endDate) : typesOf(e).some(t => ONE_OFF.has(t)) ? endOf(e.startDate) : null));
    // One unknown date is enough to say nothing about the page.
    if (l.length && ends.every(e => e != null && e < now - 7 * DAY)) old.push({ event: text(l[0].name), url: r.url, ended: new Date(Math.max(...(ends as number[]))).toISOString().slice(0, 10) });
  }
  return old.length ? [{ urlKey: null, evidence: { pagesWithOnlyPastEvents: old.length, sample: old.sort((a, b) => (a.ended < b.ended ? 1 : -1)).slice(0, SAMPLE) } }] : [];
}
const MOST_PLACES = 400;
function placesAlike(c: CheckContext): RawFinding[] {
  const pages: { k: string; url: string; place: string; set: Set<string> }[] = []; let left = 0;
  for (const r of rows(c, `SELECT url_key k, url, json_ld j, body_chunks b FROM pages WHERE ${IDX} AND json_ld LIKE '%addressLocality%' ORDER BY url_key`)) {
    const n = parseJsonLdNodes(r.j).find(x => typesOf(x).some(t => LOCAL_BUSINESS_TYPES.has(t)) && text(list(x.address)[0]?.addressLocality)); if (!n) continue;
    if (pages.length >= MOST_PLACES) { left++; continue; }
    const a = list(n.address)[0], drop = new Set([a.addressLocality, a.addressRegion, a.streetAddress, a.postalCode, n.telephone].flatMap(x => words(text(x)))), w = words(pageText(r.b)?.text ?? '').filter(x => !drop.has(x)), set = new Set<string>();
    if (w.length < 80) continue;
    for (let i = 0; i + 4 <= w.length; i++) set.add(w.slice(i, i + 4).join(' '));
    pages.push({ k: r.k, url: r.url, place: text(a.addressLocality), set });
  }
  const used = new Set<number>(), out: RawFinding[] = [];
  for (let i = 0; i < pages.length; i++) {
    if (used.has(i)) continue; const like = [i];
    for (let j = i + 1; j < pages.length; j++) { if (used.has(j) || pages[j].place.toLowerCase() === pages[i].place.toLowerCase()) continue; const a = pages[i].set, b = pages[j].set; if (Math.min(a.size, b.size) < 0.85 * Math.max(a.size, b.size)) continue; let n = 0; for (const x of a) if (b.has(x)) n++; if (n / (a.size + b.size - n) >= 0.85) like.push(j); }
    if (like.length < 3) continue;
    like.forEach(x => used.add(x));
    out.push({ urlKey: pages[i].k, evidence: { alikePages: like.length, places: like.slice(0, SAMPLE).map(x => ({ place: pages[x].place, url: pages[x].url })), ...(left ? { notCompared: left } : {}) } });
  }
  return out;
}
const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));
function currencyCopies(c: CheckContext): RawFinding[] {
  const l = rows(c, `SELECT url_key k, url FROM pages WHERE ${IDX} AND (canonical_key IS NULL OR canonical_key = url_key)`).filter(r => { try { return [...new URL(r.url).searchParams].some(([k, v]) => /^(?:currency|curr|cur|currency_code)$/i.test(k) && CURRENCIES.has(v.toUpperCase())); } catch { return false; } });
  return l.length ? [{ urlKey: null, evidence: { pages: l.length, sample: l.slice(0, SAMPLE).map(r => r.url) } }] : [];
}
function rentalMarkup(c: CheckContext): RawFinding[] {
  return rows(c, `SELECT url_key k, json_ld j FROM pages WHERE ${LIVE} AND json_ld LIKE '%VacationRental%'`).flatMap(r => parseJsonLdNodes(r.j).filter(n => typesOf(n).includes('vacationrental')).slice(0, 1).flatMap(n => {
    const miss: string[] = [], place = list(n.containsPlace)[0], deg = (v: unknown): number => (/\.(\d+)$/.exec(text(v))?.[1] ?? '').length;
    if (!text(n.identifier) && !text(n.identifier?.value)) miss.push('identifier'); if (!place) miss.push('containsPlace'); else if (!(Number(list(place.occupancy)[0]?.value) > 0)) miss.push('containsPlace.occupancy.value');
    const photos = list(n.image).length; if (photos < 8) miss.push(`8 photos (it has ${photos})`);
    // Trailing zeros are dropped when a number is written, so one short figure is not proof.
    const lat = n.latitude ?? n.geo?.latitude, lng = n.longitude ?? n.geo?.longitude; if (lat == null || lng == null) miss.push('latitude and longitude'); else if (deg(lat) < 4 && deg(lng) < 4) miss.push('latitude and longitude to 5 decimal places');
    return miss.length ? [{ urlKey: r.k, evidence: { rental: text(n.name) || null, missing: miss.join(', ') } }] : [];
  }));
}
/** The same 28 days a year apart, so a season is not mistaken for a fall. */
function downOnLastYear(c: CheckContext): RawFinding[] {
  const to = c.gscMaxDate; if (!to) return [];
  const range = pageTotalsRange(c.db), first = new Date(Date.parse(to) - 391 * DAY).toISOString().slice(0, 10); if (!range.min || range.min > first) return [];
  const { table, source } = pageRowsFor(c.db, to, 392, range); if (source !== 'page-totals') return [];
  const sum = (from: number, until: number): Map<string, { c: number; p: number }> => new Map(rows(c, `SELECT page_key k, SUM(clicks) c, SUM(position * impressions) / NULLIF(SUM(impressions), 0) p FROM ${table} WHERE page_key IS NOT NULL AND date > date(?, ?) AND date <= date(?, ?) GROUP BY page_key`, to, `-${from} days`, to, `-${until} days`).map(r => [r.k, r]));
  // 364 days back lands on the same weekdays.
  const now = sum(28, 0), then = sum(392, 364);
  // Not a fall in ranking: a page that is gone or hidden has its own issue, and news and job adverts fade by nature.
  const newer = new Date(Date.parse(to) - 460 * DAY).toISOString().slice(0, 10), lasts = new Set(rows(c, `SELECT url_key k, CASE WHEN json_ld LIKE '%Article%' OR json_ld LIKE '%BlogPosting%' OR json_ld LIKE '%JobPosting%' THEN json_ld END j FROM pages WHERE ${IDX}`).filter(r => !r.j || !(parseJsonLdNodes(r.j).some(n => typesOf(n).includes('jobposting')) || articles(r.j).some(a => text(a.datePublished).slice(0, 10) > newer))).map(r => r.k));
  return [...then].filter(([k, t]) => t.c >= 50 && lasts.has(k)).map(([k, t]) => ({ k, t, n: now.get(k) ?? { c: 0, p: null as unknown as number } })).filter(x => x.n.c <= x.t.c * 0.7 && x.n.p != null && x.n.p >= x.t.p + 1)
    .sort((a, b) => (b.t.c - b.n.c) - (a.t.c - a.n.c)).map(({ k, t, n }) => ({ urlKey: k, evidence: { url: k, clicksLastYear: t.c, clicksNow: n.c, clicks: t.c - n.c, positionLastYear: Math.round(t.p * 10) / 10, position: n.p == null ? null : Math.round(n.p * 10) / 10, window: `28 days to ${to}, against the same 28 days a year before` } }));
}

// ── Publishers ───────────────────────────────────────────────────────────────────────────────
const newsMaps = (c: CheckContext): { url: string; n: NewsSitemap }[] => rows(c, `SELECT url, news FROM sitemap_files WHERE news IS NOT NULL`).map(r => ({ url: r.url, n: JSON.parse(r.news) }));
function newsSitemap(c: CheckContext): RawFinding[] {
  return newsMaps(c).flatMap(({ url, n }) => {
    const problems: string[] = [];
    if (n.old) problems.push(`${n.old} of ${n.entries} articles are more than two days old`);
    if (n.entries > 1000) problems.push(`${n.entries} articles: the most allowed in one file is 1,000`);
    if (n.incomplete) problems.push(`${n.incomplete} lack a required tag (${n.missing.join(', ')})`);
    return problems.length ? [{ urlKey: null, evidence: { sitemap: url, problems, ...(n.oldest ? { oldest: n.oldest } : {}) } }] : [];
  });
}
const ARTICLES = `SELECT url_key k, url, json_ld j FROM pages WHERE ${IDX} AND (json_ld LIKE '%Article%' OR json_ld LIKE '%BlogPosting%')`;
export const articles = (j: string | null): any[] => parseJsonLdNodes(j).filter(n => typesOf(n).some(t => /article$|blogposting$/.test(t)));
function paywall(c: CheckContext): RawFinding[] {
  const no = (v: unknown): boolean => v === false || /^(?:https?:\/\/schema\.org\/)?false$/i.test(text(v));
  return rows(c, `${ARTICLES} AND json_ld LIKE '%isAccessibleForFree%'`).flatMap(r => {
    const a = articles(r.j).find(n => no(n.isAccessibleForFree)); if (!a) return [];
    const parts = list(a.hasPart).filter(p => no(p?.isAccessibleForFree)), css = parts.flatMap(p => list(p.cssSelector)).map(text).filter(Boolean), bad = css.filter(s => !/^\.[\w-]+$/.test(s));
    const problem = !parts.length ? 'no hasPart says which section is behind the paywall' : !css.length ? 'hasPart has no cssSelector' : bad.length ? `cssSelector must be a single class name, not ${bad.join(', ')}` : null;
    return problem ? [{ urlKey: r.k, evidence: { problem } }] : [];
  });
}
/** An article's authors. In a graph the author is often only a reference to a fuller entry; one that leads nowhere is left out. */
export function authorsOf(jsonLd: string | null, article: any): { name: string; node: any }[] {
  const graph = parseJsonLdNodes(jsonLd);
  return list(article.author).map(x => { if (!x?.['@id']) return x; const full = graph.find(n => n !== x && n['@id'] === x['@id']); return full ? { ...full, ...x } : x.name ? x : null; }).filter(x => x != null).map(x => ({ name: text(x), node: x }));
}
function authors(c: CheckContext): RawFinding[] {
  const by = new Map<string, { author: string; problem: string; articles: number; url: string }>(); let read = 0, none = 0;
  const add = (author: string, problem: string, url: string): void => { const k = `${author}\t${problem}`, x = by.get(k); if (x) x.articles++; else by.set(k, { author, problem, articles: 1, url }); };
  for (const r of rows(c, ARTICLES)) {
    const a = articles(r.j)[0]; if (!a) continue; read++;
    if (!list(a.author).length) { none++; continue; }
    for (const { name, node: x } of authorsOf(r.j, a)) {
      if (!name) continue;
      if (/^(?:by|posted by)\s|,\s*(?:editor|writer|reporter|journalist|md|phd|dr)\b|^(?:dr|mr|mrs|ms|prof)\.?\s/i.test(name)) add(name, 'the name holds more than a name', r.url);
      else if (/\s(?:and|&)\s/.test(name) && !typesOf(x).some(t => t !== 'person')) add(name, 'two people in one name: list each one', r.url);
      else if (/^(?:admin|administrator|editor|webmaster|user|staff|guest)$/i.test(name)) add(name, 'not a real name', r.url);
      else if (!typesOf(x).some(t => ORGANIZATION_TYPES.has(t)) && !text(x.url) && !list(x.sameAs).length) add(name, 'no link that says who this is (url or sameAs)', r.url);
    }
  }
  if (read < 5 || !(by.size || none)) return [];
  const l = [...by.values()].sort((a, b) => b.articles - a.articles);
  return [{ urlKey: null, evidence: { articlesRead: read, ...(none ? { articlesWithNoAuthor: none } : {}), authors: l.slice(0, SAMPLE), authorsWithProblems: l.length } }];
}

type Def = Omit<CheckDef, 'certainty' | 'fixType'> & Partial<Pick<CheckDef, 'certainty' | 'fixType'>>;
const def = (d: Def): CheckDef => ({ certainty: 1, fixType: 'per-page', ...d }) as CheckDef;
export const INDUSTRY_CHECKS: CheckDef[] = [
  def({ id: 'product-price-not-on-page', category: 'schema', severity: 'med', labels: ['N'], certainty: 0.6, effortBase: 3, fixType: 'global', collected: shownCollected, title: 'Price in the markup is not the price on the page',
    fix: `Make the page and its Product markup read the price from the same place. Google may stop showing a product whose markup says something a shopper does not see. Often the markup is cached, or keeps the price before a sale. ${DOCS}/merchant-listing`, run: priceNotOnPage }),
  def({ id: 'gtin-invalid', category: 'schema', severity: 'low', labels: ['D'], effortBase: 3, title: 'Barcode number (GTIN) is wrong',
    fix: `Copy the number from the barcode or the supplier. If the product has none, leave the field out: never make one up. ${DOCS}/merchant-listing`, run: gtinInvalid }),
  def({ id: 'gtin-duplicate', category: 'schema', severity: 'low', labels: ['D'], certainty: 0.9, effortBase: 3, title: 'Different products share a barcode number (GTIN)',
    fix: 'Each product and each variant has its own number. Shared ones are usually copied from a similar product. Google uses the number to match your product with the same one elsewhere, so a wrong one compares you with the wrong item.', run: gtinDuplicate }),
  def({ id: 'variant-markup-incomplete', category: 'schema', severity: 'low', labels: ['D'], effortBase: 3, fixType: 'global', title: 'Product variants not tied together in the markup',
    fix: `In ProductGroup, give each group its own productGroupID and say what differs with variesBy (size, colour). Two different products must not share an ID. ${DOCS}/product-variants`, run: variantMarkup }),
  def({ id: 'delivery-returns-not-marked-up', category: 'schema', severity: 'low', labels: ['N'], certainty: 0.5, effortBase: 3, fixType: 'global', title: 'No delivery or returns details in the markup',
    fix: `Google can show delivery cost and returns beside a product. Set them once for the whole shop, on the Organization markup or in Search Console or Merchant Center. ${DOCS}/merchant-listing`, run: deliveryAndReturns }),
  def({ id: 'out-of-stock-with-clicks', category: 'merged', severity: 'med', labels: ['D', 'G'], effortBase: 3, title: 'People land on products you cannot sell',
    fix: 'Keep the page. Put the nearest product in stock, or a "tell me when it is back" form, near the top. If it is gone for good, redirect it to its replacement. Restock these first: people are still looking for them.', run: outOfStockWithClicks }),
  def({ id: 'self-serving-reviews', category: 'schema', severity: 'low', labels: ['D', 'N'], certainty: 0.8, effortBase: 1, fixType: 'global', title: 'Star ratings about your own business',
    fix: `Google does not show stars for reviews of a business on that business's own site, even through a review widget. Take the rating out of the Organization or LocalBusiness markup. Ratings on products are fine. ${DOCS}/review-snippet#self-serving`, run: selfReviews }),

  def({ id: 'job-closed-still-marked-up', category: 'schema', severity: 'high', labels: ['D', 'N'], certainty: 0.8, effortBase: 3, title: 'Closed job still offered to Google as open',
    fix: `Do one of these when a job closes: set validThrough to a past date, take out the JobPosting markup, or remove the page (404 or 410). Google can penalise a site by hand for jobs that are closed. ${DOCS}/job-posting#remove-job-postings`, run: jobClosedStillMarked }),
  def({ id: 'expired-jobs-still-listed', category: 'indexation', severity: 'low', labels: ['D'], effortBase: 3, fixType: 'global', title: 'Expired jobs still in the sitemap or linked',
    fix: 'The past date is right, but the sitemap and your own links still send people and Google to them. Drop a job from both on the day it expires.', run: jobsExpired }),
  def({ id: 'job-title-extra-words', category: 'schema', severity: 'low', labels: ['N'], certainty: 0.7, effortBase: 1, title: 'Job title in the markup holds more than the title',
    fix: `Leave only the job's title in the title field. Salary, company, codes and dates have fields of their own. If you list other companies' jobs, Google says to keep the title they gave you. ${DOCS}/job-posting`, run: jobTitle }),
  def({ id: 'jobs-marked-up-on-a-list', category: 'schema', severity: 'med', labels: ['D'], effortBase: 3, fixType: 'global', title: 'Several jobs marked up on one page',
    fix: `Google allows JobPosting only on a page about one job. Take it off lists and search pages. ${DOCS}/job-posting`, run: jobsOnList }),
  def({ id: 'job-remote-markup', category: 'schema', severity: 'med', labels: ['D'], certainty: 0.9, effortBase: 1, title: 'Remote job marked up wrongly',
    fix: `Use jobLocationType TELECOMMUTE only when the whole job is remote, and name at least one country in applicantLocationRequirements. Hybrid jobs need a jobLocation instead. ${DOCS}/job-posting`, run: jobRemote }),
  def({ id: 'job-markup-not-on-page', category: 'schema', severity: 'med', labels: ['N'], certainty: 0.6, effortBase: 3, title: 'Job markup says something the page does not',
    fix: `Show the same title and salary on the page as in the markup. Google asks for both to match. ${DOCS}/job-posting`, run: jobMismatch }),
  def({ id: 'empty-listing-indexable', category: 'indexation', severity: 'med', labels: ['N'], certainty: 0.6, effortBase: 3, fixType: 'global', title: 'Empty list open to Google',
    fix: 'A list with nothing in it looks like an error page to Google. While it is empty, mark it noindex or show the nearest jobs or products. If it will never fill, remove it.', run: emptyListing }),

  def({ id: 'past-events-open', category: 'schema', severity: 'low', labels: ['D'], effortBase: 3, fixType: 'global', title: 'Pages whose events are all over',
    fix: 'For an event that comes back, keep one address and put the next date on it. For one that does not, say it is over and link to what is on now, and take it out of the sitemap.', run: eventsPast }),
  def({ id: 'location-pages-alike', category: 'content', severity: 'med', labels: ['D', 'N'], certainty: 0.8, effortBase: 8, fixType: 'global', title: 'Location pages that say the same thing',
    fix: 'With the place names taken out, these pages are at least 85% the same. Give each one what is true only there: the people, the opening hours, photos, prices, directions and local reviews. Join up places you cannot say anything different about.', run: placesAlike }),
  def({ id: 'currency-pages-indexable', category: 'indexation', severity: 'low', labels: ['D'], effortBase: 1, fixType: 'global', title: 'Copies of pages in other currencies',
    fix: 'Point the canonical of each currency address to the plain page, or change currency without changing the address. If a currency is for a country, give that country its own pages and hreflang.', run: currencyCopies }),
  def({ id: 'vacation-rental-incomplete', category: 'schema', severity: 'low', labels: ['D'], effortBase: 3, fixType: 'global', title: 'Holiday rental markup is missing required details',
    fix: `Add what is missing. This result is only for sites connected to Google's Hotel Center: if you are not, there is nothing to gain here. ${DOCS}/vacation-rental`, run: rentalMarkup }),
  def({ id: 'clicks-down-on-last-year', category: 'merged', severity: 'high', labels: ['G'], effortBase: 5, stakeModel: 'lost-clicks', title: 'Fewer clicks than the same weeks last year',
    fix: 'The season is the same, so this is a real fall, and the page ranks lower too. See what now ranks above it, then refresh the page. Movable holidays such as Easter can shift a few weeks.', run: downOnLastYear }),

  def({ id: 'news-sitemap-rules', category: 'indexation', severity: 'med', labels: ['D'], effortBase: 3, fixType: 'global', title: 'News sitemap breaks Google\'s rules',
    fix: 'List only articles from the last two days, at most 1,000 in a file, each with a publication name, language, date and title. https://developers.google.com/search/docs/crawling-indexing/sitemaps/news-sitemap', run: newsSitemap }),
  def({ id: 'paywall-markup-incomplete', category: 'schema', severity: 'high', labels: ['D'], effortBase: 3, fixType: 'global', title: 'Paywall not explained to Google',
    fix: `The markup says the article is not free, but not which part. Add hasPart with isAccessibleForFree false and a cssSelector holding the class name of the paid section. Without it, Google may take the hidden text for cloaking. ${DOCS}/paywalled-content`, run: paywall }),
  def({ id: 'article-authors-unclear', category: 'schema', severity: 'low', labels: ['D'], effortBase: 3, fixType: 'global', title: 'Articles do not say clearly who wrote them',
    fix: `In the article's author field, give one entry for each person with only their name, and a url to their page on your site. ${DOCS}/article#author-bp`, run: authors }),
];
