/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { DataForSeoClient, DfsResponse } from '../DataForSeoClient.js';
import { firstResult, itemsOf } from '../dfsTypes.js';
import { DFS_PRICES } from '../portfolioPlan.js';
import { isValidDomain, normaliseDomain } from '../portfolioTarget.js';
import { hostMatchesDomain } from '../serpHost.js';
import { contentArchitecture } from '../../audit/contentArchitecture.js';
import { AUTHORITY_NOTE, DASH_NOTE, languageFor, type Cell, type Column, type Payload, type ResultTable } from './types.js';
import { cleanKeyword, OWN_DAYS, ownPages, withSite, words, type OwnRank } from './lists.js';
import { featureName, readSerp, type SerpPage } from './serp.js';
import type { ResearchStore } from './store.js';

/**
 * The Research views. Each one is defined once: what it asks for, what it will cost, how it runs and
 * the tables it gives. The page, its counts, its filters and its CSV all read those same tables.
 *
 * `plan` lists the paid lookups before anything is spent and `run` makes exactly those, so a quote
 * can't describe different work. A price is the most it can cost: fewer rows, or an answer DataForSEO
 * sent in the last 20 days, cost less.
 */
export interface Market { locationCode: number; country: string }
export interface Ask extends Market { siteUrl: string | null; [field: string]: string | number | boolean | string[] | null }
export interface PlanLine { label: string; usd: number }
export interface RunCtx {
  dataDir: string; store: ResearchStore;
  /** Makes one paid call: records what it cost and reports the step. */
  paid: (step: string, call: (dfs: DataForSeoClient, opts: { maxAgeDays?: number; timeoutMs: number }) => Promise<DfsResponse>) => Promise<DfsResponse>;
  /** How old a stored results page may be. 0 = the user asked for new data. */
  maxSerpAgeDays: number;
}
export type Field =
  | { id: string; kind: 'text' | 'lines'; label: string; example: string; what: 'keyword' | 'domain'; max?: number; help?: string }
  | { id: string; kind: 'choice'; label: string; options: { value: string; label: string }[]; help?: string }
  | { id: string; kind: 'tick'; label: string; on: boolean; help?: string };
export interface View {
  id: string; label: string; question: string; group: 'Keywords' | 'Sites' | 'Your plan';
  fields: Field[];
  /** Free views read what the console already holds. */
  free?: true;
  needsSite?: true;
  title: (a: Ask) => string;
  plan: (a: Ask, ctx: Pick<RunCtx, 'store' | 'maxSerpAgeDays'>) => PlanLine[];
  run: (a: Ask, ctx: RunCtx) => Promise<Payload>;
}

// ── Prices and calls ──
const labs = (rows: number): number => DFS_PRICES.labsCompetitorsTask + rows * DFS_PRICES.labsCompetitorsRow;
/** A Google results page with altered results repaired, and its AI Overview loaded. */
const fullSerp = (depth: number, clicks = 0): number => DFS_PRICES.serpFirstPage + (depth / 10 - 1) * DFS_PRICES.serpExtraPage + DFS_PRICES.serpResolvePoisoned + 0.002 + clicks * 0.00015;
/** Repaired, without the Overview. Never unrepaired: Google gives machines a page of made-up rankings. */
export const plainSerpPrice = DFS_PRICES.serpFirstPage + DFS_PRICES.serpResolvePoisoned;
export const metricsPrice = (keywords: number): number => Math.ceil(keywords / 700) * DFS_PRICES.labsCompetitorsTask + keywords * DFS_PRICES.labsCompetitorsRow;
const LABS = '/v3/dataforseo_labs/google';
const where = (m: Market): Record<string, unknown> => ({ location_code: m.locationCode, language_code: languageFor(m.locationCode) });
const HAS_VOLUME = ['keyword_info.search_volume', '>', 0];
const QUESTION = '^(who|what|when|where|why|how|which|can|could|is|are|do|does|did|should|will|would) ';

export const fetchMetrics = (ctx: RunCtx, m: Market, keywords: string[], step: string): Promise<DfsResponse> =>
  ctx.paid(step, (dfs, o) => dfs.call(`${LABS}/keyword_overview/live`, [{ keywords, ...where(m) }], o));

const serpKey = (a: Market, keyword: string, depth: number, complete: boolean) => ({ keyword, locationCode: a.locationCode, languageCode: languageFor(a.locationCode), depth, complete });
/** The stored results page when there is one, else a paid one, stored for the next question. */
export async function getSerp(ctx: RunCtx, a: Market, keyword: string, o: { depth?: number; complete: boolean; clicks?: number; step?: string }): Promise<{ page: SerpPage; at: string }> {
  const k = serpKey(a, keyword, o.depth ?? 10, o.complete);
  const held = o.clicks ? null : ctx.store.serp<SerpPage>(k, ctx.maxSerpAgeDays);
  if (held) return { page: held.data, at: held.fetchedAt };
  const r = await ctx.paid(o.step ?? "Reading Google's results", (dfs, opts) => dfs.call('/v3/serp/google/organic/live/advanced', [{
    keyword, ...where(a), depth: k.depth, resolve_poisoned_results: true, ...(o.complete ? { load_async_ai_overview: true } : {}), ...(o.clicks ? { people_also_ask_click_depth: o.clicks } : {}),
  }], opts));
  const page = readSerp(r);
  ctx.store.saveSerp(k, page);
  return { page, at: new Date().toISOString() };
}
const holds = (ctx: Pick<RunCtx, 'store' | 'maxSerpAgeDays'>, a: Market, keyword: string, depth: number): boolean => !!ctx.store.serp(serpKey(a, keyword, depth, true), ctx.maxSerpAgeDays);

