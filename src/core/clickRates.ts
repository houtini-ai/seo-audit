/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */
import type Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import path from 'node:path';
import Sqlite from 'better-sqlite3';
import { brandPredicate, loadBrandQueries } from './brand.js';
import { expectedCtr } from './ctrModel.js';
import { gscFreshness } from './gscFreshness.js';
import { aiByPage } from './gscSurfaces.js';

/**
 * The share of people who click a result, by its place, measured on this site's own searches. The usual
 * published curve says 28% for first place. On our own sites it is 1% to 5%, because Google's own answers,
 * ads and shopping results take the rest, so clicks promised from the published curve were several
 * times too many.
 *
 * Google's AI answers change it most, so where the site has enough data there is a curve for each of four
 * groups of pages, by the share of a page's impressions that were inside Google's AI features. On one of our
 * sites first place earns about four times as much in the lowest group as in the highest: being named in
 * an AI Overview counts as a high place, and few click it.
 *
 * Rules, all stated to the reader:
 *  - 90 days, searches without the site's name (people who type the name click whatever the place).
 *  - No one search may be more than a twentieth of a place's figures.
 *  - A place with under 1,000 impressions or 50 searches is filled in from the others: the curve above
 *    it, scaled by how these pages do where they were measured. Places 11 to 20 are measured as one.
 *  - A lower place never gets a higher rate than the one above it, nor a page shown more in AI answers
 *    than one shown less.
 *  - Under three measured places or 100 clicks, the published curve is used as it is.
 */
export type RateSource = 'own' | 'published';
export interface RatePoint { position: number; rate: number; published: number; searches: number; impressions: number; clicks: number; measured: boolean }
/** Pages by the share of their impressions that were in Google's AI features. */
export const AI_GROUPS = [{ from: 0, label: 'under 5%' }, { from: 0.05, label: '5% to 20%' }, { from: 0.2, label: '20% to 50%' }, { from: 0.5, label: 'half or more' }] as const;
/** A results page seen with an AI Overview is treated at least like the group AI shows often. */
const SEEN_GROUP = 2;
export interface AiCurve { group: number; label: string; points: RatePoint[] }
export interface ClickRates {
  /** The share that clicks at a place, 0 to 1. `group`: an AI_GROUPS index, where it is known. */
  at: (position: number, group?: number | null) => number;
  /** The AI group of a page, or null when the site has no curve by group. */
  groupOf: (pageKey: string | null | undefined, seen?: boolean | null) => number | null;
  /** The same for a share held by the caller; `seen` is whether an AI Overview was on the results page when it was read. */
  groupFor: (share: number | null | undefined, seen?: boolean | null) => number | null;
  source: RateSource; from: string | null; to: string | null; points: RatePoint[];
  /** A curve for each AI group, empty when there is too little to split. */
  byAi: AiCurve[];
}
export const RATE_DAYS = 90, PAGE_TWO = 11;
const MIN_IMPRESSIONS = 1000, MIN_SEARCHES = 50, MIN_PLACES = 3, MIN_CLICKS = 100, MOST_SHARE = 0.05, PRIOR = 500;
/** A group needs this many clicks expected of it before it is said to differ from the rest. */
const MIN_GROUP_CLICKS = 50;

export const PUBLISHED: ClickRates = { at: p => expectedCtr(p), groupOf: () => null, groupFor: () => null, source: 'published', from: null, to: null, points: [], byAi: [] };

