import { describe, expect, it } from 'vitest';
import { researchChat, type ResearchArgs } from '../../src/core/research/chat.js';

const payload = { verdict: 'Two to fix.', facts: [{ label: 'Pages', value: 2, kind: 'num' }], charts: [], notes: ['A dash means not measured.'], indexNow: { key: 'k', pages: 1, most: 1 },
  tables: [{ id: 'main', label: 'Pages', columns: [{ key: 'p', label: 'Page', kind: 'text' }, { key: 'n', label: 'Clicks', kind: 'num', explain: 'An estimate.' }], rows: Array.from({ length: 40 }, (_, i) => [`a|b ${i}`, i ? i : null]) }] };
function stand(over: { usd?: number; overBudget?: boolean; saved?: boolean; slow?: boolean } = {}) {
  const asked: [string, any][] = [], on = (name: string, f: (a: any) => unknown) => [name, async (a: any) => { asked.push([name, a]); return f(a); }] as const;
  const h = Object.fromEntries([
    on('research_home', () => ({ connected: true, recent: [{ id: 7, view: 'free', title: 'Old', createdAt: '2026-12-01T00:00:00Z' }], views: [
      { id: 'free', label: 'Free one', question: 'What?', group: 'Links', free: true, needsSite: true, fields: [{ id: 'topics', kind: 'lines', label: 'Topics', example: 'tea', what: 'topic' }] },
      { id: 'paid', label: 'Paid one', question: 'How much?', group: 'Keywords', fields: [{ id: 'q', kind: 'text', label: 'Keyword', example: 'tea', what: 'keyword', must: true }] },
      { id: 'log', label: 'Log', question: 'Who?', group: 'Crawl', free: true, fields: [{ id: 'f', kind: 'file', label: 'Log', accept: '.log' }] }] })),
    on('research_quote', () => (over.saved ? { saved: { id: 7 } } : { quoteId: 'Q', usd: over.usd ?? 0, lines: [{ label: 'One lookup', usd: over.usd ?? 0 }], budget: { cap: 10, spent: 1 } })),
    on('research_run', () => (over.overBudget ? { overBudget: true, cap: 10, spent: 9.9, usd: 0.5 } : { runId: 'R' })),
    on('research_progress', () => (over.slow ? { state: 'running', step: 'Reading', spentUsd: 0 } : { state: 'done', step: '', resultId: 7, spentUsd: over.usd ?? 0 })),
    on('research_result', () => ({ id: 7, title: 'A result', createdAt: '2026-12-28T10:00:00Z', payload })),
  ]);
  return { asked, go: (a: ResearchArgs) => researchChat(h as any, a, { waitMs: 20, pollMs: 5 }), ran: () => asked.filter(x => x[0] === 'research_run').length };
}
describe('paid reports', () => {
  it('give a price and run nothing', async () => { const s = stand({ usd: 0.5 }), r = await s.go({ action: 'run', report: 'paid', input: { q: 'tea' }, confirm: true }); expect(r.text).toContain('Nothing has been spent'); expect(r.data.quoteId).toBe('Q'); expect(s.ran()).toBe(0); });
  it('do not run on the quote alone', async () => { const s = stand({ usd: 0.5 }); await expect(s.go({ action: 'run', quoteId: 'Q' })).rejects.toThrow(/agreed to its price/); expect(s.ran()).toBe(0); });
  it('run once agreed, and say what was spent', async () => { const s = stand({ usd: 0.5 }), r = await s.go({ action: 'run', quoteId: 'Q', confirm: true }); expect(s.ran()).toBe(1); expect(r.text).toContain('This cost $0.50'); });
  it('stop at the monthly budget', async () => { const r = await stand({ overBudget: true }).go({ action: 'run', quoteId: 'Q', confirm: true }); expect(r.text).toMatch(/^Not started/); });
});
describe('free reports', () => {
  it('run at once, and cut a long table without hiding it', async () => { const r = await stand().go({ action: 'run', report: 'free', siteUrl: 's' }); expect(r.text).toContain('This was free'); expect(r.text).toContain('25 more rows'); expect(r.text).toContain('a\\|b 1'); expect(r.text).toContain('| - |'); expect(r.text).toContain('An estimate.'); expect(r.text).toContain('done by the user'); });
  it('hand back a place to look when they take long', async () => { const r = await stand({ slow: true }).go({ action: 'run', report: 'free', siteUrl: 's' }); expect(r.data).toMatchObject({ runId: 'R', state: 'running' }); });
  it('page through one table', async () => { const r = await stand().go({ action: 'result', id: 7, table: 'main', offset: 30, limit: 5 }); expect(r.text).toContain('a\\|b 30'); expect(r.text).toContain('5 more rows'); expect(r.text).not.toContain('Two to fix'); });
  it('show a saved answer as saved', async () => { const s = stand({ saved: true }), r = await s.go({ action: 'run', report: 'paid', input: { q: 'tea' } }); expect(r.text).toContain('nothing was spent'); expect(s.ran()).toBe(0); });
});
it('mistakes are named before anything runs', async () => {
  const s = stand();
  await expect(s.go({ action: 'run', report: 'nope' })).rejects.toThrow(/The reports are free, paid, log/);
  await expect(s.go({ action: 'run', report: 'paid' })).rejects.toThrow(/needs input\.q/);
  await expect(s.go({ action: 'run', report: 'free', input: { wrong: 1 } })).rejects.toThrow(/no input called wrong/);
  await expect(s.go({ action: 'run', report: 'log' })).rejects.toThrow(/runs on the dashboard/);
  await expect(s.go({ action: 'run' })).rejects.toThrow(/needs a report/);
  expect(s.ran()).toBe(0); expect((await s.go({ action: 'list' })).text).toContain('dashboard only'); expect((await s.go({ action: 'list', report: 'free' })).text).toContain('- topics: Topics. A list, such as ["tea"].');
});