// ── Reading replies ──
const num = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const round = (v: number | null, d = 0): number | null => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
const INTENT: Record<string, string> = { informational: 'To learn', commercial: 'To compare', transactional: 'To buy', navigational: 'To find a site' };
export interface KeywordData { keyword: string; volume: number | null; difficulty: number | null; cpc: number | null; intent: string | null; yearly: number | null; months: { x: string; y: number }[]; group: string | null; refDomains: number | null }
export function keywordData(k: any): KeywordData {
  const i = k?.keyword_info ?? {}, p = k?.keyword_properties ?? {};
  return {
    keyword: cleanKeyword(k?.keyword), volume: num(i.search_volume), difficulty: num(p.keyword_difficulty), cpc: round(num(i.cpc), 2),
    intent: k?.search_intent_info?.main_intent ? INTENT[k.search_intent_info.main_intent] ?? String(k.search_intent_info.main_intent) : null,
    yearly: num(i.search_volume_trend?.yearly), group: p.core_keyword ? cleanKeyword(p.core_keyword) : null,
    months: (i.monthly_searches ?? []).filter((m: any) => m?.search_volume != null).map((m: any) => ({ x: `${m.year}-${String(m.month).padStart(2, '0')}`, y: Number(m.search_volume) })).sort((a: any, b: any) => a.x.localeCompare(b.x)),
    refDomains: num(k?.avg_backlinks_info?.referring_main_domains),
  };
}
const KW: Column[] = [
  { key: 'keyword', label: 'Keyword', kind: 'keyword' }, { key: 'volume', label: 'Searches a month', kind: 'num' }, { key: 'difficulty', label: 'Difficulty (0-100)', kind: 'num' },
  { key: 'intent', label: 'Reason for searching', kind: 'text' }, { key: 'cpc', label: 'Cost per click', kind: 'money' }, { key: 'yearly', label: 'Change in a year', kind: 'change' },
];
const kwCells = (k: KeywordData): Cell[] => [k.keyword, k.volume, k.difficulty, k.intent, k.cpc, k.yearly];

/** The site's own Search Console position, when a site is chosen and holds that data. */
function own(a: Ask, ctx: RunCtx, keywords: string[]): { columns: Column[]; cells: (k: string) => Cell[]; note: string | null; get: (k: string) => OwnRank | null; held: boolean } {
  const m = withSite(ctx.dataDir, a.siteUrl, adb => ownPages(adb, keywords));
  if (!m) return { columns: [], cells: () => [], note: null, get: () => null, held: false };
  const get = (k: string): OwnRank | null => m.get(k)?.[0] ?? null;
  return {
    get, held: true, columns: [{ key: 'ownPosition', label: 'Your position', kind: 'position' }, { key: 'ownPage', label: 'Your page', kind: 'url' }],
    cells: k => { const r = get(k); return [r?.position ?? null, r?.page ?? null]; },
    note: `Your position is the average in Search Console over ${OWN_DAYS} days, all countries. A dash there means Google did not show your site for it.`,
  };
}
const kwArg = (a: Ask, id = 'keyword'): string => { const k = cleanKeyword(a[id]); if (!k) throw new Error('Type a keyword first.'); return k; };
export function domainArg(v: unknown): string {
  const d = normaliseDomain(String(v ?? ''));
  if (!d) throw new Error('Type a domain first.');
  if (!isValidDomain(d)) throw new Error(`"${String(v)}" is not a domain, such as example.com.`);
  return d;
}
const rivalsArg = (a: Ask): string[] => {
  const you = domainArg(a.domain);
  const r = [...new Set((a.rivals as string[] | null ?? []).filter(x => x.trim()).map(domainArg))].filter(d => d !== you);
  if (!r.length) throw new Error('Add at least one competitor.');
  if (r.length > 4) throw new Error('Up to 4 competitors at a time.');
  return r;
};
const rows = (...n: number[]): { value: string; label: string }[] => n.map(v => ({ value: String(v), label: v.toLocaleString('en-GB') }));
const short = (n: number | null): string => (n == null ? 'unknown' : n.toLocaleString('en-GB'));
/** One decimal, but a share too small for that keeps its size: it is not nothing. */
const share = (n: number | null, of: number | null | undefined): number | null => { if (n == null || !of) return null; const p = (n / of) * 100; return round(p, p > 0 && p < 0.1 ? 4 : 1); };
/** Whole visits; under one keeps its size for the same reason. */
const visits = (v: number | null): number | null => round(v, v != null && v > 0 && v < 1 ? 2 : 0);
const cutNote = (shown: number, total: number | null, what: string): string | null => (total != null && total > shown ? `Showing ${short(shown)} of the ${short(total)} in DataForSEO: ${what}.` : null);
const notes = (...n: (string | null | undefined | false)[]): string[] => n.filter((x): x is string => !!x);

const KEYWORD: Field = { id: 'keyword', kind: 'text', what: 'keyword', label: 'Keyword', example: 'running shoes' };
const DOMAIN: Field = { id: 'domain', kind: 'text', what: 'domain', label: 'Domain', example: 'example.com' };

