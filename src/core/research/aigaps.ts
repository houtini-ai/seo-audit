/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { AuditDatabase } from '../AuditDatabase.js';
import { hasGscRows } from '../gscRows.js';
import { gscFreshness } from '../gscFreshness.js';
import { queryRowsFor } from '../gscQueryTotals.js';
import { itemsOf } from '../dfsTypes.js';
import { factKinds, isForum, wrongMoney, type AiAnswer } from '../aiAnswer.js';
import { targetForProperty } from '../portfolioTarget.js';
import { anyOurs, isOurSource } from '../serpFeatures.js';
import { getSiteProfile } from '../siteProfile.js';
import { hostMatchesDomain } from '../serpHost.js';
import { fetchMetrics, fullSerp, getSerp, keywordData, metricsPrice, notes, short, where, type Ask, type RunCtx, type View } from './base.js';
import { ANSWERED, modelReady, OwnPassages, type Coverage } from './coverage.js';
import { cleanKeyword, groupBy, OWN_DAYS, ownPages, withSiteAsync, wordOverlap, words } from './lists.js';
import type { SerpPage } from './serp.js';
import { DASH_NOTE, type Cell } from './types.js';

/**
 * What AI answers leave open, and what they go on to search for. Both keep what they find as evidence
 * for the queue in next.ts, and both ask more than once: one AI answer is one sample.
 */
export interface Gap { kind: 'followup' | 'ai' | 'fact'; query: string; what: string; why: string; page: string | null; volume: number | null; seen: number; of: number; state: Coverage['state'] | null; needs: string | null }

const siteWork = async <T>(ctx: RunCtx, a: Ask, fn: (own: OwnPassages, first: (k: string) => string[], adb: AuditDatabase) => Promise<T>): Promise<T> => {
  const r = await withSiteAsync(ctx.dataDir, a.siteUrl, async adb => fn(new OwnPassages(adb, ctx.score), k => (ownPages(adb, [k])?.get(k) ?? []).map(x => x.page), adb));
  if (r === null) throw new Error('This site has no data here yet. Crawl it first.');
  return r;
};
/** The searches Google showed the site for, as words. */
export function ownSearches(adb: AuditDatabase): { query: string; w: Set<string>; n: number }[] {
  const end = hasGscRows(adb.db) ? gscFreshness(adb.db).effectiveMax : null;
  if (!end) return [];
  return (adb.db.prepare(`SELECT query, SUM(impressions) n FROM ${queryRowsFor(adb.db, end, OWN_DAYS).table} WHERE query IS NOT NULL AND date > date(?, '-${OWN_DAYS} days') AND date <= ? GROUP BY query ORDER BY 2 DESC LIMIT 20000`).all(end, end) as { query: string; n: number }[]).map(r => ({ ...r, w: words(r.query) }));
}
const NO_CRAWL = 'The site has no crawled text, so whether your pages answer these is unknown. Crawl it, then run this again.';
const keywordsArg = (a: Ask, max: number): string[] => {
  const l = [...new Set((a.keywords as string[]).map(cleanKeyword).filter(Boolean))];
  if (!l.length) throw new Error('Add at least one search.');
  if (l.length > max) throw new Error(`Up to ${max} searches at a time.`);
  return l;
};
const titleOf = (l: string[]): string => (l.length > 1 ? `${l[0]} and ${l.length - 1} more` : l[0]);

// ── What ChatGPT searches for ──

export const CHATGPT_PRICE = 0.004;
const SCRAPER = '/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced';
const MAX_ASKED = 6;
interface Asked { prompt: string; run: number; searches: string[]; hosts: string[] }
/** Words a machine adds to steer its search. They say where to look, not what is being asked. */
const STEER = new Set(['official', 'doc', 'docs', 'documentation', 'recommended', 'recommendation', 'popular', 'latest', 'current', 'github', 'reddit', 'site', '2024', '2025', '2026', '2027']);
export const coreWords = (q: string): Set<string> => { const w = words(q), c = new Set([...w].filter(x => !STEER.has(x))); return c.size ? c : w; };
const clean = (q: string): string => q.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 200);
export interface Followup { query: string; variants: string[]; core: Set<string>; prompts: string[]; runs: number; of: number; /** Seen in two prompts, or in two runs of one: anything less can be chance. */ steady: boolean; /** Only asks the question again. */ same: boolean }
/**
 * ChatGPT words the same search differently every time, so searches are matched on the words that carry
 * the question. Real replies of 22 Dec 2026: six answers, ten searches, no two alike letter for letter.
 */
