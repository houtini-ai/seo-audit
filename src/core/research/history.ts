/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { AuditDatabase } from '../AuditDatabase.js';
import { gscFreshness } from '../gscFreshness.js';
import { pageRowsFor } from '../gscPageTotals.js';
import { hasGscRows } from '../gscRows.js';
import type { SourceClient } from '../sources/SourceClient.js';
import { hostFormForProperty, urlKey } from '../url-key.js';
import { notes, round, share, short, type View } from './base.js';
import { withSite } from './lists.js';
import { pathOf } from './siteText.js';
import type { ResearchStore } from './store.js';
import { DASH_NOTE, type Cell, type Payload } from './types.js';

/** What Search Console's history can say: whether a change worked, what happened when, what Google dropped, and where clicks are heading. */
const DAY = 86400000, NO_GSC = 'This site holds no Search Console figures yet. Sync Search Console first, which is free.';
const back = (d: string, n: number): string => new Date(Date.parse(d) - n * DAY).toISOString().slice(0, 10);
const between = (a: string, b: string): number => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const siteTitle = (s: string | null): string => String(s).replace(/^sc-domain:|^https?:\/\/|\/$/g, '');
const pct = (log: number): number => Math.round((Math.exp(log) - 1) * 100);
const and = (l: string[]): string => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`);
const signed = (n: number): string => `${n > 0 ? '+' : ''}${n}%`;
const lastDay = (adb: AuditDatabase): string => { const d = hasGscRows(adb.db) ? gscFreshness(adb.db).effectiveMax : null; if (!d) throw new Error(NO_GSC); return d; };
export const dateArg = (v: unknown, what = 'date'): string => { const s = String(v ?? '').trim(); if (!/^\d{4}-\d\d-\d\d$/.test(s) || Number.isNaN(Date.parse(s)) || new Date(s).toISOString().slice(0, 10) !== s) throw new Error(`Type the ${what} like this: 2026-11-30.`); return s; };
/** A page address, a path, or a folder: "/guides/*" is everything under it. */
export function pageMatcher(lines: string[], siteUrl: string): (key: string) => boolean {
  const hostForm = hostFormForProperty(siteUrl) ?? 'asis', base = `https://${siteUrl.replace(/^sc-domain:|^https?:\/\/|\/.*$/g, '')}`, one = new Set<string>(), under: string[] = [];
  for (const l of lines.map(x => x.trim()).filter(Boolean)) { const full = /^https?:\/\//i.test(l) ? l : `${base}${l.startsWith('/') ? '' : '/'}${l}`; if (l.endsWith('*')) under.push(urlKey(`${full.slice(0, -1)}x`, { hostForm }).slice(0, -1)); else one.add(urlKey(full, { hostForm })); }
  return k => one.has(k) || under.some(u => k.startsWith(u) || k === u.replace(/\/$/, ''));
}

// ── Google's own list of updates ─────────────────────────────────────────────────────────────
export interface Update { from: string; to: string | null; name: string; url: string }
export async function googleUpdates(sources: Pick<SourceClient, 'json'>): Promise<Update[]> {
  const l = await sources.json<{ begin?: string; end?: string | null; external_desc?: string; service_name?: string; uri?: string }[]>('google-status', 'https://status.search.google.com/incidents.json');
  if (!Array.isArray(l)) throw new Error('It sent something unexpected.');
  return l.filter(x => x.service_name === 'Ranking' && x.begin && x.external_desc).map(x => ({ from: x.begin!.slice(0, 10), to: x.end?.slice(0, 10) ?? null, name: String(x.external_desc), url: `https://status.search.google.com/${String(x.uri ?? '').replace(/^\/+/, '')}` })).sort((a, b) => a.from.localeCompare(b.from));
}
const updatesOr = async (sources: SourceClient): Promise<Update[] | null> => { try { return await googleUpdates(sources); } catch { return null; } };

