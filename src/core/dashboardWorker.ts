/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Builds one dashboard payload off the main thread (see dashboardAsync.ts).
import { parentPort, workerData } from 'node:worker_threads';
import { getDashboardData } from './dashboardData.js';

const { dataDir, siteUrl, days } = workerData as { dataDir: string; siteUrl: string; days?: number };
try { parentPort!.postMessage({ ok: true, data: getDashboardData(dataDir, siteUrl, { days }) }); }
catch (e) { parentPort!.postMessage({ ok: false, error: e instanceof Error ? e.message : String(e) }); }
