/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type Database from 'better-sqlite3';
import type { GscClient } from './GscClient.js';
import type { GscApiRow } from './types.js';

/**
 * Clicks by how the result looked (product details, video, review stars...), by day. Search Console
 * gives the list of looks on its own, then each look's days on request; it can't be split by page in
 * the same call. A result can have several looks, so these are parts of the web total, never a sum.
 */
export const APPEARANCE_TABLE = 'gsc_appearance_totals';
const LAG_DAYS = 4;
const addDays = (date: string, n: number): string => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);

export function ensureAppearanceSchema(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS ${APPEARANCE_TABLE} (
    appearance TEXT NOT NULL, date TEXT NOT NULL, clicks INTEGER NOT NULL, impressions INTEGER NOT NULL, position REAL,
    PRIMARY KEY (appearance, date)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS gsc_appearance_state (id INTEGER PRIMARY KEY CHECK (id = 1), start_date TEXT NOT NULL, end_date TEXT NOT NULL);`);
}

/** Free. Failing here never touches the web data, and an empty reply is recorded as "none", not as a fault. */
export async function syncAppearance(
  db: Database.Database, gsc: Pick<GscClient, 'fetchSearchAnalytics'>, siteUrl: string, o: { endDate: string; retentionStart: string; signal: AbortSignal },
): Promise<{ looks: number; rows: number; error?: string }> {
  ensureAppearanceSchema(db);
  try {
    const state = db.prepare('SELECT start_date s, end_date e FROM gsc_appearance_state').get() as { s: string; e: string } | undefined;
    const from = state ? addDays(state.e, -LAG_DAYS) : o.retentionStart;
    if (from > o.endDate) return { looks: 0, rows: 0 };
    const looks: string[] = [], rows: [string, GscApiRow][] = [];
    await gsc.fetchSearchAnalytics(siteUrl, { startDate: from, endDate: o.endDate, dimensions: ['searchAppearance'] }, o.signal, ({ rows: r }) => { for (const x of r) if (x.keys?.[0]) looks.push(x.keys[0]); });
    for (const look of looks) {
      // A look first seen now has a past of its own: fetch all of it.
      const known = !!db.prepare(`SELECT 1 FROM ${APPEARANCE_TABLE} WHERE appearance = ? LIMIT 1`).get(look);
      await gsc.fetchSearchAnalytics(siteUrl, { startDate: known ? from : o.retentionStart, endDate: o.endDate, dimensions: ['date'], filters: [{ dimension: 'searchAppearance', expression: look }] }, o.signal, ({ rows: r }) => { for (const x of r) rows.push([look, x]); });
    }
    if (o.signal.aborted) return { looks: 0, rows: 0 };
    db.transaction(() => {
      db.prepare(`DELETE FROM ${APPEARANCE_TABLE} WHERE date >= ? AND date <= ?`).run(from, o.endDate);
      const put = db.prepare(`INSERT OR REPLACE INTO ${APPEARANCE_TABLE} VALUES (?,?,?,?,?)`);
      for (const [look, x] of rows) if (x.keys?.[0]) put.run(look, x.keys[0], x.clicks ?? 0, x.impressions ?? 0, x.position ?? null);
      db.prepare('INSERT OR REPLACE INTO gsc_appearance_state VALUES (1,?,?)').run(state?.s ?? from, state && state.e > o.endDate ? state.e : o.endDate);
    })();
    return { looks: looks.length, rows: rows.length };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error(`[gsc-sync] ${siteUrl}: result types not updated: ${error}`);
    return { looks: 0, rows: 0, error };
  }
}

export interface AppearanceRow { look: string; clicks: number; impressions: number; prevClicks: number | null; prevImpressions: number | null }
/** The `days` ending at `to`, with the window before. Null = never synced; [] = synced, and Google reported none. */
export function appearanceTotals(db: Database.Database, to: string, days: number): AppearanceRow[] | null {
  try {
    const s = db.prepare('SELECT start_date s FROM gsc_appearance_state').get() as { s: string } | undefined;
    if (!s) return null;
    const from = addDays(to, -(days - 1)), pFrom = addDays(from, -days), whole = s.s <= pFrom;
    return (db.prepare(`SELECT appearance look, SUM(CASE WHEN date >= @from THEN clicks ELSE 0 END) clicks, SUM(CASE WHEN date >= @from THEN impressions ELSE 0 END) impressions,
      SUM(CASE WHEN date < @from THEN clicks ELSE 0 END) prevClicks, SUM(CASE WHEN date < @from THEN impressions ELSE 0 END) prevImpressions
      FROM ${APPEARANCE_TABLE} WHERE date BETWEEN @pFrom AND @to GROUP BY 1 ORDER BY 2 DESC, 3 DESC`).all({ from, pFrom, to }) as AppearanceRow[])
      .map(r => (whole ? r : { ...r, prevClicks: null, prevImpressions: null }));
  } catch { return null; }
}
