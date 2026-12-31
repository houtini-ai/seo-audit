import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { beginOwed, budgetLine, decidePaid, gateTool, owe, owedBy, readBudget, withLedger } from '../../src/core/paidGate.js';
import { JobManager } from '../../src/core/JobManager.js';
import { PortfolioStore } from '../../src/core/PortfolioStore.js';
import { disableSchedule, saveSchedule } from '../../src/core/portfolioSchedule.js';
import { PortfolioStore } from '../../src/core/PortfolioStore.js';
import { tmpDir } from './tmp.js';

const none = { cap: null, spent: 0 };
describe('nothing is spent without a yes', () => {
  it('asks first, whatever the price', () => { for (const quoteUsd of [0, 0.001, 50]) expect(decidePaid({ quoteUsd, budget: none })).toEqual({ action: 'ask' }); });
  it('takes only a real yes', () => { for (const confirm of ['true', 1, {}, null] as never[]) expect(decidePaid({ quoteUsd: 1, confirm, budget: none }).action).toBe('ask'); });
  it('never reads a missing price as free', () => { for (const quoteUsd of [NaN, Infinity, -1, undefined as never]) expect(() => decidePaid({ quoteUsd, confirm: true, budget: none })).toThrow(/No price/); });
});
describe('the monthly budget', () => {
  const at = (spent: number, promised = 0, o = {}) => decidePaid({ quoteUsd: 1, confirm: true, budget: { cap: 10, spent, promised }, ...o });
  it('can be spent to the cent, and not past it', () => { expect(at(9)).toEqual({ action: 'run', budgetUsd: 10 }); expect(at(9.01).action).toBe('over-budget'); });
  it('counts what running jobs were promised', () => expect(at(5, 4.5)).toMatchObject({ action: 'over-budget', spent: 9.5 }));
  it('is passed only when the user says so', () => expect(at(50, 0, { overBudget: true })).toEqual({ action: 'run', budgetUsd: null }));
  it('is not mentioned when there is none', () => expect(budgetLine(none)).toBe(''));
});
describe('a chat tool', () => {
  const dir = tmpDir('gate'), o = { dataDir: dir, quoteMd: 'Quote', quote: { usd: 0.5 }, repeat: 'x', cheaper: 'Less' };
  it('runs when asked, and gives the price alone when that is asked', () => {
    for (const confirm of [undefined, true]) expect(gateTool({ ...o, confirm })).toEqual({ reply: null, budgetUsd: null });
    const r = gateTool({ ...o, confirm: false }); expect(r.reply?.structuredContent).toEqual({ quote: { usd: 0.5 }, confirmed: false }); expect(r.reply?.content[0].text).toMatch(/nothing has been spent/);
  });
  it('stops at the monthly budget unless the user agrees to go over it', () => {
    const at = tmpDir('gate-cap'), s = new PortfolioStore(at); s.db.prepare('INSERT INTO portfolio_schedule (id, enabled, budget_usd_month) VALUES (1, 1, 0.4)').run(); s.close();
    expect(gateTool({ ...o, dataDir: at }).reply?.structuredContent.overBudget).toBe(true); expect(gateTool({ ...o, dataDir: at, overBudget: true }).reply).toBeNull();
  });
});
describe('the spend record', () => {
  const dir = tmpDir('ledger');
  const last = (): Record<string, unknown> => { const s = new PortfolioStore(dir); try { return s.db.prepare('SELECT * FROM portfolio_run ORDER BY id DESC LIMIT 1').get() as Record<string, unknown>; } finally { s.close(); } };
  it('holds what was spent, and leaves out what came from the cache', async () => {
    const s = new PortfolioStore(dir), r = await withLedger(s.db, { tier: 'research', quotedUsd: 1, note: 'n' }, async spend => { spend(0.2, false); spend(9, true); spend(0.1, false); return 'v'; }); s.close();
    expect(r.value).toBe('v'); expect(r.spentUsd).toBeCloseTo(0.3); expect(last()).toMatchObject({ status: 'completed', calls: 3, cache_hits: 1 });
  });
  it('keeps the money spent before a failure', async () => {
    const s = new PortfolioStore(dir); await expect(withLedger(s.db, { tier: 'research', quotedUsd: 1, note: 'n' }, async spend => { spend(0.4, false); throw new Error('vendor down'); })).rejects.toThrow('vendor down'); s.close();
    expect(last()).toMatchObject({ status: 'failed', spent_usd: 0.4 }); expect(last().note).toMatch(/vendor down/);
  });
  it('holds a running job at its quote until it ends', async () => {
    const s = new PortfolioStore(dir); let during = 0;
    await withLedger(s.db, { tier: 'research', quotedUsd: 2, note: 'n' }, async spend => { spend(0.5, false); during = readBudget(dir).promised!; }); s.close();
    expect(during).toBeCloseTo(1.5); expect(readBudget(dir).promised).toBe(0);
  });
});
describe('the budget the user set', () => {
  it('stays when the schedule is switched off, and goes only when it is removed', () => {
    const dir = tmpDir('cap'); saveSchedule(dir, { budgetUsd: 3 }); expect(disableSchedule(dir)).toBe(3); expect(readBudget(dir).cap).toBe(3);
    expect(disableSchedule(dir, { budgetUsd: 5 })).toBe(5); expect(disableSchedule(dir, { removeBudget: true })).toBeNull(); expect(readBudget(dir).cap).toBeNull(); expect(disableSchedule(dir, { budgetUsd: 1 })).toBe(1); expect(readBudget(dir).cap).toBe(1);
  });
});
describe('money agreed to for a job that has not begun', () => {
  const jobsOf = (dir: string): JobManager => new JobManager({ dbPath: path.join(dir, '_jobs.db'), runner: 'external' });
  it('counts while the job waits, and not once it is stopped', () => {
    const dir = tmpDir('owed'), jobs = jobsOf(dir), o = owe(dir, 2, false); expect(readBudget(dir).promised).toBe(2);
    const id = jobs.submit('backlinks', {}, async () => 1); owedBy(dir, o, id); expect(readBudget(dir).promised).toBe(2); jobs.cancel(id); expect(readBudget(dir).promised).toBe(0); jobs.close();
  });
  it('is looked at again when the job begins: the budget may have gone meanwhile', () => {
    const dir = tmpDir('owed2'), o = owe(dir, 2, false), agreed = owe(dir, 2, true); disableSchedule(dir, { budgetUsd: 1 });
    expect(() => beginOwed(dir, o)).toThrow(/nothing was bought.*would exceed the \$1 monthly budget/); expect(() => beginOwed(dir, agreed)).not.toThrow(); expect(readBudget(dir).promised).toBe(0);
  });
});

it('a budget from a schedule switched off before budgets were kept does not come back into force', () => {
  const dir = tmpDir('old-off'); saveSchedule(dir, { budgetUsd: 3 });
  const st = new PortfolioStore(dir); st.db.exec('UPDATE portfolio_schedule SET enabled = 0'); st.db.pragma('user_version = 0'); st.close(); // as the last version left it
  expect(readBudget(dir).cap).toBeNull(); disableSchedule(dir, { budgetUsd: 4 }); expect(readBudget(dir).cap).toBe(4);
});
