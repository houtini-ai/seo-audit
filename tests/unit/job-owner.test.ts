/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { spawnSync } from 'node:child_process';
import { hostname } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { COLLECTION_KINDS, JobManager, ownerGone } from '../../src/core/JobManager.js';
import { tmpDir } from './tmp.js';

it('a crawl whose program was closed doesn\'t keep the site locked, and one that may be alive does', () => {
  const file = path.join(tmpDir('owner'), '_jobs.db'), jobs = new JobManager({ dbPath: file }), db = new Database(file);
  const ended = spawnSync(process.execPath, ['-e', '']).pid, row = (owner: string): void => { db.prepare("INSERT OR REPLACE INTO jobs (id, type, state, started_at, updated_at, heartbeat_at, instance_id, scope) VALUES ('j', 'crawl', 'running', ?, ?, ?, ?, 'a.db')").run(...Array(3).fill(new Date().toISOString()), owner); };
  const locked = (): boolean[] => [!!jobs.liveForScope('a.db', COLLECTION_KINDS), jobs.possiblyRunning().length > 0];
  row(`x@${hostname()}:${ended}`); expect(locked()).toEqual([false, false]);
  row(`x@${hostname()}:${process.ppid}`); expect(locked()).toEqual([true, true]);
  row(`x@another-computer:${ended}`); expect(locked()).toEqual([true, true]);
  row('written-before-owners-were-named'); expect(locked()).toEqual([true, true]);
  expect(ownerGone(jobs.instanceId)).toBe(false);
  db.close(); jobs.close();
});
