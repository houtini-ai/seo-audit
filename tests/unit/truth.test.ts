/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { AuditDatabase } from '../../src/core/AuditDatabase.js';
import { computeHealth } from '../../src/audit/history.js';
import { firstFindings } from '../../src/audit/workstreams.js';
import { finalizeLinkGraph } from '../../src/core/linkGraph.js';
import { getDashboardData } from '../../src/core/dashboardData.js';
import { clickWindows, pageMovers } from '../../src/core/summaryData.js';
import { buildVerdict } from '../../src/core/summaryVerdict.js';
import { extractPage } from '../../src/core/extract.js';
import { tmpDir } from './tmp.js';

// Each of these was wrong on a real site until tests/truth compared it with the source (28 December 2026).
const SITE = 'sc-domain:example.com', K = (p: string): string => `https://example.com/${p}`, open: AuditDatabase[] = [];
const day = (n: number): string => new Date(Date.now() - (n + 4) * 864e5).toISOString().slice(0, 10), END = day(0);
const make = (): { dir: string; adb: AuditDatabase } => { const dir = tmpDir('truth'), adb = new AuditDatabase(path.join(dir, 'example.com.db')); open.push(adb); adb.db.prepare('INSERT INTO property_meta (site_url) VALUES (?)').run(SITE); adb.db.prepare(`INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status) VALUES ('c', ?, 'example.com', 'completed')`).run(K('')); return { dir, adb }; };
const page = (a: AuditDatabase, p: string, o: Record<string, unknown> = {}): void => { const r = { crawl_id: 'c', url: K(p), url_key: K(p), status_code: 200, indexable: 1, is_internal: 1, content_type: 'text/html', depth: 1, ...o }; a.db.prepare(`INSERT INTO pages (${Object.keys(r).join()}) VALUES (${Object.keys(r).map(k => `@${k}`).join()})`).run(r); };
const link = (a: AuditDatabase, s: string, t: string, placement = 'body'): void => { a.db.prepare('INSERT INTO links (crawl_id, source_key, source_url, target_key, target_url, is_internal, placement) VALUES (?, ?, ?, ?, ?, 1, ?)').run('c', K(s), K(s), K(t), K(t), placement); };
const seen = (a: AuditDatabase, table: string, r: Record<string, unknown>): void => { a.db.prepare(`INSERT INTO ${table} (${Object.keys(r).join()}) VALUES (${Object.keys(r).map(k => `@${k}`).join()})`).run(r); };
const asked = (a: AuditDatabase, n: number, query: string, position: number, impressions = 10, clicks = 0): void => seen(a, 'search_analytics', { date: day(n), query, page: K('a'), page_key: K('a'), clicks, impressions, position, ctr: 0 });
const total = (a: AuditDatabase, n: number, clicks: number, p = 'a'): void => seen(a, 'gsc_page_totals', { date: day(n), page: K(p), page_key: K(p), clicks, impressions: 100, position: 5 });
afterAll(() => { for (const a of open) a.close(); });

describe('site health', () => {
  const run = (a: AuditDatabase): void => { a.db.prepare(`INSERT INTO audit_runs (run_id, status) VALUES ('r', 'completed')`).run(); };
  const fault = (a: AuditDatabase, p: string): void => { a.db.prepare(`INSERT INTO findings (run_id, check_id, category, severity, url_key) VALUES ('r', 'missing-title', 'onpage', 'crit', ?)`).run(K(p)); };
  it('does not count pages that are gone as healthy', () => {
    const { adb } = make(); run(adb); page(adb, 'a'); page(adb, 'b'); for (let i = 0; i < 98; i++) page(adb, `gone${i}`, { status_code: 410, indexable: 0 }); fault(adb, 'a');
    expect(computeHealth(adb.db, 'r')).toMatchObject({ score: 50, errorPages: 1, totalPages: 2 });
  });
  it('gives no score where Google may index nothing', () => { const { adb } = make(); run(adb); page(adb, 'a', { status_code: 301, indexable: 0 }); fault(adb, 'a'); expect(computeHealth(adb.db, 'r')).toBeNull(); });
});

describe('do this first', () => {
  it('names five jobs even when one check fills the list', () => {
    const { dir, adb } = make(); for (let i = 0; i < 30; i++) { asked(adb, i, 'example', 3); total(adb, i, 1); } page(adb, 'a');
    adb.db.prepare(`INSERT INTO audit_runs (run_id, status, started_at, finished_at) VALUES ('r', 'completed', '2026-12-01', '2026-12-01')`).run();
    const f = adb.db.prepare(`INSERT INTO findings (run_id, check_id, category, severity, url_key, priority, evidence, effort, traffic_at_risk) VALUES ('r', ?, 'onpage', 'med', ?, ?, '{}', '{}', '{}')`);
    for (let i = 0; i < 60; i++) f.run('image-oversized', K(`p${i}`), 100); ['image-alt', 'missing-lang', 'h1-missing', 'deep-pages', 'index-bloat'].forEach((c, i) => f.run(c, K('a'), 9 - i));
    expect(firstFindings(getDashboardData(dir, SITE).findings!.top, 5).map(x => x.check_id)).toEqual(['image-oversized', 'image-alt', 'missing-lang', 'h1-missing', 'deep-pages']);
  });
});

