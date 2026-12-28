import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AuditDatabase } from '../../src/core/AuditDatabase.js';
import { aiCurves, clickRates, curveFrom, type Measured } from '../../src/core/clickRates.js';
import { expectedCtr } from '../../src/core/ctrModel.js';
import { usualRateText } from '../../src/core/estimates.js';
import { ensureGscRows } from '../../src/core/gscRows.js';
import { tmpDir } from './tmp.js';

const place = (position: number, impressions: number, clicks: number, searches = 200): Measured => ({ position, searches, impressions, clicks, evenImpressions: impressions, evenClicks: clicks });
const site = (first: number): Measured[] => Array.from({ length: 11 }, (_, i) => place(i + 1, 20000, Math.round((20000 * first) / (i + 1))));

describe('the curve', () => {
  it('follows what the site earns, not the published figure', () => { const c = curveFrom(site(0.05))!; expect(c[0].rate).toBeGreaterThan(0.045); expect(c[0].rate).toBeLessThan(0.056); expect(c[0].published).toBe(0.28); });
  it('is not used on too little data', () => { expect(curveFrom([place(1, 500, 20, 20), place(2, 500, 10, 20)])).toBeNull(); expect(curveFrom(site(0.05).map(r => ({ ...r, clicks: 1, evenClicks: 1 })))).toBeNull(); });
  it('never rises down the page, whatever was measured', () => { const c = curveFrom([place(1, 5000, 50), place(2, 5000, 400), place(3, 5000, 100), place(4, 5000, 300)])!; for (let i = 1; i < c.length; i++) expect(c[i].rate).toBeLessThanOrEqual(c[i - 1].rate); });
  it('fills an unmeasured place from the site, not from the published figure', () => { const c = curveFrom(site(0.05).filter(r => r.position !== 4))!; expect(c[3].measured).toBe(false); expect(c[3].rate).toBeLessThan(expectedCtr(4) / 2); });
  it('splits by AI only where two groups can be judged', () => {
    const own = curveFrom(site(0.05))!, low = site(0.07).map(r => ({ ...r, group: 0 })), high = site(0.005).map(r => ({ ...r, group: 3 }));
    const both = aiCurves([...low, ...high], own); expect(both).toHaveLength(4); expect(both[3].points[0].rate).toBeLessThan(both[0].points[0].rate / 5);
    expect(both[1].points[0].rate).toBeCloseTo(own[0].rate, 3); expect(aiCurves(low, own)).toEqual([]);
  });
});

it('never gives a page shown more in AI answers a higher rate', () => {
  const own = curveFrom(site(0.05))!, l = aiCurves([0.05, 0.02, 0.09, 0.03].flatMap((x, group) => site(x).map(r => ({ ...r, group }))), own);
  for (let g = 0; g < 4; g++) for (let p = 0; p < 11; p++) { if (g) expect(l[g].points[p].rate).toBeLessThanOrEqual(l[g - 1].points[p].rate); if (p) expect(l[g].points[p].rate).toBeLessThanOrEqual(l[g].points[p - 1].rate); }
});

/** A site whose guides earn 8% in first place, and whose answers, shown mostly in AI, earn 0.5%. */
const dir = tmpDir('rates');
function shop(name: string, ai: boolean, scale = 1): AuditDatabase {
  const adb = new AuditDatabase(path.join(dir, `${name}.db`)), db = adb.db, end = Date.now() - 4 * 864e5, day = (n: number): string => new Date(end - n * 864e5).toISOString().slice(0, 10);
  const q = db.prepare(`INSERT INTO search_analytics (date, query, page, page_key, clicks, impressions, ctr, position) VALUES (?, ?, ?, ?, ?, ?, 0, ?)`), p = db.prepare(`INSERT INTO gsc_page_totals (date, page, page_key, clicks, impressions, position) VALUES (?, ?, ?, ?, ?, ?)`), a = db.prepare(`INSERT INTO gsc_surface_totals (surface, date, page, page_key, clicks, impressions) VALUES ('ai_web', ?, ?, ?, ?, ?)`);
  db.transaction(() => {
    for (let d = 0; d < 95; d++) for (const [kind, rate] of [['guide', 0.08], ['answer', 0.005]] as const) {
      const url = `https://${name}.test/${kind}`; let I = 0, C = 0;
      for (let i = 0; i < 600; i++) { const pos = (i % 10) + 1, imp = Math.round(12 * scale), c = Math.floor((imp * rate) / pos + ((d * 37 + i * 13) % 100) / 100); q.run(day(d), `${kind} search ${i}`, url, url, c, imp, pos); I += imp; C += c; }
      q.run(day(d), `${name} shop`, url, url, 90 * scale, 100 * scale, 1);
      p.run(day(d), url, url, C, I, 5); if (ai) a.run(day(d), url, url, kind === 'answer' ? C : 0, kind === 'answer' ? Math.round(I * 0.8) : 0);
    }
  })();
  ensureGscRows(db);
  return adb;
}
describe('a site', () => {
  it('gets a lower rate for a page AI shows often, and keeps the curves', () => {
    const adb = shop('split', true); try {
      const r = clickRates(adb.db, 'sc-domain:split.test'); expect(r.source).toBe('own');
      const guide = r.groupOf('https://split.test/guide'), answer = r.groupOf('https://split.test/answer'); expect([guide, answer]).toEqual([0, 3]);
      expect(r.at(1, answer)).toBeLessThan(r.at(1, guide) / 3); expect(r.at(1)).toBeLessThan(r.at(1, guide));
      expect(r.groupFor(0, true)).toBe(2); expect(r.groupFor(0.9, false)).toBe(0); expect(r.groupFor(null, null)).toBeNull();
      expect(adb.db.prepare('SELECT COUNT(*) FROM click_rate').pluck().get()).toBe(55);
      expect(r.at(1)).toBeLessThan(0.2); // the searches for its name, at 90%, are left out
      const said = usualRateText(r); expect(said).toContain('AI answers are taken into account'); expect(said).not.toMatch(/NaN|undefined|—/);
    } finally { adb.close(); }
  });
  it('without AI figures has one curve, and says so', () => { const adb = shop('single', false); try { const r = clickRates(adb.db, 'sc-domain:single.test'); expect(r.source).toBe('own'); expect(r.byAi).toEqual([]); expect(r.groupFor(0.9, true)).toBeNull(); expect(usualRateText(r)).toContain('too little data to split'); } finally { adb.close(); } });
  it('with no data falls back to the published curve', () => { const adb = new AuditDatabase(path.join(dir, 'none.db')); try { const r = clickRates(adb.db, 'sc-domain:none.test'); expect(r.source).toBe('published'); expect(r.at(1)).toBe(0.28); } finally { adb.close(); } });
});
