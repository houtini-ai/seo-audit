/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import path from 'node:path';
import { expect, it } from 'vitest';
import type { JobDeps } from '../../src/core/jobKinds.js';
import { JobManager } from '../../src/core/JobManager.js';
import { AuditDatabase } from '../../src/core/AuditDatabase.js';
import { dbPathFor, jobScopeFor } from '../../src/core/paths.js';
import { ResearchStore } from '../../src/core/research/store.js';
import { saveSchedule, schedules, startDue } from '../../src/core/siteSchedule.js';
import { tmpDir } from './tmp.js';

it('a scheduled refresh that meets a sync of the same site waits for it, and keeps its week', async () => {
  const dir = tmpDir('schedule'), site = 'sc-domain:tents.example', jobs = new JobManager({ dbPath: path.join(dir, '_jobs.db') }), s = new ResearchStore(dir), now = new Date(); new AuditDatabase(dbPathFor(dir, site)).close();
  saveSchedule(s, { siteUrl: site, every: 'week', day: 1 }); s.db.prepare('UPDATE site_schedule SET next_at = ?').run(new Date(now.getTime() - 60000).toISOString()); const due = schedules(s)[0].nextAt;
  let end!: () => void; const id = jobs.submit('sync', {}, () => new Promise<void>(r => { end = r; }), { scope: jobScopeFor(dir, site) });
  const o = { dataDir: () => dir, pick: () => jobs, jobs: { dataDir: () => dir, refresh: { run: async () => ({}) } } as unknown as JobDeps };
  expect(startDue(s, o, now)).toEqual([]); expect(schedules(s)[0]).toMatchObject({ nextAt: due, lastResult: null });
  await new Promise(r => setTimeout(r, 20)); end(); for (let i = 0; i < 100 && jobs.get(id)!.state === 'running'; i++) await new Promise(r => setTimeout(r, 10));
  expect(startDue(s, o, now)).toEqual([site]); s.close(); await new Promise(r => setTimeout(r, 50)); jobs.close();
});