export function recurring(asked: Asked[]): Followup[] {
  const all = asked.flatMap(x => [...new Set(x.searches.map(clean))].filter(Boolean).map(q => ({ q, core: coreWords(q), prompt: x.prompt, run: x.run })));
  const runsOf = (p: string): number => asked.filter(x => x.prompt === p).length;
  return groupBy(all.sort((a, b) => a.q.length - b.q.length), (a, b) => { const o = wordOverlap(a.core, b.core); return o >= 0.5 ? o : 0; }).map(g => {
    const prompts = [...new Set(g.map(x => x.prompt))], runs = new Set(g.map(x => `${x.run}|${x.prompt}`)).size;
    return { query: g[0].q, variants: [...new Set(g.map(x => x.q))], core: g[0].core, prompts, runs, of: prompts.reduce((s, p) => s + runsOf(p), 0), steady: runs > 1, same: prompts.some(p => wordOverlap(coreWords(p), g[0].core) >= 0.75) };
  }).sort((a, b) => Number(a.same) - Number(b.same) || Number(b.steady) - Number(a.steady) || b.runs - a.runs);
}
/**
 * The search people make that is nearest to a machine's: every word of it is in the machine's, and it
 * holds three of the words that carry the question, or half of them ("lm studio" alone is not "lm studio api").
 */