describe('internal links', () => {
  const { adb } = make();
  page(adb, '', { depth: 0 }); page(adb, 'hub'); page(adb, 'deep'); page(adb, 'alone');
  link(adb, '', 'hub', 'nav'); link(adb, 'hub', 'deep'); link(adb, 'deep', 'hub'); link(adb, 'alone', 'hub'); finalizeLinkGraph(adb.db, 'c', null);
  const rows = adb.db.prepare('SELECT url_key k, depth, click_depth body, ipr_share share FROM pages').all() as { k: string; depth: number | null; body: number | null; share: number }[], at = (p: string) => rows.find(r => r.k === K(p))!;
  it('counts clicks from the homepage, not how the crawl found the page', () => { expect([at('').depth, at('hub').depth, at('deep').depth]).toEqual([0, 1, 2]); expect(at('alone').depth).toBeNull(); });
  it('starts at the homepage, not at the most linked page', () => { expect(at('').body).toBe(0); expect(at('hub').body).toBeNull(); });
  it('shares add up to the whole', () => expect(rows.reduce((s, r) => s + r.share, 0)).toBeCloseTo(1, 6));
});

describe('searches', () => {
  const { dir, adb } = make();
  // Average 5, though the first and last rows stored are at 15; and average 15, though they are at 5.
  for (let i = 0; i < 90; i++) { asked(adb, i, 'first page', i % 28 === 0 || i % 28 === 27 ? 15 : 4); asked(adb, i, 'second page', i % 28 === 0 || i % 28 === 27 ? 5 : 16); asked(adb, i, 'climber', i < 28 ? 4 : 14); total(adb, i, 5); }
  asked(adb, 89, 'one lucky day', 2, 60); asked(adb, 0, 'one lucky day', 40, 1);
  const d = getDashboardData(dir, SITE);
  it('just off the first page goes by the average', () => expect(d.strikingDistance!.map(x => x.query)).toEqual(['second page']));
  it('movement compares two months, not two days', () => expect(d.keywordMovement!.map(x => [x.query, x.firstPos, x.lastPos])).toEqual([['climber', 14, 4]]));
});

describe('a site with 41 days of data', () => {
  const { dir, adb } = make(); for (let i = 0; i < 41; i++) { asked(adb, i, 'example', 3, 10, 1); total(adb, i, 20); }
  it('shows every click, and compares with nothing', () => { expect(clickWindows(adb.db, END)).toMatchObject({ current: 560, prior: null }); expect(pageMovers(adb.db, END)).toMatchObject({ gaining: [], losing: [], priorHeld: false }); expect(getDashboardData(dir, SITE).contentDecay).toEqual([]); });
});

describe('the site as a whole', () => {
  // Two pages on every results page: Google counts it once for the site, once for each page.
  const { dir, adb } = make(); for (let i = 0; i < 70; i++) { asked(adb, i, 'example', 3); total(adb, i, 5, 'a'); total(adb, i, 5, 'b'); }
  const site = (n: number): void => seen(adb, 'gsc_site_totals', { date: day(n), clicks: 9, impressions: 100, position: 2 });
  it('is Google\'s own total, not its pages added up', () => {
    expect(clickWindows(adb.db, END)).toMatchObject({ current: 280, search: { current: { impressions: 5600 } } });
    for (let i = 0; i < 70; i++) site(i);
    expect(clickWindows(adb.db, END)).toMatchObject({ current: 252, prior: 252, search: { current: { impressions: 2800, position: 2 } } });
    const d = getDashboardData(dir, SITE); expect(d.summary!.current.clicks).toBe(252); expect(d.pagePerformance![0].clicks).toBe(140);
  });
  it('compares pages only where the pages are held', () => { const m = make(); for (let i = 0; i < 41; i++) { asked(m.adb, i, 'example', 3); total(m.adb, i, 20); } for (let i = 0; i < 70; i++) seen(m.adb, 'gsc_site_totals', { date: day(i), clicks: 20, impressions: 100, position: 2 });
    expect(clickWindows(m.adb.db, END).prior).toBe(560); expect(pageMovers(m.adb.db, END).priorHeld).toBe(false); expect(getDashboardData(m.dir, SITE).contentDecay).toEqual([]); });
});

describe('small numbers', () => {
  it('7 clicks to none is not "down 100%"', () => {
    const v = buildVerdict({ clicks: { current: 0, prior: 7 }, nonBrand: null, criticalOpen: null } as unknown as Parameters<typeof buildVerdict>[0]);
    expect(v.segments.map(s => s.text).join('')).toContain('fell from 7 to 0'); expect(JSON.stringify(v)).not.toContain('100%');
  });
});

describe('page text and images', () => {
  const x = extractPage('<html><body><h1>Chart</h1><svg><text>North</text><text>South</text></svg><img src="/a.png" width="10"><img src="/b.png" width="10" height="10"></body></html>', K('a'), 'example.com', {}) as unknown as { wordCount: number; imagesMissingDimensions: number };
  it('labels in a chart are separate words', () => expect(x.wordCount).toBe(3));
  it('an image needs both sizes', () => expect(x.imagesMissingDimensions).toBe(1));
});
