/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type Database from 'better-sqlite3';
import { PAGE_ROWS, pageTotalsRange } from './gscPageTotals.js';
import { AuditDatabase } from './AuditDatabase.js';
import { GscClient } from './GscClient.js';
import { dbPathFor } from './paths.js';
import { urlKey, hostFormForProperty } from './url-key.js';

export interface InspectResult {
  siteUrl: string;
  inspected: number;
  failed: number;
  /** Set when the run stopped early: the API refused several URLs in a row (quota or permission). */
  stopped?: string;
}

/** Consecutive quota / permission refusals after which the run stops instead of retrying every URL. */
export const INSPECT_MAX_CONSECUTIVE_REFUSALS = 3;

/** 429 (quota) and 401/403 (no access to the property) fail every later URL the same way. */
function isRefusal(err: unknown): boolean {
  const e = err as { code?: unknown; status?: unknown; response?: { status?: unknown } } | null;
  const status = Number(e?.response?.status ?? e?.status ?? e?.code);
  if (status === 429) return true;
  return /quota|rate limit/i.test(err instanceof Error ? err.message : String(err));
}

/** A 401/403: no access to the property — or just to this URL (one outside the property answers 403 too). */
function isAuthError(err: unknown): boolean {
  const e = err as { code?: unknown; status?: unknown; response?: { status?: unknown } } | null;
  const status = Number(e?.response?.status ?? e?.status ?? e?.code);
  if (status === 401 || status === 403) return true;
  return /permission|forbidden|unauthori[sz]ed/i.test(err instanceof Error ? err.message : String(err));
}
/** Permission errors only stop the run when nothing has been inspected and this many URLs in a row
 *  were refused: a few URLs outside the property must not end a run that would otherwise work. */
const INSPECT_MAX_LEADING_AUTH_ERRORS = 10;

export interface Look { verdict: string | null; state: string | null; canonical: string | null }
/** What to remember between two looks at a page. A first look, or an answer Google left empty, changes nothing. */
export function changesBetween(was: Look | null, now: Look, key: (u: string) => string): { kind: 'Dropped' | 'Indexed' | 'Now redirects' | 'Address replaced'; was: string | null; now: string | null }[] {
  if (!was?.verdict || !now.verdict) return [];
  const out: ReturnType<typeof changesBetween> = [], a = was.verdict === 'PASS', b = now.verdict === 'PASS';
  if (a !== b) out.push({ kind: b ? 'Indexed' : /redirect/i.test(now.state ?? '') ? 'Now redirects' : 'Dropped', was: was.state, now: now.state });
  if (was.canonical && now.canonical && key(was.canonical) !== key(now.canonical)) out.push({ kind: 'Address replaced', was: was.canonical, now: now.canonical });
  return out;
}
function logChange(db: Database.Database, key: string, url: string, now: Look, keyOf: (u: string) => string): void {
  const was = db.prepare('SELECT verdict, coverage_state state, google_canonical canonical FROM url_inspection WHERE url_key = ?').get(key) as Look | undefined;
  const put = db.prepare('INSERT INTO inspection_change (url_key, url, kind, was, now) VALUES (?,?,?,?,?)');
  for (const c of changesBetween(was ?? null, now, keyOf)) put.run(key, url, c.kind, c.was, c.now);
}

/** Google allows 600 a minute for a site. Five at a time is about 45. */
const INSPECT_AT_ONCE = 5;
const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));

/**
 * Sampled GSC URL Inspection pass → url_inspection table. The API is quota-limited
 * (~2k/day, ~600/min per site), so we inspect priority URLs only: top pages by GSC
 * clicks if synced, else top crawled pages by in-degree.
 */
export class UrlInspector {
  constructor(private readonly gsc: GscClient, private readonly dataDir: string) {}

  private targetUrls(db: AuditDatabase, limit: number): string[] {
    const byClicks = db.db
      .prepare(
        // Page totals when synced (#118): they include pages whose clicks are all anonymised queries.
        // One address per page, its most clicked: the answer is stored per page, so inspecting http://
        // after https:// put "Page with redirect" over the page's own answer. (With MAX, SQLite takes the
        // bare column from the same row.)
        `SELECT url, MAX(c * 1e9 + i) FROM (SELECT page AS url, page_key, SUM(clicks) c, SUM(impressions) i FROM ${pageTotalsRange(db.db).max ? PAGE_ROWS : 'gsc_rows'} WHERE page IS NOT NULL
           GROUP BY page)
         GROUP BY COALESCE(page_key, url) ORDER BY SUM(c) DESC LIMIT ?`,
      )
      .all(limit) as { url: string }[];
    if (byClicks.length) return byClicks.map(r => r.url);
    const byLinks = db.db
      .prepare(`SELECT url FROM pages WHERE status_code = 200 ORDER BY inlink_count DESC LIMIT ?`)
      .all(limit) as { url: string }[];
    return byLinks.map(r => r.url);
  }

