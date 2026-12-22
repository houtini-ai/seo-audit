/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Runs one audit off the main thread (see runAuditAsync).
import { parentPort, workerData } from 'node:worker_threads';
import { runAudit, type AuditOptions } from './engine.js';

const { dataDir, siteUrl, opts } = workerData as { dataDir: string; siteUrl: string; opts: AuditOptions };
try { parentPort!.postMessage({ ok: true, data: runAudit(dataDir, siteUrl, opts) }); }
catch (e) { parentPort!.postMessage({ ok: false, error: e instanceof Error ? e.message : String(e) }); }
