/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * gscQueryTotals - Google's own totals per search (date × query), the source for a SEARCH's
 * impressions and position.
 *
 * Why it exists. The main sync stores date × query × page (gsc_rows). When several pages of the site
 * appear for one search, Google counts one impression, at the best position. Added up from the rows
 * with a page, each page's impression counted and every position was averaged: a brand search Google
 * puts at 1.4 read as 3.0, and on four sites 1% to 13% of searches were more than half a place out.
 * No sum over the stored rows gets it back (per day, the most impressions and the best position was
 * measured, and is worse), so every sync also fetches date × query.
 *
 * Readers:
 *   - a search's position, impressions or clicks, and anything ranked or priced by them, reads
 *     `queryRowsFor(...)`;
 *   - anything that needs the page (which page ranks, pages competing for one search, a page's own
 *     searches) stays on gsc_rows, and takes the search's overall figures from `queryTotals(...)`.
 *
 * `queryRowsFor` picks one table per window, as pageRowsFor does: the totals when they cover it, else
 * the rows with a page, and says which. A reader comparing two windows asks once, for the earliest
 * day it reads.
 */
import type Database from 'better-sqlite3';
import { gscTotalsSource } from './gscRows.js';

export const QUERY_TOTALS = 'gsc_query_totals';
export type QueryTotalsSource = 'query-totals' | 'added-up';

/** How far back the audit's checks on searches read (28 days against the 28 before): one source for them all. */
export const QUERY_BASIS_DAYS = 56;

/** Days of slack at either end of a window: a small site has days with no named search. */
const EDGE_DAYS = 3;

/**
 * Stored by its key (date, query), with no separate row id: a window is one run of the table, and the
 * search text is held once per row. The second index finds one search's days.
 */
export function ensureQueryTotalsSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${QUERY_TOTALS} (
      date TEXT NOT NULL,
      query TEXT NOT NULL,
      search_type TEXT NOT NULL DEFAULT 'web',
      clicks INTEGER NOT NULL DEFAULT 0,
      impressions INTEGER NOT NULL DEFAULT 0,
      position REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (date, query)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_qt_query ON ${QUERY_TOTALS}(query);
  `);
}

export interface DateRange { min: string | null; max: string | null }
const rangeOf = (db: Database.Database, table: string): DateRange => {
  // Two lookups, not MIN and MAX together, which would read the whole table. No table (a read-only
  // handle on a database this version never opened) reads as empty.
  try { return db.prepare(`SELECT (SELECT MIN(date) FROM ${table}) min, (SELECT MAX(date) FROM ${table}) max`).get() as DateRange; } catch { return { min: null, max: null }; }
};
/** First and last day of the query totals; nulls when there are none. */
export const queryTotalsRange = (db: Database.Database): DateRange => rangeOf(db, QUERY_TOTALS);

const addDays = (date: string, n: number): string => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);

/**
 * Do totals over `totals` answer the `daysBack` days ending at `to`? They must reach as far as the
 * window does, or as far as the rows with a page do: on a site with 40 days of history a 90-day
 * window holds 40 days either way, and falling back would bring the wrong positions with it.
 */
export function totalsCover(totals: DateRange, rows: DateRange, to: string | null, daysBack: number): boolean {
  if (!to || !totals.min || !totals.max) return false;
  const from = addDays(to, -(daysBack - 1));
  const start = rows.min && rows.min > from ? rows.min : from, end = rows.max && rows.max < to ? rows.max : to;
  return totals.min <= addDays(start, EDGE_DAYS) && totals.max >= addDays(end, -EDGE_DAYS);
}

/** The table for per-search figures over the `daysBack` days ending at `to`, and which it is. */
export function queryRowsFor(db: Database.Database, to: string | null, daysBack: number): { table: string; source: QueryTotalsSource } {
  return totalsCover(queryTotalsRange(db), rangeOf(db, 'search_analytics'), to, daysBack)
    ? { table: QUERY_TOTALS, source: 'query-totals' }
    : { table: gscTotalsSource(db), source: 'added-up' };
}

/** The table for a search's whole stored history. */
export function lifetimeQueryRows(db: Database.Database): string {
  const { min, max } = rangeOf(db, 'search_analytics');
  return min && max ? queryRowsFor(db, max, Math.round((Date.parse(max) - Date.parse(min)) / 86400000) + 1).table : gscTotalsSource(db);
}

export interface QueryTotal { impressions: number; clicks: number; position: number | null }
/**
 * For a reader that works per page and also shows the search's overall figures: Google's totals for
 * one search over a window, or null when they are not held (the caller then keeps its own sum).
 * `daysBack` is how far back the caller reads in all, `skip` leaves out the latest days (an earlier window).
 */
export function queryTotals(db: Database.Database, to: string | null, daysBack: number): ((query: string, window?: { days: number; skip?: number }) => QueryTotal | null) | null {
  if (queryRowsFor(db, to, daysBack).source !== 'query-totals') return null;
  const one = db.prepare(`SELECT SUM(impressions) impressions, SUM(clicks) clicks, SUM(position * impressions) * 1.0 / NULLIF(SUM(impressions), 0) position
    FROM ${QUERY_TOTALS} WHERE query = ? AND date >= ? AND date <= ?`);
  return (query, { days, skip = 0 } = { days: daysBack }) => {
    const r = one.get(query, addDays(to!, -(skip + days - 1)), addDays(to!, -skip)) as { impressions: number | null; clicks: number | null; position: number | null };
    return r.impressions == null ? null : { impressions: r.impressions, clicks: r.clicks ?? 0, position: r.position };
  };
}

/** Every search's totals over the `days` days ending at `to`, for a reader that goes through them all; null when not held. */
export function queryTotalsMap(db: Database.Database, to: string | null, days: number): Map<string, QueryTotal> | null {
  if (queryRowsFor(db, to, days).source !== 'query-totals') return null;
  const out = new Map<string, QueryTotal>();
  for (const { query, ...r } of db.prepare(`SELECT query, SUM(impressions) impressions, SUM(clicks) clicks, SUM(position * impressions) * 1.0 / NULLIF(SUM(impressions), 0) position
    FROM ${QUERY_TOTALS} WHERE date >= ? AND date <= ? GROUP BY query`).iterate(addDays(to!, -(days - 1)), to) as Iterable<QueryTotal & { query: string }>) out.set(query, r);
  return out;
}
