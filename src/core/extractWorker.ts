/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// The thread extractSafely.ts reads pages on.
import { parentPort } from 'node:worker_threads';
import { extractPage } from './extract.js';

parentPort!.on('message', (args: Parameters<typeof extractPage>) => {
  try { parentPort!.postMessage({ page: extractPage(...args) }); } catch (e) { parentPort!.postMessage({ error: e instanceof Error ? e.message : String(e) }); }
});