export interface Measured { position: number; searches: number; impressions: number; clicks: number; /** After no one search may count for more than its share. */ evenImpressions: number; evenClicks: number }
const enough = (r: Measured | undefined): r is Measured => !!r && r.impressions >= MIN_IMPRESSIONS && r.searches >= MIN_SEARCHES;
/** A curve that keeps to `base` where little was measured and to the measurements where much was. */
function curve(rows: Measured[], base: (position: number) => number, scale: number): RatePoint[] {
  const by = new Map(rows.map(r => [r.position, r]));
  const points: RatePoint[] = Array.from({ length: PAGE_TWO }, (_, i) => {
    const position = i + 1, r = by.get(position), prior = base(position) * scale, measured = enough(r);
    return { position, published: expectedCtr(position), measured, searches: r?.searches ?? 0, impressions: r?.impressions ?? 0, clicks: r?.clicks ?? 0, rate: measured ? (r!.evenClicks + prior * PRIOR) / (r!.evenImpressions + PRIOR) : prior };
  });
  neverRise(points);
  return points;
}
/** Neighbours in the wrong order share their weighted average, so the rates never rise along the list. */
function neverRise(points: RatePoint[]): void {
  const runs: { rate: number; weight: number; n: number }[] = [];
  for (const p of points) {
    runs.push({ rate: p.rate, weight: p.measured ? p.impressions : PRIOR, n: 1 });
    while (runs.length > 1 && runs[runs.length - 2].rate < runs[runs.length - 1].rate) {
      const b = runs.pop()!, a = runs.pop()!, weight = a.weight + b.weight;
      runs.push({ rate: (a.rate * a.weight + b.rate * b.weight) / weight, weight, n: a.n + b.n });
    }
  }
  let i = 0;
  for (const r of runs) for (let k = 0; k < r.n; k++) points[i++].rate = Math.min(1, r.rate);
}
const sum = (l: Measured[], f: (r: Measured) => number): number => l.reduce((s, r) => s + f(r), 0);
/** The site's curve from what was measured at each place, or null when there is too little to go on. */
export function curveFrom(rows: Measured[]): RatePoint[] | null {
  const good = rows.filter(r => r.position < PAGE_TWO && enough(r));
  if (good.length < MIN_PLACES || sum(rows, r => r.clicks) < MIN_CLICKS) return null;
  return curve(rows, expectedCtr, sum(good, r => r.evenClicks) / sum(good, r => r.evenImpressions * expectedCtr(r.position)));
}
/** One curve for each AI group, held against the site's own curve. Fewer than two groups that can be judged: none. */
export function aiCurves(rows: (Measured & { group: number })[], own: RatePoint[]): AiCurve[] {
  const at = reader(own), out = AI_GROUPS.map((g, group) => {
    const l = rows.filter(r => r.group === group), due = sum(l, r => r.evenImpressions * at(r.position)), judged = due >= MIN_GROUP_CLICKS;
    return { group, label: g.label, judged, points: judged ? curve(l, at, sum(l, r => r.evenClicks) / due) : own.map(p => ({ ...p, measured: false, searches: 0, impressions: 0, clicks: 0 })) };
  });
  if (out.filter(g => g.judged).length < 2) return [];
  // More time in AI answers never means a higher rate, nor does a lower place: groups in the wrong order are
  // noise and share an average. The two rules can undo each other, so they take turns, and the last word is the lower rate.
  for (let turn = 0; turn < 5; turn++) { for (let p = 0; p < PAGE_TWO; p++) neverRise(out.map(g => g.points[p])); for (const g of out) neverRise(g.points); }
  for (const [g, x] of out.entries()) for (const [p, point] of x.points.entries()) point.rate = Math.min(point.rate, p ? x.points[p - 1].rate : 1, g ? out[g - 1].points[p].rate : 1);
  return out.map(({ judged: _j, ...g }) => g);
}
/** Places between two whole numbers are read off the line between them, as an average place is seldom whole. */
export const reader = (points: RatePoint[]) => (position: number): number => {
  const p = Math.max(1, Math.min(PAGE_TWO, position)), lo = Math.floor(p), hi = Math.min(PAGE_TWO, lo + 1);
  return points[lo - 1].rate + (points[hi - 1].rate - points[lo - 1].rate) * (p - lo);
};
const groupOfShare = (share: number): number => AI_GROUPS.reduce((g, x, i) => (share >= x.from ? i : g), 0);

