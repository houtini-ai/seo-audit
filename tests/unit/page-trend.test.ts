import { expect, it } from 'vitest';
import { pageCategory } from '../../src/core/dashboardData.js';

const page = (clicks: number, impressions = 1000): { clicks: number; impressions: number } => ({ clicks, impressions });
it('up and down start at the same distance', () => { expect(pageCategory(page(115), page(100))).toBe('growing'); expect(pageCategory(page(85), page(100))).toBe('falling'); expect(pageCategory(page(86), page(100))).toBe('stable'); expect(pageCategory(page(114), page(100))).toBe('stable'); });
it('nothing content decay lists (10 clicks or more before, a fifth or more gone) is stable', () => { for (let before = 10; before <= 400; before++) for (const now of [0, Math.floor(before / 2), Math.ceil(before * 0.8) - 1]) expect(pageCategory(page(now), page(before)), `${before} to ${now}`).toBe('falling'); });
it('a page with few clicks has no trend', () => expect(pageCategory(page(3), page(9))).toBe('few clicks'));
