/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Writes one data export off the main thread (see dataExport.ts).
import { parentPort, workerData } from 'node:worker_threads';
import { writeDataExport, type ExportFormat } from './dataExport.js';

const { dataDir, siteUrl, format, days, outDir } = workerData as { dataDir: string; siteUrl: string; format: ExportFormat; days: number; outDir: string };
try { parentPort!.postMessage({ ok: true, data: writeDataExport(dataDir, siteUrl, format, days, outDir) }); }
catch (e) { parentPort!.postMessage({ ok: false, error: e instanceof Error ? e.message : String(e) }); }
