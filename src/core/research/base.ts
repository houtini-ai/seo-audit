/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { Google } from '../googleApi.js';
import type { DataForSeoClient, DfsResponse } from '../DataForSeoClient.js';
import type { Reader } from '../factCheck.js';
import type { Scorer } from './coverage.js';
import { DFS_PRICES } from '../portfolioPlan.js';
import { isValidDomain, normaliseDomain } from '../portfolioTarget.js';
import { hostMatchesDomain } from '../serpHost.js';
import { languageFor, type Cell, type Column, type Payload } from './types.js';
import { cleanKeyword, OWN_DAYS, ownPages, withSite, type OwnRank } from './lists.js';
import { readSerp, type SerpPage } from './serp.js';
import type { ResearchStore } from './store.js';
import type { ReadPublic } from '../politeReader.js';
import type { OwnFetch } from './crawlViews.js';
import type { SpeedTest } from './connections.js';
import type { SourceClient } from '../sources/SourceClient.js';

/** What every Research view is built from: its shape, prices, paid calls and the readers of their replies. */
export interface Market { locationCode: number; country: string }
export interface Ask extends Market { siteUrl: string | null; [field: string]: string | number | boolean | string[] | null }
export interface PlanLine { label: string; usd: number }
export interface RunCtx {
  dataDir: string; store: ResearchStore;
  /** Makes one paid call: records what it cost and reports the step. */
  paid: (step: string, call: (dfs: DataForSeoClient, opts: { maxAgeDays?: number; timeoutMs: number }) => Promise<DfsResponse>) => Promise<DfsResponse>;
  /** Says what a free step is doing. */
  say: (step: string) => void;
  /** Scores passages against a question, on this computer. */
  score: Scorer;
  /** Turns texts into numbers that can be compared for closeness, on this computer. */
  embed: (texts: string[]) => Promise<Float32Array[]>;
  /** Reads text with the user's own Gemini key; null = none set. */
  reader: Reader | null;
  readPage: (url: string, maxChars: number) => Promise<{ title: string | null; content: string }>;
  /** Reads a page on someone else's site, as a polite guest. */
  visit: ReadPublic;
  /** The same for a page of the user's own site, which can be read a little faster. */
  visitOwn: ReadPublic;
  /** One request to a site the user says is theirs: any address, no redirects followed. */
  fetchOwn: OwnFetch;
  /** A crawler owner's published list of addresses. */
  botList: (url: string) => Promise<unknown>;
  /** Google services beyond Search Console, with the user's own service account; null = no key. */
  google: Google | null;
  /** Merchant Center's own key file when it has one, else the same as google. */
  merchant: Google | null;
  /** One free speed test on Google's computers. */
  speed: SpeedTest;
  /** The free data services. */
  sources: SourceClient;
  /** How old a stored results page may be. 0 = the user asked for new data. */
  maxSerpAgeDays: number;
}
export type Field =
  | { id: string; kind: 'text' | 'lines'; label: string; example: string; what: 'keyword' | 'domain' | 'topic' | 'address'; max?: number; help?: string; /** Offers searches for the topic typed above it. */ suggest?: true; /** The report cannot start without it, so a free one waits to be asked. */ must?: true; /** More than `max` is refused, for this reason: leaving some out would make the answer wrong. */ whole?: string }
  | { id: string; kind: 'choice'; label: string; options: { value: string; label: string }[]; help?: string; /** Also offers the saved results of this view. */ saved?: string }
  | { id: string; kind: 'file'; label: string; accept: string; help?: string }
  | { id: string; kind: 'tick'; label: string; on: boolean; help?: string };
/** A page's title without the site's name after it, and never cut inside a bracket. */
export const shortTitle = (t: string): string => { const s = t.split(/\s[|·–-]\s/)[0]; return s.split('(').length > s.split(')').length ? t : s; };
export interface View {
  id: string; label: string; question: string; group: 'Keywords' | 'Sites' | 'AI answers' | 'Audience' | 'Stories and PR' | 'Links' | 'Crawl' | 'Search Console' | 'Connections' | 'Site plan' | 'By industry' | 'Your plan';
  fields: Field[];
  /** Free views read what the console already holds. */
  free?: true;
  needsSite?: true;
  /** A free view whose answer depends on the country. */
  country?: true;
  /** Worked out again each time it is opened: a free view of data that keeps changing. */
  live?: true;
  title: (a: Ask) => string;
  /** About how long it takes, when that is minutes. */
  seconds?: (a: Ask, ctx: Pick<RunCtx, 'store' | 'maxSerpAgeDays'>) => number;
  plan: (a: Ask, ctx: Pick<RunCtx, 'store' | 'maxSerpAgeDays'>) => PlanLine[];
  run: (a: Ask, ctx: RunCtx) => Promise<Payload>;
}

