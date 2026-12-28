/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/** The thread reports run on (see viewRunner.ts). */
import { parentPort } from 'node:worker_threads';
import type { DfsResponse } from '../DataForSeoClient.js';
import type { RunCtx } from './base.js';
import { ResearchStore } from './store.js';
import { paidOpts, realCtx, type FromWorker, type ToWorker } from './viewRunner.js';
import { VIEWS } from './views.js';

const post = (m: FromWorker): void => parentPort!.postMessage(m);
const waiting = new Map<number, { resolve: (r: DfsResponse) => void; reject: (e: Error) => void }>();
let asked = 0;

parentPort!.on('message', async (m: ToWorker) => {
  if ('paid' in m) {
    const w = waiting.get(m.paid); waiting.delete(m.paid);
    if (m.error != null) w?.reject(new Error(m.error)); else w?.resolve(m.reply as DfsResponse);
    return;
  }
  const { run } = m;
  let store: ResearchStore | null = null;
  try {
    const v = VIEWS.find(x => x.id === m.view); if (!v) throw new Error('No such view.');
    store = new ResearchStore(m.dataDir);
    const paid: RunCtx['paid'] = (step, call) => call({
      call: (path: string, body: unknown, opts: ReturnType<typeof paidOpts>) => new Promise<DfsResponse>((resolve, reject) => { const n = ++asked; waiting.set(n, { resolve, reject }); post({ run, paid: n, step, path, body, opts }); }),
    } as unknown as Parameters<typeof call>[0], paidOpts(m.maxSerpAgeDays));
    const done = await v.run(m.ask, realCtx(m.dataDir, store, m.maxSerpAgeDays, { paid, say: s => post({ run, say: s }) }));
    store.close(); store = null;
    post({ run, done });
  } catch (e) { post({ run, error: e instanceof Error ? e.message : String(e) }); }
  finally { store?.close(); }
});
