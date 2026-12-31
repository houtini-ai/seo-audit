/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { describe, expect, it, vi } from 'vitest';
import { alerts, claimAlert, deleteAlert, digest, runAlert, saveAlert, startAlerts } from '../../src/core/research/alerts.js';
import { MOST_NOTICES, sendIndexNow } from '../../src/core/research/connections.js';
import { stories } from '../../src/core/research/stories.js';
import { ResearchStore } from '../../src/core/research/store.js';
import type { Payload } from '../../src/core/research/types.js';
import { tmpDir } from './tmp.js';

const found = (...urls: string[]): Payload => ({ facts: [], charts: [], notes: [], tables: [{ id: 'stories', label: 'Stories', columns: ['title', 'from', 'up', 'link'].map(key => ({ key, label: key, kind: 'text' as const })), rows: urls.map(u => ['Boot recall', 'news.example', 'my own search (shown 80% more)', u]) }] });
describe('a story alert', () => {
  it('stopped while it was reading posts nothing', async () => {
    const s = new ResearchStore(tmpDir('stopped')), id = s.saveResult('stories', 'k', 'boots', { feeds: ['https://news.example/feed'] }, found('https://news.example/1'), 0);
    saveAlert(s, { resultId: id, every: 'day', webhook: 'https://hooks.example/x' }, new Date('2026-12-01')); const row = claimAlert(s, new Date('2026-12-05'))!, post = vi.fn(async () => { /* sent */ });
    const read = vi.spyOn(stories, 'run').mockImplementation(async () => { deleteAlert(s, row.id); return found('https://news.example/2'); });
    expect(await runAlert(s, row, {} as never, post)).toMatch(/^Stopped/); expect(post).not.toHaveBeenCalled(); expect(alerts(s)).toEqual([]); read.mockRestore(); s.close();
  });
  it('never tells the address which of your searches a story matches', () => { const { text } = digest('boots', found('https://news.example/1'), new Set()); expect(text).toContain('Boot recall (news.example)'); expect(text).not.toMatch(/my own search/); });
});
it('writers nobody wrote to go in time, though no list is opened', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
  const dir = tmpDir('writers'), s = new ResearchStore(dir), put = s.db.prepare("INSERT INTO outreach_contact (list_id, key, kind, name, why, added_at) VALUES (1, ?, 'Writer', ?, 'x', ?)");
  s.db.prepare("INSERT INTO outreach_list VALUES (1, 'a', '', '')").run(); put.run('w:a', 'Old', new Date(Date.now() - 181 * 86400000).toISOString()); put.run('w:b', 'New', new Date().toISOString());
  const stop = startAlerts(() => dir); await vi.advanceTimersByTimeAsync(46_000); stop(); vi.useRealTimers();
  expect(s.db.prepare('SELECT name FROM outreach_contact').pluck().all()).toEqual(['New']); s.close();
});
describe('telling Bing about more than one host', () => {
  const pages = (host: string, n: number): string[] => Array.from({ length: n }, (_, i) => `https://${host}/p${i}`);
  const send = (s: ResearchStore, urls: string[], has: string[], posts: { host: string; urlList: string[] }[], status = 200) => sendIndexNow({ store: s, siteUrl: 'sc-domain:shop.example', payload: { facts: [], charts: [], notes: [], tables: [{ id: 'tell', label: '', columns: [], rows: urls.map(u => [u, 'Changed', '']) }] },
    read: async u => (has.includes(new URL(u).host) ? { status: 200, text: s.db.prepare('SELECT key FROM indexnow_key').pluck().get() as string } : { status: 404, text: '' }), probe: async l => l.map(url => ({ url, status: 200 })) as never, post: async b => { posts.push(b as never); return status; } });
  it('one without its key file does not keep the others waiting', async () => {
    const s = new ResearchStore(tmpDir('hosts')), posts: { host: string; urlList: string[] }[] = [], r = await send(s, [...pages('blog.shop.example', 2), ...pages('shop.example', 2), ...pages('help.shop.example', 1)], ['shop.example', 'help.shop.example'], posts);
    expect(posts.map(p => [p.host, p.urlList.length])).toEqual([['shop.example', 2], ['help.shop.example', 1]]); expect(r).toMatchObject({ sent: 3, waiting: 2, skipped: [{ url: 'blog.shop.example', why: expect.stringMatching(/key file is not there/) }] });
    await expect(send(s, pages('blog.shop.example', 2), [], posts)).rejects.toThrow(/key file is not there/); expect(posts).toHaveLength(2); s.close();
  });
  it('one press sends no more than the most, whatever the hosts', async () => {
    const s = new ResearchStore(tmpDir('most')), posts: { host: string; urlList: string[] }[] = []; const r = await send(s, [...pages('a.shop.example', 40), ...pages('b.shop.example', 40)], ['a.shop.example', 'b.shop.example'], posts);
    expect(r.sent).toBe(MOST_NOTICES); expect(posts.map(p => p.urlList.length)).toEqual([40, 10]); s.close();
  });
});
