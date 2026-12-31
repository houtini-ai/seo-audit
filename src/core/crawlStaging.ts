/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type Database from 'better-sqlite3';
import { CLEAR_CRAWL_FTS } from './fts.js';

/**
 * Where a re-crawl writes until it has finished. A crawl used to delete the last one at its first page, so
 * cancelling it, closing the program or a full disk left a handful of pages where a whole site had been.
 *
 * The new crawl fills temporary tables with the same names. On the crawl's own connection a temporary table
 * hides the real one, so everything that runs during a crawl (the link graph, the image and 304 checks)
 * reads and writes the new pages without knowing. Every other connection keeps seeing the last crawl. They
 * live in a temporary file that goes with the connection, so a program that is killed leaves nothing to clean up.
 */
const STAGED = ['pages', 'links', 'errors', 'redirect_sources', 'page_resources', 'page_images', 'sitemap_urls', 'sitemap_files', 'image_assets'] as const;

const dbCode = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? '');
/** The database refused a read or a write (locked, disk full, damaged): not a problem with the page being read. */
export const isDbError = (e: unknown): boolean => dbCode(e).startsWith('SQLITE_');
/** Another program holds the write lock: the same write can succeed later. */
export const isBusy = (e: unknown): boolean => dbCode(e).startsWith('SQLITE_BUSY');

/** Are the stored pages worth keeping until a new crawl is whole? Not when their own crawl never finished. */
export function hasFinishedCrawl(db: Database.Database): boolean {
  const r = db.prepare(`SELECT m.status s FROM main.pages p LEFT JOIN main.crawl_metadata m ON m.crawl_id = p.crawl_id LIMIT 1`).get() as { s: string | null } | undefined;
  return !!r && !['running', 'cancelled', 'failed', 'interrupted'].includes(r.s ?? '');
}

/** Hide the crawl tables behind empty temporary copies: same columns, defaults and indexes. */
export function stageCrawl(db: Database.Database): void {
  db.pragma('temp_store = FILE'); // a large crawl is gigabytes: not in memory
  for (const t of STAGED) {
    const made = db.prepare(`SELECT type, sql FROM main.sqlite_master WHERE tbl_name = ? AND type IN ('table', 'index') AND sql IS NOT NULL ORDER BY type DESC`).all(t) as { type: string; sql: string }[];
    for (const m of made) {
      db.exec(m.type === 'table'
        // A temporary table can't refer to a real one: that rule becomes one that is always met, so the commas still fit.
        ? m.sql.replace(/^CREATE TABLE\s+/i, 'CREATE TEMP TABLE ').replace(/FOREIGN KEY\s*\([^)]*\)\s*REFERENCES\s+\w+\s*\([^)]*\)/gi, 'CHECK (1)')
        : m.sql.replace(/^CREATE (UNIQUE )?INDEX\s+/i, (_, u: string | undefined) => `CREATE ${u ?? ''}INDEX temp.`));
    }
  }
}

/** Drop the temporary copies: the crawl's connection sees the real tables again. */
export function unstageCrawl(db: Database.Database): void {
  db.exec(STAGED.map(t => `DROP TABLE IF EXISTS temp.${t};`).join(' '));
}

/** Rows moved before other work in this program gets a turn: about a tenth of a second. */
const BATCH = 10_000;
const LOCK_TRIES = 12;

/**
 * Replace the stored crawl with the staged one, in one transaction: a reader sees the old crawl or the new
 * one, and a failure part-way leaves the old. `finish` writes what must land with it (the crawl's own row).
 * False when it was cancelled part-way.
 */
export async function swapInCrawl(db: Database.Database, signal: AbortSignal, finish: () => void): Promise<boolean> {
  // The crawl may have taken an hour: another program's long write is waited for, not a reason to lose it.
  for (let i = 1; ; i++) {
    try { db.exec('BEGIN IMMEDIATE'); break; } catch (e) { if (!isBusy(e) || i >= LOCK_TRIES) throw e; }
    await new Promise(r => setTimeout(r, 500));
    if (signal.aborted) return false;
  }
  try {
    db.exec(`${STAGED.map(t => `DELETE FROM main.${t};`).join(' ')} ${CLEAR_CRAWL_FTS}`);
    for (const t of STAGED) {
      const cols = (db.prepare(`SELECT name FROM pragma_table_info(?, 'main') WHERE name <> 'id'`).pluck().all(t) as string[]).join(', ');
      const last = db.prepare(`SELECT COALESCE(MAX(rowid), 0) FROM temp.${t}`).pluck().get() as number;
      const move = db.prepare(`INSERT INTO main.${t} (${cols}) SELECT ${cols} FROM temp.${t} WHERE rowid > ? AND rowid <= ? ORDER BY rowid`);
      for (let at = 0; at < last; at += BATCH) {
        move.run(at, at + BATCH);
        await new Promise(r => setImmediate(r));
        if (signal.aborted) { db.exec('ROLLBACK'); return false; }
      }
    }
    finish();
    db.exec('COMMIT');
  } catch (e) {
    if (db.inTransaction) db.exec('ROLLBACK');
    throw e;
  }
  unstageCrawl(db);
  return true;
}
