import { describe, expect, it } from 'vitest';
import { followStart, followUp, waitSeconds } from '../../src/core/followUp.js';

const job = (o: object) => ({ id: 'a1', type: 'crawl', state: 'running', progress: {}, ...o }) as Parameters<typeof followUp>[0];
const fetching = (etaSeconds: number | null) => ({ progress: { stage: 'fetching', etaSeconds } });

describe('what Claude is told to do about a job', () => {
  it('is to stay with it, from the start', () => {
    expect(followStart('crawl')).toMatch(/not finished.*check_sync_status.*tell the user/is);
    expect(followStart('refresh')).toMatch(/not finished.*check_sync_status/is);
  });
  it('is to check again while it runs, and to be honest if it cannot', () => {
    for (const state of ['queued', 'running']) expect(followUp(job({ state }))).toMatch(/not finished.*same jobId.*will not be able to alert them/s);
    expect(followUp(job(fetching(3600)))).toContain('10 minutes (600 seconds)');
  });
  it('waits half the time left, within 1 to 10 minutes, and ignores an old estimate', () => {
    expect([30, 400, 9000, null].map(s => waitSeconds(fetching(s)))).toEqual([60, 200, 600, 60]);
    expect(waitSeconds({ progress: { stage: 'link-graph', etaSeconds: 900 } })).toBe(60);
  });
  it('is to report a finished crawl with what was not read', () => {
    const result = { crawled: 3980, failed: 2, skipped: 3, rateLimited: { unfetched: 15 }, dashboard: 'http://127.0.0.1:1/d' };
    const t = followUp(job({ state: 'completed', result, progress: { maxPages: 4000 } }));
    expect(t).toMatch(/http:\/\/127\.0\.0\.1:1\/d.*Tell the user now/s);
    expect(t).toMatch(/read 3,980 pages; 2 failed; 15 were refused/); expect(t).toContain('limit of 4,000 pages'); expect(t).toContain('run_audit');
    expect(followUp(job({ state: 'completed', result: { ...result, crawled: 20 }, progress: { maxPages: 4000 } }))).not.toContain('limit of');
    expect(followUp(job({ state: 'completed', type: 'refresh', result: { crawl: result } }))).toContain('3,980 pages');
  });
  it('is to write up a finished audit', () => expect(followUp(job({ state: 'completed', type: 'refresh', result: { audit: { brief: 'FACTS' } } }))).toContain('NOW WRITE IT UP'));
  it('is to say why it ended early, and not to start again unasked', () => {
    for (const state of ['failed', 'interrupted', 'cancelled']) expect(followUp(job({ state }))).toMatch(/Tell the user.*Do not start it again/s);
    expect(followUp(job({ state: 'queued', noRunner: true }))).toMatch(/waiting will not help/);
  });
});