export function nearestSearch(core: Set<string>, searches: { query: string; w: Set<string>; n: number }[]): string | null {
  let best: (typeof searches)[number] | null = null, held = 0;
  for (const s of searches) {
    if (s.w.size < 2 || (s.w.size < 3 && s.w.size * 2 < core.size) || ![...s.w].every(x => core.has(x))) continue;
    if (s.w.size > held || (s.w.size === held && s.n > best!.n)) { best = s; held = s.w.size; }
  }
  return best?.query ?? null;
}
export const followups: View = {
  id: 'followups', group: 'AI answers', label: 'AI follow-up searches', question: 'What does ChatGPT look up to answer your customers?', needsSite: true,
  fields: [
    { id: 'keywords', kind: 'lines', what: 'keyword', label: `Questions or searches, up to ${MAX_ASKED}`, example: 'best running shoes for flat feet' },
    { id: 'runs', kind: 'choice', label: 'Ask each one', options: [{ value: '3', label: 'Three times' }, { value: '1', label: 'Once' }], help: 'Answers change from one time to the next. Asking three times shows which searches come back.' },
  ],
  title: a => titleOf(keywordsArg(a, MAX_ASKED)),
  plan: a => { const n = keywordsArg(a, MAX_ASKED).length * Number(a.runs); return [{ label: `${n} ${n === 1 ? 'answer' : 'answers'} from ChatGPT`, usd: n * CHATGPT_PRICE }, { label: 'How often people search for the same things', usd: metricsPrice(100) }]; },
  run: async (a, ctx) => {
    const list = keywordsArg(a, MAX_ASKED), asked: Asked[] = [], failed: string[] = [], runs = Number(a.runs);
    await modelReady(ctx.score);
    for (const [i, prompt] of list.entries()) for (let run = 1; run <= runs; run++) {
      // One failed answer lowers the count; the answers already paid for still stand.
      let r: Awaited<ReturnType<typeof ctx.paid>>;
      try { r = await ctx.paid(`Asking ChatGPT ${i * runs + run} of ${list.length * runs}`, (dfs, o) => dfs.call(SCRAPER, [{ keyword: prompt, ...where(a), force_web_search: true }], { ...o, ...(runs > 1 ? { maxAgeDays: 0 } : {}) })); } catch (e) { failed.push(prompt); if (!asked.length && failed.length >= 3) throw e; continue; }
      const x: any = r.tasks?.[0]?.result?.[0];
      if (!x) { failed.push(prompt); continue; }
      const searches = [...(x.fan_out_queries ?? []), ...(x.items ?? []).flatMap((it: any) => it?.fan_out_queries ?? [])].map((q: any) => String(typeof q === 'string' ? q : q?.query ?? q?.title ?? '')).filter(Boolean);
      asked.push({ prompt, run, searches, hosts: [...new Set((x.sources ?? []).map((s: any) => String(s?.domain ?? '').replace(/^www\./, '')).filter(Boolean))] as string[] });
    }
    const found = recurring(asked), d = targetForProperty(a.siteUrl!);
    return siteWork(ctx, a, async (own, first, adb) => {
      const mine = ownSearches(adb), near = found.map(f => nearestSearch(f.core, mine));
      const ask = [...new Set(found.flatMap((f, i) => [near[i] ?? f.query]))].map(cleanKeyword).filter(q => q.split(' ').length <= 10).slice(0, 100);
      const vol = new Map(ask.length ? itemsOf(await fetchMetrics(ctx, a, ask, 'Checking how often people search for them')).map((i: any) => { const k = keywordData(i); return [k.keyword, k.volume] as const; }) : []);
      const rowsOf: { f: Followup; near: string | null; v: number | null; c: Coverage | null }[] = [];
      for (const [i, f] of found.entries()) {
        const q = near[i] ?? cleanKeyword(f.query), v = vol.get(q) ?? null;
        rowsOf.push({ f, near: near[i] ?? (v ? q : null), v, c: own.size ? await own.best(f.query, [...first(q), ...f.prompts.flatMap(first)]) : null });
      }
      const real = rowsOf.filter(r => r.f.steady && !r.f.same && r.near), rest = rowsOf.filter(r => !real.includes(r));
      const gaps: Gap[] = real.filter(r => r.c && r.c.state !== 'yes').map(r => ({ kind: 'followup', query: r.near!, what: r.c!.page ? `Add a section that answers "${r.near}"` : `Answer "${r.near}" on your site`, why: `ChatGPT looks this up when asked "${r.f.prompts[0]}"${r.f.prompts.length > 1 ? ` and ${r.f.prompts.length - 1} more` : ''}, and ${r.c!.state === 'no' ? 'no passage of yours answers it' : 'your nearest passage only touches on it'}.`, page: r.c!.page, volume: r.v, seen: r.f.runs, of: r.f.of, state: r.c!.state, needs: null }));
      ctx.store.saveGaps(a.siteUrl!, 'followups', list.join('|'), gaps);
      const cells = (r: (typeof rowsOf)[number]): Cell[] => [r.f.query, r.near, r.v, `${r.f.runs} of ${r.f.of}`, r.f.prompts.join(', '), r.c ? ANSWERED[r.c.state] : null, r.c?.page ?? null, r.c?.heading ?? null];
      const columns = [{ key: 'search', label: 'What ChatGPT searched for', kind: 'text' as const }, { key: 'keyword', label: 'Nearest search people make', kind: 'keyword' as const }, { key: 'volume', label: 'Its searches a month', kind: 'num' as const }, { key: 'seen', label: 'Seen in answers', kind: 'text' as const }, { key: 'prompt', label: 'When asked', kind: 'text' as const }, { key: 'state', label: 'Does your site answer it?', kind: 'text' as const }, { key: 'page', label: 'Your nearest page', kind: 'url' as const }, { key: 'heading', label: 'Nearest passage is under', kind: 'text' as const }];
      const cited = asked.filter(x => x.hosts.some(h => hostMatchesDomain(h, d))).length, hosts = new Map<string, number>();
      for (const x of asked) for (const h of x.hosts) hosts.set(h, (hosts.get(h) ?? 0) + 1);
      return {
        verdict: !asked.length ? null : !found.length ? 'ChatGPT answered without any follow-up searches it told us about.' : gaps.length ? `${short(gaps.length)} ${gaps.length === 1 ? 'follow-up search is' : 'follow-up searches are'} worth answering on your site.` : real.some(r => !r.c) ? 'Follow-up searches came back that people make too, but what your site says about them is not known yet.' : real.length ? `Your site already answers ${real.length === 1 ? 'the one follow-up search' : `all ${real.length} follow-up searches`} that came back and that people make too.` : 'No follow-up search came back that people also make. Ask about more subjects to learn more.',
        facts: [{ label: 'Answers read', value: asked.length, kind: 'num' }, { label: 'Different follow-up searches', value: found.length, kind: 'num' }, { label: 'Worth acting on', value: own.size ? gaps.length : null, kind: 'num' }, { label: 'Answers that used your site', value: asked.length ? `${cited} of ${asked.length}` : null, kind: 'text' }],
        charts: [],
        tables: [
          { id: 'main', label: 'Came back, and people search for it', columns, rows: real.map(cells), keywords: true, facet: 'state', about: 'Seen in at least two answers, and like a search people make. Where your site does not answer one, add a section to the page shown. Google advises against making a page for every variation.', empty: 'None of the follow-up searches passed both tests.' },
          { id: 'rest', label: 'The others', columns, rows: rest.map(cells), keywords: true, about: 'Seen once, only the same question again, or like nothing in your Search Console and with no volume on record. That is not proof that nobody asks.' },
          { id: 'sites', label: 'Sites ChatGPT used', domains: true, columns: [{ key: 'domain', label: 'Site', kind: 'domain' }, { key: 'n', label: 'Answers that used it', kind: 'num' }], rows: [...hosts].sort((x, y) => y[1] - x[1]).map(([h, n]) => [h, n]) },
        ],
        notes: notes("These are ChatGPT's searches. Google does not publish its own.", 'ChatGPT words a search differently every time, so searches with mostly the same words count as one. The nearest search people make comes from your Search Console.', !own.size && NO_CRAWL, failed.length > 0 && `${failed.length} of the answers did not come back, so the counts are out of ${asked.length}.`, 'Whether your site answers something is judged by a small model on this computer. It judges the subject, not whether the answer is right.', DASH_NOTE),
      };
    });
  },
};

