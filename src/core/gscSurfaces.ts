/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type Database from 'better-sqlite3';
import type { GscClient } from './GscClient.js';
import type { GscApiRow } from './types.js';
import { urlKey, type UrlKeyOptions } from './url-key.js';
import { PAGE_ROWS, pageTotalsRange } from './gscPageTotals.js';

/**
 * Google's other search surfaces, by date and page: its AI features (AI Overviews and AI Mode), Lens
 * and image search, Discover, Google News, and the Images, Videos and News tabs. Search Console serves them from the same endpoint as web search, but
 * without queries or an average position, so they have a table of their own.
 *
 * The AI figures are the part of web search that came from AI features: they are INSIDE the web totals
 * (gsc_page_totals), never to be added to them. Lens / image and Discover are separate search types.
 */
export const SURFACE_TABLE = 'gsc_surface_totals';
/** Google's AI data starts here (Search Analytics API reference, checked 22 Dec 2026). */
export const AI_DATA_START = '2026-05-18';
export type SurfaceId = 'ai_web' | 'ai_visual' | 'ai_discover' | 'visual' | 'discover' | 'image' | 'video' | 'news' | 'google_news';
export const SURFACES: { id: SurfaceId; type: string; scope?: 'generativeAi' }[] = [
  { id: 'ai_web', type: 'web', scope: 'generativeAi' },
  { id: 'ai_visual', type: 'webMultimodal', scope: 'generativeAi' },
  { id: 'ai_discover', type: 'discover', scope: 'generativeAi' },
  { id: 'visual', type: 'webMultimodal' },
  { id: 'discover', type: 'discover' },
  { id: 'image', type: 'image' },
  { id: 'video', type: 'video' },
  { id: 'news', type: 'news' },
  { id: 'google_news', type: 'googleNews' },
];
/** Days re-pulled before the last stored one: Google restates the most recent days. */
const LAG_DAYS = 4;
const addDays = (date: string, n: number): string => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);

