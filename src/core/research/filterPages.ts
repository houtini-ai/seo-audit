/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { AuditDatabase } from '../AuditDatabase.js';
import { parseJsonLdNodes } from '../../audit/templates.js';
import { typesOf } from '../../audit/schemaTypes.js';
import { itemsOf } from '../dfsTypes.js';
import { gscFreshness } from '../gscFreshness.js';
import { queryRowsFor } from '../gscQueryTotals.js';
import { hasGscRows } from '../gscRows.js';
import { fetchMetrics, keywordData, metricsPrice, notes, short, shortTitle, type View } from './base.js';
import { cleanKeyword, withSite, words } from './lists.js';
import type { Cell } from './types.js';

/**
 * Which filters of a shop deserve a page Google can index: a category narrowed by a brand, colour, material or
 * other property, when people search for it and there are enough products to fill the page.
 */
export const ENOUGH = 3;
const CHECK = 300, MOST_VALUES = 40;
export interface Product { page: string; name: string; props: Map<string, Set<string>> }
export type Ruling = 'Give it a page' | 'Has a page' | 'Too few products' | 'Keep it out of Google' | 'Not measured';

const textOf = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(textOf) : typeof v === 'string' ? [v] : typeof v === 'number' ? [String(v)] : v && typeof v === 'object' && typeof (v as { name?: unknown }).name === 'string' ? [(v as { name: string }).name] : []);
const FIELDS: [string, string][] = [['brand', 'Brand'], ['color', 'Colour'], ['material', 'Material'], ['size', 'Size'], ['pattern', 'Pattern']];
/** One product a page, with what its markup says about it, its variants included. */
export function productOf(page: string, jsonLd: string | null): Product | null {
  const nodes = parseJsonLdNodes(jsonLd), p = nodes.find(n => typesOf(n).some(t => t === 'product' || t === 'productgroup')); if (!p) return null;
  const props = new Map<string, Set<string>>();
  const put = (k: string, v: string): void => { const x = v.replace(/^https?:\/\/schema\.org\//, '').trim(); if (x && x.length <= 40 && !/^(?:default title|n\/?a|none|unknown|yes|no|true|false|other|-)$/i.test(x)) (props.get(k) ?? props.set(k, new Set()).get(k)!).add(x); };
  for (const n of [p, ...[p.hasVariant ?? []].flat()]) {
    for (const [f, label] of FIELDS) for (const v of textOf(n?.[f])) put(label, v);
    for (const e of [n?.additionalProperty ?? []].flat()) if (typeof e?.name === 'string') for (const v of textOf(e.value)) put(e.name.replace(/^shopify /i, '').replace(/^./, (c: string) => c.toUpperCase()), v);
  }
  return { page, name: textOf(p.name)[0] ?? '', props };
}
/** What someone would type for a filter in a category, saying no word twice: "plate swivel" in Swivel castors is "plate swivel castors". */
export function phraseOf(value: string, shelf: string): string {
  const has = words(shelf), own = value.split(/\s+/).filter(w => { const x = [...words(w)]; return !x.length || !x.every(y => has.has(y)); });
  return cleanKeyword(`${own.join(' ')} ${shelf}`);
}
/** A page is about a filter when its title says all of it and little more, and not a narrower value: stainless steel is not steel. */
export function isAbout(title: ReadonlySet<string>, phrase: ReadonlySet<string>, others: ReadonlySet<string>[]): boolean {
  if (![...phrase].every(x => title.has(x)) || title.size > phrase.size + 2) return false;
  return !others.some(o => [...o].every(x => title.has(x)) && [...o].some(x => !phrase.has(x)));
}
export function rule(o: { products: number; demand: boolean | null; page: string | null }): Ruling {
  return o.page ? 'Has a page' : o.demand == null ? 'Not measured' : !o.demand ? 'Keep it out of Google' : o.products >= ENOUGH ? 'Give it a page' : 'Too few products';
}

interface Shelf { name: string; page: string; of: Set<string> }
/** The shop's categories: pages that link to several products and are not products themselves. */
function shelves(adb: AuditDatabase, products: ReadonlySet<string>): Shelf[] {
  const m = new Map<string, Set<string>>();
  for (const l of adb.db.prepare(`SELECT DISTINCT source_key s, target_key t FROM links WHERE is_internal = 1 AND placement = 'body'`).iterate() as Iterable<{ s: string; t: string }>) if (products.has(l.t) && !products.has(l.s)) (m.get(l.s) ?? m.set(l.s, new Set()).get(l.s)!).add(l.t);
  const title = adb.db.prepare(`SELECT COALESCE(NULLIF(h1, ''), title) t FROM pages WHERE url_key = ? AND status_code = 200 AND indexable = 1`), out = new Map<string, Shelf>();
  for (const [page, of] of m) {
    let u: URL; try { u = new URL(page); } catch { continue; }
    // The home page, articles and searches show products too, and are not a shelf of them.
    if (of.size < ENOUGH || u.pathname === '/' || /\/(?:blogs?|news|articles?|pages|search)(?:\/|$)|\/collections\/(?:all|frontpage|vendors)(?:\/|$)/i.test(u.pathname)) continue;
    const t = (title.get(page) as { t: string | null } | undefined)?.t; if (!t) continue;
    const name = shortTitle(t), k = cleanKeyword(name), x = out.get(k);
    if (x) for (const p of of) x.of.add(p); else out.set(k, { name, page: page.replace(/[?&]page=\d+$|\/page\/\d+\/?$/, ''), of: new Set(of) });
  }
  return [...out.values()].sort((a, b) => b.of.size - a.of.size);
}

export const filterPages: View = {
  id: 'filter-pages', group: 'Site plan', label: 'Filter pages', question: 'Which filters of my shop deserve a page of their own?', needsSite: true, country: true,
  fields: [{ id: 'volumes', kind: 'tick', label: 'Look up how often each is searched', on: true, help: 'Paid. Filters hidden from Google have no Search Console figures, so without this they look as if nobody wants them.' }],
  title: a => String(a.siteUrl).replace(/^sc-domain:|^https?:\/\/|\/$/g, ''),
  plan: a => (a.volumes ? [{ label: `Searches a month for up to ${CHECK} filters`, usd: metricsPrice(CHECK) }] : []),
  run: async (a, ctx) => {
    ctx.say('Reading your products');
    const d = withSite(ctx.dataDir, a.siteUrl, adb => {
      const products = new Map<string, Product>();
      for (const r of adb.db.prepare(`SELECT url_key page, json_ld j FROM pages WHERE status_code = 200 AND indexable = 1 AND json_ld LIKE '%Product%'`).iterate() as Iterable<{ page: string; j: string }>) { const p = productOf(r.page, r.j); if (p) products.set(r.page, p); }
      const shelf = shelves(adb, new Set(products.keys()));
      const titles = (adb.db.prepare(`SELECT url_key page, title, h1 FROM pages WHERE status_code = 200 AND indexable = 1`).all() as { page: string; title: string | null; h1: string | null }[]).filter(p => !products.has(p.page) && !/\/(?:blogs?|news|articles?)\//i.test(p.page)).map(p => ({ page: p.page, w: words(shortTitle(p.h1 || p.title || '')) }));
      const end = hasGscRows(adb.db) ? gscFreshness(adb.db).effectiveMax : null;
      const asked = end ? (adb.db.prepare(`SELECT query, SUM(impressions) i FROM ${queryRowsFor(adb.db, end, 90).table} WHERE query IS NOT NULL AND date > date(@end, '-90 days') AND date <= @end GROUP BY query HAVING SUM(impressions) >= 3 ORDER BY 2 DESC LIMIT 50000`).all({ end }) as { query: string; i: number }[]).map(r => ({ w: words(r.query), i: r.i })) : null;
      return { products, shelf, titles, asked };
    });
    if (!d) throw new Error('This site has no data here yet. Crawl it first: it is free.');
    if (d.products.size < 10) throw new Error(`Only ${d.products.size} products with markup were found in the crawl, and this needs at least 10. It is for shops.`);
    if (!d.shelf.length) throw new Error('No category pages that link to products were found in the crawl.');
    // How many products each filter would show, in each category.
    type Row = { shelf: Shelf; prop: string; value: string; phrase: string; n: number; impressions: number | null; volume: number | null; page: string | null };
    const rows = new Map<string, Row>();
    for (const s of d.shelf) {
      const count = new Map<string, { prop: string; value: string; n: number }>();
      for (const id of s.of) for (const [prop, vals] of d.products.get(id)!.props) for (const value of vals) { const k = `${prop}\t${cleanKeyword(value)}`, x = count.get(k) ?? count.set(k, { prop, value, n: 0 }).get(k)!; x.n++; }
      for (const c of [...count.values()].sort((x, y) => y.n - x.n).slice(0, MOST_VALUES)) {
        if (c.n >= s.of.size * 0.9 || /^\d+$/.test(c.value)) continue; // nearly everything has it: it filters nothing
        const extra = [...words(c.value)].filter(w => !words(s.name).has(w)); if (!extra.length) continue; // the category already says it
        const phrase = phraseOf(c.value, s.name), k = [...words(phrase)].sort().join(' '), old = rows.get(k);
        if (!old || c.n > old.n) rows.set(k, { shelf: s, prop: c.prop, value: c.value, phrase, n: c.n, impressions: null, volume: null, page: null });
      }
    }
    const all = [...rows.values()].sort((x, y) => y.n - x.n), list = all.slice(0, CHECK);
    const values = new Map<string, Set<string>>(); for (const p of d.products.values()) for (const [k, l] of p.props) for (const v of l) (values.get(k) ?? values.set(k, new Set()).get(k)!).add(cleanKeyword(v));
    const others = new Map([...values].map(([k, l]) => [k, [...l].map(v => words(v)).filter(w => w.size)]));
    for (const r of list) { const w = [...words(r.phrase)], mine = words(r.value), wider = (others.get(r.prop) ?? []).filter(o => o.size > mine.size && [...mine].every(x => o.has(x))); r.page = d.titles.find(t => isAbout(t.w, new Set(w), wider))?.page ?? null; r.impressions = d.asked ? d.asked.reduce((s, q) => s + (w.every(x => q.w.has(x)) && !wider.some(o => [...o].every(x => q.w.has(x))) ? q.i : 0), 0) : null; }
    if (a.volumes && list.length) { const v = new Map((itemsOf(await fetchMetrics(ctx, a, list.map(r => r.phrase), 'Looking up how often each is searched')) as any[]).map(k => { const x = keywordData(k); return [x.keyword, x.volume] as const; })); for (const r of list) r.volume = v.get(r.phrase) ?? null; }
    const wanted = (r: Row): boolean | null => (r.volume == null && r.impressions == null ? null : (r.volume ?? 0) >= 10 || (r.impressions ?? 0) >= 10), ruled = list.map(r => ({ r, x: rule({ products: r.n, demand: wanted(r), page: r.page }) }));
    const turn: Ruling[] = ['Give it a page', 'Too few products', 'Has a page', 'Not measured', 'Keep it out of Google'];
    ruled.sort((p, q) => turn.indexOf(p.x) - turn.indexOf(q.x) || (q.r.volume ?? 0) - (p.r.volume ?? 0) || (q.r.impressions ?? 0) - (p.r.impressions ?? 0) || q.r.n - p.r.n);
    const of = (x: Ruling): typeof ruled => ruled.filter(r => r.x === x), first = of('Give it a page')[0];
    const cells = ({ r, x }: typeof ruled[number]): Cell[] => [r.phrase, x, r.shelf.name, r.prop, r.value, r.n, r.volume, r.impressions, r.page ?? r.shelf.page];
    return {
      verdict: first ? `${of('Give it a page').length} filters deserve a page. The first is "${first.r.phrase}", with ${first.r.n} products.` : list.length && of('Not measured').length === list.length ? 'How often these filters are searched is not known here. Tick the look-up, or sync Search Console, then run this again.' : list.length ? 'No filter has both enough searches and enough products, so keep them all out of Google.' : 'Your product markup names no brand, colour, material or other property that would split a category.',
      facts: [...turn.map(x => ({ label: x, value: of(x).length, kind: 'num' as const })), { label: 'Products read', value: d.products.size, kind: 'num' }],
      charts: [],
      tables: [{ id: 'filters', label: 'Filters', facet: 'ruling', keywords: true, rows: ruled.map(cells), empty: 'Nothing to judge: see the note above.',
        columns: [{ key: 'phrase', label: 'As a search', kind: 'keyword' }, { key: 'ruling', label: 'What to do', kind: 'text' }, { key: 'shelf', label: 'Category', kind: 'text' }, { key: 'prop', label: 'Filter', kind: 'text' }, { key: 'value', label: 'Value', kind: 'text' }, { key: 'n', label: 'Products', kind: 'num' }, { key: 'volume', label: 'Searches a month', kind: 'num' }, { key: 'impressions', label: 'You were shown, 90 days', kind: 'num' }, { key: 'page', label: 'Its page, or the category', kind: 'url' }] }],
      notes: notes(`"Give it a page" needs 10 or more searches a month, or 10 times shown in 90 days, and at least ${ENOUGH} products.`, 'A page made from a filter needs its own address, title and heading, a link from its category, and must not repeat it.', '"Keep it out of Google": let shoppers use the filter, and keep its address from being crawled and indexed.',
        'Products are counted from the ones each category links to in the crawl. A category with several pages may have more.', 'Values come from product markup. A property missing there is missing here.', all.length > list.length && `Judged the ${short(list.length)} filters with most products, of ${short(all.length)}.`, !a.volumes && 'Searches a month were not looked up. A filter hidden from Google then looks as if nobody wants it.', 'A dash means not measured, never zero.'),
    };
  },
};
