import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { JobManager, liveJobTypes } from '../../src/core/JobManager.js';
import { assertNoLiveCrawl, liveCrawlKind } from '../../src/core/auditGuard.js';
import { jobScopeFor } from '../../src/core/paths.js';
import { tmpDir } from './tmp.js';

const open: JobManager[] = [];
const make = (dir: string, o = {}): JobManager => { const m = new JobManager({ dbPath: path.join(dir, '_jobs.db'), ...o }); open.push(m); return m; };
afterEach(() => { open.splice(0).forEach(m => m.close()); });
const until = async (f: () => boolean): Promise<void> => { for (let i = 0; i < 200 && !f(); i++) await new Promise(r => setTimeout(r, 10)); expect(f()).toBe(true); };
/** A job that runs until it is told to stop. */
const held = () => { let stop!: () => void; const p = new Promise<void>(r => { stop = r; }); return { run: () => p, stop }; };

describe('which jobs may start', () => {
  it('two that write the same tables of one site may not run together, from any program', async () => {
    const dir = tmpDir('jobs1'), a = make(dir), b = make(dir), h = held(), id = a.submit('crawl', {}, h.run, { scope: 'x.db' });
    for (const m of [a, b]) for (const kind of ['crawl', 'sync', 'refresh', 'inspect', 'crux']) expect(() => m.submit(kind, {}, async () => 1, { scope: 'x.db' })).toThrow(/crawl job is already running/);
    h.stop(); await until(() => a.get(id)?.state === 'completed');
    const again = b.submit('sync', {}, async () => 1, { scope: 'x.db' }); await until(() => b.get(again)?.state === 'completed');
  });
  it('another site, or a job with tables of its own, may', async () => {
    const dir = tmpDir('jobs2'), m = make(dir), h = held(); m.submit('crawl', {}, h.run, { scope: 'x.db' });
    const ids = [m.submit('crawl', {}, async () => 1, { scope: 'y.db' }), m.submit('backlinks', {}, async () => 1, { scope: 'x.db' })];
    await until(() => ids.every(i => m.get(i)?.state === 'completed')); h.stop();
  });
  it('with a job runner nothing runs here, and one site\'s jobs are handed out one at a time', async () => {
    const dir = tmpDir('jobs3'), m = make(dir, { runner: 'external' }); let ran = false;
    const first = m.submit('crawl', { a: 1 }, async () => { ran = true; }, { scope: 'x.db' }), second = m.submit('sync', {}, async () => { ran = true; }, { scope: 'x.db' });
    expect(ran).toBe(false); expect(m.get(first)?.state).toBe('queued');
    const runner = make(dir), one = runner.claimNext()!; expect([one.job.id, one.args]).toEqual([first, { a: 1 }]); expect(runner.claimNext()).toBeNull();
    await runner.runClaimed(one, async () => 'ok'); expect(runner.claimNext()?.job.id).toBe(second);
  });
  it('a queued job can be cancelled before it starts', () => { const m = make(tmpDir('jobs4'), { runner: 'external' }), id = m.submit('crawl', {}, async () => 1, { scope: 'x.db' }); expect(m.cancel(id)).toBe(true); expect(m.get(id)?.state).toBe('cancelled'); expect(m.claimNext()).toBeNull(); });
});
describe('what is known about a job', () => {
  it('its result and its failure outlive the program that ran it', async () => {
    const dir = tmpDir('jobs5'), a = make(dir), good = a.submit('x', {}, async () => ({ n: 7 })), bad = a.submit('x', {}, async () => { throw new Error('no such site'); });
    await until(() => [good, bad].every(i => a.get(i)?.state !== 'running')); a.close();
    const b = make(dir); expect(b.get(good)).toMatchObject({ state: 'completed', result: { n: 7 } }); expect(b.get(bad)).toMatchObject({ state: 'failed', error: 'no such site' });
  });
  it('one whose program died reads as interrupted, but a delete still treats it as running', async () => {
    const dir = tmpDir('jobs6'), a = make(dir, { heartbeatMs: 1e9 }), h = held(), id = a.submit('crawl', {}, h.run, { scope: 'x.db' }), b = make(dir, { staleMs: 20 });
    await until(() => b.get(id)?.state === 'interrupted'); expect(b.possiblyRunning().map(j => j.id)).toContain(id); h.stop();
  });
  it('an audit waits for a crawl of the same site only', () => {
    const dir = tmpDir('jobs7'), m = make(dir), h = held(), site = 'sc-domain:example.com'; m.submit('crawl', {}, h.run, { scope: jobScopeFor(dir, site) });
    expect(liveCrawlKind(dir, site)).toBe('crawl'); expect(() => assertNoLiveCrawl(dir, site)).toThrow(/crawl is running/); expect(() => assertNoLiveCrawl(dir, 'sc-domain:other.com')).not.toThrow();
    expect([...liveJobTypes(dir)!]).toEqual(['crawl']); h.stop();
  });
});
