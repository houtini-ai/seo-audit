/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { AsyncResource } from 'node:async_hooks';
import { EventEmitter } from 'node:events';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { tmpDir } from './tmp.js';

// A stand-in thread that behaves as Node's does in the way that matters: its messages arrive in the setting it was opened in.
vi.mock('node:worker_threads', async importOriginal => ({
  ...await importOriginal<typeof import('node:worker_threads')>(),
  Worker: class extends EventEmitter {
    private readonly home = new AsyncResource('thread'); stdout = { resume() { /* nothing to read */ } }; ref() { /* a stand-in */ } unref() { /* a stand-in */ }
    private say(m: object): void { setImmediate(() => this.home.runInAsyncScope(() => { this.emit('message', m); })); }
    postMessage(m: { run: number; view?: string; paid?: number; reply?: unknown; error?: string }): void {
      const payload = { facts: [], charts: [], tables: [], notes: [] };
      if (m.view === 'ideas') this.say({ run: m.run, paid: 1, step: 'Looking', path: '/v3/dataforseo_labs/google/keyword_ideas/live', body: [{}], opts: { timeoutMs: 1000 } });
      else if (m.view) this.say({ run: m.run, done: payload });
      else this.say(m.error ? { run: m.run, error: m.error } : { run: m.run, done: payload });
    }
  },
}));
const { researchHandlers } = await import('../../src/core/research/service.js');
const { DataForSeoClient } = await import('../../src/core/DataForSeoClient.js');
const { AuditDatabase } = await import('../../src/core/AuditDatabase.js');
const { dbPathFor } = await import('../../src/core/paths.js');
const { ResearchStore } = await import('../../src/core/research/store.js');
const { getSerp } = await import('../../src/core/research/base.js');
const { readSerp } = await import('../../src/core/research/serp.js');
const { saveUpload } = await import('../../src/core/uploads.js');

const SITE = 'sc-domain:shop.example';
function setup(name: string): string {
  const dir = tmpDir(name), a = new AuditDatabase(dbPathFor(dir, SITE)); a.upsertProperty(SITE, 'non-www');
  a.db.prepare("UPDATE property_meta SET last_synced_at = '2026-12-01'").run(); a.close(); return dir;
}
const answer = (cost: number, result: unknown): typeof fetch => (async () => new Response(JSON.stringify({ status_code: 20000, cost, tasks: [{ status_code: 20000, result }] }))) as typeof fetch;
type H = ReturnType<typeof researchHandlers>;
async function run(h: H, view: string, input: object): Promise<{ state: string; error?: string; spentUsd: number; resultId?: number }> {
  const q = await h.research_quote({ view, input }) as { quoteId: string }, { runId } = await h.research_run({ quoteId: q.quoteId }) as { runId: string };
  for (;;) { const p = await h.research_progress({ runId }) as { state: string; spentUsd: number }; if (p.state !== 'running') return p; await new Promise(r => setTimeout(r, 5)); }
}

it('a paid report still runs after a free one opened the thread', async () => {
  const dir = setup('thread'), dfs = new DataForSeoClient('u', 'p', path.join(dir, 'c.db'), 20, { guard: true, fetchImpl: answer(0.02, [{}]) }), h = researchHandlers({ dataDir: () => dir, dfs: () => dfs });
  expect((await run(h, 'topics', { siteUrl: SITE })).state).toBe('done');
  expect(await run(h, 'ideas', { keyword: 'walking boots' })).toMatchObject({ state: 'done', spentUsd: 0.02 });
});

describe('a file the user gives', () => {
  // Stand-ins given to the handlers run the report here, not on the stand-in thread.
  it('is deleted even when it could not be read', async () => {
    const dir = setup('upload'), h = researchHandlers({ dataDir: () => dir, botList: () => Promise.reject(new Error('no list')) });
    const file = await saveUpload(dir, Readable.from(['203.0.113.7 is a visitor and this is no log\n']));
    expect(await run(h, 'server-log', { siteUrl: SITE, file })).toMatchObject({ state: 'failed', error: expect.stringMatching(/does not look like/) });
    await vi.waitFor(() => expect(readdirSync(path.join(dir, '_uploads'))).toEqual([]));
  });
});

