import { describe, expect, it } from 'vitest';
import { runAudit } from '../../src/audit/engine.js';
import { AuditDatabase } from '../../src/core/AuditDatabase.js';
import { expectedCtr } from '../../src/core/ctrModel.js';
import { dbPathFor } from '../../src/core/paths.js';
import { tmpDir } from './tmp.js';

describe('clicks expected at a place', () => {
  it('fall with every place, and never below nothing', () => { const l = Array.from({ length: 10 }, (_, i) => expectedCtr(i + 1)); expect(l).toEqual([...l].sort((a, b) => b - a)); expect(new Set(l).size).toBe(10); expect(l[0]).toBeLessThan(1); expect(l[9]).toBeGreaterThan(0); });
  it('off page one are what tenth place gets at most, and odd places are safe', () => { for (const p of [11, 40, 100]) expect(expectedCtr(p)).toBeLessThanOrEqual(expectedCtr(10)); expect(expectedCtr(0)).toBe(expectedCtr(1)); expect(expectedCtr(1.4)).toBe(expectedCtr(1)); });
});
describe('what to fix first', () => {
  const dir = tmpDir('priority'), siteUrl = 'sc-domain:p.test', a = new AuditDatabase(dbPathFor(dir, siteUrl)), B = 'https://p.test';
  a.db.prepare("INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status, started_at) VALUES ('c', ?, 'p.test', 'completed', datetime('now'))").run(B);
  const page = a.db.prepare("INSERT INTO pages (crawl_id, url, url_key, status_code, content_type, indexable, is_internal, title, h1, word_count) VALUES ('c', @u, @u, 200, 'text/html', 1, 1, @t, @t, 500)");
  for (const [p, t] of [['/', 'Home of the test'], ['/busy', null], ['/quiet', null], ['/none', null]] as const) page.run({ u: B + p, t });
  const g = a.db.prepare('INSERT INTO gsc_page_totals (date, page, page_key, clicks, impressions, ctr, position) VALUES (?, ?, ?, ?, ?, 0.1, 4)');
  for (let d = 3; d < 40; d++) { const day = new Date(Date.now() - d * 864e5).toISOString().slice(0, 10); g.run(day, `${B}/busy`, `${B}/busy`, 50, 500); g.run(day, `${B}/quiet`, `${B}/quiet`, 1, 10); }
  a.db.exec("INSERT INTO search_analytics (date, query, page, page_key, clicks, impressions, position) SELECT date, 'a search', page, page_key, clicks, impressions, position FROM gsc_page_totals");
  a.close(); runAudit(dir, siteUrl);
  const db = new AuditDatabase(dbPathFor(dir, siteUrl)), rows = (db.db.prepare('SELECT check_id id, url_key url, priority, certainty, effort FROM findings').all() as { id: string; url: string | null; priority: number; certainty: number; effort: string }[]).map(r => ({ ...r, e: JSON.parse(r.effort) as { hours: number; expectedClicks: number; yield: number } })); db.close();
  it('is always clicks at stake, times how much a fix wins back, times how sure we are, over the hours', () => {
    expect(rows.length).toBeGreaterThan(3);
    for (const r of rows.filter(x => x.e.hours >= 0.5 && x.e.expectedClicks >= 5)) { const p = (r.e.expectedClicks * r.e.yield * r.certainty) / r.e.hours; expect(Math.abs(r.priority - p) / p, r.id).toBeLessThan(0.12); } // the stored parts are rounded
  });
  it('puts the same fault on a busier page higher, and never at nothing on a page without visits', () => {
    const t = new Map(rows.filter(r => r.id === 'missing-title').map(r => [r.url!.slice(B.length), r.priority]));
    expect([...t.keys()].sort()).toEqual(['/busy', '/none', '/quiet']); expect(t.get('/busy')!).toBeGreaterThan(t.get('/quiet')! * 10); expect(t.get('/quiet')!).toBeGreaterThan(t.get('/none')!); expect(t.get('/none')!).toBeGreaterThan(0);
  });
});
