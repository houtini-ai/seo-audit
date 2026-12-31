/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Reads a page on a thread of its own, with a time limit. A page is whatever a stranger wrote, and reading one is a
// single step nothing can interrupt from inside: a page built to be slow held up the whole program, its Cancel button
// included. Out here the thread can be ended, that page is reported as unread, and the next one gets a new thread.
import { existsSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { extractPage, type ExtractedPage } from './extract.js';

export const READ_LIMIT_MS = 20_000;
const IDLE_MS = 30_000;
type Args = Parameters<typeof extractPage>;
type Reply = { page: ExtractedPage } | { error: string };
interface Job { args: Args; done: (p: ExtractedPage) => void; failed: (e: Error) => void }

/** One thread, one page at a time, as before. It is started by the first page and let go when none has come for a while. */
export function pageReader(file: URL, limitMs = READ_LIMIT_MS): (...args: Args) => Promise<ExtractedPage> {
  const queue: Job[] = [];
  let thread: Worker | null = null, now: Job | null = null, clock: NodeJS.Timeout | undefined;
  const next = (): void => {
    if (now) return;
    clearTimeout(clock);
    if (!queue.length) { if (thread) { thread.unref(); clock = setTimeout(() => drop(), IDLE_MS); clock.unref(); } return; }
    now = queue.shift()!;
    try { (thread ??= start()).ref(); thread.postMessage(now.args); } catch (e) { drop(); end(j => j.failed(e as Error)); return; }
    clock = setTimeout(() => { drop(); end(j => j.failed(new Error(`the page could not be read: it was not finished after ${Math.round(limitMs / 1000)} seconds`))); }, limitMs);
  };
  const end = (tell: (j: Job) => void): void => { const j = now; now = null; if (j) tell(j); next(); };
  const drop = (): void => { const t = thread; thread = null; void t?.terminate(); };
  const start = (): Worker => {
    const t = new Worker(file, { stdout: true }); // nothing a thread prints may reach the MCP's own output
    t.on('message', (r: Reply) => { if (t === thread) end(j => ('page' in r ? j.done(r.page) : j.failed(new Error(r.error)))); });
    // Out of memory, or gone for a reason of its own: that page is lost, not the crawl.
    const gone = (why: string): void => { if (t !== thread) return; thread = null; end(j => j.failed(new Error(`the page could not be read: ${why}`))); };
    t.on('error', e => gone(e.message)); t.on('exit', c => gone(`its reader stopped (code ${c})`));
    return t;
  };
  return (...args) => new Promise((done, failed) => { queue.push({ args, done, failed }); if (!now) next(); });
}

const file = new URL('./extractWorker.js', import.meta.url);
const read = existsSync(file) ? pageReader(file) : null; // run from source (the unit tests), there is no built thread to start
/** extractPage, on that thread. Rejects when the page can't be read in time. */
export const extractSafely = (...args: Args): Promise<ExtractedPage> => (read ? read(...args) : new Promise(done => done(extractPage(...args))));