// ── Did a change work? ───────────────────────────────────────────────────────────────────────
export interface PageSums { k: string; before: number; after: number }
/** Repeatable "random": the same result every time it is opened. */
function dice(seed: number): () => number { let t = seed >>> 0; return () => { t = (t + 0x6d2b79f5) >>> 0; let x = Math.imul(t ^ (t >>> 15), 1 | t); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }
const quantile = (sorted: number[], q: number): number => { const p = (sorted.length - 1) * q, i = Math.floor(p); return sorted[i] + (sorted[Math.min(i + 1, sorted.length - 1)] - sorted[i]) * (p - i); };
const DRAWS = 400;
/**
 * How much more the changed pages moved than the others, and how often a group of untouched pages the
 * same size moves that much by itself. The second number is what makes the first one mean anything.
 */
export function compare(test: PageSums[], rest: PageSums[], what = 'clicks'): { effect: number; low: number; high: number; chance: number; extra: number } | { why: string } {
  const sum = (l: PageSums[], k: 'before' | 'after'): number => l.reduce((n, p) => n + p[k], 0), move = (b: number, a: number): number => Math.log((a + 0.5) / (b + 0.5));
  const tb = sum(test, 'before'), ta = sum(test, 'after'), rb = sum(rest, 'before'), ra = sum(rest, 'after');
  if (tb < 30) return { why: `These pages had ${short(tb)} ${what} before the change. Under 30, any answer would be luck.` };
  if (rb < tb * 3) return { why: 'The other pages do not have enough ' + what + ' to compare against. They need at least three times as many as the ones you changed.' };
  const effect = move(tb, ta) - move(rb, ra), roll = dice(rest.length * 7919 + tb), seen: number[] = [], pool = [...rest];
  for (let d = 0; d < DRAWS; d++) {
    let b = 0, a = 0, n = 0;
    for (let i = 0; i < pool.length && (b < tb * 0.85); i++) { const j = i + Math.floor(roll() * (pool.length - i)); [pool[i], pool[j]] = [pool[j], pool[i]]; if (b + pool[i].before > tb * 1.3) continue; b += pool[i].before; a += pool[i].after; n++; }
    if (b >= tb * 0.7 && n) seen.push(move(b, a) - move(rb - b, ra - a));
  }
  if (seen.length < DRAWS / 2 || rest.length < 10) return { why: 'There are too few other pages of a similar size to say how much a page moves by itself.' };
  seen.sort((x, y) => x - y);
  return { effect, low: effect - quantile(seen, 0.95), high: effect - quantile(seen, 0.05), chance: seen.filter(s => Math.abs(s) >= Math.abs(effect)).length / seen.length, extra: ta - tb * ((ra + 0.5) / (rb + 0.5)) };
}
const BEFORE_WEEKS = 8, AFTER_WEEKS = 12;
export const changeTest: View = {
  id: 'change-test', group: 'Search Console', label: 'Did a change work?', question: 'Did the pages I changed do better than the ones I left alone?', free: true, needsSite: true,
  fields: [{ id: 'pages', kind: 'lines', must: true, what: 'address', max: 500, whole: 'Any left out would be counted among the pages you left alone. Use a star for a whole folder, such as /guides/*.', label: 'Pages you changed, one per line', example: '/guides/boiler-care\n/guides/*', help: 'A star at the end means everything in that folder.' }, { id: 'date', kind: 'text', what: 'address', label: 'Day of the change', example: '2026-11-30' },
    { id: 'against', kind: 'choice', label: 'Compare with', options: [{ value: 'folder', label: 'Pages in the same folder, if there are enough' }, { value: 'all', label: 'All your other pages' }] }],
  title: a => `Change on ${dateArg(a.date, 'day of the change')}`, plan: a => { dateArg(a.date, 'day of the change'); if (!(a.pages as string[] | null)?.length) throw new Error('Type the pages you changed.'); return []; },
  run: async (a, ctx) => {
    const day = dateArg(a.date, 'day of the change'), is = pageMatcher(a.pages as string[], a.siteUrl!);
    const held = withSite(ctx.dataDir, a.siteUrl, adb => {
      const end = lastDay(adb), after = Math.min(AFTER_WEEKS, Math.floor((between(day, end) + 1) / 7));
      if (after < 2) throw new Error(`Search Console has figures up to ${end}. Come back once there are two full weeks after the change: ${back(day, -13)} or later.`);
      const pick = pageRowsFor(adb.db, end, between(day, end) + 1 + BEFORE_WEEKS * 7), first = (adb.db.prepare(`SELECT MIN(date) d FROM ${pick.table}`).get() as { d: string }).d, before = Math.min(BEFORE_WEEKS, Math.floor(between(first, day) / 7));
      if (before < 4) throw new Error('There are not four full weeks of figures before that day, so there is nothing to compare with.');
      const from = back(day, before * 7), to = back(day, -(after * 7 - 1));
      const rows = adb.db.prepare(`SELECT page_key k, MIN(page) url, SUM(CASE WHEN date < @day THEN clicks ELSE 0 END) b, SUM(CASE WHEN date >= @day THEN clicks ELSE 0 END) a, SUM(CASE WHEN date < @day THEN impressions ELSE 0 END) ib, SUM(CASE WHEN date >= @day THEN impressions ELSE 0 END) ia,
        SUM(CASE WHEN date < @day THEN position * impressions END) / NULLIF(SUM(CASE WHEN date < @day THEN impressions END), 0) pb, SUM(CASE WHEN date >= @day THEN position * impressions END) / NULLIF(SUM(CASE WHEN date >= @day THEN impressions END), 0) pa FROM ${pick.table} WHERE page_key IS NOT NULL AND date BETWEEN @from AND @to GROUP BY page_key`).all({ day, from, to }) as { k: string; url: string; b: number; a: number; ib: number; ia: number; pb: number | null; pa: number | null }[];
      const weekly = adb.db.prepare(`SELECT date d, page_key k, clicks c FROM ${pick.table} WHERE page_key IS NOT NULL AND date BETWEEN ? AND ? AND clicks > 0`).all(from, to) as { d: string; k: string; c: number }[];
      return { end, after, before, from, to, rows, weekly, source: pick.source };
    });
    if (!held) throw new Error(NO_GSC);
    const { before, after, rows } = held, mine = rows.filter(r => is(r.k)), known = mine.filter(r => r.ib > 0);
    if (!mine.length) throw new Error('None of those pages were shown in Google in these weeks. Check the addresses.');
    const others = rows.filter(r => !is(r.k) && r.ib > 0), folder = (k: string): string => pathOf(k).split('/')[1] ?? '', homes = new Set(mine.map(r => folder(r.k))), near = others.filter(r => homes.has(folder(r.k)));
    const enough = (l: typeof others): boolean => l.length >= 20 && l.reduce((n, r) => n + r.b, 0) >= 3 * known.reduce((n, r) => n + r.b, 0), same = a.against === 'folder' && enough(near), rest = same ? near : others;
    // A week is the unit: the two periods differ in length.
    const per = (l: typeof rows, b: 'b' | 'ib', x: 'a' | 'ia'): PageSums[] => l.map(r => ({ k: r.k, before: r[b], after: (r[x] / after) * before }));
    const clicks = compare(per(known, 'b', 'a'), per(rest, 'b', 'a')), shown = compare(per(known, 'ib', 'ia'), per(rest, 'ib', 'ia'), 'views in Google'), updates = await updatesOr(ctx.sources), during = (updates ?? []).filter(u => u.from <= held.to && (u.to ?? '9999') >= held.from);
    const said = (r: typeof clicks): string => ('why' in r ? r.why : `${signed(pct(r.effect))}, likely between ${signed(pct(r.low))} and ${signed(pct(r.high))}`), real = !('why' in clicks) && clicks.chance <= 0.05;
    const wk = (sel: (k: string) => boolean): number[] => { const w = Array<number>(before + after).fill(0); for (const r of held.weekly) if (sel(r.k)) w[Math.floor(between(held.from, r.d) / 7)] += r.c; return w; }, inRest = new Set(rest.map(r => r.k)), inTest = new Set(known.map(r => r.k)), w1 = wk(k => inTest.has(k)), w2 = wk(k => inRest.has(k)), base = (w: number[]): number => w.slice(0, before).reduce((x, y) => x + y, 0) / before, b1 = base(w1), b2 = base(w2);
    return {
      verdict: 'why' in clicks ? clicks.why : real ? `${clicks.effect > 0 ? 'Yes, it looks that way: clicks went up' : 'It looks worse: clicks went down'} ${Math.abs(pct(clicks.effect))}% against your other pages. ${clicks.chance < 0.005 ? 'None' : `Only ${Math.round(clicks.chance * 100)} in 100`} of the groups of pages you left alone moved that much.` : `No clear change. Clicks moved ${signed(pct(clicks.effect))} against your other pages, and ${Math.round(clicks.chance * 100)} in 100 groups of pages you left alone moved at least that much.`,
      facts: [{ label: 'Clicks against the others', value: 'why' in clicks ? null : signed(pct(clicks.effect)), kind: 'text', note: 'why' in clicks ? undefined : `likely ${signed(pct(clicks.low))} to ${signed(pct(clicks.high))}` }, { label: 'Times shown, against the others', value: 'why' in shown ? null : signed(pct(shown.effect)), kind: 'text', note: 'why' in shown ? undefined : `likely ${signed(pct(shown.low))} to ${signed(pct(shown.high))}` }, { label: 'Clicks gained a week', value: real ? round((clicks as { extra: number }).extra / before, 0) : null, kind: 'num', note: real ? undefined : 'Only given when the change is clear' }, { label: 'Pages compared', value: known.length, kind: 'num', note: `with ${short(rest.length)} left alone` }],
      charts: b1 > 0 && b2 > 0 ? [{ label: 'Pages you changed: clicks a week', points: w1.map((y, i) => ({ x: back(held.from, -i * 7), y, ...(i === before ? { mark: 'The change' } : {}) })) }, { label: 'Pages you left alone: clicks a week', points: w2.map((y, i) => ({ x: back(held.from, -i * 7), y, ...(i === before ? { mark: 'The change' } : {}) })) }] : [],
      tables: [{ id: 'pages', label: 'Pages you changed', about: 'A week is the average week in each period.', columns: [{ key: 'page', label: 'Page', kind: 'url' }, { key: 'before', label: 'Clicks a week before', kind: 'num' }, { key: 'after', label: 'Clicks a week after', kind: 'num' }, { key: 'sb', label: 'Times shown a week before', kind: 'num' }, { key: 'sa', label: 'Times shown a week after', kind: 'num' }, { key: 'pb', label: 'Position before', kind: 'num' }, { key: 'pa', label: 'Position after', kind: 'num' }],
        rows: mine.sort((x, y) => y.b + y.a - x.b - x.a).map((r): Cell[] => [r.url, round(r.b / before, 1), round(r.a / after, 1), round(r.ib / before, 0), round(r.ia / after, 0), r.pb == null ? null : round(r.pb, 1), r.pa == null ? null : round(r.pa, 1)]) }],
      notes: notes(`${before} weeks before against ${after} after, ${held.from} to ${held.to}. Compared with ${same ? 'pages in the same folder' : 'all your other pages that Google showed'}${a.against === 'folder' && !same ? ', because the folder has too few' : ''}.`, during.length > 0 && `Google ran the ${and(during.map(u => u.name))} in these weeks. The comparison allows for what moved every page, not for an update that favours one kind of page.`, !updates && "Google's list of updates could not be read, so none is shown.",
        `"Times shown": ${said(shown)}`, mine.length > known.length && `${mine.length - known.length} of the pages were not shown before the change, so they are listed but not compared.`, 'Pages chosen because they had just dropped often recover by themselves. That can look like a success.', held.source === 'query-attributed' && 'These figures leave out searches Google keeps private. Sync Search Console again for full page totals.', DASH_NOTE),
    };
  },
};

// ── What happened when ───────────────────────────────────────────────────────────────────────
export interface ChartNote { id: number; date: string; text: string }
export const chartNotes = (s: ResearchStore, siteUrl: string): ChartNote[] => s.db.prepare('SELECT id, date, text FROM chart_note WHERE site_url = ? ORDER BY date').all(siteUrl) as ChartNote[];
export function addNote(s: ResearchStore, siteUrl: string, date: unknown, text: unknown): void { const t = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200); if (!t) throw new Error('Say what happened.'); s.db.prepare('INSERT INTO chart_note (site_url, date, text) VALUES (?,?,?)').run(siteUrl, dateArg(date), t); }
export const deleteNote = (s: ResearchStore, siteUrl: string, id: number): boolean => s.db.prepare('DELETE FROM chart_note WHERE id = ? AND site_url = ?').run(id, siteUrl).changes > 0;
export const timeline: View = {
  id: 'timeline', group: 'Search Console', label: 'What happened when', question: 'Which Google updates and changes of mine line up with my clicks?', free: true, live: true, needsSite: true,
  fields: [{ id: 'days', kind: 'choice', label: 'Going back', options: [{ value: '180', label: '6 months' }, { value: '90', label: '3 months' }, { value: '480', label: '16 months' }] }],
  title: a => siteTitle(a.siteUrl), plan: () => [],
  run: async (a, ctx) => {
    const n = Number(a.days), held = withSite(ctx.dataDir, a.siteUrl, adb => { const end = lastDay(adb), p = pageRowsFor(adb.db, end, n); return { end, source: p.source, rows: adb.db.prepare(`SELECT date d, SUM(clicks) c, SUM(impressions) i FROM ${p.table} WHERE date BETWEEN ? AND ? GROUP BY date`).all(back(end, n - 1), end) as { d: string; c: number; i: number }[] }; });
    if (!held?.rows.length) throw new Error(NO_GSC);
    const by = new Map(held.rows.map(r => [r.d, r])), first = held.rows[0].d, days = Array.from({ length: between(first, held.end) + 1 }, (_, i) => back(held.end, between(first, held.end) - i)), own = chartNotes(ctx.store, a.siteUrl!), updates = await updatesOr(ctx.sources);
    const span = (from: string, len: number, k: 'c' | 'i'): number | null => { const l = Array.from({ length: len }, (_, i) => back(from, -i)); return l[0] < first || l[len - 1] > held.end ? null : l.reduce((s, d) => s + (by.get(d)?.[k] ?? 0), 0); };
    type Ev = { d: string; to: string | null; name: string; kind: string; url: string | null };
    const events: Ev[] = [...(updates ?? []).map((u): Ev => ({ d: u.from, to: u.to, name: u.name, kind: 'Google update', url: u.url })), ...own.map((o): Ev => ({ d: o.date, to: null, name: o.text, kind: 'Your note', url: null }))].filter(e => (e.to ?? e.d) >= first && e.d <= held.end).sort((x, y) => y.d.localeCompare(x.d));
    // An update is judged from its end, as Google advises; a note from its own day. Two weeks each side, so weekends match.
    const rows = events.map((e): Cell[] => { const after = e.kind === 'Google update' ? e.to : e.d, b = span(back(e.d, 14), 14, 'c'), x = after ? span(e.kind === 'Google update' ? back(after, -1) : after, 14, 'c') : null; return [e.name, e.kind, e.d, e.to, b, x, b && x != null ? share(x - b, b) : null, e.url]; });
    const big = rows.filter(r => r[6] != null && Math.abs(Number(r[6])) >= 15 && Number(r[4]) >= 50).sort((x, y) => Math.abs(Number(y[6])) - Math.abs(Number(x[6])))[0];
    const at = new Map<string, string>(); for (const e of events) { const d = e.d < first ? first : e.d; at.set(d, at.has(d) ? `${at.get(d)}; ${e.name}` : e.name); }
    const chart = (label: string, k: 'c' | 'i'): Payload['charts'][number] => ({ label, daily: true, points: days.map(d => ({ x: d, y: by.get(d)?.[k] ?? 0, ...(at.has(d) ? { mark: at.get(d)! } : {}) })) });
    return {
      verdict: big ? `The biggest move beside an event: clicks ${Number(big[6]) > 0 ? 'rose' : 'fell'} ${Math.abs(Number(big[6]))}% around "${big[0]}".` : events.length ? 'No event here has a clear move in clicks beside it.' : 'No Google update or note falls in this period.',
      facts: [{ label: 'Google updates in this period', value: updates ? events.filter(e => e.kind === 'Google update').length : null, kind: 'num' }, { label: 'Your notes', value: own.length, kind: 'num' }, { label: 'Clicks in the last 28 days', value: span(back(held.end, 27), 28, 'c'), kind: 'num', note: (x => (x == null ? undefined : `${short(x)} in the 28 before`))(span(back(held.end, 55), 28, 'c')) }],
      charts: [chart('Clicks a day', 'c'), chart('Times shown a day', 'i')], chartNotes: own,
      tables: [{ id: 'events', label: 'Events', facet: 'kind', about: 'Clicks in the two weeks before it started, and the two weeks after it finished.', columns: [{ key: 'event', label: 'What happened', kind: 'text' }, { key: 'kind', label: 'Kind', kind: 'text' }, { key: 'from', label: 'Started', kind: 'text' }, { key: 'to', label: 'Finished', kind: 'text' }, { key: 'before', label: 'Clicks before', kind: 'num' }, { key: 'after', label: 'Clicks after', kind: 'num' }, { key: 'change', label: 'Change', kind: 'change' }, { key: 'more', label: "Google's page", kind: 'url' }], rows, empty: 'Nothing yet. Add a note above.' }],
      notes: notes('Two things in the same week are not cause and effect. To test a change of your own, use "Did a change work?".', !updates && "Google's list of updates could not be read just now.", !!updates && 'Updates come from the Google Search Status Dashboard. Google lists only the ones it announces.', held.source === 'query-attributed' && 'These figures leave out searches Google keeps private.', DASH_NOTE),
    };
  },
};