// ── Keyword overview ──
const overview: View = {
  id: 'keyword', group: 'Keywords', label: 'Keyword overview', question: 'Is this keyword worth targeting?',
  fields: [KEYWORD,
    { id: 'serp', kind: 'tick', label: "Read Google's first page", on: true, help: 'Who ranks, what else is on the page and who the AI Overview cites.' },
    { id: 'trends', kind: 'tick', label: 'Five years of Google Trends', on: false }],
  title: a => kwArg(a),
  plan: (a, ctx) => [
    { label: 'Volume, difficulty and intent', usd: labs(1) },
    ...(a.serp && !holds(ctx, a, kwArg(a), 10) ? [{ label: "Google's first page", usd: fullSerp(10) }] : []),
    ...(a.trends ? [{ label: 'Google Trends', usd: 0.011 }] : []),
  ],
  run: async (a, ctx) => {
    const kw = kwArg(a), site = own(a, ctx, [kw]);
    const item = itemsOf(await fetchMetrics(ctx, a, [kw], 'Looking up the keyword'))[0];
    const k = item ? keywordData(item) : null;
    const s = a.serp ? await getSerp(ctx, a, kw, { complete: true }) : null;
    const mine = site.get(kw);
    const rank = s ? s.page.organic.find(o => ownHost(a, o.host)) : null;
    const p: Payload = {
      verdict: verdictFor(k, mine),
      facts: [
        { label: 'Searches a month', value: k?.volume ?? null, kind: 'num', note: 'Average over 12 months' }, { label: 'Difficulty (0-100)', value: k?.difficulty ?? null, kind: 'num' },
        { label: 'Reason for searching', value: k?.intent ?? null, kind: 'text' }, { label: 'Cost per click', value: k?.cpc ?? null, kind: 'money' },
        ...(site.held ? [{ label: 'Your position', value: mine?.position ?? 'Not shown', kind: 'position' as const, note: `Search Console, ${OWN_DAYS} days` }] : []),
      ],
      charts: k && k.months.length > 1 ? [{ label: 'Searches by month', points: k.months }] : [],
      tables: [], notes: notes(!k && `DataForSEO holds no figures for "${kw}" in ${a.country}. That is not the same as no searches.`,
        k?.refDomains != null && `Pages on Google's first page for this have links from ${short(Math.round(k.refDomains))} sites on average.`, DASH_NOTE),
    };
    if (a.trends) {
      const t = await ctx.paid('Reading Google Trends', (dfs, o) => dfs.call('/v3/keywords_data/google_trends/explore/live', [{ keywords: [kw], ...where(a), type: 'web', time_range: 'past_5_years', item_types: ['google_trends_graph'] }], o));
      const g = itemsOf(t).find((i: any) => i.type === 'google_trends_graph') as any;
      const points = (g?.data ?? []).map((d: any) => ({ x: String(d.date_from).slice(0, 10), y: num(d?.values?.[0]) }));
      if (points.filter((x: { y: number | null }) => x.y != null).length > 1) p.charts.push({ label: 'Interest over five years (100 = the busiest week)', points }); else p.notes.push('Google Trends has too few searches to chart this.');
    }
    if (s) { p.tables.push(...serpTables(a, s.page)); p.notes.push(serpNote(s.page, s.at)); if (rank) p.facts.push({ label: 'You, on this results page', value: rank.position, kind: 'position' }); }
    return p;
  },
};
const ownHost = (a: Ask, host: string | null): boolean => { const d = a.siteUrl ? normaliseDomain(a.siteUrl.replace(/^sc-domain:/, '')) : ''; return !!d && hostMatchesDomain(host, d); };
/** One sentence from the figures; each part is left out when its figure is missing. */
function verdictFor(k: KeywordData | null, mine: OwnRank | null): string | null {
  if (!k || (k.volume == null && k.difficulty == null)) return null;
  const parts = [k.volume != null && `${short(k.volume)} searches a month`,
    k.difficulty != null && (k.difficulty < 30 ? `easier than most to rank for (${k.difficulty} of 100)` : k.difficulty < 60 ? `moderately hard to rank for (${k.difficulty} of 100)` : `hard to rank for (${k.difficulty} of 100)`),
    k.yearly != null && Math.abs(k.yearly) >= 10 && `${k.yearly > 0 ? 'up' : 'down'} ${Math.abs(k.yearly)}% on last year`].filter(Boolean);
  const you = !mine ? '' : mine.position <= 3.5 ? ` You already rank near the top, at ${mine.position}.` : mine.position <= 20 ? ` You already rank ${mine.position}, close enough to improve.` : ` You are shown for it, but far down, at ${mine.position}.`;
  const s = parts.join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1) + '.' + you;
}
/** A dash only where it can't be told: no site chosen, or a result that does not name its site. */
const yours = (a: Ask, host: string | null): string | null => (!a.siteUrl || !host ? null : ownHost(a, host) ? 'Yes' : 'No');
const REPAIRED = 'Google altered this results page because it was read by a machine. These sources are the ones it gave, but people may see others, so a source missing here proves nothing.';
function serpTables(a: Ask, p: SerpPage, authority?: Map<string, { rank: number | null; ref: number | null }>): ResultTable[] {
  const auth = authority ? [{ key: 'rank', label: 'Site rank (0-100)', kind: 'num' }, { key: 'ref', label: 'Sites linking to it', kind: 'num' }] as Column[] : [];
  return [
    { id: 'results', label: 'Who ranks', columns: [{ key: 'position', label: 'Position', kind: 'position' }, { key: 'site', label: 'Site', kind: 'domain' }, { key: 'title', label: 'Title', kind: 'text' }, { key: 'page', label: 'Page', kind: 'url' }, ...auth, { key: 'yours', label: 'Yours', kind: 'text' }],
      rows: p.organic.map(o => [o.position, o.host, o.title, o.url ?? o.shownAs, ...(authority ? [o.host ? authority.get(o.host)?.rank ?? null : null, o.host ? authority.get(o.host)?.ref ?? null : null] : []), yours(a, o.host)]) },
    { id: 'ai', label: 'Cited by the AI Overview', ...(p.ai.read && p.ai.repaired ? { about: REPAIRED } : {}), columns: [{ key: 'name', label: 'Source', kind: 'text' }, { key: 'site', label: 'Site', kind: 'domain' }, { key: 'title', label: 'Title', kind: 'text' }, { key: 'page', label: 'Page', kind: 'url' }, { key: 'yours', label: 'Yours', kind: 'text' }],
      rows: p.ai.read ? p.ai.sources.map(s => { const y = yours(a, s.host); return [s.name ?? s.host, s.host, s.title, s.url, p.ai.repaired && y === 'No' ? null : y]; }) : [],
      empty: !p.ai.present ? 'There was no AI Overview on this page.' : 'There was an AI Overview, but Google did not return its sources, so who it cites is unknown.' },
    { id: 'features', label: 'What else is on the page', columns: [{ key: 'feature', label: 'Feature', kind: 'text' }, { key: 'at', label: 'Place on the page', kind: 'num' }], rows: p.features.map(f => [featureName(f.type), f.position]) },
  ];
}
const serpNote = (p: SerpPage, at: string): string => `Google's results as read on ${new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}. Google now hides most page addresses, so where one is missing the site's own label is shown.${p.organic.some(o => !o.host) ? ' Some results did not say which site they belong to.' : ''}`;

