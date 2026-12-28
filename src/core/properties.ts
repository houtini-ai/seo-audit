/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// The property databases in the data folder. On its own so that anything may read it.
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { hiddenProperties } from './hiddenProperties.js';
import { RESEARCH_DB } from './research/store.js';

const CACHE_DBS = new Set(['dataforseo-cache.db', '_portfolio.db', '_jobs.db', '_sources.db', RESEARCH_DB]);

/**
 * Is this a Search Console property name? GSC names a property `sc-domain:x.com` or a URL prefix
 * (`https://x.com/`). A bare domain (`autosimsport.net`) is a database that a DataForSEO call
 * (pull_backlinks, link_intersect, track_ranks) created for a site we don't own: it has data, but
 * it is not one of the user's properties.
 */
export const isGscProperty = (siteUrl: string): boolean => /^(sc-domain:|https?:\/\/)/i.test(siteUrl.trim());
/**
 * A property that is really in the user's Search Console: a GSC-form name that a Search Console
 * sync has written to (last_synced_at). The name alone proves nothing. A URL-prefix name is what
 * start_crawl creates for any site (a crawled competitor such as a job board was listed as owned),
 * and an sc-domain: name is what pull_backlinks / link_intersect create when asked about a domain
 * by that form: two backlink lookups on sites not in the account were listed as owned properties,
 * in the dropdown and the portfolio, next to the real ones.
 */
export const isOwnedGscProperty = (siteUrl: string, lastSyncedAt: string | null): boolean =>
  isGscProperty(siteUrl) && !!lastSyncedAt;

// Every page asks for this list, and opening twenty databases takes a third of a second in which nothing else is
// answered. A synced property stays one, so what its file said is kept for a minute, or until the file changes.
const seen = new Map<string, { mark: string; at: number; siteUrl: string }>();
const markOf = (file: string): string => [file, `${file}-wal`].map(f => { const s = statSync(f, { throwIfNoEntry: false }); return s ? `${s.size}:${s.mtimeMs}` : ''; }).join('|');

/** Enumerate properties that have a local DB (property_meta.site_url is the source of truth).
 * `gsc` is false for a database named by a bare domain (see isGscProperty); `hidden` is the user's
 * hide flag (hiddenProperties.ts): left out of the dropdown and the portfolio, still served by URL. */
export function listLocalProperties(dataDir: string): { siteUrl: string; file: string; gsc: boolean; hidden: boolean }[] {
  let files: string[] = [];
  try { files = readdirSync(dataDir).filter(f => f.endsWith('.db') && !CACHE_DBS.has(f)); } catch { return []; }
  const out: { siteUrl: string; file: string; gsc: boolean; hidden: boolean }[] = [];
  const hidden = hiddenProperties(dataDir);
  for (const file of files.sort()) {
    let db: Database.Database | null = null;
    try {
      const full = path.join(dataDir, file), mark = markOf(full), had = seen.get(full);
      if (had && had.mark === mark && Date.now() - had.at < 60_000) { out.push({ siteUrl: had.siteUrl, file, gsc: true, hidden: hidden.has(had.siteUrl) }); continue; }
      db = new Database(full, { readonly: true, fileMustExist: true });
      // Legacy collided databases hold a row per property; the ACTIVE one (most recently synced)
      // owns the data, so ordering by id would name the wrong property in the switcher.
      const meta = db.prepare(
        `SELECT site_url, last_synced_at FROM property_meta ORDER BY COALESCE(last_synced_at,'') DESC, id ASC LIMIT 1`,
      ).get() as { site_url: string; last_synced_at: string | null } | undefined;
      if (meta?.site_url && isOwnedGscProperty(meta.site_url, meta.last_synced_at)) seen.set(full, { mark, at: Date.now(), siteUrl: meta.site_url }); else seen.delete(full);
      if (meta?.site_url) out.push({ siteUrl: meta.site_url, file, gsc: isOwnedGscProperty(meta.site_url, meta.last_synced_at), hidden: hidden.has(meta.site_url) });
    } catch { /* not a property DB */ } finally { db?.close(); }
  }
  return out;
}
