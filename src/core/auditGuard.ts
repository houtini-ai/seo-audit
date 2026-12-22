/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { existsSync } from 'node:fs';
import type Database from 'better-sqlite3';
import { liveJobTypes } from './JobManager.js';
import { dbPathFor, jobScopeFor } from './paths.js';

const nothingStored = (siteUrl: string): string =>
  `Nothing is stored for "${siteUrl}". Check the spelling (data_storage with no arguments lists the properties held here), or collect its data first with refresh_property or start_crawl.`;

/**
 * The property's database path, or an error when there is no such file. Opening a database creates
 * it, so a read of a mistyped property used to leave an empty database behind and answer "0 findings",
 * which reads as a clean site.
 */
export function requireStoredProperty(dataDir: string, siteUrl: string): string {
  const file = dbPathFor(dataDir, siteUrl);
  if (!existsSync(file)) throw new Error(nothingStored(siteUrl));
  return file;
}

/** Job kinds that replace the stored crawl (a refresh crawls after it syncs). */
const CRAWLING_KINDS = ['crawl', 'refresh'] as const;

/** The live job, in any process, that is replacing this property's crawl data: 'crawl', 'refresh' or null. */
export function liveCrawlKind(dataDir: string, siteUrl: string): (typeof CRAWLING_KINDS)[number] | null {
  const live = liveJobTypes(dataDir, jobScopeFor(dataDir, siteUrl));
  return CRAWLING_KINDS.find(k => live?.has(k)) ?? null;
}

/**
 * Refuse an audit while a crawl is writing. The crawler deletes the previous pages on its first write,
 * so an audit run before it finishes reads a handful of pages (or none) and would be stored as the
 * latest completed audit.
 */
export function assertNoLiveCrawl(dataDir: string, siteUrl: string): void {
  const kind = liveCrawlKind(dataDir, siteUrl);
  if (kind) throw new Error(`A ${kind} is running for ${siteUrl}, so its pages may be only partly stored: audit once it finishes (check_sync_status shows progress).`);
}

/** Tables that say what was done, not what was found on the site: rows in these alone are nothing to audit. */
const BOOKKEEPING = new Set(['property_meta', 'audit_runs', 'findings', 'dashboard_cache', 'crawl_metadata', 'gsc_storage_state', 'gsc_day_shape_state']);

/**
 * Refuse an audit of a database that holds nothing to check (e.g. one left behind by a mistyped name),
 * which would otherwise be scored as a clean site. Any collected data will do: checks read the crawl,
 * Search Console, the render tier, backlinks and more, so no fixed list of tables is asked for.
 */
export function assertHasData(db: Database.Database, siteUrl: string): void {
  const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%fts%'`).all() as { name: string }[];
  const has = tables.some(t => !BOOKKEEPING.has(t.name) && !!db.prepare(`SELECT 1 FROM "${t.name}" LIMIT 1`).get());
  if (!has) throw new Error(nothingStored(siteUrl));
}
