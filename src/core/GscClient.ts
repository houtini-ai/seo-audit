/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { readFileSync } from 'node:fs';
import { searchconsole, type searchconsole_v1 } from '@googleapis/searchconsole';
import { JWT } from 'google-auth-library';
import type { GscProperty, GscApiRow, FetchOptions } from './types.js';

const ROW_LIMIT = 25000; // GSC API max per request
const DEFAULT_DIMENSIONS = ['query', 'page', 'date', 'device', 'country'];
const MAX_RETRIES = 3;
const RETRYABLE_STATUS_CODES = [429, 500, 502, 503, 504];
// Node network errors carry a string code, not an HTTP status — a mid-sync connection
// blip should be retried, not fail the whole multi-page sync job.
const RETRYABLE_NET_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EAI_AGAIN', 'EPIPE', 'ENOTFOUND', 'ENETUNREACH', 'EHOSTUNREACH', 'ECONNABORTED',
  'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']);
/** Google counts the load of these requests over about ten minutes, so a refusal clears in minutes, not seconds:
 *  giving up after a few threw away every row of a long first sync, and the next one met the same limit. */
const QUOTA_WAITS_MS = [60_000, 120_000, 300_000, 300_000, 300_000];
const statusOf = (err: any): number => Number([err?.response?.status, err?.status, err?.code].find(x => Number.isFinite(Number(x)) && Number(x) > 0));
/** Refused for asking too much just now. A spent daily allowance is not that: no wait here would help. */
const isLoadQuota = (err: any): boolean => {
  const status = statusOf(err), text = `${err?.message ?? ''} ${JSON.stringify(err?.response?.data?.error?.errors ?? '')}`;
  return (status === 429 || (status === 403 && /quota|rate ?limit/i.test(text))) && !/per day|daily/i.test(text);
};
const pause = (ms: number, signal?: AbortSignal): Promise<void> => new Promise((done) => {
  if (signal?.aborted) return done();
  const end = (): void => { clearTimeout(t); signal?.removeEventListener('abort', end); done(); };
  const t = setTimeout(end, ms); signal?.addEventListener('abort', end, { once: true });
});

/** `quota`: the caller is a job that can wait minutes (never a question somebody is waiting on). */
async function withRetry<T>(fn: () => Promise<T>, quota?: { signal?: AbortSignal; onWait?: (ms: number) => void }): Promise<T> {
  const retries = MAX_RETRIES;
  let waited = 0;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      if (quota && isLoadQuota(err)) {
        if (waited >= QUOTA_WAITS_MS.length || quota.signal?.aborted) throw err;
        const ms = QUOTA_WAITS_MS[waited++];
        console.error(`[GSC] Google's request limit was reached, waiting ${ms / 60000} min (${waited}/${QUOTA_WAITS_MS.length})...`);
        quota.onWait?.(ms);
        await pause(ms, quota.signal);
        if (quota.signal?.aborted) throw err;
        attempt--;
        continue;
      }
      const status = err?.code || err?.response?.status || err?.status;
      const isRetryable = RETRYABLE_STATUS_CODES.includes(Number(status))
        || RETRYABLE_NET_CODES.has(String(status))
        || RETRYABLE_NET_CODES.has(String(err?.cause?.code));
      if (!isRetryable || attempt === retries) throw err;
      const delay = Math.min(1000 * Math.pow(2, attempt), 30000);
      console.error(`[GSC] Retryable error (${status}), attempt ${attempt + 1}/${retries}, waiting ${delay}ms...`);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  throw new Error('Unreachable');
}

export interface PageResult {
  rows: GscApiRow[];
  totalSoFar: number;
  startRow: number;
}

/** Thin googleapis wrapper for Search Console (ported from better-search-console). */
export class GscClient {
  private auth: JWT;
  private searchconsole: searchconsole_v1.Searchconsole;
  /** Why the key file could not be used, said at the first request. */
  private keyProblem: string | null = null;