// ── Prices and calls ──
export const labs = (rows: number): number => DFS_PRICES.labsCompetitorsTask + rows * DFS_PRICES.labsCompetitorsRow;
/** A Google results page with altered results repaired, and its AI Overview loaded. */
export const fullSerp = (depth: number, clicks = 0): number => DFS_PRICES.serpFirstPage + (depth / 10 - 1) * DFS_PRICES.serpExtraPage + DFS_PRICES.serpResolvePoisoned + 0.002 + clicks * 0.00015;
/** Repaired, without the Overview. Never unrepaired: Google gives machines a page of made-up rankings. */
export const plainSerpPrice = DFS_PRICES.serpFirstPage + DFS_PRICES.serpResolvePoisoned;
export const metricsPrice = (keywords: number): number => Math.ceil(keywords / 700) * DFS_PRICES.labsCompetitorsTask + keywords * DFS_PRICES.labsCompetitorsRow;
export const LABS = '/v3/dataforseo_labs/google';
export const where = (m: Market): Record<string, unknown> => ({ location_code: m.locationCode, language_code: languageFor(m.locationCode) });
export const HAS_VOLUME = ['keyword_info.search_volume', '>', 0];
/** How a question starts, by language. A language not here has no rule, so its questions are not looked up. */
const ASK: Record<string, string> = {
  en: 'who|what|when|where|why|how|which|can|could|is|are|do|does|did|should|will|would',
  de: 'wer|was|wann|wo|warum|wieso|weshalb|wie|welche|welcher|welches|woher|wohin|kann|können|darf|muss|ist|sind|soll|sollte',
  fr: 'qui|que|quoi|quand|où|pourquoi|comment|quel|quelle|quels|quelles|combien|est ce que|est-ce que|qu est ce|peut on|peut-on|faut il|faut-il',
  es: 'quién|quien|qué|que|cuándo|cuando|dónde|donde|por qué|por que|cómo|como|cuál|cual|cuáles|cuales|cuánto|cuanto|cuánta|cuanta|cuántos|cuantos|se puede',
  it: 'chi|cosa|che cosa|quando|dove|perché|perche|come|quale|quali|quanto|quanta|quanti|quante|si può',
  nl: 'wie|wat|wanneer|waar|waarom|hoe|welke|welk|hoeveel|kan|mag|moet|is|zijn',
  pt: 'quem|que|o que|quando|onde|por que|porque|como|qual|quais|quanto|quanta|quantos|quantas|pode',
  sv: 'vem|vad|när|var|varför|hur|vilken|vilket|vilka|kan|får|är', da: 'hvem|hvad|hvornår|hvor|hvorfor|hvordan|hvilken|hvilket|hvilke|kan|må|er', nb: 'hvem|hva|når|hvor|hvorfor|hvordan|hvilken|hvilket|hvilke|kan|må|er',
  fi: 'kuka|mikä|mitä|milloin|missä|miksi|miten|kuinka|voiko|onko', pl: 'kto|co|kiedy|gdzie|dlaczego|jak|jaki|jaka|jakie|który|która|które|ile|czy',
};
export const questionWords = (locationCode: number): string | null => { const w = ASK[languageFor(locationCode)]; return w ? `^(${w}) ` : null; };

export const fetchMetrics = (ctx: RunCtx, m: Market, keywords: string[], step: string): Promise<DfsResponse> =>
  ctx.paid(step, (dfs, o) => dfs.call(`${LABS}/keyword_overview/live`, [{ keywords, ...where(m) }], o));

export const serpKey = (a: Market, keyword: string, depth: number, complete: boolean) => ({ keyword, locationCode: a.locationCode, languageCode: languageFor(a.locationCode), depth, complete });
/** The stored results page when there is one, else a paid one, stored for the next question. */
export async function getSerp(ctx: RunCtx, a: Market, keyword: string, o: { depth?: number; complete: boolean; clicks?: number; step?: string; /** Another reading, even when one is stored. */ anew?: boolean; /** The AI Overview's own words are needed: pages stored before 1.3 don't have them. */ words?: boolean; /** Who posted each video and thread is needed: pages stored before 1.3 don't say. */ people?: boolean }): Promise<{ page: SerpPage; at: string }> {
  const k = serpKey(a, keyword, o.depth ?? 10, o.complete);
  const held = o.clicks || o.anew ? null : ctx.store.serp<SerpPage>(k, ctx.maxSerpAgeDays);
  const old = held && ((o.words && held.data.ai.present && !held.data.ai.answer) || (o.people && held.data.organic[0]?.by === undefined));
  if (held && !old) return { page: held.data, at: held.fetchedAt };
  const r = await ctx.paid(o.step ?? "Reading Google's results", (dfs, opts) => dfs.call('/v3/serp/google/organic/live/advanced', [{
    keyword, ...where(a), depth: k.depth, resolve_poisoned_results: true, ...(o.complete ? { load_async_ai_overview: true } : {}), ...(o.clicks ? { people_also_ask_click_depth: o.clicks } : {}),
  }], o.anew || old ? { ...opts, maxAgeDays: 0 } : opts));
  // The client may give an answer it has held for weeks: that is when Google was read, not today.
  const page = readSerp(r), at = r.fetchedAt ?? new Date().toISOString();
  ctx.store.saveSerp(k, page, at);
  return { page, at };
}
export const holds = (ctx: Pick<RunCtx, 'store' | 'maxSerpAgeDays'>, a: Market, keyword: string, depth: number): boolean => !!ctx.store.serp(serpKey(a, keyword, depth, true), ctx.maxSerpAgeDays);

