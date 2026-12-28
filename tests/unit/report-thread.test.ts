import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';

// Stand-in threads, so one can be made to die at a chosen moment.
const threads = vi.hoisted(() => [] as (import('node:events').EventEmitter & { sent: { run: number }[] })[]);
vi.mock('node:worker_threads', async importOriginal => ({
  ...await importOriginal<typeof import('node:worker_threads')>(),
  Worker: class extends EventEmitter { sent: { run: number }[] = []; stdout = { resume() { /* nothing to read */ } }; constructor() { super(); threads.push(this); } postMessage(m: { run: number }) { this.sent.push(m); } ref() { /* a stand-in */ } unref() { /* a stand-in */ } },
}));
const { runView } = await import('../../src/core/research/viewRunner.js');
const start = (): Promise<unknown> => runView('next', {} as never, { dataDir: 'x', maxSerpAgeDays: 0, say: () => { /* quiet */ }, paid: () => Promise.reject(new Error('not asked')) } as never);

it('a thread that dies ends its own reports, never one started since on the next thread', async () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => { /* expected */ });
  const first = start(); const failed = expect(first).rejects.toThrow(/stopped: out of memory/);
  threads[0].emit('error', new Error('out of memory')); await failed;
  const second = start(); expect(threads).toHaveLength(2);
  threads[0].emit('exit', 1); // Node sends this after the error, when a new report may already be running
  threads[1].emit('message', { run: threads[1].sent[0].run, done: { ok: true } });
  await expect(second).resolves.toEqual({ ok: true }); quiet.mockRestore();
});