// ── What Google's AI Overview leaves open ──

const MAX_AI = 5;
/** Older than this, a source is worth questioning on a subject whose facts change. */
const OLD_YEARS = 2;
const OPEN = 0; // the reranker's own line between "about this" and "not about this"
export interface Found { type: 'question' | 'source' | 'old' | 'market' | 'missing'; key: string; text: string; detail: string }
const TYPE: Record<Found['type'], string> = { question: 'A question it does not answer', source: 'A figure with no good source', old: 'An old source', market: 'Written for another country', missing: 'You rank, but are not a source' };
/** What one reading leaves open. `answers` scores a question against the answer's own statements. */
export async function openIn(page: SerpPage, answer: AiAnswer, o: { locationCode: number; domain: string; brands: string[]; keyword: string; answers: (q: string, said: string[]) => Promise<number[]> }): Promise<Found[]> {
  const out: Found[] = [], said = answer.statements.map(s => `${s.heading ? `${s.heading}. ` : ''}${s.text}`);
  for (const q of page.questions) {
    if (said.length && Math.max(...await o.answers(q.question, said)) < OPEN) out.push({ type: 'question', key: q.question, text: q.question, detail: 'Google lists the question on the same page, and nothing in the answer is about it.' });
  }
  const changing = answer.statements.filter(s => factKinds(s.text).length);
  for (const s of changing) {
    const who = s.cites.map(i => answer.sources[i]);
    if (!who.length) out.push({ type: 'source', key: s.text, text: s.text, detail: 'It names no source.' });
    else if (who.every(w => isForum(w.host))) out.push({ type: 'source', key: s.text, text: s.text, detail: `Its only source is ${[...new Set(who.map(w => w.host))].join(' and ')}.` });
  }
  const now = new Date().getUTCFullYear();
  if (changing.length) for (const [i, w] of answer.sources.entries()) if (w.year != null && now - w.year >= OLD_YEARS && changing.some(s => s.cites.includes(i))) out.push({ type: 'old', key: w.title || (w.host ?? ''), text: w.title || w.host || w.name || 'A source', detail: `The latest year it shows is ${w.year}, and the answer takes a figure from it.` });
  const m = wrongMoney(answer, o.locationCode);
  if (m) out.push({ type: 'market', key: 'money', text: m.example, detail: `It gives prices, and none in ${m.want}.` });
  const mine = page.organic.find(r => r.position <= 10 && hostMatchesDomain(r.host, o.domain));
  // A source without a name could be ours, so it settles nothing.
  // On a page Google altered for a machine, being absent proves nothing.
  if (mine && !page.ai.repaired && answer.sources.length && anyOurs(answer.sources.map(s => isOurSource(s, o.domain, o.brands))) === false) out.push({ type: 'missing', key: 'missing', text: o.keyword, detail: `You rank ${mine.position} and are not among the ${answer.sources.length} sources it gave.` });
  return out;
}
/** The same gap in several readings. Google rewords its answer each time, so statements match on their words. */
export function steadyGaps(reads: Found[][]): (Found & { seen: number })[] {
  const out: (Found & { seen: number; last: number })[] = [];
  reads.forEach((l, n) => { for (const f of l) {
    const same = out.find(x => x.type === f.type && (x.key === f.key || (f.type === 'source' && wordOverlap(words(x.key), words(f.key)) >= 0.5)));
    if (!same) out.push({ ...f, seen: 1, last: n }); else if (same.last !== n) { same.seen++; same.last = n; }
  } });
  return out.map(({ last: _, ...f }) => f).sort((a, b) => b.seen - a.seen);
}
const NEEDS: Record<Found['type'], string> = { question: 'An answer from your own experience, or from an official source', source: 'An official source, or your own test', old: 'A newer source', market: 'Prices and rules for this country', missing: 'A clearer passage on the page that ranks' };
export const aigaps: View = {
  id: 'aigaps', group: 'AI answers', label: 'Gaps in AI Overviews', question: "Where is Google's AI answer weak?", needsSite: true,
  fields: [
    { id: 'keywords', kind: 'lines', what: 'keyword', label: `Searches, up to ${MAX_AI}`, example: 'best running shoes for flat feet' },
    { id: 'reads', kind: 'choice', label: 'Read each answer', options: [{ value: '3', label: 'Three times' }, { value: '1', label: 'Once' }], help: 'Google rewrites its answer each time. A gap counts as steady when it is there in at least two of three.' },
  ],
  title: a => titleOf(keywordsArg(a, MAX_AI)),
  plan: a => { const n = keywordsArg(a, MAX_AI).length * Number(a.reads); return [{ label: `Google's first page, read ${n} ${n === 1 ? 'time' : 'times'}`, usd: n * fullSerp(10) }, { label: 'How often people search for them', usd: metricsPrice(MAX_AI) }]; },
  run: async (a, ctx) => {
    const list = keywordsArg(a, MAX_AI), reads = Number(a.reads), d = targetForProperty(a.siteUrl!);
    await modelReady(ctx.score);
    const pages: { k: string; read: SerpPage[] }[] = []; let lost = 0;
    for (const [i, k] of list.entries()) { const read: SerpPage[] = []; for (let n = 0; n < reads; n++) try { read.push((await getSerp(ctx, a, k, { complete: true, words: true, anew: reads > 1, step: `Reading Google's answer ${i * reads + n + 1} of ${list.length * reads}` })).page); } catch (e) { lost++; if (!pages.length && !read.length && lost >= 3) throw e; } pages.push({ k, read }); }
    const vol = new Map(itemsOf(await fetchMetrics(ctx, a, list, 'Checking how often people search for them')).map((i: any) => { const k = keywordData(i); return [k.keyword, k.volume] as const; }));
    return siteWork(ctx, a, async (own, first, adb) => {
      const brands = getSiteProfile(adb, a.siteUrl!).brandNames ?? [];
      const main: Cell[][] = [], sources: Cell[][] = [], keep: Gap[] = [], unread: string[] = [], none: string[] = [], failed: string[] = [];
      for (const { k, read } of pages) {
        const had = read.filter(p => p.ai.answer?.statements.length);
        if (!had.length) { (!read.length ? failed : read.some(p => p.ai.present) ? unread : none).push(k); continue; }
        const found = steadyGaps(await Promise.all(had.map(p => openIn(p, p.ai.answer!, { locationCode: a.locationCode, domain: d, brands, keyword: k, answers: ctx.score }))));
        for (const g of found) {
          const c = !own.size || g.type === 'market' ? null : await own.best(g.type === 'old' ? k : g.text, first(k)), can = c?.state === 'yes', steady = g.seen > 1;
          const page = c?.page ?? first(k)[0] ?? null;
          main.push([k, TYPE[g.type], g.text, g.detail, `${g.seen} of ${had.length}`, steady ? 'Yes' : reads > 1 ? 'No' : null, page, can ? 'Your page already covers it' : NEEDS[g.type]]);
          if (steady) keep.push({ kind: 'ai', query: k, what: can && g.type !== 'missing' ? `Make your answer on "${g.type === 'question' ? g.text : k}" easy to quote` : g.type === 'question' ? `Answer "${g.text}" on your page` : g.type === 'missing' ? `Make the answer to "${k}" clearer on your page` : `Give a better-sourced answer on "${k}"`, why: `${g.detail} ${g.type === 'source' || g.type === 'market' ? `"${g.text.slice(0, 160)}"` : g.type === 'old' ? `(${g.text})` : ''}`.trim() + `${can ? ` You already cover it${c?.heading ? ` under "${c.heading}"` : ''}: say it plainly in the first sentence, with your source.` : ''}`, page, volume: vol.get(k) ?? null, seen: g.seen, of: had.length, state: c?.state ?? null, needs: can ? null : NEEDS[g.type] });
        }
        const ownOf = (s: AiAnswer['sources'][number]): boolean | null => { const y = isOurSource(s, d, brands); return y === false && had.some(p => p.ai.repaired) ? null : y; };
        const seen = new Map<string, { n: number; s: AiAnswer['sources'][number] }>();
        for (const p of had) for (const s of new Map(p.ai.answer!.sources.map(x => [`${x.host}|${x.title}`, x])).values()) { const key = `${s.host}|${s.title}`, e = seen.get(key); if (e) e.n++; else seen.set(key, { n: 1, s }); }
        for (const { n, s } of [...seen.values()].sort((x, y) => y.n - x.n)) sources.push([k, s.name ?? s.host, s.host, s.title, s.url, s.year, `${n} of ${had.length}`, { true: 'Yes', false: 'No', null: null }[String(ownOf(s)) as 'true' | 'false' | 'null']]);
        // One reading can't show a gap to be steady, so it must not wipe those that three readings found.
        if (had.length > 1) ctx.store.saveGaps(a.siteUrl!, 'aigaps', k, keep.filter(x => x.query === k));
      }
      const steady = main.filter(r => r[5] === 'Yes').length, same = reads > 1 && pages.every(p => new Set(p.read.map(x => JSON.stringify(x.ai.answer?.statements))).size < 2), altered = pages.some(p => p.read.some(x => x.ai.repaired));
      return {
        verdict: !main.length ? (none.length === list.length ? 'Google shows no AI Overview for these searches.' : failed.length === list.length ? 'None of the searches could be read. Try again later.' : null) : steady ? `${short(steady)} ${steady === 1 ? 'gap was' : 'gaps were'} there more than once. Start with those your page already covers.` : 'Nothing came back twice, so treat these as leads, not facts.',
        facts: [{ label: 'Searches with an AI Overview', value: list.length === failed.length ? null : `${list.length - none.length - failed.length} of ${list.length - failed.length}`, kind: 'text' }, { label: 'Gaps found', value: main.length, kind: 'num' }, { label: 'Seen more than once', value: reads > 1 ? steady : null, kind: 'num' }, { label: 'Already covered by you', value: own.size ? main.filter(r => r[7] === 'Your page already covers it').length : null, kind: 'num' }],
        charts: [],
        tables: [
          { id: 'gaps', label: 'What it leaves open', read: true, facet: 'type', columns: [{ key: 'keyword', label: 'Search', kind: 'keyword' }, { key: 'type', label: 'Gap', kind: 'text' }, { key: 'text', label: 'What Google says, or misses', kind: 'text' }, { key: 'detail', label: 'Why it is weak', kind: 'text' }, { key: 'seen', label: 'Seen in answers', kind: 'text' }, { key: 'steady', label: 'More than once', kind: 'text' }, { key: 'page', label: 'Your nearest page', kind: 'url' }, { key: 'needs', label: 'What it takes to fill it', kind: 'text' }], rows: main, empty: unread.length ? 'Google showed an AI Overview but did not return its text, so its gaps are unknown.' : failed.length ? 'Some searches could not be read, so their gaps are unknown.' : 'Nothing found that these checks look for.' },
          { id: 'sources', label: 'Its sources', facet: 'keyword', columns: [{ key: 'keyword', label: 'Search', kind: 'text' }, { key: 'name', label: 'Source', kind: 'text' }, { key: 'site', label: 'Site', kind: 'domain' }, { key: 'title', label: 'Title', kind: 'text' }, { key: 'page', label: 'Page', kind: 'url' }, { key: 'year', label: 'Latest year it shows', kind: 'text' }, { key: 'seen', label: 'Seen in answers', kind: 'text' }, { key: 'yours', label: 'Yours', kind: 'text' }], rows: sources },
        ],
        notes: notes(!own.size && NO_CRAWL, same && 'Google gave the same answer word for word each time, minutes apart, so this counts as one reading. Run it again another day before calling a gap steady.', none.length > 0 && none.length < list.length && `No AI Overview for: ${none.join(', ')}.`, unread.length > 0 && `Google did not return the answer's text for: ${unread.join(', ')}. That is unknown, not empty.`, failed.length > 0 && `Could not be read, and not counted: ${failed.join(', ')}.`, lost > 0 && `${lost} of the readings failed, so some counts are out of fewer than ${reads}.`, altered && 'Google altered at least one of these pages because a machine read it. People may see other sources, so not being among them is a lead, not proof.', 'This finds weak support, not mistakes: a figure with no source can still be right. Check it before you write.', 'Whether something is answered is judged by a small model on this computer.', DASH_NOTE),
      };
    });
  },
};
