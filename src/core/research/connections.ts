/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { lastOnes, passOver } from './jobs.js';
import { randomBytes } from 'node:crypto';
import { fetch as ufetch } from 'undici';
import { diffLatest } from '../../audit/drift.js';
import type { AuditDatabase } from '../AuditDatabase.js';
import { GoogleError, type Google } from '../googleApi.js';
import { pageRowsFor } from '../gscPageTotals.js';
import { queryRowsFor } from '../gscQueryTotals.js';
import type { ProbeResult } from '../probeUrls.js';
import { optionalSecret } from '../secrets.js';
import { fetchOwn } from '../ownFetch.js';
import { reread } from './reread.js';
import { figure, readTable, uploadPath } from '../uploads.js';
import { hostOf } from '../serpRecon.js';
import { hostFormForProperty, urlKey } from '../url-key.js';
import { notes, type Ask, type View } from './base.js';
import { withSite } from './lists.js';
import type { ResearchStore } from './store.js';
import { DASH_NOTE, type Cell, type Column, type Payload } from './types.js';

/** Figures from other services the user already has: Google Analytics, PageSpeed Insights, Bing. All free. */
const siteName = (a: Ask): string => String(a.siteUrl).replace(/^sc-domain:|^https?:\/\/|\/$/g, '');
const count = (x: number): string => Math.round(x).toLocaleString('en-GB'), many = (x: number, one: string, more = `${one}s`): string => `${count(x)} ${x === 1 ? one : more}`;
const pct = (a: number, b: number): number | null => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
/** Search Console clicks and impressions per page, for the last `days`. */
function googlePages(adb: AuditDatabase, days: number): { end: string | null; pages: Map<string, { clicks: number; impressions: number }> } {
  const end = (adb.db.prepare('SELECT MAX(date) FROM (SELECT MAX(date) date FROM gsc_page_totals UNION ALL SELECT MAX(date) FROM search_analytics)').pluck().get() as string | null) ?? null;
  if (!end) return { end, pages: new Map() };
  const rows = adb.db.prepare(`SELECT page_key k, SUM(clicks) clicks, SUM(impressions) impressions FROM ${pageRowsFor(adb.db, end, days).table} WHERE date > date(@end, '-${days} days') AND date <= date(@end) AND page_key IS NOT NULL GROUP BY 1`).all({ end }) as { k: string; clicks: number; impressions: number }[];
  return { end, pages: new Map(rows.map(r => [r.k, r])) };
}

