/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { Worker } from 'node:worker_threads';
import type { AuditOptions, AuditResult } from './engine.js';

/** runAudit on a worker thread: on a large property it takes most of a minute, and every other request waited for it. */
export function runAuditAsync(dataDir: string, siteUrl: string, opts: AuditOptions = {}): Promise<AuditResult> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./auditWorker.js', import.meta.url), { workerData: { dataDir, siteUrl, opts } });
    w.once('message', (m: { ok: true; data: AuditResult } | { ok: false; error: string }) => (m.ok ? resolve(m.data) : reject(new Error(m.error))));
    w.once('error', reject);
    w.once('exit', code => reject(new Error(`the audit stopped early (code ${code})`))); // no effect once settled
  });
}
