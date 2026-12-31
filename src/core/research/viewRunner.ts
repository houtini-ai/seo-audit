/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { AsyncResource } from 'node:async_hooks';
import { Worker } from 'node:worker_threads';
import { geminiReader } from '../factCheck.js';
import { googleFromEnv } from '../googleApi.js';
import { merchantGoogle } from '../keys.js';
import { botList, fetchOwn } from '../ownFetch.js';
import { politeReader } from '../politeReader.js';
import { fetchPlainPage } from '../reconResearch.js';
import { optionalSecret } from '../secrets.js';
import { sourcesFor } from '../sources/SourceClient.js';
import type { Ask, RunCtx } from './base.js';
import { speedKey, speedTest } from './connections.js';
import { embedderFor, scorerFor } from './coverage.js';
import type { ResearchStore } from './store.js';
import type { Payload } from './types.js';

/**
 * Reports read a site's whole database and score its text with a local model. Both hold their thread:
 * on a site with millions of rows one report kept the dashboard from answering anything for a minute.
 * So a report runs on a thread of its own. Only two things come back here while it works: the step it
 * is on, and each paid lookup, because the quote and the spend record are kept on this side.
 */
export const paidOpts = (maxSerpAgeDays: number): { timeoutMs: number; maxAgeDays?: number } => ({ timeoutMs: 120000, ...(maxSerpAgeDays === 0 ? { maxAgeDays: 0 } : {}) });

/** Everything a report may use, with the real services behind it. */
export function realCtx(dataDir: string, store: ResearchStore, maxSerpAgeDays: number, o: Pick<RunCtx, 'say' | 'paid'>): RunCtx {
  const key = optionalSecret('GEMINI_API_KEY');
  return {
    dataDir, store, maxSerpAgeDays, ...o, reader: key ? geminiReader(key) : null, readPage: fetchPlainPage, score: scorerFor(store), embed: embedderFor(store), visit: politeReader(), visitOwn: politeReader({ own: true }),
    speed: speedTest(speedKey()), fetchOwn, botList, sources: sourcesFor(dataDir), google: googleFromEnv(), merchant: merchantGoogle(),
  };
}

export type ToWorker = { run: number; view: string; ask: Ask; dataDir: string; maxSerpAgeDays: number } | { run: number; paid: number; reply?: unknown; error?: string };
export type FromWorker = { run: number } & ({ say: string } | { paid: number; step: string; path: string; body: unknown; opts: ReturnType<typeof paidOpts> } | { done: Payload } | { error: string });
interface Going { /** The thread it is on: when one dies, only its own reports end. */ on: Worker; ctx: Pick<RunCtx, 'say' | 'paid'>; resolve: (p: Payload) => void; reject: (e: Error) => void }

let worker: Worker | null = null, last = 0;
const going = new Map<number, Going>();
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function open(): Worker {
  if (worker) return worker;
  // Its output is kept from ours: the MCP server speaks its protocol over stdout.
  const w = new Worker(new URL('./viewWorker.js', import.meta.url), { stdout: true });
  w.stdout.resume();
  w.on('message', (m: FromWorker) => {
    const g = going.get(m.run); if (!g) return;
    if ('say' in m) g.ctx.say(m.say);
    else if ('paid' in m) {
      const answer = (o: { reply?: unknown; error?: string }): void => { w.postMessage({ run: m.run, paid: m.paid, ...o } satisfies ToWorker); };
      g.ctx.paid(m.step, dfs => dfs.call(m.path, m.body as Parameters<typeof dfs.call>[1], m.opts)).then(reply => answer({ reply }), e => answer({ error: message(e) }));
    } else end(m.run, 'done' in m ? () => g.resolve(m.done) : () => g.reject(new Error(m.error)));
  });
  const gone = (why: string): void => { if (worker === w) worker = null; for (const [k, g] of going) if (g.on === w) end(k, () => g.reject(new Error(why))); };
  w.on('error', e => { console.error('[research] report thread:', e); gone(`The report stopped: ${message(e)}`); });
  w.on('exit', () => gone('The report stopped before it was done. Run it again.'));
  w.unref();
  return (worker = w);
}
/** An idle thread never keeps the program open; a report that is running does. */
function end(run: number, then: () => void): void { going.delete(run); if (!going.size) worker?.unref(); then(); }

export function runView(view: string, ask: Ask, ctx: RunCtx): Promise<Payload> {
  return new Promise((resolve, reject) => {
    const w = open(), run = ++last;
    // The thread's messages arrive in the setting it was opened in, which may have been a free report's. The yes to spend belongs to this run.
    going.set(run, { on: w, ctx: { say: ctx.say, paid: AsyncResource.bind(ctx.paid) }, resolve, reject }); w.ref();
    w.postMessage({ run, view, ask, dataDir: ctx.dataDir, maxSerpAgeDays: ctx.maxSerpAgeDays } satisfies ToWorker);
  });
}
