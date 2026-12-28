/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * gscSiteTotals - Google's own totals per day for the whole site: the number at the top of Search Console.
 *
 * Added up from its pages (gsc_page_totals), a site counts a results page once for every page of its own on
 * it. That is close where one page shows at a time, and 17% too many impressions (3% too many clicks) on a
 * shop whose category and product pages rank together. One request with a row a day, so every sync takes the
 * whole history Google keeps again.
 *
 * A figure for the SITE reads `siteRowsFor(...)`; a figure for a page stays on pageRowsFor, a search on
 * queryRowsFor. Pages can therefore add up to more than the site, as they do in Search Console.
 */
import type Database from 'better-sqlite3';
import { pageRowsFor } from './gscPageTotals.js';
import { totalsCover } from './gscQueryTotals.js';

export const SITE_TOTALS = 'gsc_site_totals';

export function ensureSiteTotalsSchema(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS ${SITE_TOTALS} (
    date TEXT PRIMARY KEY,
    search_type TEXT NOT NULL DEFAULT 'web',
    clicks INTEGER NOT NULL DEFAULT 0,
    impressions INTEGER NOT NULL DEFAULT 0,
    position REAL NOT NULL DEFAULT 0
  ) WITHOUT ROWID`);
}

/** The table for whole-site figures over the `daysBack` days ending at `to`: Google's totals, else the pages added up. */
export function siteRowsFor(db: Database.Database, to: string | null, daysBack: number): string {
  const range = (table: string): { min: string | null; max: string | null } => {
    try { return db.prepare(`SELECT (SELECT MIN(date) FROM ${table}) min, (SELECT MAX(date) FROM ${table}) max`).get() as { min: string | null; max: string | null }; } catch { return { min: null, max: null }; }
  };
  return totalsCover(range(SITE_TOTALS), range('search_analytics'), to, daysBack) ? SITE_TOTALS : pageRowsFor(db, to, daysBack).table;
}
