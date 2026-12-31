/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { accessSync, constants, existsSync, mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { useWal } from './wal.js';

/**
 * Files of answers kept to save time or money, opened while the server starts. One that a power cut left
 * unreadable used to stop everything, the help page included, so a cache never stops the start: a damaged file
 * is set aside under a dated name (it may hold answers that were paid for) and a new one is begun.
 */
const notices: string[] = [];
/** What to tell the user about the caches, once: each notice is handed out a single time. */
export const takeNotices = (): string[] => notices.splice(0);
const say = (m: string): void => { notices.push(m); console.error(`[cache] ${m}`); };

const isDamaged = (e: unknown): boolean => /^SQLITE_(NOTADB|CORRUPT)/.test(String((e as { code?: string }).code));
const why = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A name of its own beside the file, so that a second damaged file never overwrites the first. */
function setAside(file: string): string {
  const base = `${file}.damaged-${new Date().toISOString().slice(0, 10)}`;
  let to = base; for (let n = 2; existsSync(to); n++) to = `${base}-${n}`;
  // Its write-ahead log goes too: left behind, SQLite would apply it to the new file.
  for (const end of ['-wal', '-shm']) if (existsSync(file + end)) renameSync(file + end, to + end);
  renameSync(file, to);
  return path.basename(to);
}

/** Opens a cache and makes its tables. If it can't be opened at all, the cache is held in memory until the next start. */
export function openCache(file: string, setUp: (db: Database.Database) => void): Database.Database {
  const open = (at: string): Database.Database => {
    const db = new Database(at);
    try { if (at !== ':memory:') useWal(db); setUp(db); return db; } catch (e) { db.close(); throw e; }
  };
  const name = path.basename(file);
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    try { return open(file); } catch (e) {
      if (!isDamaged(e)) throw e;
      const kept = setAside(file), db = open(file);
      say(`The file of stored answers ${name} was damaged, so a new one was started. The damaged one is kept beside it as ${kept}. Your sites and audits are in other files and are not affected. An answer that was only in it is fetched again when you ask, and a paid one is charged again.`);
      return db;
    }
  } catch (e) {
    // The folder itself out of reach is said by dataDirFault, on every tool.
    if (!dataDirFault(path.dirname(file))) say(`The file of stored answers ${name} could not be opened (${why(e)}), so answers are kept only until the program closes, and a paid lookup asked again after that is charged again.`);
    return open(':memory:');
  }
}

/** Why the data folder can't be used, in words, or null when it can. It is made if it is missing. */
export function dataDirFault(dir: string): string | null {
  try { mkdirSync(dir, { recursive: true }); accessSync(dir, constants.R_OK | constants.W_OK); return null; } catch (e) {
    return `Your data folder ${dir} can't be reached (${why(e)}). If it is on another drive or computer, connect it. Then restart Claude.`;
  }
}