export function ensureClickRateSchema(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS click_rate (
    gsc_end TEXT NOT NULL,                                -- the last day measured
    ai_group INTEGER NOT NULL,                            -- -1 all pages, else AI_GROUPS: how often Google's AI shows the page
    position INTEGER NOT NULL,                            -- 11 is places 11 to 20
    basis TEXT NOT NULL,                                  -- whose names were left out, and the rules' version
    source TEXT NOT NULL, rate REAL NOT NULL, published REAL NOT NULL, measured INTEGER NOT NULL,
    searches INTEGER NOT NULL, impressions INTEGER NOT NULL, clicks INTEGER NOT NULL, computed_at TEXT NOT NULL,
    PRIMARY KEY (gsc_end, ai_group, position)
  )`);
}
const RULES = 4, ALL = -1;
const dayBefore = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);

/** What each place earned, for all pages or for each AI group (temp.ai_share holds the pages' shares). */
function measure(db: Database.Database, end: string, named: boolean, split: boolean): (Measured & { group: number })[] {
  const group = split ? `CASE ${AI_GROUPS.slice(1).map((g, i) => ({ g, i })).reverse().map(({ g, i }) => `WHEN COALESCE(a.share, 0) >= ${g.from} THEN ${i + 1}`).join(' ')} ELSE 0 END` : `${ALL}`;
  return db.prepare(`WITH s AS (
      SELECT g.query q, ${group} grp, CASE WHEN g.position < 10.5 THEN MAX(1, CAST(ROUND(g.position) AS INTEGER)) ELSE ${PAGE_TWO} END p, SUM(g.impressions) i, SUM(g.clicks) c
      FROM gsc_rows g ${split ? 'LEFT JOIN temp.ai_share a ON a.page_key = g.page_key' : ''}
      WHERE g.query IS NOT NULL AND g.date > date(@end, '-${RATE_DAYS} days') AND g.date <= @end AND g.position < 20.5 ${named ? `AND NOT (${brandPredicate('g.query')})` : ''}
      GROUP BY q, grp, p
    ), r AS (SELECT grp, p, i, ROW_NUMBER() OVER w n, SUM(i) OVER w run, SUM(i) OVER (PARTITION BY grp, p) total FROM s WHERE i > 0 WINDOW w AS (PARTITION BY grp, p ORDER BY i DESC ROWS UNBOUNDED PRECEDING))
    -- The cap holds after capping: with the n biggest held at it, they and the rest make a total it is a share of.
    , t AS (SELECT grp, p, MAX(MIN(i), MIN(total * ${MOST_SHARE}, MIN(CASE WHEN n * ${MOST_SHARE} < 0.999 THEN (total - run) * ${MOST_SHARE} / (1 - n * ${MOST_SHARE}) ELSE total END))) most FROM r GROUP BY grp, p)
    SELECT s.grp "group", s.p position, COUNT(*) searches, SUM(s.i) impressions, SUM(s.c) clicks, SUM(MIN(s.i, t.most)) evenImpressions, SUM(s.c * MIN(1.0, t.most / s.i)) evenClicks
    FROM s JOIN t ON t.p = s.p AND t.grp = s.grp WHERE s.i > 0 GROUP BY s.grp, s.p ORDER BY s.grp, s.p`).all({ end }) as (Measured & { group: number })[];
}

const held = new WeakMap<Database.Database, { key: string; rates: ClickRates }>();
/**
 * This site's click rates, worked out once for each day Search Console data ends on, and kept.
 * Fills temp.ai_share (page_key, share) on this connection for readers that join it.
 */
export function clickRates(db: Database.Database, siteUrl: string): ClickRates {
  db.exec('CREATE TEMP TABLE IF NOT EXISTS ai_share (page_key TEXT PRIMARY KEY, share REAL NOT NULL)');
  const end = gscFreshness(db).effectiveMax;
  if (!end) return PUBLISHED;
  const brand = loadBrandQueries(db, siteUrl), ai = aiByPage(db, end, RATE_DAYS), basis = `${RULES}|${brand ? `${brand.token}:${brand.queries}` : ''}|${ai ? 'ai' : ''}`, key = `${end}|${basis}`;
  const was = held.get(db);
  if (was?.key === key) return was.rates;
  const shares = new Map([...(ai ?? [])].filter(([, v]) => v.webImpressions > 0).map(([k, v]) => [k, v.impressions / v.webImpressions]));
  const put = db.prepare('INSERT OR REPLACE INTO temp.ai_share (page_key, share) VALUES (?, ?)');
  db.transaction(() => { db.exec('DELETE FROM temp.ai_share'); for (const [k, s] of shares) put.run(k, s); })();

  ensureClickRateSchema(db);
  type Row = Omit<RatePoint, 'measured'> & { group: number; source: RateSource; measured: number };
  let rows = db.prepare(`SELECT ai_group "group", position, rate, published, searches, impressions, clicks, measured, source FROM click_rate WHERE gsc_end = ? AND basis = ? ORDER BY ai_group, position`).all(end, basis) as Row[];
  if (!rows.length) {
    const all = measure(db, end, !!brand, false), own = curveFrom(all), by = new Map(all.map(r => [r.position, r]));
    const site = own ?? Array.from({ length: PAGE_TWO }, (_, i): RatePoint => { const r = by.get(i + 1), rate = expectedCtr(i + 1); return { position: i + 1, rate, published: rate, measured: false, searches: r?.searches ?? 0, impressions: r?.impressions ?? 0, clicks: r?.clicks ?? 0 }; });
    const groups = own && ai ? aiCurves(measure(db, end, !!brand, true), own) : [];
    rows = [{ group: ALL, points: site }, ...groups].flatMap(g => g.points.map((p): Row => ({ ...p, group: g.group, measured: p.measured ? 1 : 0, source: own ? 'own' : 'published' })));
    try {
      const save = db.prepare(`INSERT INTO click_rate (gsc_end, ai_group, position, basis, source, rate, published, measured, searches, impressions, clicks, computed_at) VALUES (@end, @group, @position, @basis, @source, @rate, @published, @measured, @searches, @impressions, @clicks, datetime('now'))`);
      db.transaction(() => { db.prepare('DELETE FROM click_rate WHERE gsc_end = ?').run(end); for (const r of rows) save.run({ ...r, end, basis }); })();
    } catch (e) { console.error(`[click rates] not saved: ${e instanceof Error ? e.message : String(e)}`); }
  }
  const pointsOf = (group: number): RatePoint[] => rows.filter(r => r.group === group).map(({ source: _s, group: _g, ...r }) => ({ ...r, measured: !!r.measured }));
  const points = pointsOf(ALL), from = dayBefore(end, RATE_DAYS - 1), window = { from, to: end, points };
  let rates: ClickRates = { ...PUBLISHED, ...window };
  if (rows[0].source === 'own') {
    const byAi = AI_GROUPS.map((g, group) => ({ group, label: g.label, points: pointsOf(group) })).filter(g => g.points.length === PAGE_TWO);
    const all = reader(points), each = byAi.map(g => reader(g.points));
    const groupFor: ClickRates['groupFor'] = (share, seen) => (!byAi.length || (share == null && seen == null) ? null : seen === false ? 0 : Math.max(groupOfShare(share ?? 0), seen ? SEEN_GROUP : 0));
    rates = {
      ...window, source: 'own', byAi, groupFor,
      at: (p, group) => (group == null || !each[group] ? all : each[group])(p),
      groupOf: (k, seen) => groupFor(k == null ? null : shares.get(k), seen),
    };
  }
  held.set(db, { key, rates });
  return rates;
}
/** What the dashboard is sent. */
export const ratesPayload = (r: ClickRates) => ({ source: r.source, from: r.from, to: r.to, points: r.points, byAi: r.byAi });

/** Searches whose results page was read in the last 90 days, and whether it held an AI Overview. Read only: nothing is looked up. */
export function answersSeen(dataDir: string, locations: number[]): Map<string, boolean> {
  const file = path.join(dataDir, '_research.db'), out = new Map<string, boolean>();
  if (!existsSync(file) || !locations.length) return out;
  try {
    const db = new Sqlite(file, { readonly: true });
    try {
      // `complete` = the AI Overview was waited for: a page read without it can't say there was none.
      for (const r of db.prepare(`SELECT keyword, json_extract(data, '$.ai.present') present FROM research_serp WHERE complete = 1 AND fetched_at >= ? AND location_code IN (${locations.map(() => '?').join(',')}) ORDER BY fetched_at`)
        .iterate(new Date(Date.now() - RATE_DAYS * 86400000).toISOString(), ...locations) as Iterable<{ keyword: string; present: number | null }>) if (r.present != null) out.set(r.keyword.toLowerCase(), !!r.present);
    } finally { db.close(); }
  } catch (e) { console.error(`[click rates] results pages not read: ${e instanceof Error ? e.message : String(e)}`); }
  return out;
}
