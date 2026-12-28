import { describe, expect, it } from 'vitest';
import { auditCard, auditCardText } from '../../src/core/auditCard.js';
import { propertyFor } from '../../src/core/propertyFor.js';

const none = async (): Promise<string[]> => [];
describe('a plain domain', () => {
  const held = [{ siteUrl: 'https://shop.test/', gsc: true }, { siteUrl: 'sc-domain:shop.test', gsc: true }, { siteUrl: 'https://crawled.test/' }];
  it('means the whole-domain property held here', async () => { expect(await propertyFor('shop.test', held, none)).toBe('sc-domain:shop.test'); expect(await propertyFor('www.Shop.test', held, none)).toBe('sc-domain:shop.test'); });
  it('or the one Search Console lists, before a crawl with no search data', async () => { expect(await propertyFor('crawled.test', held, async () => ['sc-domain:crawled.test'])).toBe('sc-domain:crawled.test'); expect(await propertyFor('crawled.test', held, none)).toBe('https://crawled.test/'); });
  it('never a different site', async () => { expect(await propertyFor('hop.test', held, async () => ['sc-domain:myhop.test'])).toBe('hop.test'); });
  it('and an exact property is left alone, also when Search Console fails', async () => { expect(await propertyFor('https://shop.test/', held, none)).toBe('https://shop.test/'); expect(await propertyFor('new.test', held, async () => { throw new Error('off'); })).toBe('new.test'); });
});
describe('the results card', () => {
  const check = (check_id: string, severity: string, priority: number, urls?: number): any => ({ check_id, category: 'content', severity, count: 4, priority, urls });
  const d: any = { siteUrl: 'sc-domain:shop.test', healthScore: { score: 91 }, clickWindows: { current: 1200, prior: 1000 }, auditDeltas: [{ runId: 'r', opened: 2, resolved: 5 }],
    findings: { runId: 'r', total: 40, byCheck: [check('large-html', 'low', 900, 9), check('missing-title', 'high', 10, 3), check('noindex-with-traffic', 'crit', 50, 1), check('redirect-chain', 'med', 60)], top: ['missing-title', 'missing-title', 'noindex-with-traffic', 'redirect-chain', 'large-html'].map(check_id => ({ check_id, severity: check_id === 'noindex-with-traffic' ? 'crit' : 'high' })) } };
  it('starts where the dashboard starts, each job once', () => { const c = auditCard(d)!; expect(c.first.map(x => x.check)).toEqual(['missing-title', 'noindex-with-traffic', 'redirect-chain']); expect(c.findings).toEqual({ serious: 8, all: 40 }); expect(c.since).toEqual({ opened: 2, resolved: 5 }); });
  it('says the same in words', () => { const t = auditCardText(auditCard(d)!); expect(t).toContain('91 out of 100'); expect(t).toContain('1,200 (1,000 in the 28 before)'); expect(t).toContain('(1 page), check noindex-with-traffic'); expect(t).not.toMatch(/undefined|NaN|null/); });
  it('never invents what was not measured', () => { const c = auditCard({ siteUrl: 'x', findings: { runId: 'r', total: 0, byCheck: [], top: [] } } as any)!; expect(c).toMatchObject({ health: null, clicks: null, since: null, first: [] }); expect(auditCardText(c)).not.toMatch(/health|clicks/i); expect(auditCard({ siteUrl: 'x' } as any)).toBeNull(); });
});

describe('asking Google about pages', async () => {
  const path = await import('node:path'), { tmpDir } = await import('./tmp.js'), { AuditDatabase } = await import('../../src/core/AuditDatabase.js'), { UrlInspector } = await import('../../src/core/UrlInspector.js'), { dbPathFor } = await import('../../src/core/paths.js');
  const dir = tmpDir('inspect'), site = 'sc-domain:inspect.test', adb = new AuditDatabase(dbPathFor(dir, site)); void path;
  const put = adb.db.prepare(`INSERT INTO gsc_page_totals (date, page, page_key, clicks, impressions, position) VALUES ('2026-12-01', ?, ?, ?, 100, 3)`); for (let i = 0; i < 20; i++) put.run(`https://inspect.test/${i}`, `https://inspect.test/${i}`, 100 - i); adb.close();
  const run = (inspectUrl: (s: string, u: string) => Promise<unknown>) => new UrlInspector({ inspectUrl } as any, dir).run(site, { limit: 20, delayMs: 0 }, () => {}, new AbortController().signal);
  it('goes five at a time, and every page is asked about once', async () => {
    let now = 0, most = 0; const seen: string[] = [];
    const r = await run(async (_s, u) => { seen.push(u); most = Math.max(most, ++now); await new Promise(x => setTimeout(x, 5)); now--; return { indexStatusResult: { verdict: 'PASS' } }; });
    expect(r).toMatchObject({ inspected: 20, failed: 0 }); expect(most).toBe(5); expect(new Set(seen).size).toBe(20); expect(seen).toHaveLength(20);
  });
  it('asks one at a time while nothing has worked', async () => { let calls = 0; await run(async () => { calls++; throw Object.assign(new Error('Quota exceeded'), { code: 429 }); }).catch(() => {}); expect(calls).toBeLessThanOrEqual(5); });
});