  constructor(credentialsPath: string) {
    // Build the service-account JWT client ourselves and hand it to the API client as `auth`.
    // Passing `keyFile`/`credentials` to GoogleAuth is deprecated in google-auth-library
    // (googleauth.js warns on both: "use the `auth` object constructor instead"). JWT's own
    // keyFile reader rejects this key ("account not found"), so we read client_email/private_key
    // out of the JSON and pass them directly — the one form that both authenticates and is quiet.
    // The read is wrapped so a missing or malformed path never throws at construction: the first
    // authorized request then fails clearly instead, exactly as GoogleAuth({ keyFile }) did (GSC
    // stays optional, so the dashboard and other tools still start without a key).
    let email: string | undefined, key: string | undefined, keyId: string | undefined;
    try {
      const k = JSON.parse(readFileSync(credentialsPath, 'utf8')) as {
        client_email?: string;
        private_key?: string;
        private_key_id?: string;
      };
      email = k.client_email;
      key = k.private_key;
      keyId = k.private_key_id;
      if (!email || !key) this.keyProblem = `The Google key file ${credentialsPath} is not a service account key: it has no ${email ? 'private_key' : 'client_email'}. Download a JSON key for the service account in Google Cloud.`;
    } catch (err) {
      // The library's own words for this are "No key or keyFile set", with neither the file nor the reason.
      this.keyProblem = `The Google key file ${credentialsPath} could not be read: ${err instanceof SyntaxError ? 'it is not valid JSON' : err instanceof Error ? err.message : String(err)}.`;
    }
    this.auth = new JWT({
      email,
      key,
      keyId,
      scopes: ['https://www.googleapis.com/auth/webmasters.readonly'],
    });
    this.searchconsole = searchconsole({ version: 'v1', auth: this.auth });
  }

  private needKey(): void { if (this.keyProblem) throw new Error(this.keyProblem); }

  async listProperties(): Promise<GscProperty[]> {
    this.needKey();
    const response: any = await withRetry(() => this.searchconsole.sites.list());
    const sites = response.data.siteEntry || [];
    return sites.map((site: any) => ({ siteUrl: site.siteUrl, permissionLevel: site.permissionLevel }));
  }

  /** URL Inspection API — authoritative per-URL index status. Quota-limited (~2k/day). */
  async inspectUrl(siteUrl: string, inspectionUrl: string): Promise<any> {
    this.needKey();
    const res: any = await withRetry(() =>
      this.searchconsole.urlInspection.index.inspect({ requestBody: { inspectionUrl, siteUrl } }),
    );
    return res.data.inspectionResult ?? {};
  }

  /**
   * Fetch search analytics, streaming each 25k-row page to `onPage` so callers
   * commit to the DB immediately instead of buffering everything in memory.
   * Returns the total row count.
   */
  async fetchSearchAnalytics(
    siteUrl: string,
    options: FetchOptions,
    signal?: AbortSignal,
    onPage?: (page: PageResult) => void,
    onWait?: (ms: number) => void,
  ): Promise<number> {
    this.needKey();
    const dimensions = options.dimensions || DEFAULT_DIMENSIONS;
    let totalRows = 0;
    let startRow = 0;

    while (true) {
      if (signal?.aborted) {
        console.error(`[GSC] Sync aborted after ${totalRows} rows`);
        break;
      }

      const response: any = await withRetry(() =>
        this.searchconsole.searchanalytics.query({
          siteUrl,
          requestBody: {
            startDate: options.startDate,
            endDate: options.endDate,
            dimensions,
            rowLimit: options.rowLimit || ROW_LIMIT,
            startRow,
            dataState: options.dataState || 'all',
            ...(options.searchType ? { type: options.searchType } : {}),
            ...(options.scope ? { scope: options.scope } : {}),
            ...(options.filters?.length ? { dimensionFilterGroups: [{ filters: options.filters.map(f => ({ ...f, operator: 'equals' })) }] } : {}),
          } as searchconsole_v1.Schema$SearchAnalyticsQueryRequest,
        }),
        { signal, onWait },
      ).catch((err: unknown) => { if (signal?.aborted) return null; throw err; }); // cancelled while waiting: the loop below ends it
      if (!response) continue;

      const rows: GscApiRow[] = (response.data.rows || []).map((row: any) => ({
        keys: row.keys,
        clicks: row.clicks,
        impressions: row.impressions,
        ctr: row.ctr,
        position: row.position,
      }));

      totalRows += rows.length;
      if (onPage && rows.length > 0) onPage({ rows, totalSoFar: totalRows, startRow });

      if (rows.length < (options.rowLimit || ROW_LIMIT)) break;
      startRow += rows.length;
      console.error(`[GSC] Fetched ${totalRows} rows so far (startRow=${startRow})...`);
    }

    return totalRows;
  }
}