// ── Google Analytics ─────────────────────────────────────────────────────────────────────────
const GA_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly', GA_ROWS = 10000;
/** The assistants whose visits Analytics can name. A visit from an app often arrives with no source, so this is a floor. */
const ASSISTANTS: [RegExp, string][] = [[/(^|\.)(chatgpt|openai)(\.|$)/i, 'ChatGPT'], [/(^|\.)perplexity(\.|$)/i, 'Perplexity'], [/(^|\.)copilot(\.|$)/i, 'Copilot'], [/(^|\.)(gemini|bard)(\.|$)/i, 'Gemini'], [/(^|\.)(claude|anthropic)(\.|$)/i, 'Claude'], [/(^|\.)deepseek(\.|$)/i, 'DeepSeek'], [/(^|\.)(grok(\.|$)|x\.ai$)/i, 'Grok'], [/(^|\.)mistral(\.|$)/i, 'Mistral'], [/(^|\.)meta\.ai$/i, 'Meta AI']];
const METRICS = ['sessions', 'engagedSessions', 'keyEvents', 'totalRevenue'];
interface GaRow { d: string[]; m: number[] }
export interface GaReport { rows: GaRow[]; total: number; currency: string | null; sampled: boolean; hidden: boolean; other: boolean }
export async function gaReport(g: Google, property: string, dimensions: string[], range: { from: string; to: string }, filter?: unknown): Promise<GaReport> {
  const r = await g.call(`https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`, { scope: GA_SCOPE, method: 'POST', body: {
    dateRanges: [{ startDate: range.from, endDate: range.to }], dimensions: dimensions.map(name => ({ name })), metrics: METRICS.map(name => ({ name })), limit: String(GA_ROWS), orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], ...(filter ? { dimensionFilter: filter } : {}),
  } });
  const m = r?.metadata ?? {};
  return { rows: (r?.rows ?? []).map((x: any) => ({ d: (x.dimensionValues ?? []).map((v: any) => String(v.value ?? '')), m: (x.metricValues ?? []).map((v: any) => Number(v.value) || 0) })), total: Number(r?.rowCount) || 0, currency: m.currencyCode ?? null, sampled: !!m.samplingMetadatas?.length, hidden: !!m.subjectToThresholding, other: !!m.dataLossFromOtherRow };
}
export function gaTrouble(e: unknown, email: string, property: string): Error {
  const g = e instanceof GoogleError ? e : null, said = e instanceof Error ? e.message : String(e);
  if (g?.reason === 'SERVICE_DISABLED' || /has not been used|is disabled/i.test(said)) return new Error('Turn on "Google Analytics Data API" in the Google Cloud project of your service account, wait a few minutes, then try again. It is free.');
  if (g?.status === 403) return new Error(`Google Analytics does not let this account read property ${property}. In Analytics: Admin, Property access management, add ${email} as a Viewer.`);
  if (g?.status === 429) return new Error('Google Analytics says that is enough for now. Try again in an hour.');
  if (g?.status === 400 || g?.status === 404) return new Error(`Google Analytics did not accept that request: ${said}. Check the property number: it is digits only, not the one that starts with G-.`);
  return new Error(`Google Analytics said: ${said}`);
}
const back = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
export const visits: View = {
  id: 'visits', group: 'Connections', label: 'After the click', question: 'What do visitors from Google and AI assistants do on my site?', free: true, needsSite: true,
  fields: [{ id: 'property', kind: 'text', label: 'Google Analytics property number', example: '123456789', what: 'topic', help: 'In Google Analytics: Admin, Property details, top right. Digits only.' }],
  title: siteName, plan: () => [],
  run: async (a, ctx) => {
    const property = String(a.property ?? '').trim().replace(/^properties\//, '');
    if (!/^\d{5,15}$/.test(property)) throw new Error('Type the property number: digits only, not the one that starts with G-.');
    const g = ctx.google; if (!g) throw new Error('No Google service account is connected. It is the same one Search Console uses.');
    const hostForm = hostFormForProperty(a.siteUrl!) ?? 'asis', held = withSite(ctx.dataDir, a.siteUrl, adb => googlePages(adb, 28)), today = new Date().toISOString().slice(0, 10), to = held?.end ?? back(today, 1), from = back(to, 27);
    const ask = async (step: string, dims: string[], filter?: unknown): Promise<GaReport> => { ctx.say(step); try { return await gaReport(g, property, dims, { from, to }, filter); } catch (e) { throw gaTrouble(e, g.email, property); } };
    const is = (fieldName: string, value: string): unknown => ({ filter: { fieldName, stringFilter: { value } } });
    const google = await ask('Reading visits from Google', ['hostName', 'landingPage'], { andGroup: { expressions: [is('sessionSource', 'google'), is('sessionMedium', 'organic')] } });
    const sources = await ask('Reading visits from AI assistants', ['sessionSource', 'hostName', 'landingPage'], { filter: { fieldName: 'sessionSource', stringFilter: { matchType: 'PARTIAL_REGEXP', value: 'chatgpt|openai|perplexity|copilot|gemini|bard|claude|anthropic|deepseek|grok|x\\.ai|mistral|meta\\.ai' } } });
    const channels = await ask('Reading every channel', ['sessionDefaultChannelGroup']);
    const domain = hostOf(a.siteUrl!.replace(/^sc-domain:/, 'https://'))!, own = (h: string): boolean => h === domain || h === `www.${domain}` || (a.siteUrl!.startsWith('sc-domain:') && h.endsWith(`.${domain}`));
    const page = (h: string, p: string): string | null => (!own(h) || !p.startsWith('/') ? null : urlKey(`https://${h}${p}`, { hostForm }));
    type Sum = { visits: number; engaged: number; events: number; money: number }; const none = (): Sum => ({ visits: 0, engaged: 0, events: 0, money: 0 });
    const add = <K>(m: Map<K, Sum>, k: K, r: GaRow): void => { const x = m.get(k) ?? none(); x.visits += r.m[0]; x.engaged += r.m[1]; x.events += r.m[2]; x.money += r.m[3]; m.set(k, x); };
    const byPage = new Map<string, Sum>(), bots = new Map<string, Sum>(), botPages = new Map<string, Sum>(); let elsewhere = 0, noPage = 0;
    for (const r of google.rows) { const k = page(r.d[0], r.d[1]); if (k) add(byPage, k, r); else if (own(r.d[0])) noPage += r.m[0]; else elsewhere += r.m[0]; }
    for (const r of sources.rows) { const who = ASSISTANTS.find(([re]) => re.test(r.d[0]))?.[1]; if (!who || !own(r.d[1])) continue; add(bots, who, r); const k = page(r.d[1], r.d[2]); if (k) add(botPages, `${who}\n${k}`, r); }
    if (!google.rows.length && !channels.rows.length) throw new Error(`Google Analytics has no visits for property ${property} between ${from} and ${to}.`);
    const all = [...byPage.values()].reduce((s, x) => ({ visits: s.visits + x.visits, engaged: s.engaged + x.engaged, events: s.events + x.events, money: s.money + x.money }), none());
    if (google.rows.length && !byPage.size && elsewhere) throw new Error(`That property measures another site: none of its visits from Google were to ${domain}.`);
    const currency = channels.currency ?? google.currency, money = channels.rows.some(r => r.m[3] > 0), events = channels.rows.some(r => r.m[2] > 0), clicks = held?.pages ?? new Map<string, { clicks: number }>(), ai = [...bots.values()].reduce((s, x) => s + x.visits, 0);
    const measures = (x: Sum | null): Cell[] => [x?.visits ?? 0, x ? pct(x.engaged, x.visits) : null, ...(events ? [x?.events ?? 0, x && x.visits >= 10 ? pct(x.events, x.visits) : null] : []), ...(money ? [x ? Math.round(x.money * 100) / 100 : 0] : [])];
    const cols: Column[] = [{ key: 'visits', label: 'Visits', kind: 'num' }, { key: 'engaged', label: 'Engaged visits', kind: 'pct' }, ...(events ? [{ key: 'events', label: 'Key events', kind: 'num' }, { key: 'rate', label: 'Key events per 100 visits', kind: 'num' }] as Column[] : []), ...(money ? [{ key: 'money', label: `Revenue${currency ? ` (${currency})` : ''}`, kind: 'num' }] as Column[] : [])];
    const keys = [...new Set([...byPage.keys(), ...[...clicks].filter(([, c]) => c.clicks >= 5).map(([k]) => k)])].sort((x, y) => (clicks.get(y)?.clicks ?? 0) - (clicks.get(x)?.clicks ?? 0) || (byPage.get(y)?.visits ?? 0) - (byPage.get(x)?.visits ?? 0));
    // Fifty visits: with fewer, no key event is what a normal page would show too.
    const idle = events ? keys.filter(k => (byPage.get(k)?.visits ?? 0) >= 50 && !byPage.get(k)!.events) : [], missing = keys.filter(k => (clicks.get(k)?.clicks ?? 0) >= 20 && !byPage.has(k));
    return {
      verdict: idle.length ? `${many(idle.length, 'page')} had 50 or more visits from Google in 28 days and no key event.` : missing.length ? `${many(missing.length, 'page')} got 20 or more clicks in Google that Analytics never saw. Its tag may be missing there.` : events ? `Visits from Google led to ${many(all.events, 'key event')} in 28 days.` : `Google brought ${many(all.visits, 'visit')} in 28 days. No key events are set up, so nothing here can say which were worth having.`,
      facts: [{ label: 'Visits from Google', value: all.visits, kind: 'num', note: `${from} to ${to}` }, { label: 'Clicks in Search Console', value: held?.end ? [...clicks.values()].reduce((s, c) => s + c.clicks, 0) : null, kind: 'num', note: 'the same days' }, { label: 'Key events after Google', value: events ? all.events : null, kind: 'num', note: events ? undefined : 'none are set up' }, { label: 'Visits from AI assistants', value: ai, kind: 'num', note: 'those Analytics can name' }],
      charts: [],
      tables: [
        { id: 'pages', label: 'Pages from Google', columns: [{ key: 'page', label: 'Page', kind: 'url' }, { key: 'clicks', label: 'Google clicks', kind: 'num' }, ...cols], rows: keys.map(k => [k, held?.end ? clicks.get(k)?.clicks ?? 0 : null, ...measures(byPage.get(k) ?? null)]) },
        { id: 'ai', label: 'AI assistants', opens: { table: 'aipages', column: 'who' }, columns: [{ key: 'who', label: 'Assistant', kind: 'text' }, ...cols], rows: [...bots].sort((x, y) => y[1].visits - x[1].visits).map(([w, x]) => [w, ...measures(x)]), empty: 'Analytics named no visit from an AI assistant in these 28 days.' },
        ...(botPages.size ? [{ id: 'aipages', label: 'Pages from AI assistants', facet: 'who', columns: [{ key: 'page', label: 'Page', kind: 'url' }, { key: 'who', label: 'Assistant', kind: 'text' }, ...cols] as Column[], rows: [...botPages].sort((x, y) => y[1].visits - x[1].visits).map(([k, x]) => { const [w, p] = k.split('\n'); return [p, w, ...measures(x)]; }) }] : []),
        { id: 'channels', label: 'Every channel', about: 'The whole property, whatever site a visit was to.', columns: [{ key: 'channel', label: 'Channel', kind: 'text' }, ...cols], rows: channels.rows.map(r => [r.d[0], ...measures({ visits: r.m[0], engaged: r.m[1], events: r.m[2], money: r.m[3] })]) },
      ],
      notes: notes(events && 'Key events per 100 visits is left out for pages with under 10 visits.', 'Visits and clicks never match. Analytics misses people who refuse cookies or block it, and counts someone who comes back within half an hour once.', !events && 'Mark what matters to you, such as a form sent, as a key event in Analytics: Admin, Events.', 'Many visits from AI apps arrive with no source, so those figures are the least it could be.',
        elsewhere > 0 && `${count(elsewhere)} visits were to another site in the same property and are left out.`, noPage > 0 && `${count(noPage)} visits have no landing page recorded and are left out.`, (google.sampled || channels.sampled) && 'Google worked these out from a sample of visits.', (google.hidden || sources.hidden) && 'Google holds back rows with very few people in them.', google.other && 'Google folded some rarely visited pages into one row, "(other)".', google.total > GA_ROWS && `Showing the ${count(GA_ROWS)} pages with the most visits, of ${count(google.total)}.`, DASH_NOTE),
    };
  },
};

// ── PageSpeed Insights ───────────────────────────────────────────────────────────────────────
const PSI = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';
/** One speed test. The key goes in a header, so that no error or log can show it. */
export type SpeedTest = (url: string, phone: boolean) => Promise<any>;
export const speedKey = (): string | undefined => optionalSecret('CRUX_API_KEY');
export const speedTest = (key: string | undefined, fetchImpl: typeof ufetch = ufetch): SpeedTest => async (url, phone) => {
  const u = new URL(PSI); u.searchParams.set('url', url); u.searchParams.set('strategy', phone ? 'MOBILE' : 'DESKTOP'); u.searchParams.set('category', 'PERFORMANCE');
  const r = await fetchImpl(u, { headers: key ? { 'x-goog-api-key': key } : {}, signal: AbortSignal.timeout(120000) }), j = await r.json().catch(() => null) as any;
  if (!r.ok) throw new GoogleError(String(j?.error?.message ?? `It answered ${r.status}.`).slice(0, 300), r.status, j?.error?.details?.find?.((d: any) => d?.reason)?.reason ?? j?.error?.status ?? null);
  return j;
};
interface Fix { id: string; title: string; ms: number }
/** What a Lighthouse answer says, in the fields used here. Lighthouse 13 replaced its old list of opportunities with insights; both are read. */
export function readSpeed(j: any): { score: number | null; lcp: number | null; cls: number | null; tbt: number | null; fcp: number | null; bytes: number | null; fixes: Fix[]; version: string | null; error: string | null } {
  const l = j?.lighthouseResult ?? {}, at = l.audits ?? {}, n = (id: string): number | null => (Number.isFinite(at[id]?.numericValue) ? at[id].numericValue : null);
  const fixes = Object.values(at).flatMap((x: any): Fix[] => {
    if (x?.score == null || x.score >= 0.9) return [];
    const s = x.metricSavings ?? {}, ms = Math.max(0, ...['LCP', 'FCP', 'INP', 'TBT'].map(k => Number(s[k]) || 0), Number(x.details?.overallSavingsMs) || 0);
    return ms > 0 ? [{ id: String(x.id), title: String(x.title), ms: Math.round(ms) }] : [];
  }).sort((x, y) => y.ms - x.ms);
  const score = l.categories?.performance?.score;
  return { score: typeof score === 'number' ? Math.round(score * 100) : null, lcp: n('largest-contentful-paint'), cls: n('cumulative-layout-shift'), tbt: n('total-blocking-time'), fcp: n('first-contentful-paint'), bytes: n('total-byte-weight'), fixes, version: l.lighthouseVersion ?? null, error: l.runtimeError?.code && l.runtimeError.code !== 'NO_ERROR' ? String(l.runtimeError.message ?? l.runtimeError.code) : null };
}
export const speed: View = {
  id: 'speed', group: 'Connections', label: 'Speed test', question: 'Which of my busiest pages are slow, and what would help most?', free: true, needsSite: true,
  fields: [
    { id: 'on', kind: 'choice', label: 'Test as', options: [{ value: 'phone', label: 'A phone' }, { value: 'desktop', label: 'A computer' }] },
    { id: 'most', kind: 'choice', label: 'Pages', options: [{ value: '5', label: '5' }, { value: '10', label: '10' }, { value: '25', label: '25' }], help: 'Those with the most clicks. About 20 seconds each.' },
    { id: 'pages', kind: 'lines', label: 'Or these pages (optional)', example: '/pricing', what: 'address', max: 25 },
  ],
  title: a => `${siteName(a)}, ${a.on === 'desktop' ? 'on a computer' : 'on a phone'}`, plan: () => [], seconds: a => (((a.pages as string[] | null)?.length || Number(a.most) || 5)) * 20,
  run: async (a, ctx) => {
    const phone = a.on !== 'desktop', most = Number(a.most) || 5, hostForm = hostFormForProperty(a.siteUrl!) ?? 'asis', home = a.siteUrl!.startsWith('sc-domain:') ? `https://${a.siteUrl!.slice(10)}/` : a.siteUrl!, domain = hostOf(home)!;
    const held = withSite(ctx.dataDir, a.siteUrl, adb => ({ ...googlePages(adb, 28), crawled: adb.db.prepare("SELECT url_key k, url FROM pages WHERE is_internal = 1 AND status_code = 200 AND indexable = 1 AND content_type LIKE '%html%' ORDER BY COALESCE(ipr, 0) DESC").all() as { k: string; url: string }[] }));
    const typed = ((a.pages as string[] | null) ?? []).map(p => { let u: URL; try { u = new URL(p, home); } catch { throw new Error(`This is not an address: ${p}`); } if (hostOf(u.href) !== domain && !(a.siteUrl!.startsWith('sc-domain:') && u.hostname.endsWith(`.${domain}`))) throw new Error(`This page is on another site: ${p}`); return { k: urlKey(u.href, { hostForm }), url: u.href }; });
    const clicks = (k: string): number => held?.pages.get(k)?.clicks ?? 0, list = typed.length ? typed : (held?.crawled ?? []).map((p, i) => ({ ...p, i })).sort((x, y) => clicks(y.k) - clicks(x.k) || x.i - y.i).slice(0, most);
    if (!list.length) throw new Error('Crawl this site first, or type the pages to test.');
    const done: { k: string; url: string; r: ReturnType<typeof readSpeed> }[] = [], failed: { url: string; why: string }[] = []; let stopped: string | null = null;
    for (const [i, p] of list.entries()) {
      ctx.say(`Testing page ${i + 1} of ${list.length}`);
      try { const r = readSpeed(await ctx.speed(p.url, phone)); if (r.score == null) failed.push({ url: p.url, why: r.error ?? 'It gave no score' }); else done.push({ ...p, r }); } catch (e) {
        const g = e instanceof GoogleError ? e : null, said = e instanceof Error ? e.message : String(e);
        if (g?.status === 429) stopped = speedKey() ? 'Google says that is enough tests for today. Try again tomorrow.' : 'Google\'s tests without a key are shared by everyone, and are used up for today. Add your own free Google key (CRUX_API_KEY, the one for real-visitor speed).';
        else if (g?.status === 403 || g?.reason === 'API_KEY_INVALID') stopped = 'Google did not accept your key (CRUX_API_KEY). Turn on "PageSpeed Insights API" in the Google Cloud project the key belongs to. If the key is limited to certain APIs, add that one. Both are free.';
        if (stopped) break; failed.push({ url: p.url, why: said });
      }
    }
    if (!done.length) throw new Error(stopped ?? `No page could be tested: ${failed[0]?.why ?? 'no answer'}`);
    // The same place the paid test keeps its figures, so the audit's speed check uses these too.
    withSite(ctx.dataDir, a.siteUrl, adb => { const put = adb.db.prepare(`INSERT INTO page_cwv (url_key, url, for_mobile, performance, lcp_ms, cls, tbt_ms, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(url_key) DO UPDATE SET url = excluded.url, for_mobile = excluded.for_mobile, performance = excluded.performance, lcp_ms = excluded.lcp_ms, cls = excluded.cls, tbt_ms = excluded.tbt_ms, fetched_at = excluded.fetched_at`); for (const d of done) put.run(d.k, d.url, phone ? 1 : 0, d.r.score! / 100, d.r.lcp, d.r.cls, d.r.tbt); });
    const fixes = new Map<string, { title: string; pages: number; ms: number; worst: string; worstMs: number }>();
    for (const d of done) for (const f of d.r.fixes) { const x = fixes.get(f.id) ?? { title: f.title, pages: 0, ms: 0, worst: d.url, worstMs: 0 }; x.pages++; x.ms += f.ms; if (f.ms > x.worstMs) { x.worst = d.url; x.worstMs = f.ms; } fixes.set(f.id, x); }
    const slow = done.filter(d => (d.r.lcp ?? 0) > 2500).length, best = [...fixes.values()].sort((x, y) => y.ms - x.ms), sec = (ms: number | null): number | null => (ms == null ? null : Math.round(ms / 100) / 10), mid = [...done].sort((x, y) => x.r.score! - y.r.score!)[Math.floor((done.length - 1) / 2)].r.score!;
    return {
      verdict: `${slow ? `${slow === done.length && slow > 1 ? `All ${slow} pages` : `${many(slow, 'page')} of ${done.length}`} ${slow === 1 ? 'takes' : 'take'} over 2.5 seconds to show the main content` : `All ${done.length} pages show their main content within 2.5 seconds`}${best[0] ? `. Biggest gain: ${best[0].title.toLowerCase().replace(/\.$/, '')}, on ${many(best[0].pages, 'page')}` : ''}.`,
      facts: [{ label: 'Pages tested', value: done.length, kind: 'num', note: phone ? 'as a mid-range phone on 4G' : 'as a computer' }, { label: 'Middle score', value: mid, kind: 'num', note: 'out of 100' }, { label: 'Slow to show', value: slow, kind: 'num', note: 'over 2.5 seconds' }], charts: [],
      tables: [
        { id: 'pages', label: 'Pages', columns: [{ key: 'page', label: 'Page', kind: 'url' }, { key: 'clicks', label: 'Google clicks (28 days)', kind: 'num' }, { key: 'score', label: 'Score', kind: 'num' }, { key: 'lcp', label: 'Main content shown (seconds)', kind: 'num' }, { key: 'cls', label: 'Layout shift', kind: 'num' }, { key: 'tbt', label: 'Frozen (ms)', kind: 'num' }, { key: 'size', label: 'Size (KB)', kind: 'num' }, { key: 'fix', label: 'Biggest gain', kind: 'text' }],
          rows: [...done].sort((x, y) => x.r.score! - y.r.score!).map(d => [d.url, held?.end ? clicks(d.k) : null, d.r.score, sec(d.r.lcp), d.r.cls == null ? null : Math.round(d.r.cls * 1000) / 1000, d.r.tbt == null ? null : Math.round(d.r.tbt), d.r.bytes == null ? null : Math.round(d.r.bytes / 1024), d.r.fixes[0] ? `${d.r.fixes[0].title} (about ${sec(d.r.fixes[0].ms)} s)` : null]) },
        { id: 'fixes', label: 'What would help', columns: [{ key: 'fix', label: 'Fix', kind: 'text' }, { key: 'pages', label: 'Pages', kind: 'num' }, { key: 'saves', label: 'Could save, all pages (seconds)', kind: 'num' }, { key: 'worst', label: 'Page it helps most', kind: 'url' }], rows: best.map(f => [f.title, f.pages, sec(f.ms), f.worst]), empty: 'Nothing big enough to list.' },
        ...(failed.length ? [{ id: 'failed', label: 'Not tested', columns: [{ key: 'page', label: 'Page', kind: 'url' }, { key: 'why', label: 'Why', kind: 'text' }] as Column[], rows: failed.map(f => [f.url, f.why] as Cell[]) }] : []),
      ],
      notes: notes(stopped && `Stopped early: ${stopped}`, 'One test on one of Google\'s computers. The same page can score 10 points either way on another day.', 'Google ranks by what real visitors get, not by this score. This tells you what to change.', 'The savings overlap, so they do not add up to a total.', done[0].r.version && `Lighthouse ${done[0].r.version}, run by Google.`, DASH_NOTE),
    };
  },
};

// ── Bing ─────────────────────────────────────────────────────────────────────────────────────
export type BingFile = { kind: 'ai-queries' | 'ai-pages' | 'queries' | 'pages'; rows: { at: string; cited: number | null; clicks: number | null; impressions: number | null; position: number | null }[] };
/** Which export this is. Bing names its columns, and has changed those names, so each is looked for by meaning. */
export function readBingFile(t: string[][]): BingFile {
  const at = t.findIndex(r => r.length > 1 && r.some(c => /citation|impression|clicks/i.test(c))), head = at < 0 ? [] : t[at].map(c => c.toLowerCase()), col = (re: RegExp): number => head.findIndex(h => re.test(h));
  const cited = col(/^(total )?citations?$|citation(s| count)?$/), clicks = col(/^(total )?clicks?$/), impressions = col(/impression/), position = col(/position/), page = col(/^(cited )?(page|url|address)s?( url)?$/), query = col(/quer(y|ies)|keyword|phrase/);
  const name = page >= 0 ? page : query, bad = (): never => { throw new Error('That does not look like one of these exports. In Bing Webmaster Tools, open AI Performance or Search Performance, choose the pages or the queries, and press Download.'); };
  if (at < 0 || name < 0 || (cited < 0 && clicks < 0 && impressions < 0)) return bad();
  const n = (r: string[], i: number): number | null => (i < 0 ? null : figure(r[i] ?? '')), rows = t.slice(at + 1).filter(r => r[name]).map(r => ({ at: r[name], cited: n(r, cited), clicks: n(r, clicks), impressions: n(r, impressions), position: n(r, position) }));
  if (page >= 0 && rows.length && !rows.some(r => /^(https?:\/\/|\/|[\w-]+\.)/.test(r.at))) return bad();
  return { kind: cited >= 0 ? (page >= 0 ? 'ai-pages' : 'ai-queries') : page >= 0 ? 'pages' : 'queries', rows };
}
export const bing: View = {
  id: 'bing', group: 'Connections', label: 'Bing and Copilot', question: 'What does Bing show and Copilot cite that Google does not?', free: true, needsSite: true,
  fields: [{ id: 'file', kind: 'file', label: 'Export from Bing Webmaster Tools (CSV)', accept: '.csv,.tsv,.txt', help: 'AI Performance or Search Performance, pages or queries. Choose the last 3 months there to match. One file at a time.' }],
  title: siteName, plan: () => [],
  run: async (a, ctx) => {
    const f = readBingFile(readTable(uploadPath(ctx.dataDir, a.file))), hostForm = hostFormForProperty(a.siteUrl!) ?? 'asis', pages = f.kind === 'ai-pages' || f.kind === 'pages', ai = f.kind.startsWith('ai');
    if (!f.rows.length) throw new Error('That file has headings and no rows.');
    const domain = hostOf(a.siteUrl!.replace(/^sc-domain:/, 'https://'))!;
    const full = (p: string): string => (/^https?:\/\//.test(p) ? p : p.startsWith('/') ? `https://${domain}${p}` : `https://${p}`);
    if (pages && !f.rows.some(r => { const h = hostOf(full(r.at)); return h === domain || h?.endsWith(`.${domain}`); })) throw new Error(`Those are pages of another site, not ${domain}.`);
    const held = withSite(ctx.dataDir, a.siteUrl, adb => {
      const g = googlePages(adb, 90);
      return { ...g, crawl: new Map((adb.db.prepare('SELECT url_key k, status_code s, indexable i FROM pages').all() as { k: string; s: number | null; i: number }[]).map(r => [r.k, r])) };
    });
    const seen = pages ? null : withSite(ctx.dataDir, a.siteUrl, adb => { const end = held?.end; if (!end) return null; const q = adb.db.prepare(`SELECT SUM(clicks) clicks, SUM(impressions) impressions, SUM(position * impressions) / NULLIF(SUM(impressions), 0) pos FROM ${queryRowsFor(adb.db, end, 90).table} WHERE query = ? AND date > date(?, '-90 days') AND date <= ?`); return new Map(f.rows.map(r => { const x = q.get(r.at.toLowerCase(), end, end) as { clicks: number | null; impressions: number | null; pos: number | null }; return [r.at, x?.impressions ? x : null] as const; })); });
    const rows = f.rows.map(r => {
      if (pages) { const url = full(r.at), k = urlKey(url, { hostForm }), g = held?.pages.get(k), c = held?.crawl.get(k); return { r, name: url, clicks: held?.end ? g?.clicks ?? 0 : null, shown: held?.end ? g?.impressions ?? 0 : null, pos: null as number | null, state: !held?.crawl.size ? null : !c ? 'Not in your last crawl' : (c.s ?? 0) >= 400 ? `Broken (${c.s})` : (c.s ?? 0) >= 300 ? 'Redirects' : c.i ? 'Works' : 'Kept out of Google' }; }
      const g = seen?.get(r.at) ?? null; return { r, name: r.at, clicks: seen ? g?.clicks ?? 0 : null, shown: seen ? g?.impressions ?? 0 : null, pos: g?.pos == null ? null : Math.round(g.pos * 10) / 10, state: null as string | null };
    }).sort((x, y) => (y.r.cited ?? y.r.clicks ?? 0) - (x.r.cited ?? x.r.clicks ?? 0) || (y.r.impressions ?? 0) - (x.r.impressions ?? 0));
    // Bing's file is new and the crawl may not be: a page is only called broken once it has been read again.
    const doubt = rows.filter(x => /^(?:Broken|Kept)/.test(x.state ?? '')), now = await reread(ctx, a.siteUrl!, doubt.map(x => x.name)); let unread = 0;
    for (const x of doubt) { const l = now.get(x.name); if (l) x.state = l.status !== 200 ? `Broken (${l.status})` : l.why ? 'Kept out of Google' : 'Works now'; else { unread++; x.state = `Not confirmed: ${x.state!.charAt(0).toLowerCase()}${x.state!.slice(1)} at the last crawl`; } }
    const sum = (k: 'cited' | 'clicks' | 'impressions'): number | null => (f.rows.every(r => r[k] == null) ? null : f.rows.reduce((s, r) => s + (r[k] ?? 0), 0)), only = held?.end ? rows.filter(x => !x.shown) : [], broken = rows.filter(x => x.state?.startsWith('Broken')), noun = pages ? 'page' : ai ? 'phrase' : 'search', nouns = pages ? 'pages' : ai ? 'phrases' : 'searches';
    const table = (id: string, label: string, list: typeof rows): Payload['tables'][number] => ({ id, label, ...(pages ? { facet: 'state' } : {}), empty: 'None.', columns: [{ key: pages ? 'page' : 'keyword', label: pages ? 'Page' : ai ? 'Phrase it looked up' : 'Search', kind: pages ? 'url' : 'text' }, ...(ai ? [{ key: 'cited', label: 'Times cited', kind: 'num' }] : []) as Column[], ...(f.rows.some(r => r.clicks != null) ? [{ key: 'bclicks', label: 'Bing clicks', kind: 'num' }] : []) as Column[], ...(f.rows.some(r => r.impressions != null) ? [{ key: 'bshown', label: 'Times shown in Bing', kind: 'num' }] : []) as Column[], ...(f.rows.some(r => r.position != null) ? [{ key: 'bpos', label: 'Bing position', kind: 'position' }] : []) as Column[], { key: 'clicks', label: 'Google clicks (90 days)', kind: 'num' }, { key: 'shown', label: 'Times shown in Google', kind: 'num' }, pages ? { key: 'state', label: 'State', kind: 'text' } : { key: 'pos', label: 'Google position', kind: 'position' }],
      rows: list.map(x => [x.name, ...(ai ? [x.r.cited] : []), ...(f.rows.some(r => r.clicks != null) ? [x.r.clicks] : []), ...(f.rows.some(r => r.impressions != null) ? [x.r.impressions] : []), ...(f.rows.some(r => r.position != null) ? [x.r.position] : []), x.clicks, x.shown, pages ? x.state : x.pos] as Cell[]) });
    return {
      verdict: broken.length ? `${many(broken.length, `${ai ? 'cited ' : ''}page`)} ${broken.length === 1 ? 'is' : 'are'} broken.` : held?.end ? `${count(only.length)} of the ${count(rows.length)} ${nouns} ${ai ? (pages ? 'Copilot cites' : 'Copilot looked up') : 'in Bing'} ${only.length === 1 ? 'was' : 'were'} not shown in Google in 90 days.` : `${many(rows.length, noun, nouns)} read.`,
      facts: [ai ? { label: 'Times cited', value: sum('cited'), kind: 'num' } : { label: 'Bing clicks', value: sum('clicks'), kind: 'num' }, { label: `${nouns[0].toUpperCase()}${nouns.slice(1)}`, value: rows.length, kind: 'num' }, { label: 'Not shown in Google', value: held?.end ? only.length : null, kind: 'num', note: 'in 90 days' }], charts: [],
      tables: [table('all', 'Everything', rows), ...(only.length ? [table('only', 'Not in Google', only)] : [])],
      notes: notes(ai && 'Bing counts Copilot, its own AI answers and some partners together, and gives a sample.', ai && !pages && 'These are phrases the assistant looked up for itself, not what people typed.', !pages && 'Google leaves out rare searches, so "not shown" can also mean too rare to be told.', !held?.end && 'Sync Search Console to compare with Google.', doubt.length > 0 && `Pages that were broken or hidden at the last crawl were read again just now.${unread ? ` ${count(unread)} could not be${now.slowed ? ' because the site asked us to slow down' : ''}.` : ''}`, 'The file was deleted once read.', DASH_NOTE),
    };
  },
};

// ── IndexNow ─────────────────────────────────────────────────────────────────────────────────
const INDEXNOW = 'https://api.indexnow.org/indexnow', WORTH = new Set(['title', 'h1', 'meta_description', 'canonical_key', 'status_code', 'indexable', 'word_count', 'schema_types', 'robots']);
export const MOST_NOTICES = 50;
/** One key for each site, made once. It is public by design: it only shows that the sender can put a file on the site. */
export function indexNowKey(s: ResearchStore, siteUrl: string): string {
  s.db.prepare('INSERT OR IGNORE INTO indexnow_key (site_url, key) VALUES (?, ?)').run(siteUrl, randomBytes(16).toString('hex'));
  return s.db.prepare('SELECT key FROM indexnow_key WHERE site_url = ?').pluck().get(siteUrl) as string;
}
export const tellBing: View = {
  id: 'tell-bing', group: 'Connections', label: 'Tell Bing what changed', question: 'Which changed pages should Bing read again?', free: true, needsSite: true, live: true,
  fields: [], title: siteName, plan: () => [],
  run: async (a, ctx) => {
    const d = withSite(ctx.dataDir, a.siteUrl, adb => ({ ...diffLatest(adb.db), url: new Map((adb.db.prepare('SELECT url_key k, url FROM pages').all() as { k: string; url: string }[]).map(r => [r.k, r.url])), ok: new Set(adb.db.prepare('SELECT url_key FROM pages WHERE status_code = 200 AND indexable = 1').pluck().all() as string[]) }));
    if (!d?.baselineCrawl) throw new Error('This compares two crawls, and there is only one so far. Crawl again after you have changed something.');
    const sent = new Map((ctx.store.db.prepare('SELECT url, MAX(sent_at) at FROM indexnow_sent WHERE site_url = ? GROUP BY url').all(a.siteUrl) as { url: string; at: string }[]).map(r => [r.url, r.at]));
    const rows = d.changes.flatMap(c => {
      const url = d.url.get(c.urlKey) ?? c.urlKey, f = c.changes.map(x => x.field), gone = c.changes.find(x => x.field === 'status_code' && [404, 410].includes(Number(x.to)));
      const what = c.kind === 'added' ? (d.ok.has(c.urlKey) ? 'New' : null) : c.kind === 'removed' ? null : gone ? 'Gone' : d.ok.has(c.urlKey) && f.some(x => WORTH.has(x)) ? 'Changed' : null;
      return what && (sent.get(url) ?? '').replace('T', ' ').slice(0, 19) < (d.currentAt ?? '') ? [[url, what, c.kind === 'added' ? 'New since the crawl before' : f.filter(x => WORTH.has(x)).map(x => LABEL[x] ?? x).join(', ')] as Cell[]] : [];
    });
    return {
      verdict: rows.length ? `${many(rows.length, 'page')} changed between your last two crawls.` : 'Nothing that search engines need to read again changed between your last two crawls.',
      facts: [{ label: 'New', value: rows.filter(r => r[1] === 'New').length, kind: 'num' }, { label: 'Changed', value: rows.filter(r => r[1] === 'Changed').length, kind: 'num' }, { label: 'Gone', value: rows.filter(r => r[1] === 'Gone').length, kind: 'num' }], charts: [],
      tables: [{ id: 'tell', label: 'Pages', facet: 'what', columns: [{ key: 'page', label: 'Page', kind: 'url' }, { key: 'what', label: 'What happened', kind: 'text' }, { key: 'detail', label: 'Which part', kind: 'text' }], rows, empty: 'Nothing to tell.' }],
      ...(rows.length ? { indexNow: { key: indexNowKey(ctx.store, a.siteUrl!), pages: rows.length, most: MOST_NOTICES } } : {}),
      notes: notes('IndexNow is read by Bing, Yandex, Seznam, Naver and others, who pass it on to each other. Google does not use it.', 'It asks them to look sooner. It does not make a page rank, or promise it will be listed.', 'Many sites already send these: Cloudflare, Shopify, Wix and several WordPress plugins can do it for you.', d.staleness?.note),
    } as Payload;
  },
};
const LABEL: Record<string, string> = { title: 'title', h1: 'main heading', meta_description: 'description', canonical_key: 'canonical', status_code: 'answer', indexable: 'can be listed', word_count: 'text', schema_types: 'structured data', robots: 'robots tag' };
export interface NoticeResult { sent: number; waiting: number; skipped: { url: string; why: string }[] }
/** Sends a saved result's pages, never addresses the browser names, and only once the key file is really there. */
export async function sendIndexNow(o: { store: ResearchStore; siteUrl: string; payload: Payload; read: (url: string) => Promise<{ status: number; text: string }>; probe: (urls: string[]) => Promise<ProbeResult[]>; post: (body: unknown) => Promise<number>; now?: Date }): Promise<NoticeResult> {
  const now = (o.now ?? new Date()).toISOString(), key = indexNowKey(o.store, o.siteUrl), done = o.store.db.prepare('SELECT 1 FROM indexnow_sent WHERE url = ? AND sent_at > ?'), day = new Date(Date.parse(now) - 86400000).toISOString();
  const all = (o.payload.tables.find(t => t.id === 'tell')?.rows ?? []).map(r => ({ url: String(r[0]), gone: r[1] === 'Gone' })).filter(r => !done.get(r.url, day)), out: NoticeResult = { sent: 0, waiting: all.length, skipped: [] };
  const byHost = new Map<string, typeof all>(); for (const r of lastOnes(o.store, all)) { const h = new URL(r.url).host; (byHost.get(h) ?? byHost.set(h, []).get(h)!).push(r); }
  const keep = o.store.db.prepare('INSERT INTO indexnow_sent (site_url, url, sent_at) VALUES (?, ?, ?)'), trouble: { host: string; why: string }[] = []; let left = MOST_NOTICES;
  // Each host proves itself with its own file, and is told of its own pages. One without the file must not keep the others waiting.
  for (const [host, l] of byHost) {
    if (!left) break;
    const file = `https://${host}/${key}.txt`; let f: { status: number; text: string } | null = null; try { f = await o.read(file); } catch { /* said below */ }
    if (f?.status !== 200 || f.text.trim() !== key) { trouble.push({ host, why: `The key file is not there yet. ${file} should answer with the key and nothing else${f ? `; it answered ${f.status}` : ''}.` }); continue; }
    const batch = l.slice(0, left), skipped: NoticeResult['skipped'] = []; left -= batch.length;
    const live = new Map((await o.probe(batch.map(b => b.url))).map(r => [r.url, r])), good = batch.filter(b => { const p = live.get(b.url), why = p?.status == null ? 'It did not answer just now' : b.gone ? ([404, 410].includes(p.status) ? null : `It answers ${p.status}, so it is not gone`) : p.status === 200 ? null : `It answers ${p.status}`; if (why) skipped.push({ url: b.url, why }); return !why; });
    out.skipped.push(...skipped); passOver(o.store, skipped.map(x => x.url));
    if (!good.length) continue;
    const status = await o.post({ host, key, keyLocation: file, urlList: good.map(b => b.url) });
    if (status !== 200 && status !== 202) { trouble.push({ host, why: status === 429 ? 'They say that is too many for now. Try again tomorrow.' : status === 403 ? `They could not read the key file at ${file}.` : `They did not take it: the answer was ${status}.` }); if (status === 429) break; continue; }
    o.store.db.transaction(() => good.forEach(b => keep.run(o.siteUrl, b.url, now)))();
    out.sent += good.length; out.waiting -= good.length;
  }
  if (trouble.length && !out.sent) throw new Error(trouble.map(t => t.why).join(' '));
  out.skipped.push(...trouble.map(t => ({ url: t.host, why: t.why })));
  return out;
}
export async function readKeyFile(url: string): Promise<{ status: number; text: string }> { const r = await fetchOwn(url); return { status: r.status, text: (await r.text()).slice(0, 1000) }; }
export async function postIndexNow(body: unknown, fetchImpl: typeof ufetch = ufetch): Promise<number> {
  const r = await fetchImpl(INDEXNOW, { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) }); await r.body?.cancel(); return r.status;
}