// ── Keyword ideas ──
const ideas: View = {
  id: 'ideas', group: 'Keywords', label: 'Keyword ideas', question: 'What else do people search?',
  fields: [KEYWORD, { id: 'from', kind: 'choice', label: 'Where from', options: [{ value: 'both', label: 'Both' }, { value: 'phrase', label: 'Searches that contain it' }, { value: 'topic', label: 'Searches on the same topic' }] },
    { id: 'limit', kind: 'choice', label: 'Up to, from each', options: rows(100, 300, 1000) }],
  title: a => kwArg(a),
  plan: a => [...(a.from !== 'topic' ? [{ label: `Searches that contain "${kwArg(a)}"`, usd: labs(Number(a.limit)) }] : []), ...(a.from !== 'phrase' ? [{ label: 'Searches on the same topic', usd: labs(Number(a.limit)) }] : [])],
  run: async (a, ctx) => {
    const kw = kwArg(a), limit = Number(a.limit), found = new Map<string, { k: KeywordData; from: string }>(), cut: (string | null)[] = [];
    const take = (r: DfsResponse, from: string): void => {
      const items = itemsOf(r) as any[];
      for (const it of items) { const k = keywordData(it); if (k.keyword) { const had = found.get(k.keyword); if (had) had.from = 'Both'; else found.set(k.keyword, { k, from }); } }
      cut.push(cutNote(items.length, num((firstResult(r) as any)?.total_count), from === 'Contains it' ? `searches that contain "${kw}"` : 'searches on the same topic'));
    };
    if (a.from !== 'topic') take(await ctx.paid(`Finding searches that contain "${kw}"`, (dfs, o) => dfs.call(`${LABS}/keyword_suggestions/live`, [{ keyword: kw, ...where(a), include_seed_keyword: false, filters: [HAS_VOLUME], order_by: ['keyword_info.search_volume,desc'], limit }], o)), 'Contains it');
    if (a.from !== 'phrase') take(await ctx.paid('Finding searches on the same topic', (dfs, o) => dfs.call(`${LABS}/keyword_ideas/live`, [{ keywords: [kw], ...where(a), filters: [HAS_VOLUME], limit }], o)), 'Same topic');
    const all = [...found.values()].sort((x, y) => (y.k.volume ?? -1) - (x.k.volume ?? -1));
    const site = own(a, ctx, all.map(x => x.k.keyword)), group = wordGroups(all.map(x => x.k.keyword), kw);
    return {
      facts: [{ label: 'Keywords found', value: all.length, kind: 'num' }, { label: 'Searches a month, together', value: all.length ? all.reduce((s, x) => s + (x.k.volume ?? 0), 0) : null, kind: 'num', note: 'Similar searches are often counted in each other' },
        ...(site.held ? [{ label: 'You are shown for', value: all.filter(x => site.get(x.k.keyword)).length, kind: 'num' as const }] : [])],
      charts: [], tables: [{ id: 'ideas', label: 'Keywords', facet: 'group', keywords: true,
        columns: [...KW, ...site.columns, { key: 'group', label: 'About', kind: 'text' }, { key: 'from', label: 'Found by', kind: 'text' }],
        rows: all.map(x => [...kwCells(x.k), ...site.cells(x.k.keyword), group(x.k.keyword), x.from]) }],
      notes: notes(...cut, site.note, DASH_NOTE),
    };
  },
};
/** The word, besides the seed's own, that a keyword shares with the most others: a quick way to split a long list. */
export function wordGroups(keywords: string[], seed: string): (k: string) => string | null {
  const s = words(seed), n = new Map<string, number>();
  for (const k of keywords) for (const w of words(k)) if (!s.has(w)) n.set(w, (n.get(w) ?? 0) + 1);
  return k => [...words(k)].filter(w => (n.get(w) ?? 0) >= 3).sort((x, y) => n.get(y)! - n.get(x)! || x.localeCompare(y))[0] ?? null;
}

// ── Questions ──
const questions: View = {
  id: 'questions', group: 'Keywords', label: 'Questions', question: 'What do people ask?',
  fields: [KEYWORD, { id: 'clicks', kind: 'choice', label: '"People also ask" depth', options: [{ value: '2', label: 'Open 2 questions' }, { value: '4', label: 'Open 4 questions' }, { value: '1', label: 'Open 1 question' }], help: 'Opening a question makes Google show more.' }, { id: 'limit', kind: 'choice', label: 'Question searches, up to', options: rows(100, 300, 1000) }],
  title: a => kwArg(a),
  plan: a => [{ label: '"People also ask" on Google', usd: fullSerp(10, Number(a.clicks)) }, { label: 'Searches worded as questions', usd: labs(Number(a.limit)) }],
  run: async (a, ctx) => {
    const kw = kwArg(a);
    const s = await getSerp(ctx, a, kw, { complete: true, clicks: Number(a.clicks), step: 'Opening "People also ask"' });
    const r = await ctx.paid('Finding searches worded as questions', (dfs, o) => dfs.call(`${LABS}/keyword_suggestions/live`, [{ keyword: kw, ...where(a), filters: [HAS_VOLUME, 'and', ['keyword', 'regex', QUESTION]], order_by: ['keyword_info.search_volume,desc'], limit: Number(a.limit) }], o));
    const list = (itemsOf(r) as any[]).map(keywordData).filter(k => k.keyword);
    const site = own(a, ctx, [...list.map(k => k.keyword), ...s.page.questions.map(q => cleanKeyword(q.question).replace(/\?$/, ''))]);
    return {
      facts: [{ label: 'Questions Google shows', value: s.page.questions.length, kind: 'num' }, { label: 'Searches worded as questions', value: list.length, kind: 'num' }], charts: [],
      tree: s.page.questions,
      tables: [
        { id: 'searches', label: 'Question searches', keywords: true, columns: [...KW, ...site.columns], rows: list.map(k => [...kwCells(k), ...site.cells(k.keyword)]) },
        { id: 'asked', label: 'People also ask', keywords: true, columns: [{ key: 'keyword', label: 'Question', kind: 'keyword' }, { key: 'after', label: 'Shown after opening', kind: 'text' }], rows: s.page.questions.map(q => [q.question, q.after]), empty: 'Google showed no "People also ask" for this search.' },
        { id: 'related', label: 'Related searches', keywords: true, columns: [{ key: 'keyword', label: 'Search', kind: 'keyword' }], rows: s.page.related.map(x => [x]), empty: 'Google showed no related searches.' },
      ],
      notes: notes(cutNote(list.length, num((firstResult(r) as any)?.total_count), 'question searches'), site.note, DASH_NOTE),
    };
  },
};