// ── What Google dropped ──────────────────────────────────────────────────────────────────────
export const indexWatch: View = {
  id: 'index-watch', group: 'Search Console', label: 'Dropped by Google', question: 'Which pages left Google, or had their address replaced?', free: true, live: true, needsSite: true, fields: [],
  title: a => siteTitle(a.siteUrl), plan: () => [],
  run: async (a, ctx) => {
    const siteUrl = a.siteUrl!, hostForm = hostFormForProperty(siteUrl) ?? 'asis';
    const held = withSite(ctx.dataDir, siteUrl, adb => {
      const end = lastDay(adb), T = pageRowsFor(adb.db, end, 70);
      // Shown week in, week out, then not at all for two weeks: gone, whatever the reason.
      const lost = adb.db.prepare(`SELECT t.page_key k, MIN(t.page) url, SUM(t.impressions) i, SUM(t.clicks) c, COUNT(DISTINCT t.date) d, MAX(t.date) seen, p.status_code s, p.indexable x, p.robots r FROM ${T.table} t LEFT JOIN pages p ON p.url_key = t.page_key WHERE t.page_key IS NOT NULL AND t.date BETWEEN ? AND ? GROUP BY t.page_key HAVING MAX(t.date) <= ? AND COUNT(DISTINCT CASE WHEN t.date <= ? AND t.date > ? THEN t.date END) >= 14 ORDER BY c DESC, i DESC`).all(back(end, 69), end, back(end, 14), back(end, 14), back(end, 42)) as { k: string; url: string; i: number; c: number; d: number; seen: string; s: number | null; x: number | null; r: string | null }[];
      const now = adb.db.prepare(`SELECT i.url_key k, i.url, i.verdict v, i.coverage_state c, i.google_canonical g, i.user_canonical u, i.last_crawl_time l, substr(i.inspected_at, 1, 10) at, p.status_code s FROM url_inspection i LEFT JOIN pages p ON p.url_key = i.url_key`).all() as { k: string; url: string; v: string | null; c: string | null; g: string | null; u: string | null; l: string | null; at: string; s: number | null }[];
      const changes = adb.db.prepare(`SELECT url, kind, was, now, substr(at, 1, 10) at FROM inspection_change ORDER BY id DESC LIMIT 1000`).all() as { url: string; kind: string; was: string | null; now: string | null; at: string }[];
      const crawl = (adb.db.prepare(`SELECT MAX(started_at) d FROM crawl_metadata WHERE status = 'completed'`).get() as { d: string | null }).d;
      return { end, lost, now, changes, crawl };
    });
    if (!held) throw new Error(NO_GSC);
    const key = (u: string | null): string | null => { try { return u ? urlKey(u, { hostForm }) : null; } catch { return null; } };
    // An old address that redirects is meant to be left out of Google.
    const moved = held.now.filter(r => /redirect/i.test(r.c ?? '')).length, out = held.now.filter(r => r.v && r.v !== 'PASS' && !/redirect/i.test(r.c ?? '')), other = held.now.filter(r => r.g && key(r.g) !== r.k && !/redirect/i.test(r.c ?? '')), why = (r: (typeof held.lost)[number]): string => { const i = held.now.find(x => x.k === r.k); const told = i?.v && i.v !== 'PASS' ? (/redirect/i.test(i.c ?? '') ? 'It redirects' : String(i.c ?? 'Not indexed')) : null; return r.s == null ? told ?? 'Not in your last crawl' : r.s >= 400 ? `It answers ${r.s}` : r.s >= 300 ? 'It redirects' : !r.x ? 'It is kept out of Google by your own settings' : told ? told : i?.g && key(i.g) !== r.k ? 'Google shows another address instead' : 'No reason found: inspect it in Search Console'; };
    const deliberate = (w: string): boolean => /redirects|own settings/.test(w), rows = held.lost.map(r => ({ r, w: why(r) })), bad = rows.filter(x => !deliberate(x.w)), drops = held.changes.filter(c => c.kind === 'Dropped').length, swaps = held.changes.filter(c => c.kind === 'Address replaced').length;
    return {
      verdict: bad.length ? `${short(bad.length)} ${bad.length === 1 ? 'page has' : 'pages have'} not been shown in Google for two weeks, after being shown most days. The biggest had ${short(bad[0].r.c)} clicks in the weeks before.` : 'No page that Google showed most days has gone missing in the last two weeks.',
      facts: [{ label: 'Gone from the results', value: bad.length, kind: 'num', note: rows.length > bad.length ? `and ${rows.length - bad.length} you redirected or hid yourself` : undefined }, { label: 'Not indexed at the last look', value: held.now.length ? out.length : null, kind: 'num', note: held.now.length ? `of ${short(held.now.length)} pages inspected` : 'No page inspected yet' }, { label: 'Shown under another address', value: held.now.length ? other.length : null, kind: 'num' }, { label: 'Changes between looks', value: held.changes.length, kind: 'num', note: held.changes.length ? `${drops} dropped, ${swaps} replaced` : 'Counted from the second look on' }],
      charts: [],
      tables: [
        { id: 'gone', label: 'Gone', facet: 'why', about: `Shown on at least 14 of the 28 days to ${back(held.end, 14)}, and not once since.`, columns: [{ key: 'page', label: 'Page', kind: 'url' }, { key: 'why', label: 'What we know', kind: 'text' }, { key: 'clicks', label: 'Clicks in the weeks before', kind: 'num' }, { key: 'shown', label: 'Times shown in the weeks before', kind: 'num' }, { key: 'last', label: 'Last shown', kind: 'text' }], rows: rows.map(({ r, w }): Cell[] => [r.url, w, r.c, r.i, r.seen]), empty: 'None.' },
        { id: 'changes', label: 'Changes', facet: 'kind', about: 'What was different the next time each page was inspected.', columns: [{ key: 'page', label: 'Page', kind: 'url' }, { key: 'kind', label: 'What changed', kind: 'text' }, { key: 'was', label: 'Before', kind: 'text' }, { key: 'now', label: 'After', kind: 'text' }, { key: 'at', label: 'Seen on', kind: 'text' }], rows: held.changes.map((c): Cell[] => [c.url, c.kind, c.was, c.now, c.at]), empty: 'Nothing has changed between two inspections yet.' },
        { id: 'out', label: 'Not indexed', facet: 'state', columns: [{ key: 'page', label: 'Page', kind: 'url' }, { key: 'state', label: 'Google says', kind: 'text' }, { key: 'crawled', label: 'Google last read it', kind: 'text' }, { key: 'at', label: 'Inspected', kind: 'text' }], rows: out.map((r): Cell[] => [r.url, r.c, r.l?.slice(0, 10) ?? null, r.at]), empty: held.now.length ? 'Every page inspected was indexed.' : 'No page has been inspected yet.' },
        { id: 'other', label: 'Another address', columns: [{ key: 'page', label: 'Page', kind: 'url' }, { key: 'google', label: "Google's choice", kind: 'url' }, { key: 'yours', label: 'The one you named', kind: 'url' }, { key: 'at', label: 'Inspected', kind: 'text' }], rows: other.map((r): Cell[] => [r.url, r.g, r.u, r.at]), empty: 'Google shows every inspected page under its own address.' },
      ],
      notes: notes(`Search Console figures to ${held.end}.`, moved > 0 && `${short(moved)} inspected ${moved === 1 ? 'address redirects' : 'addresses redirect'}, which is how it should be, so ${moved === 1 ? 'it is' : 'they are'} left out of "Not indexed".`, 'Use Inspect in the sidebar to look again. Each run asks Google about your pages with the most clicks, and what changed since the last run is kept.', held.crawl ? `Reasons come from the crawl of ${held.crawl.slice(0, 10)} and your last inspections. Open the page before you act on one.` : 'This site has not been crawled here, so reasons are thin.', 'A page can drop out because fewer people searched for it. Check the first few by hand.', DASH_NOTE),
    };
  },
};

