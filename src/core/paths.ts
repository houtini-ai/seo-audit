/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import path from 'node:path';
import { existsSync } from 'node:fs';
import Database from 'better-sqlite3';

/**
 * Property → database-file mapping.
 *
 * A `sc-domain:` property and an `https://…/` property for the same host are DIFFERENT GSC
 * properties holding different data, but the original stem dropped both the `sc-domain:` prefix
 * AND the scheme, so they collapsed onto one file. Because `pages` / `links` / `search_analytics`
 * carry no property column and the crawler clears `pages` before writing, crawling one property
 * silently destroyed the other's crawl, and `property_meta` accumulated a row per property.
 *
 * Fix: URL-prefix properties carry their scheme in the stem. `sc-domain:` is deliberately left
 * UNCHANGED - every database created before this fix is named that way and must keep resolving.
 */

/** The pre-fix stem. Kept so existing files can still be found and adopted. */
function legacyStem(siteUrl: string): string {
  return siteUrl
    .replace(/^sc-domain:/, '')
    .replace(/^https?:\/\//, '')
    .replace(/[^a-zA-Z0-9.-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

/** Turn a GSC property identifier into a safe filename stem (collision-free across forms). */
export function sanitizeProperty(siteUrl: string): string {
  const stem = legacyStem(siteUrl);
  const scheme = /^(https?):\/\//.exec(siteUrl)?.[1];
  return scheme ? `${stem}_${scheme}` : stem;
}

/**
 * True when a legacy file is unambiguously this property's - it names this siteUrl and no other.
 * A file naming several properties is a collided database: we leave it to whichever property is
 * still using it and give the other a clean one, rather than guessing which rows belong to whom.
 */
function legacyBelongsSolelyTo(file: string, siteUrl: string): boolean {
  let db: Database.Database | null = null;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    const rows = db.prepare('SELECT DISTINCT site_url FROM property_meta').all() as { site_url: string }[];
    return rows.length === 1 && rows[0].site_url === siteUrl;
  } catch {
    return false; // unreadable, or pre-property_meta - don't adopt it
  } finally {
    db?.close();
  }
}

/** True when a database names one or more properties in property_meta and this siteUrl is not one of them. */
function namesOnlyOthers(file: string, siteUrl: string): boolean {
  let db: Database.Database | null = null;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    const rows = db.prepare('SELECT DISTINCT site_url FROM property_meta').all() as { site_url: string }[];
    return rows.length > 0 && !rows.some(r => r.site_url === siteUrl);
  } catch {
    return false; // unreadable, or pre-property_meta: leave it to its stem, as before
  } finally {
    db?.close();
  }
}

// dbPathFor is called on nearly every tool invocation; the legacy probe opens a file, so memoise.
const resolved = new Map<string, string>();

/** Absolute path to a property's SQLite database (one DB per property). */
export function dbPathFor(dataDir: string, siteUrl: string): string {
  const cacheKey = `${dataDir}\0${siteUrl}`;
  const hit = resolved.get(cacheKey);
  if (hit) return hit;

  const preferred = path.join(dataDir, `${sanitizeProperty(siteUrl)}.db`);
  let chosen = preferred;

  // Only URL-prefix properties changed stem, so only they can have a legacy file to adopt.
  if (/^https?:\/\//.test(siteUrl) && !existsSync(preferred)) {
    const legacy = path.join(dataDir, `${legacyStem(siteUrl)}.db`);
    if (legacy !== preferred && existsSync(legacy) && legacyBelongsSolelyTo(legacy, siteUrl)) {
      chosen = legacy; // grandfathered in place - no file moves, no data loss
    }
  }
  // The reverse case: a `sc-domain:` property's stem IS the legacy stem, so `x.com.db` may be a
  // pre-fix database that a URL-prefix property (https://x.com/) still owns. Opening it would
  // write the Domain property's rows into the other property's file (the crawler clears `pages`,
  // so it destroyed that crawl), and once the file named both, the URL-prefix property stopped
  // adopting it and lost its data. A file that names other properties and not this one is not
  // this property's: it gets `x.com_domain.db` instead (and keeps it once created).
  if (/^sc-domain:/i.test(siteUrl)) {
    const own = path.join(dataDir, `${legacyStem(siteUrl)}_domain.db`);
    if (existsSync(own) || (existsSync(preferred) && namesOnlyOthers(preferred, siteUrl))) chosen = own;
  }
  resolved.set(cacheKey, chosen);
  return chosen;
}

/**
 * A property's scope in the job registry: its database FILE NAME. The base name, not the full path,
 * because a Desktop process and a gateway container see one data dir at different paths. One
 * definition so the writer (server.ts) and every reader (the dashboard, in-process or sidecar) agree.
 */
export function jobScopeFor(dataDir: string, siteUrl: string): string {
  return path.basename(dbPathFor(dataDir, siteUrl));
}

/** Test seam - drop the memoised resolutions (a database can be created between calls). */
export function _resetDbPathCache(): void {
  resolved.clear();
}

// ── Data directory resolution (shared by the MCP server and the dashboard sidecar, #50) ──────
// SAC_DATA_DIR env  >  persisted choice (~/.seo-audit-console.json, set via data_location)  >  Documents default.
import { homedir } from 'node:os';
import { readFileSync } from 'node:fs';
export const CONFIG_PATH = path.join(homedir(), '.seo-audit-console.json');
export const DEFAULT_DATA_DIR = path.join(homedir(), 'Documents', 'seo-audit-console');
/**
 * A folder on another computer (\\server\share, //server/share) or a raw device path (\\?\). Windows signs in to a
 * server as soon as such a path is touched, so the user is asked before anything looks at it.
 */
export const isNetworkPath = (p: string): boolean => /^[\\/]{2}/.test(p.trim());
export function readConfigDataDir(): string | undefined {
  try { return (JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) as { dataDir?: string }).dataDir; } catch { return undefined; }
}
/** SAC_DATA_DIR, when it is a folder. An app can hand over an empty box as its own template text, "${user_config.sac_data_dir}": that is no answer, not a folder of that name. */
export function envDataDir(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const v = env.SAC_DATA_DIR?.trim();
  return v && !v.includes('${') ? v : undefined;
}
export function resolveDataDir(): string {
  return envDataDir() || readConfigDataDir() || DEFAULT_DATA_DIR;
}