// ── Keyword gap ──
/** Where each site ranks for one keyword. `null` = not known: that site's list was cut short. */
export type GapPosition = number | 'none' | null;
export type GapKind = 'missing' | 'untapped' | 'weak' | 'shared';
export function gapKind(you: GapPosition, rivals: GapPosition[]): GapKind | null {
  const ranks = rivals.filter((r): r is number => typeof r === 'number');
  if (!ranks.length) return null;
  if (typeof you !== 'number') return ranks.length === rivals.length ? 'missing' : 'untapped';
  return ranks.every(r => r < you) ? 'weak' : 'shared';
}
const GAP: Record<GapKind, { label: string; about: string }> = {
  missing: { label: 'Missing', about: 'Every competitor here ranks and you do not.' },
  untapped: { label: 'Untapped', about: 'Some competitors rank and you do not.' },
  weak: { label: 'Weak', about: 'You rank, but below every competitor that ranks.' },
  shared: { label: 'Holding your own', about: 'You rank above at least one competitor.' },
};
const gap: View = {
  id: 'gap', group: 'Keywords', label: 'Keyword gap', question: 'Where do rivals rank and we do not?',
  fields: [{ ...DOMAIN, id: 'domain', label: 'Your domain' } as Field, { id: 'rivals', kind: 'lines', what: 'domain', label: 'Competitors, one per line', example: 'rival.com', max: 4 }, { id: 'limit', kind: 'choice', label: 'Keywords per comparison, up to', options: rows(100, 300, 1000) }],
  title: a => `${domainArg(a.domain)} and ${rivalsArg(a).join(', ')}`,
  plan: a => rivalsArg(a).flatMap(r => [{ label: `${r} ranks, you do not`, usd: labs(Number(a.limit)) }, { label: `You and ${r} both rank`, usd: labs(Number(a.limit)) }]),
  run: async (a, ctx) => {
    const you = domainArg(a.domain), rivals = rivalsArg(a), limit = Number(a.limit);
    const kws = new Map<string, { k: KeywordData; you: GapPosition; at: Map<string, number> }>();
    /** Rivals whose lists came back whole: a keyword missing from both is one they don't rank for. */
    const whole = new Set<string>(), cut: (string | null)[] = [];
    for (const rival of rivals) {
      let complete = true;
      for (const both of [false, true]) {
        const r = await ctx.paid(both ? `Finding what you and ${rival} both rank for` : `Finding what ${rival} ranks for and you do not`, (dfs, o) => dfs.call(`${LABS}/domain_intersection/live`, [{
          target1: rival, target2: you, intersections: both, ...where(a), item_types: ['organic'], filters: [['keyword_data.keyword_info.search_volume', '>', 0]], order_by: ['keyword_data.keyword_info.search_volume,desc'], limit }], o));
        const items = itemsOf(r) as any[], held = firstResult(r) as any;
        // Nothing found comes back as no count at all, with items_count 0.
        const total = num(held?.total_count) ?? (held?.items_count === 0 ? 0 : null);
        if (total == null || total > items.length) complete = false;
        cut.push(cutNote(items.length, total, both ? `keywords you share with ${rival}` : `keywords only ${rival} ranks for`));
        for (const it of items) {
          const k = keywordData(it.keyword_data), at = num(it.first_domain_serp_element?.rank_group), mine = both ? num(it.second_domain_serp_element?.rank_group) : null;
          if (!k.keyword || at == null) continue;
          const e = kws.get(k.keyword) ?? kws.set(k.keyword, { k, you: both ? mine : 'none', at: new Map() }).get(k.keyword)!;
          if (mine != null) e.you = mine;
          e.at.set(rival, at);
        }
      }
      if (complete) whole.add(rival);
    }
    const groups: Record<GapKind, Cell[][]> = { missing: [], untapped: [], weak: [], shared: [] };
    for (const e of [...kws.values()].sort((x, y) => (y.k.volume ?? -1) - (x.k.volume ?? -1))) {
      const at = rivals.map((r): GapPosition => e.at.get(r) ?? (whole.has(r) ? 'none' : null));
      const kind = gapKind(e.you, at);
      if (kind) groups[kind].push([...kwCells(e.k), e.you === 'none' ? 'Not ranking' : e.you, ...at.map(x => (x === 'none' ? 'Not ranking' : x))]);
    }
    const columns: Column[] = [...KW, { key: 'you', label: you, kind: 'position' }, ...rivals.map((r): Column => ({ key: r, label: r, kind: 'position' }))];
    return {
      facts: (Object.keys(GAP) as GapKind[]).map(g => ({ label: GAP[g].label, value: groups[g].length, kind: 'num' as const, note: GAP[g].about })), charts: [],
      tables: (Object.keys(GAP) as GapKind[]).map(g => ({ id: g, label: GAP[g].label, about: GAP[g].about, keywords: true, columns, rows: groups[g], empty: 'No keywords in this group.' })),
      notes: notes(...cut, whole.size < rivals.length && 'Where a list was cut short, a dash for a competitor means its position is not known, not that it does not rank.', 'Positions are normal results in the top 100, from DataForSEO.', DASH_NOTE),
    };
  },
};

