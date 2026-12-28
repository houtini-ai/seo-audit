import { expect, it } from 'vitest';
import { CHECKS } from '../../src/audit/checks.js';
import { evidenceText } from '../../src/core/issueText.js';
import { PLAIN_TITLES } from '../../src/audit/plainTitles.js';

const byId = new Map(CHECKS.map(c => [c.id, c]));
it('every plain title belongs to a check, and says one thing', () => { for (const [id, t] of Object.entries(PLAIN_TITLES)) { expect(byId.has(id), id).toBe(true); expect(t.length, t).toBeLessThanOrEqual(62); expect(t).toMatch(/^[A-Z]/); expect(t).not.toMatch(/\u2014|CTR|iPR|canonical|noindex|4xx|SERP/i); } expect(new Set(Object.values(PLAIN_TITLES)).size).toBe(Object.keys(PLAIN_TITLES).length); });
it('every critical or high check has one', () => expect(CHECKS.filter(c => /crit|high/.test(c.severity) && !PLAIN_TITLES[c.id]).map(c => c.id)).toEqual([]));
it('the kind of evidence is said in words', () => { expect(['["D"]', '["D","G"]', '["G"]', '["N"]', '["G","N"]', null, 'x'].map(evidenceText)).toEqual(['A measured fact, from your crawl.', 'A measured fact, from your crawl and Search Console.', "A measured fact, from Google's own data.", 'A judgement: check it before acting.', 'A judgement, made from Search Console data: check it before acting.', '', '']); });