describe('a results page', () => {
  const open = (name: string) => { const dir = tmpDir(name), store = new ResearchStore(dir), dfs = new DataForSeoClient('u', 'p', path.join(dir, 'c.db'), 20, { fetchImpl: answer(0.004, [{ items: [{ type: 'organic', rank_group: 1, url: 'https://a.example/', domain: 'a.example', title: 'A' }] }]) });
    return { store, cache: (dfs as unknown as { cache: import('better-sqlite3').Database }).cache, ctx: { store, maxSerpAgeDays: 20, paid: (_: string, call: (d: unknown, o: object) => unknown) => call(dfs, { timeoutMs: 1000 }) } as never }; };
  const ask = { locationCode: 2840, country: 'United States' };
  it('that was held is dated by when Google was read, on the page and in the store', async () => {
    const { store, cache, ctx } = open('dated'), day = new Date(Date.now() - 19 * 86400000).toISOString().slice(0, 10);
    await getSerp(ctx, ask, 'boots', { complete: true, clicks: 2 }); cache.prepare("UPDATE dataforseo_cache SET fetched_at = datetime('now', '-19 days')").run(); store.db.prepare('DELETE FROM research_serp').run();
    expect((await getSerp(ctx, ask, 'boots', { complete: true, clicks: 2 })).at.slice(0, 10)).toBe(day);
    expect((store.db.prepare('SELECT fetched_at FROM research_serp').pluck().get() as string).slice(0, 10)).toBe(day); store.close();
  });
  it('read earlier never replaces one read later', () => {
    const store = new ResearchStore(tmpDir('newer')), k = { keyword: 'boots', locationCode: 2840, languageCode: 'en', depth: 10, complete: true }, now = new Date().toISOString();
    store.saveSerp(k, { which: 'new' }, now); store.saveSerp(k, { which: 'old' }, new Date(Date.now() - 86400000).toISOString()); expect(store.serp(k, 20)).toEqual({ fetchedAt: now, data: { which: 'new' } }); store.close();
  });
  it('with an empty place in its list is still read', () => { expect(readSerp({ tasks: [{ result: [{ items: [null, { type: 'organic', rank_group: 1, url: 'https://a.example/', title: 'A' }] }] }], cached: false, cost: 0 }).organic).toHaveLength(1); });
});

describe('a list that is too long', () => {
  it('is cut at what the report says it takes, and the report says how many were left out', async () => {
    const dir = setup('long'), h = researchHandlers({ dataDir: () => dir }), r = await run(h, 'seasons', { topics: Array.from({ length: 13 }, (_, i) => `topic ${i}`) });
    const got = await h.research_result({ id: r.resultId }) as { input: { topics: string[] }; payload: { notes: string[] } };
    expect(got.input.topics).toHaveLength(10); expect(got.payload.notes[0]).toMatch(/^3 lines of "Topics.*" were left out: this report takes 10 at most\.$/);
  });
  it('is refused where a page left out would be counted as one left alone', async () => {
    const dir = setup('refused'), h = researchHandlers({ dataDir: () => dir }), pages = Array.from({ length: 501 }, (_, i) => `/p${i}`);
    await expect(h.research_quote({ view: 'change-test', input: { siteUrl: SITE, date: '2026-11-01', pages } })).rejects.toThrow(/takes 500 at most, and this has 501/);
    await expect(h.research_quote({ view: 'change-test', input: { siteUrl: SITE, date: '2026-11-01', pages: pages.slice(1) } })).resolves.toHaveProperty('quoteId');
  });
});

it('a comparison is made again when a result it was built on has changed', async () => {
  const dir = setup('built-on'), store = new ResearchStore(dir), h = researchHandlers({ dataDir: () => dir });
  const save = (): number => store.saveResult('audience', 'a', 'Boots', {}, { facts: [], charts: [], tables: [], notes: [] }, 0), a = save(), b = store.saveResult('audience', 'b', 'Socks', {}, { facts: [], charts: [], tables: [], notes: [] }, 0), input = { a: String(a), b: String(b) };
  expect((await run(h, 'audiences', input)).state).toBe('done'); expect(await h.research_quote({ view: 'audiences', input })).toHaveProperty('saved');
  await new Promise(r => setTimeout(r, 5)); expect(save()).toBe(a);
  expect(await h.research_quote({ view: 'audiences', input })).not.toHaveProperty('saved'); store.close();
});