// ── Sites ──
const traffic = 'Estimated organic search traffic';
const labsMetrics = (o: any): { etv: number | null; count: number | null; top3: number | null; top10: number | null } => {
  const c = num(o?.count), p = (...k: string[]): number | null => (o ? k.reduce((s, x) => s + (num(o[x]) ?? 0), 0) : null);
  return { etv: num(o?.etv), count: c, top3: p('pos_1', 'pos_2_3'), top10: p('pos_1', 'pos_2_3', 'pos_4_10') };
};
const ranked = (ctx: RunCtx, a: Ask, d: string, limit: number): Promise<DfsResponse> => ctx.paid(`Reading the keywords ${d} ranks for`, (dfs, o) => dfs.call(`${LABS}/ranked_keywords/live`, [{ target: d, ...where(a), limit, order_by: ['ranked_serp_element.serp_item.etv,desc'], item_types: ['organic'] }], o));
interface Ranked { k: KeywordData; position: number | null; etv: number | null; url: string | null }
const rankedRows = (r: DfsResponse): Ranked[] => (itemsOf(r) as any[]).map(it => { const s = it.ranked_serp_element?.serp_item ?? {}; return { k: keywordData(it.keyword_data), position: num(s.rank_group), etv: visits(num(s.etv)), url: s.url ?? null }; }).filter(x => x.k.keyword);

const domain: View = {
  id: 'domain', group: 'Sites', label: 'Domain overview', question: 'How visible is this site in search?',
  fields: [DOMAIN, { id: 'limit', kind: 'choice', label: 'Top keywords, up to', options: rows(100, 300, 1000) }, { id: 'links', kind: 'tick', label: 'Backlinks too', on: false, help: 'Needs the Backlinks plan at DataForSEO.' }],
  title: a => domainArg(a.domain),
  plan: a => [{ label: 'Traffic and rankings', usd: labs(1) }, { label: 'Top keywords', usd: labs(Number(a.limit)) }, ...(a.links ? [{ label: 'Backlinks', usd: DFS_PRICES.backlinksBulk }] : [])],
  run: async (a, ctx) => {
    const d = domainArg(a.domain);
    const o = (itemsOf(await ctx.paid('Reading traffic and rankings', (dfs, x) => dfs.call(`${LABS}/domain_rank_overview/live`, [{ target: d, ...where(a) }], x)))[0] as any)?.metrics?.organic;
    const m = labsMetrics(o);
    const r = await ranked(ctx, a, d, Number(a.limit)), list = rankedRows(r);
    const b = a.links ? firstResult(await ctx.paid('Reading backlinks', (dfs, x) => dfs.call('/v3/backlinks/summary/live', [{ target: d, internal_list_limit: 100, backlinks_status_type: 'live' }], x))) as any : null;
    const site = own(a, ctx, list.map(x => x.k.keyword)), self = ownHost(a, d);
    const bands: [string, string[]][] = [['1', ['pos_1']], ['2 to 3', ['pos_2_3']], ['4 to 10', ['pos_4_10']], ['11 to 20', ['pos_11_20']], ['21 to 50', ['pos_21_30', 'pos_31_40', 'pos_41_50']], ['51 to 100', ['pos_51_60', 'pos_61_70', 'pos_71_80', 'pos_81_90', 'pos_91_100']]];
    return {
      facts: [{ label: `${traffic} a month`, value: visits(m.etv), kind: 'num' }, { label: 'Keywords it ranks for', value: m.count, kind: 'num' }, { label: 'In the top 3', value: m.top3, kind: 'num' }, { label: 'In the top 10', value: m.top10, kind: 'num' },
        ...(a.links ? [{ label: 'Sites linking to it', value: num(b?.referring_main_domains), kind: 'num' as const }, { label: 'Backlinks', value: num(b?.backlinks), kind: 'num' as const }] : [])],
      charts: [],
      tables: [{ id: 'keywords', label: 'Top keywords', keywords: true, columns: [...KW, { key: 'position', label: 'Its position', kind: 'position' }, { key: 'etv', label: traffic, kind: 'num' }, { key: 'page', label: 'Its page', kind: 'url' }, ...(self ? [] : site.columns)],
        rows: list.map(x => [...kwCells(x.k), x.position, x.etv, x.url, ...(self ? [] : site.cells(x.k.keyword))]) },
      { id: 'positions', label: 'Where it ranks', columns: [{ key: 'band', label: 'Position', kind: 'text' }, { key: 'n', label: 'Keywords', kind: 'num' }], rows: o ? bands.map(([l, k]) => [l, k.reduce((s, x) => s + (num(o[x]) ?? 0), 0)]) : [], empty: `DataForSEO holds no rankings for ${d} in ${a.country}.` }],
      notes: notes(!o && `DataForSEO holds no figures for ${d} in ${a.country}. That is not the same as no traffic.`, cutNote(list.length, num((firstResult(r) as any)?.total_count), 'keywords'), !self && site.note, TRAFFIC_NOTE, DASH_NOTE),
    };
  },
};
const TRAFFIC_NOTE = 'Traffic is an estimate from rankings and search volume, not a count of visits.';

