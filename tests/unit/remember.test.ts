import { describe, expect, it } from 'vitest';
import { embedderFor, scorerFor } from '../../src/core/research/coverage.js';
import { ResearchStore } from '../../src/core/research/store.js';
import { tmpDir } from './tmp.js';

describe('what the small model said is remembered', () => {
  const dir = tmpDir('remember');
  it('a passage is scored once for a question, in any report, and a changed one again', async () => {
    const asked: string[][] = [], model = async (q: string, p: string[]): Promise<number[]> => { asked.push(p); return p.map(x => q.length + x.length / 10); };
    let s = new ResearchStore(dir); const first = await scorerFor(s, model)('q', ['aa', 'bbbb']); s.close(); s = new ResearchStore(dir);
    expect(await scorerFor(s, model)('q', ['bbbb', 'new', 'aa'])).toEqual([first[1], 1.3, first[0]]); await scorerFor(s, model)('other', ['aa']); s.close();
    expect(asked).toEqual([['aa', 'bbbb'], ['new'], ['aa']]);
  });
  it('and so is a text\'s meaning, exactly', async () => {
    let n = 0; const v = Float32Array.from([0.1, -0.7, 1 / 3]), model = async (t: string[]): Promise<Float32Array[]> => { n += t.length; return t.map(() => v); };
    let s = new ResearchStore(dir); await embedderFor(s, model)(['x', 'y']); s.close(); s = new ResearchStore(dir); expect(await embedderFor(s, model)(['y', 'x'])).toEqual([v, v]); expect(n).toBe(2); s.close();
  });
  it('a failure is not', async () => { const s = new ResearchStore(dir); await expect(scorerFor(s, async () => { throw new Error('no model'); })('z', ['aa'])).rejects.toThrow('no model'); expect(await scorerFor(s, async () => [5])('z', ['aa'])).toEqual([5]); s.close(); });
  it('is dropped 90 days after it was last wanted', async () => { const s = new ResearchStore(dir); s.db.prepare('UPDATE passage_score SET used_day = used_day - 91').run(); s.forgetOldScores(); expect(s.db.prepare('SELECT COUNT(*) FROM passage_score').pluck().get()).toBe(0); s.close(); });
});
