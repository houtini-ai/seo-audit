/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type Database from 'better-sqlite3';

/**
 * Let several processes share the file (WAL). Two of them switching a new file at the same moment is the one
 * case where SQLite fails at once whatever the busy timeout says, so ask again: the other has done it by then.
 */
export function useWal(db: Database.Database): void {
  for (let tries = 0; ; tries++) {
    try { db.pragma('journal_mode = WAL'); return; } catch (e) {
      if (tries >= 100 || !String((e as { code?: string }).code).startsWith('SQLITE_BUSY')) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 + Math.random() * 30);
    }
  }
}