const competitors: View = {
  id: 'competitors', group: 'Sites', label: 'Competitors', question: 'Who competes in search?',
  fields: [DOMAIN, { id: 'limit', kind: 'choice', label: 'Sites, up to', options: rows(20, 50, 100) }],
  title: a => domainArg(a.domain),
  plan: a => [{ label: 'Sites that rank for the same keywords', usd: labs(Number(a.limit) + 1) }],
  run: async (a, ctx) => {
    const d = domainArg(a.domain);
    const r = await ctx.paid('Finding sites that rank for the same keywords', (dfs, o) => dfs.call(`${LABS}/competitors_domain/live`, [{ target: d, ...where(a), limit: Number(a.limit) + 1, exclude_top_domains: true }], o));
    const items = (itemsOf(r) as any[]).map(it => ({ d: normaliseDomain(String(it.domain ?? '')), shared: num(it.intersections), avg: round(num(it.avg_position), 1), ...labsMetrics(it.full_domain_metrics?.organic) }));
    const self = items.find(i => i.d === d);
    const list = items.filter(i => i.d && i.d !== d && !i.d.endsWith(`.${d}`)).sort((x, y) => (y.shared ?? 0) - (x.shared ?? 0));
    return {
      facts: [{ label: `Keywords ${d} ranks for`, value: self?.count ?? null, kind: 'num' }, { label: `${traffic} a month`, value: visits(self?.etv ?? null), kind: 'num' }, { label: 'Competing sites shown', value: list.length, kind: 'num' }], charts: [],
      tables: [{ id: 'competitors', label: 'Competing sites', domains: true, columns: [{ key: 'domain', label: 'Site', kind: 'domain' }, { key: 'shared', label: 'Keywords in common', kind: 'num' }, { key: 'ofYours', label: `Share of ${d}'s keywords`, kind: 'pct' }, { key: 'ofTheirs', label: 'Share of its own keywords', kind: 'pct' }, { key: 'avg', label: 'Its average position', kind: 'position' }, { key: 'count', label: 'Keywords it ranks for', kind: 'num' }, { key: 'etv', label: traffic, kind: 'num' }],
        rows: list.map(i => [i.d, i.shared, share(i.shared, self?.count), share(i.shared, i.count), i.avg, i.count, visits(i.etv)]), empty: `DataForSEO holds no competitors for ${d} in ${a.country}.` }],
      notes: notes('A site that shares a large part of its own keywords is a close rival. A big site sharing a small part of them is not. The largest general sites are left out.', cutNote(list.length, num((firstResult(r) as any)?.total_count), 'sites'), TRAFFIC_NOTE, DASH_NOTE),
    };
  },
};

