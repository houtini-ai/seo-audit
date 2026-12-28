import { expect, it } from 'vitest';
import { isSmallPct, pctText, rankChange, RANK_STEADY } from '../../src/core/displayRules.js';
import { buildVerdict } from '../../src/core/summaryVerdict.js';
import { pageCategory } from '../../src/core/dashboardData.js';
import { delta, rankDelta } from '../../src/ui/lib/kpi.js';

const says = (now: number): string => buildVerdict({ clicks: { current: now, prior: 1000 } }).segments.map(s => s.text).join('');
it('the sentence and the number beside it agree, either side of 5%', () => {
  for (let now = 930; now <= 1070; now++) { const pct = (now - 1000) / 10, tile = delta(pct), printed = Number(/(\d+)%/.exec(tile.replace(/title="[^"]*"/, ''))?.[1] ?? 0); expect(says(now).includes('flat'), String(now)).toBe(printed < 5); expect(tile.includes('chg flat'), String(now)).toBe(printed < 5); }
  expect(says(1046)).toContain('up 5%'); expect(says(954)).toContain('down 5%'); expect(says(1044)).toContain('flat');
});
it('halves round the same way up and down', () => { expect([4.5, -4.5].map(isSmallPct)).toEqual([false, false]); expect([pctText(4.5), pctText(-4.5), pctText(0.3)]).toEqual(['5%', '5%', '<1%']); });
it('a page that prints 15% is growing or falling', () => { const p = (clicks: number): { clicks: number; impressions: number } => ({ clicks, impressions: 9000 }); expect(pageCategory(p(1146), p(1000))).toBe('growing'); expect(pageCategory(p(854), p(1000))).toBe('falling'); expect(pageCategory(p(1144), p(1000))).toBe('stable'); });
it('a move that prints 0.3 is a move', () => { expect(rankChange(10, 10.26).positions).toBe(RANK_STEADY); expect(rankDelta(10, 10.26)).toContain('chg up'); expect(rankDelta(10, 10.24)).toContain('chg flat'); });