  async run(
    siteUrl: string,
    opts: { limit?: number; delayMs?: number },
    update: (p: Record<string, unknown>) => void,
    signal: AbortSignal,
  ): Promise<InspectResult> {
    const limit = Math.max(1, Math.min(opts.limit ?? 50, 500));
    const delayMs = opts.delayMs ?? 200;
    const hostForm = hostFormForProperty(siteUrl);
    const db = new AuditDatabase(dbPathFor(this.dataDir, siteUrl));
    try {
      const urls = this.targetUrls(db, limit);
      const upsert = db.db.prepare(
        `INSERT INTO url_inspection
           (url_key, url, verdict, coverage_state, indexing_state, robots_txt_state, page_fetch_state,
            last_crawl_time, google_canonical, user_canonical, crawled_as, mobile_usability, rich_results, referring_urls, inspected_at)
         VALUES (@url_key,@url,@verdict,@coverage_state,@indexing_state,@robots_txt_state,@page_fetch_state,
            @last_crawl_time,@google_canonical,@user_canonical,@crawled_as,@mobile_usability,@rich_results,@referring_urls,datetime('now'))
         ON CONFLICT(url_key) DO UPDATE SET
           verdict=excluded.verdict, coverage_state=excluded.coverage_state, indexing_state=excluded.indexing_state,
           robots_txt_state=excluded.robots_txt_state, page_fetch_state=excluded.page_fetch_state,
           last_crawl_time=excluded.last_crawl_time, google_canonical=excluded.google_canonical,
           user_canonical=excluded.user_canonical, crawled_as=excluded.crawled_as,
           mobile_usability=excluded.mobile_usability, rich_results=excluded.rich_results,
           referring_urls=excluded.referring_urls, inspected_at=datetime('now')`,
      );

      let inspected = 0;
      let failed = 0;
      let refusals = 0, authErrors = 0;
      let lastError = '';
      let stopped: string | undefined;
      // Google takes about 7 seconds an address, so the next few are asked for while one is waited on. The
      // answers are still taken in order, so the rules for stopping below see what they always saw. Nothing is
      // asked ahead until one has worked: a site with no access is refused once at a time.
      const asked = new Map<number, Promise<any>>();
      const ask = (i: number): Promise<any> => { let p = asked.get(i); if (!p) { p = this.gsc.inspectUrl(siteUrl, urls[i]); p.catch(() => { /* handled in its turn */ }); asked.set(i, p); } return p; };
      for (const [i, url] of urls.entries()) {
        if (signal.aborted) break;
        try {
          if (inspected > 0 && refusals === 0) for (let n = i; n < Math.min(urls.length, i + INSPECT_AT_ONCE); n++) void ask(n);
          const r = await ask(i); asked.delete(i);
          const idx = r.indexStatusResult ?? {};
          const key = urlKey(url, { hostForm });
          logChange(db.db, key, url, { verdict: idx.verdict ?? null, state: idx.coverageState ?? null, canonical: idx.googleCanonical ?? null }, u => urlKey(u, { hostForm }));
          upsert.run({
            url_key: key,
            url,
            verdict: idx.verdict ?? null,
            coverage_state: idx.coverageState ?? null,
            indexing_state: idx.indexingState ?? null,
            robots_txt_state: idx.robotsTxtState ?? null,
            page_fetch_state: idx.pageFetchState ?? null,
            last_crawl_time: idx.lastCrawlTime ?? null,
            google_canonical: idx.googleCanonical ?? null,
            user_canonical: idx.userCanonical ?? null,
            crawled_as: idx.crawledAs ?? null,
            mobile_usability: r.mobileUsabilityResult?.verdict ?? null,
            rich_results: r.richResultsResult ? JSON.stringify(r.richResultsResult) : null,
            // Sample of pages Google found linking here — external corroboration for orphan checks.
            referring_urls: Array.isArray(idx.referringUrls) && idx.referringUrls.length ? JSON.stringify(idx.referringUrls) : null,
          });
          inspected++;
          refusals = 0;
        } catch (err: unknown) {
          failed++;
          lastError = err instanceof Error ? err.message : String(err);
          console.error(`[inspect] ${url}: ${lastError}`);
          // A spent quota or a missing permission refuses every remaining URL too (each after its
          // own retries): stop, rather than spend an hour failing and then report "completed".
          refusals = isRefusal(err) ? refusals + 1 : 0;
          authErrors = isAuthError(err) && !isRefusal(err) ? authErrors + 1 : 0;
          if (inspected === 0 && authErrors >= INSPECT_MAX_LEADING_AUTH_ERRORS) {
            stopped = `stopped after the first ${authErrors} URLs were all refused with a permission error by the URL Inspection API (${lastError})`;
            break;
          }
          if (refusals >= INSPECT_MAX_CONSECUTIVE_REFUSALS) {
            stopped = `stopped after ${refusals} consecutive quota errors from the URL Inspection API (${lastError})`;
            break;
          }
        }
        update({ siteUrl, inspected, failed, toInspect: urls.length });
        if (delayMs) await sleep(delayMs);
      }
      update({ siteUrl, inspected, failed, ...(stopped ? { stopped } : {}) });
      // Nothing inspected and something failed is a failed job, with the reason, not a completed one.
      if (inspected === 0 && failed > 0) {
        throw new Error(`URL Inspection failed for ${siteUrl}: ${stopped ?? `all ${failed} URL(s) failed (last error: ${lastError})`}. Nothing was inspected. The API allows about 2,000 inspections a day per property, and the service account must be a user on the property.`);
      }
      return { siteUrl, inspected, failed, ...(stopped ? { stopped } : {}) };
    } finally {
      db.close();
    }
  }
}