const pages: View = {
  id: 'pages', group: 'Sites', label: 'Top pages', question: 'Which pages win search traffic?',
  fields: [DOMAIN, { id: 'limit', kind: 'choice', label: 'Pages, up to', options: rows(100, 300, 1000) }, { id: 'top', kind: 'choice', label: 'Find each page\'s top keyword from', options: [{ value: '300', label: 'Its best 300 keywords' }, { value: '1000', label: 'Its best 1,000 keywords' }] }],
  title: a => domainArg(a.domain),
  plan: a => [{ label: 'Pages by estimated traffic', usd: labs(Number(a.limit)) }, { label: 'Top keywords', usd: labs(Number(a.top)) }],
  run: async (a, ctx) => {
    const d = domainArg(a.domain);
    const r = await ctx.paid(`Reading the pages of ${d}`, (dfs, o) => dfs.call(`${LABS}/relevant_pages/live`, [{ target: d, ...where(a), limit: Number(a.limit), order_by: ['metrics.organic.etv,desc'], item_types: ['organic'] }], o));
    const k = await ranked(ctx, a, d, Number(a.top));
    const total = num((firstResult(k) as any)?.metrics?.organic?.etv);
    const best = new Map<string, Ranked>();
    for (const x of rankedRows(k)) if (x.url && !best.has(plainUrl(x.url))) best.set(plainUrl(x.url), x);
    const list = (itemsOf(r) as any[]).map(it => { const u = String(it.page_address ?? ''), m = labsMetrics(it.metrics?.organic), b = best.get(plainUrl(u)); return { u, m, b, folder: folderOf(u) }; }).filter(x => x.u);
    const folders = new Map<string, { n: number; etv: number; count: number }>();
    for (const x of list) { const f = folders.get(x.folder) ?? { n: 0, etv: 0, count: 0 }; f.n++; f.etv += x.m.etv ?? 0; f.count += x.m.count ?? 0; folders.set(x.folder, f); }
    return {
      facts: [{ label: `${traffic} a month`, value: visits(total), kind: 'num' }, { label: 'Pages shown', value: list.length, kind: 'num' }, { label: 'Share of traffic they bring', value: share(list.reduce((s, x) => s + (x.m.etv ?? 0), 0), total), kind: 'pct' }], charts: [],
      tables: [
        { id: 'pages', label: 'Pages', facet: 'folder', columns: [{ key: 'page', label: 'Page', kind: 'url' }, { key: 'etv', label: traffic, kind: 'num' }, { key: 'share', label: 'Share of the site', kind: 'pct' }, { key: 'count', label: 'Keywords', kind: 'num' }, { key: 'top10', label: 'In the top 10', kind: 'num' }, { key: 'keyword', label: 'Top keyword', kind: 'keyword' }, { key: 'position', label: 'Its position', kind: 'position' }, { key: 'volume', label: 'Searches a month', kind: 'num' }, { key: 'folder', label: 'Folder', kind: 'text' }],
          rows: list.map(x => [x.u, visits(x.m.etv), share(x.m.etv, total), x.m.count, x.m.top10, x.b?.k.keyword ?? null, x.b?.position ?? null, x.b?.k.volume ?? null, x.folder]), keywords: true },
        { id: 'folders', label: 'Folders', opens: { table: 'pages', column: 'folder' }, columns: [{ key: 'folder', label: 'Folder', kind: 'text' }, { key: 'pages', label: 'Pages shown', kind: 'num' }, { key: 'etv', label: traffic, kind: 'num' }, { key: 'share', label: 'Share of the site', kind: 'pct' }, { key: 'count', label: 'Keywords', kind: 'num' }],
          rows: [...folders].sort((x, y) => y[1].etv - x[1].etv).map(([f, v]) => [f, v.n, visits(v.etv), share(v.etv, total), v.count]) }],
      notes: notes(cutNote(list.length, num((firstResult(r) as any)?.total_count), 'pages'), `A dash for the top keyword means it is not among the site's best ${short(Number(a.top))} keywords by traffic.`, TRAFFIC_NOTE, DASH_NOTE),
    };
  },
};
const plainUrl = (u: string): string => u.replace(/^https?:\/\/(www\.)?/i, '').replace(/[?#].*$/, '').replace(/\/$/, '').toLowerCase();
export const folderOf = (u: string): string => { const p = plainUrl(u).split('/').slice(1); return p.length > 1 ? `/${p[0]}/` : p.length ? 'Top level' : 'Home page'; };

const serp: View = {
  id: 'serp', group: 'Keywords', label: 'Results page', question: 'Who ranks and why?',
  fields: [KEYWORD, { id: 'depth', kind: 'choice', label: 'Results to read', options: rows(10, 20, 50, 100) }, { id: 'links', kind: 'tick', label: "Each site's link strength", on: false, help: 'Needs the Backlinks plan at DataForSEO.' }],
  title: a => kwArg(a),
  plan: (a, ctx) => [...(holds(ctx, a, kwArg(a), Number(a.depth)) ? [] : [{ label: `Google's top ${a.depth}`, usd: fullSerp(Number(a.depth)) }]), ...(a.links ? [{ label: 'Link strength', usd: 2 * (0.024 + Number(a.depth) * 0.000036) }] : [])],
  run: async (a, ctx) => {
    const kw = kwArg(a), s = await getSerp(ctx, a, kw, { depth: Number(a.depth), complete: true });
    const page = { ...s.page, organic: s.page.organic.filter(o => o.position <= Number(a.depth)) };
    let auth: Map<string, { rank: number | null; ref: number | null }> | undefined;
    const hosts = [...new Set(page.organic.map(o => o.host).filter((h): h is string => !!h))];
    if (a.links && hosts.length) {
      const rank = itemsOf(await ctx.paid("Reading each site's rank", (dfs, o) => dfs.call('/v3/backlinks/bulk_ranks/live', [{ targets: hosts, rank_scale: 'one_hundred' }], o))) as any[];
      const ref = itemsOf(await ctx.paid('Counting the sites that link to each', (dfs, o) => dfs.call('/v3/backlinks/bulk_referring_domains/live', [{ targets: hosts }], o))) as any[];
      const of = (l: any[], h: string, f: string): number | null => num(l.find(x => normaliseDomain(String(x.target ?? '')) === h)?.[f]);
      auth = new Map(hosts.map(h => [h, { rank: of(rank, h, 'rank'), ref: of(ref, h, 'referring_main_domains') }]));
    }
    const mine = page.organic.find(o => ownHost(a, o.host)), cited = page.ai.sources.some(x => ownHost(a, x.host)), unknown = page.ai.sources.some(x => !x.host);
    const hidden = page.organic.some(o => !o.host);
    return {
      facts: [...(a.siteUrl ? [{ label: 'Your position', value: mine?.position ?? (hidden ? null : `Not in the top ${a.depth}`), kind: 'position' as const }] : []),
        { label: 'AI Overview', value: page.ai.present ? 'Shown' : 'Not shown', kind: 'text' },
        ...(a.siteUrl && page.ai.present ? [{ label: 'It cites you', value: !page.ai.read ? null : cited ? 'Yes' : unknown || page.ai.repaired ? null : 'No', kind: 'text' as const }] : []),
        { label: 'Different sites ranking', value: hosts.length, kind: 'num' }],
      charts: [], tables: serpTables(a, page, auth), notes: notes(serpNote(page, s.at), auth && AUTHORITY_NOTE, DASH_NOTE),
    };
  },
};

// ── Topic map: free, from the site's own searches ──
const topics: View = {
  id: 'topics', group: 'Your plan', label: 'Topic map', question: 'What should this site cover?', free: true, needsSite: true,
  fields: [],
  title: a => normaliseDomain(String(a.siteUrl ?? '').replace(/^sc-domain:/, '')),
  plan: () => [],
  run: async (a, ctx) => {
    if (!a.siteUrl) throw new Error('Choose one of your sites first: the topic map is built from its searches.');
    const map = withSite(ctx.dataDir, a.siteUrl, adb => (ownPages(adb, []) ? contentArchitecture(adb.db, { maxClusters: 500 }) : null));
    if (!map) throw new Error('This site holds no Search Console data yet: sync it first.');
    const STATUS = { covered: 'Covered', thin: 'Weak', gap: 'No page ranks' }, STAGE: Record<string, string> = { ...INTENT, mixed: 'Mixed', unknown: 'Not measured' };
    const member = map.clusters.flatMap(c => c.members.map(m => ({ c, m })));
    return {
      facts: [{ label: 'Topics', value: map.totalClusters, kind: 'num' }, { label: 'Searches grouped', value: member.length, kind: 'num' }, { label: 'With no page ranking', value: member.filter(x => x.m.status === 'gap').length, kind: 'num' }], charts: [],
      tables: [
        { id: 'topics', label: 'Topics', opens: { table: 'searches', column: 'topic' }, columns: [{ key: 'topic', label: 'Topic', kind: 'text' }, { key: 'impressions', label: 'Times shown in Google', kind: 'num' }, { key: 'coverage', label: 'Answered in the top 10', kind: 'pct' }, { key: 'searches', label: 'Searches', kind: 'num' }, { key: 'gaps', label: 'With no page ranking', kind: 'num' }, { key: 'stage', label: 'Reason for searching', kind: 'text' }, { key: 'page', label: 'Main page', kind: 'url' }],
          rows: map.clusters.map(c => [c.pillar.label, c.totalImpressions, c.coverage, c.members.length, c.members.filter(m => m.status === 'gap').length, STAGE[c.funnel] ?? c.funnel, c.pillar.page]) },
        { id: 'searches', label: 'Searches', facet: 'topic', keywords: true, columns: [{ key: 'keyword', label: 'Search', kind: 'keyword' }, { key: 'topic', label: 'Topic', kind: 'text' }, { key: 'state', label: 'State', kind: 'text' }, { key: 'ownPosition', label: 'Your position', kind: 'position' }, { key: 'impressions', label: 'Times shown in Google', kind: 'num' }, { key: 'ownPage', label: 'Your page', kind: 'url' }],
          rows: member.map(({ c, m }) => [cleanKeyword(m.topic), c.pillar.label, STATUS[m.status], round(num(m.position), 1), m.impressions, m.page]) }],
      notes: notes('Built from the last 28 days of your Search Console searches, grouped by their words. It covers what Google already shows you for: use Keyword ideas or Keyword gap for topics you have not touched.', map.totalClusters > map.clusters.length && `Showing the ${map.clusters.length} largest topics.`),
    };
  },
};

export const VIEWS: View[] = [overview, ideas, questions, serp, gap, domain, competitors, pages, topics];