export function ensureSurfaceSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${SURFACE_TABLE} (
      surface TEXT NOT NULL,
      date TEXT NOT NULL,
      page TEXT NOT NULL,
      page_key TEXT,
      clicks INTEGER NOT NULL DEFAULT 0,
      impressions INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (surface, date, page)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS gsc_surface_state (surface TEXT PRIMARY KEY, synced_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_gst_key ON ${SURFACE_TABLE}(surface, page_key, date, clicks, impressions);
  `);
}

/** The surfaces Google has answered for. One with no rows had no visitors; one missing here is not known. */
export function surfacesSynced(db: Database.Database): Set<SurfaceId> {
  try { return new Set((db.prepare(`SELECT surface s FROM gsc_surface_state UNION SELECT DISTINCT surface FROM ${SURFACE_TABLE}`).all() as { s: SurfaceId }[]).map(r => r.s)); } catch { return new Set(); }
}

export interface SurfaceSyncResult { rows: Partial<Record<SurfaceId, number>>; errors: Partial<Record<SurfaceId, string>> }

/**
 * Fetch each surface from its last stored day (less the lag) to `endDate`, or from the start of Google's
 * data on the first run. One surface failing never touches the others or the web data. Each lands in one
 * transaction after its whole fetch, so a failure or a cancel leaves the stored days as they were.
 */
export async function syncSurfaces(
  db: Database.Database, gsc: Pick<GscClient, 'fetchSearchAnalytics'>, siteUrl: string,
  o: { endDate: string; retentionStart: string; hostForm: UrlKeyOptions['hostForm']; signal: AbortSignal; update?: (p: Record<string, unknown>) => void },
): Promise<SurfaceSyncResult> {
  ensureSurfaceSchema(db);
  const out: SurfaceSyncResult = { rows: {}, errors: {} };
  db.exec('CREATE TEMP TABLE IF NOT EXISTS gst_stage (date, page, page_key, clicks, impressions)');
  const stage = db.prepare('INSERT INTO gst_stage VALUES (?,?,?,?,?)');
  const stagePage = db.transaction((rows: GscApiRow[]) => {
    for (const r of rows) {
      const [date, page] = r.keys ?? [];
      if (date && page) stage.run(date, page, urlKey(page, { hostForm: o.hostForm }), r.clicks ?? 0, r.impressions ?? 0);
    }
  });
  for (const s of SURFACES) {
    if (o.signal.aborted) break;
    db.exec('DELETE FROM gst_stage');
    const max = (db.prepare(`SELECT MAX(date) d FROM ${SURFACE_TABLE} WHERE surface = ?`).get(s.id) as { d: string | null }).d;
    const first = s.scope && AI_DATA_START > o.retentionStart ? AI_DATA_START : o.retentionStart;
    const from = max ? addDays(max, -LAG_DAYS) : first;
    if (from > o.endDate) continue;
    try {
      let n = 0;
      await gsc.fetchSearchAnalytics(siteUrl, { startDate: from, endDate: o.endDate, dimensions: ['date', 'page'], searchType: s.type, ...(s.scope ? { scope: s.scope } : {}) }, o.signal, ({ rows }) => {
        stagePage(rows); n += rows.length;
        o.update?.({ siteUrl, surface: s.id, surfaceRows: n });
      });
      if (o.signal.aborted) break;
      db.transaction(() => {
        // An empty reply never clears stored days.
        if (n > 0 && max) db.prepare(`DELETE FROM ${SURFACE_TABLE} WHERE surface = ? AND date >= ? AND date <= ?`).run(s.id, from, o.endDate);
        db.prepare(`INSERT OR REPLACE INTO ${SURFACE_TABLE} (surface, date, page, page_key, clicks, impressions) SELECT ?, date, page, page_key, clicks, impressions FROM gst_stage`).run(s.id);
        db.prepare(`INSERT OR REPLACE INTO gsc_surface_state VALUES (?, datetime('now'))`).run(s.id);
      })();
      out.rows[s.id] = n;
    } catch (e) {
      out.errors[s.id] = e instanceof Error ? e.message : String(e);
      console.error(`[gsc-sync] ${siteUrl}: ${s.id} not updated: ${out.errors[s.id]}`);
    }
  }
  db.exec('DELETE FROM gst_stage');
  return out;
}

/** `known` false: Google has not been asked, or did not answer. Its zeros mean nothing then. */
export interface SurfaceTotals { known: boolean; clicks: number; impressions: number; prevClicks: number | null; prevImpressions: number | null }
export interface AiPage {
  url: string; aiClicks: number; aiImpressions: number;
  /** AI impressions the window before; null when that window isn't stored. */
  prevAiImpressions: number | null;
  /** All web impressions and clicks of the page (AI included); null when its page totals aren't stored. */
  webClicks: number | null; webImpressions: number | null;
}
export interface AiSearch {
  from: string; to: string; days: number;
  /** Every web click and impression in the window, AI included. Null when page totals don't cover it. */
  web: { clicks: number; impressions: number } | null;
  surfaces: Record<SurfaceId, SurfaceTotals>;
  /** Up to 90 days: clicks from AI features beside the rest of web search. */
  daily: { date: string; ai: number; aiImpressions: number; other: number | null }[];
  pages: AiPage[];
}

const EDGE = 3;
/** Do the stored page totals cover this window (Google may lack a row for an edge day)? */
const webCovers = (r: { min: string | null; max: string | null }, from: string, to: string): boolean => !!r.min && !!r.max && r.min <= addDays(from, EDGE) && r.max >= addDays(to, -EDGE);

/** The AI, visual and Discover figures for the `days` ending at `to`; null when none were ever synced. */
export function buildAiSearch(db: Database.Database, to: string, days: number, topPages = 50): AiSearch | null {
  let range: { min: string | null; max: string | null };
  try { range = db.prepare(`SELECT MIN(date) min, MAX(date) max FROM ${SURFACE_TABLE}`).get() as typeof range; } catch { return null; }
  if (!range.min || !range.max) return null;
  const end = range.max < to ? range.max : to;
  const from = addDays(end, -(days - 1)), pFrom = addDays(from, -days), pTo = addDays(from, -1);
  const sum = db.prepare(`SELECT COALESCE(SUM(clicks),0) c, COALESCE(SUM(impressions),0) i FROM ${SURFACE_TABLE} WHERE surface = ? AND date BETWEEN ? AND ?`);
  // Each surface's history starts on its own date (Lens later than AI), so a comparison needs that
  // surface's own first day, not the table's.
  const firstDay = db.prepare(`SELECT MIN(date) d FROM ${SURFACE_TABLE} WHERE surface = ?`);
  const reaches = (id: SurfaceId): boolean => { const d = (firstDay.get(id) as { d: string | null }).d; return !!d && d <= addDays(pFrom, EDGE); };
  const asked = surfacesSynced(db);
  const totals = (id: SurfaceId): SurfaceTotals => {
    const now = sum.get(id, from, end) as { c: number; i: number };
    const hasPrev = reaches(id);
    const prev = hasPrev ? sum.get(id, pFrom, pTo) as { c: number; i: number } : null;
    return { known: asked.has(id) || now.i > 0, clicks: now.c, impressions: now.i, prevClicks: prev?.c ?? null, prevImpressions: prev?.i ?? null };
  };
  const pt = pageTotalsRange(db);
  const covered = webCovers(pt, from, end);
  const web = covered ? db.prepare(`SELECT COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(impressions),0) impressions FROM ${PAGE_ROWS} WHERE date BETWEEN ? AND ?`).get(from, end) as { clicks: number; impressions: number } : null;
  const dFrom = addDays(end, -89);
  const other = new Map((db.prepare(`SELECT date d, SUM(clicks) c FROM ${PAGE_ROWS} WHERE date BETWEEN ? AND ? GROUP BY date`).all(dFrom, end) as { d: string; c: number }[]).map(r => [r.d, r.c]));
  const daily = (db.prepare(`SELECT date d, SUM(clicks) c, SUM(impressions) i FROM ${SURFACE_TABLE} WHERE surface = 'ai_web' AND date BETWEEN ? AND ? GROUP BY date ORDER BY date`).all(dFrom, end) as { d: string; c: number; i: number }[])
    .map(r => ({ date: r.d, ai: r.c, aiImpressions: r.i, other: other.has(r.d) ? Math.max(0, other.get(r.d)! - r.c) : null }));
  const prevKnown = reaches('ai_web');
  const pages = (db.prepare(`
    WITH a AS (SELECT page_key k, MIN(page) url, SUM(clicks) c, SUM(impressions) i FROM ${SURFACE_TABLE} WHERE surface = 'ai_web' AND date BETWEEN @from AND @end GROUP BY page_key ORDER BY i DESC LIMIT @n)
    SELECT a.url, a.c aiClicks, a.i aiImpressions,
      (SELECT COALESCE(SUM(impressions),0) FROM ${SURFACE_TABLE} p WHERE p.surface = 'ai_web' AND p.page_key = a.k AND p.date BETWEEN @pFrom AND @pTo) prevAiImpressions,
      (SELECT SUM(clicks) FROM ${PAGE_ROWS} w WHERE w.page_key = a.k AND w.date BETWEEN @from AND @end) webClicks,
      (SELECT SUM(impressions) FROM ${PAGE_ROWS} w WHERE w.page_key = a.k AND w.date BETWEEN @from AND @end) webImpressions
    FROM a ORDER BY a.i DESC`).all({ from, end, pFrom, pTo, n: topPages }) as AiPage[])
    .map(p => ({ ...p, prevAiImpressions: prevKnown ? p.prevAiImpressions : null, ...(covered ? {} : { webClicks: null, webImpressions: null }) }));
  const surfaces = Object.fromEntries(SURFACES.map(s => [s.id, totals(s.id)])) as Record<SurfaceId, SurfaceTotals>;
  return { from, to: end, days, web, surfaces, daily, pages };
}

/**
 * Per page over the window ending at `to`: its web clicks and impressions, and the part of them from AI
 * features. Null when the stored AI days don't cover the window.
 */
export function aiByPage(db: Database.Database, to: string, days: number): Map<string, { clicks: number; impressions: number; webClicks: number; webImpressions: number }> | null {
  try {
    const from = addDays(to, -(days - 1));
    const r = db.prepare(`SELECT MIN(date) min, MAX(date) max FROM ${SURFACE_TABLE} WHERE surface = 'ai_web'`).get() as { min: string | null; max: string | null };
    if (!webCovers(r, from, to)) return null;
    const rows = db.prepare(`SELECT page_key k, SUM(clicks) c, SUM(impressions) i FROM ${SURFACE_TABLE} WHERE surface = 'ai_web' AND date BETWEEN ? AND ? GROUP BY page_key`).all(from, to) as { k: string; c: number; i: number }[];
    const ai = new Map(rows.map(x => [x.k, x]));
    const web = db.prepare(`SELECT page_key k, SUM(clicks) c, SUM(impressions) i FROM ${PAGE_ROWS} WHERE date BETWEEN ? AND ? GROUP BY page_key`).all(from, to) as { k: string; c: number; i: number }[];
    return new Map(web.map(x => [x.k, { clicks: Math.min(ai.get(x.k)?.c ?? 0, x.c), impressions: Math.min(ai.get(x.k)?.i ?? 0, x.i), webClicks: x.c, webImpressions: x.i }]));
  } catch { return null; } // a database this version never synced
}