// ── Reading replies ──
export const num = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
export const round = (v: number | null, d = 0): number | null => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
export const INTENT: Record<string, string> = { informational: 'To learn', commercial: 'To compare', transactional: 'To buy', navigational: 'To find a site' };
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
export const KW: Column[] = [
  { key: 'keyword', label: 'Keyword', kind: 'keyword' }, { key: 'volume', label: 'Searches a month', kind: 'num' }, { key: 'difficulty', label: 'Difficulty (0-100)', kind: 'num' },
  { key: 'intent', label: 'Reason for searching', kind: 'text' }, { key: 'cpc', label: 'Cost per click', kind: 'money' }, { key: 'yearly', label: 'Change in a year', kind: 'change' },
];
export const kwCells = (k: KeywordData): Cell[] => [k.keyword, k.volume, k.difficulty, k.intent, k.cpc, k.yearly];

/** The site's own Search Console position, when a site is chosen and holds that data. */
export function own(a: Ask, ctx: RunCtx, keywords: string[]): { columns: Column[]; cells: (k: string) => Cell[]; note: string | null; get: (k: string) => OwnRank | null; held: boolean } {
  const m = withSite(ctx.dataDir, a.siteUrl, adb => ownPages(adb, keywords));
  if (!m) return { columns: [], cells: () => [], note: null, get: () => null, held: false };
  const get = (k: string): OwnRank | null => m.get(k)?.[0] ?? null;
  return {
    get, held: true, columns: [{ key: 'ownPosition', label: 'Your position', kind: 'position' }, { key: 'ownPage', label: 'Your page', kind: 'url' }],
    cells: k => { const r = get(k); return [r?.position ?? null, r?.page ?? null]; },
    note: `Your position is the average in Search Console over ${OWN_DAYS} days, all countries. A dash there means Google did not show your site for it.`,
  };
}
export const kwArg = (a: Ask, id = 'keyword'): string => { const k = cleanKeyword(a[id]); if (!k) throw new Error('Type a keyword first.'); return k; };
export function domainArg(v: unknown): string {
  const d = normaliseDomain(String(v ?? ''));
  if (!d) throw new Error('Type a domain first.');
  if (!isValidDomain(d)) throw new Error(`"${String(v)}" is not a domain, such as example.com.`);
  return d;
}
export const rivalsArg = (a: Ask): string[] => {
  const you = domainArg(a.domain);
  const r = [...new Set((a.rivals as string[] | null ?? []).filter(x => x.trim()).map(domainArg))].filter(d => d !== you);
  if (!r.length) throw new Error('Add at least one competitor.');
  if (r.length > 4) throw new Error('Up to 4 competitors at a time.');
  return r;
};
export const rows = (...n: number[]): { value: string; label: string }[] => n.map(v => ({ value: String(v), label: v.toLocaleString('en-GB') }));
export const short = (n: number | null): string => (n == null ? 'unknown' : n.toLocaleString('en-GB'));
/** One decimal, but a share too small for that keeps its size: it is not nothing. */
export const share = (n: number | null, of: number | null | undefined): number | null => { if (n == null || !of) return null; const p = (n / of) * 100; return round(p, p > 0 && p < 0.1 ? 4 : 1); };
/** Whole visits; under one keeps its size for the same reason. */
export const visits = (v: number | null): number | null => round(v, v != null && v > 0 && v < 1 ? 2 : 0);
export const cutNote = (shown: number, total: number | null, what: string): string | null => (total != null && total > shown ? `Showing ${short(shown)} of the ${short(total)} in DataForSEO: ${what}.` : null);
export const notes = (...n: (string | null | undefined | false)[]): string[] => n.filter((x): x is string => !!x);

export const KEYWORD: Field = { id: 'keyword', kind: 'text', what: 'keyword', label: 'Keyword', example: 'running shoes' };
export const DOMAIN: Field = { id: 'domain', kind: 'text', what: 'domain', label: 'Domain', example: 'example.com' };

export const ownHost = (a: Ask, host: string | null): boolean => { const d = a.siteUrl ? normaliseDomain(a.siteUrl.replace(/^sc-domain:/, '')) : ''; return !!d && hostMatchesDomain(host, d); };
/** A dash only where it can't be told: no site chosen, or a result that does not name its site. */
export const yours = (a: Ask, host: string | null): string | null => (!a.siteUrl || !host ? null : ownHost(a, host) ? 'Yes' : 'No');