// ── Where clicks are heading ─────────────────────────────────────────────────────────────────
const AHEAD = 12;
const mean = (l: number[]): number => l.reduce((a, b) => a + b, 0) / l.length;
type Model = { id: string; name: string; need: number; at: (w: number[], h: number) => number };
/** Three plain guesses. The site's own past picks between them. */
export const MODELS: Model[] = [
  { id: 'level', name: 'the last four weeks carry on', need: 4, at: w => mean(w.slice(-4)) },
  { id: 'trend', name: 'the last twelve weeks\' direction carries on, slowing down', need: 12, at: (w, h) => { const y = w.slice(-12).map(v => Math.log(v + 1)), my = mean(y), b = y.reduce((s, v, i) => s + (i - 5.5) * (v - my), 0) / 143; let run = 0; for (let i = 1; i <= h; i++) run += 0.85 ** i; return Math.exp(mean(y.slice(-4)) + b * (1.5 + run)) - 1; } },
  { id: 'season', name: 'the shape of last year repeats at today\'s level', need: 56, at: (w, h) => { const n = w.length, was = mean(w.slice(n - 56, n - 52)); return (w[n - 53 + h] * mean(w.slice(-4))) / Math.max(was, 1); } },
];
export interface Forecast { model: Model; weeks: { y: number; lo: number; hi: number }[]; total: (h: number) => { y: number; lo: number; hi: number }; tests: number; missed: number }
/** Tries each guess on the past, keeps the one that missed by least, and draws the range from how far it missed. */
export function forecast(w: number[]): Forecast | { why: string } {
  if (w.length < 26) return { why: `A forecast needs 26 full weeks of figures. There are ${w.length}.` };
  if (mean(w.slice(-8)) < 20) return { why: 'With under 20 clicks a week, the range would be too wide to use.' };
  const err = (f: number, y: number): number => Math.log((y + 1) / (Math.max(f, 0) + 1)), sum = (l: number[]): number => l.reduce((a, b) => a + b, 0);
  const tried = MODELS.map(m => { const one: number[][] = Array.from({ length: AHEAD + 1 }, () => []), all: number[][] = Array.from({ length: AHEAD + 1 }, () => []); const by = new Map<string, number>(); let origins = 0;
    for (let t = Math.max(m.need, 12); t < w.length; t++) { const past = w.slice(0, t); origins++; let f = 0, y = 0; for (let h = 1; h <= AHEAD && t + h <= w.length; h++) { const g = Math.max(0, m.at(past, h)), v = w[t + h - 1]; f += g; y += v; one[h].push(err(g, v)); all[h].push(err(f, y)); by.set(`${t}.${h}`, Math.abs(err(g, v))); } }
    return { m, one, all, by, origins }; });
  // Judged on the same weeks, so a guess is not favoured by an easier stretch. Last year's shape needs a few tries first.
  const can = tried.filter(x => x.origins >= 8), shared = [...can[0].by.keys()].filter(k => can.every(c => c.by.has(k))), score = (x: (typeof can)[number]): number => mean(shared.map(k => x.by.get(k)!)), best = [...can].sort((x, y) => score(x) - score(y))[0];
  // Eight in ten past misses were smaller than this. Few tries at the far weeks, so a nearer week's miss is never smaller in reverse.
  const wide = (l: number[][]): number[] => { let most = 0; return l.map((x, h) => { if (h && x.length >= 5) most = Math.max(most, quantile(x.map(Math.abs).sort((p, q) => p - q), 0.8)); return most; }); }, q1 = wide(best.one), qa = wide(best.all);
  const ys = Array.from({ length: AHEAD }, (_, i) => Math.max(0, best.m.at(w, i + 1))), band = (y: number, q: number): { y: number; lo: number; hi: number } => ({ y: Math.round(y), lo: Math.round(Math.max(0, (y + 1) * Math.exp(-q) - 1)), hi: Math.round((y + 1) * Math.exp(q) - 1) });
  return { model: best.m, weeks: ys.map((y, i) => band(y, q1[i + 1])), total: h => band(sum(ys.slice(0, h)), qa[h]), tests: best.origins, missed: Math.round((Math.exp(mean(best.one[4].map(Math.abs))) - 1) * 100) };
}
export const forecastView: View = {
  id: 'forecast', group: 'Search Console', label: 'Where clicks are heading', question: 'How many clicks can I expect if nothing changes?', free: true, needsSite: true,
  fields: [{ id: 'pages', kind: 'lines', what: 'address', max: 200, label: 'Only these pages (optional)', example: '/guides/*', help: 'Leave empty for the whole site. A star at the end means everything in that folder.' }],
  title: a => `${siteTitle(a.siteUrl)}${(a.pages as string[] | null)?.length ? `, ${(a.pages as string[]).slice(0, 2).join(', ')}${(a.pages as string[]).length > 2 ? ' and more' : ''}` : ''}`, plan: () => [],
  run: async (a, ctx) => {
    const some = (a.pages as string[] | null)?.length ? pageMatcher(a.pages as string[], a.siteUrl!) : null;
    const held = withSite(ctx.dataDir, a.siteUrl, adb => {
      const end = lastDay(adb), first0 = (adb.db.prepare(`SELECT MIN(date) d FROM ${pageRowsFor(adb.db, end, 28).table}`).get() as { d: string }).d, p = pageRowsFor(adb.db, end, between(first0, end) + 1), n = Math.floor((between(first0, end) + 1) / 7), w = Array<number>(n).fill(0), from = back(end, n * 7 - 1);
      for (const r of adb.db.prepare(`SELECT date d, page_key k, SUM(clicks) c FROM ${p.table} WHERE date BETWEEN ? AND ? GROUP BY date, page_key`).all(from, end) as { d: string; k: string; c: number }[]) if (!some || some(r.k)) w[Math.floor(between(from, r.d) / 7)] += r.c;
      return { end, from, w, source: p.source };
    });
    if (!held) throw new Error(NO_GSC);
    const f = forecast(held.w); if ('why' in f) throw new Error(f.why);
    const four = f.total(4), all = f.total(AHEAD), last = held.w.slice(-4).reduce((x, y) => x + y, 0), at = (i: number): string => back(held.from, -i * 7), n = held.w.length, updates = await updatesOr(ctx.sources), open = (updates ?? []).filter(u => (u.to ?? '9999') >= back(held.end, 28));
    return {
      verdict: `If nothing changes, expect ${short(four.lo)} to ${short(four.hi)} clicks in the next four weeks. The last four brought ${short(last)}.`,
      facts: [{ label: 'Next 4 weeks', value: `${short(four.lo)} to ${short(four.hi)}`, kind: 'text', note: `middle ${short(four.y)}` }, { label: `Next ${AHEAD} weeks`, value: `${short(all.lo)} to ${short(all.hi)}`, kind: 'text', note: `middle ${short(all.y)}` }, { label: 'Usual miss, four weeks out', value: f.missed, kind: 'pct', note: `tested on ${f.tests} past weeks` }],
      charts: [{ label: 'Clicks a week, and the range ahead', points: [...held.w.slice(-52).map((y, i) => ({ x: at(n - Math.min(52, n) + i), y })), ...f.weeks.map((p, i) => ({ x: at(n + i), ...p }))] }],
      tables: [{ id: 'weeks', label: 'Week by week', columns: [{ key: 'week', label: 'Week starting', kind: 'text' }, { key: 'lo', label: 'Low', kind: 'num' }, { key: 'y', label: 'Middle', kind: 'num' }, { key: 'hi', label: 'High', kind: 'num' }], rows: f.weeks.map((p, i): Cell[] => [at(n + i), p.lo, p.y, p.hi]) }],
      notes: notes(`Of three simple guesses, "${f.model.name}" missed by least on this site's own past, so that one is used.`, 'The range is where 8 in 10 results would have landed, tested the same way on your past weeks. Use it, not the middle figure, when you promise something.', n < 65 && 'With under 15 months of figures, yearly seasons cannot be tested, so none are allowed for.', open.length > 0 && `Google ran the ${and(open.map(u => u.name))} in the last four weeks, so the starting level may still be moving.`, 'It knows nothing about work you plan, new competitors, or future Google updates.', held.source === 'query-attributed' && 'These figures leave out searches Google keeps private.', DASH_NOTE),
    };
  },
};
