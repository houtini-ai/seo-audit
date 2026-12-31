/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { createHash } from 'node:crypto';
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

/** Turn a GSC property identifier into a safe filename stem. The forms never share one; two folders can (/a/b/ and /a_b/), which dbPathFor settles. */
export function sanitizeProperty(siteUrl: string): string {
  const stem = legacyStem(siteUrl);
  const scheme = /^(https?):\/\//.exec(siteUrl)?.[1];
  return scheme ? `${stem}_${scheme}` : stem;
}

/** The properties a database names in property_meta. None when it is unreadable, or older than that table. */
export function sitesIn(file: string): string[] {
  let db: Database.Database | null = null;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    return db.prepare('SELECT DISTINCT site_url FROM property_meta').pluck().all() as string[];
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

/**
 * True when a legacy file is unambiguously this property's - it names this siteUrl and no other.
 * A file naming several properties is a collided database: we leave it to whichever property is
 * still using it and give the other a clean one, rather than guessing which rows belong to whom.
 */
function legacyBelongsSolelyTo(file: string, siteUrl: string): boolean {
  const s = sitesIn(file);
  return s.length === 1 && s[0] === siteUrl;
}

/** One address written two ways: the case of the host, and a slash at the end, make no difference. */
const plain = (s: string): string => { try { const u = new URL(s); return (u.origin === 'null' ? u.href : u.origin + u.pathname).replace(/\/+$/, ''); } catch { return s; } };
export const sameSite = (a: string, b: string): boolean => a === b || plain(a) === plain(b);

/** True when a database names one or more properties in property_meta and this siteUrl is not one of them. */
function namesOnlyOthers(file: string, siteUrl: string, same: (a: string, b: string) => boolean = (a, b) => a === b): boolean {
  const s = sitesIn(file);
  return s.length > 0 && !s.some(x => same(x, siteUrl));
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
  if (/^https?:\/\//.test(siteUrl)) {
    // Two folders can come out as one name (/a/b/ and /a_b/). The first keeps it; the other gets a name of its own,
    // because a crawl clears the pages of whatever file it opens.
    const own = path.join(dataDir, `${sanitizeProperty(siteUrl)}_${createHash('sha256').update(plain(siteUrl)).digest('hex').slice(0, 8)}.db`);
    const legacy = path.join(dataDir, `${legacyStem(siteUrl)}.db`);
    if (existsSync(own) || (existsSync(preferred) && namesOnlyOthers(preferred, siteUrl, sameSite))) chosen = own;
    else if (!existsSync(preferred) && legacy !== preferred && existsSync(legacy) && legacyBelongsSolelyTo(legacy, siteUrl)) {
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
  // A file not made yet is looked for again: another property may take the name first.
  if (existsSync(chosen)) resolved.set(cacheKey, chosen);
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
/** "~/seo-data", as people write it: the home folder, not a folder called "~". */
export const expandHome = (p: string): string => p.trim().replace(/^~(?=$|[\\/])/, () => homedir());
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
