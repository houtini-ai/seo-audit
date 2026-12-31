/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { describe, expect, it } from 'vitest';
import { CHECKS, type CheckContext, type RawFinding } from '../../src/audit/checks.js';
import { TLS_WARN_DAYS, tlsProblems } from '../../src/audit/checks-hygiene.js';
import { runAudit } from '../../src/audit/engine.js';
import { auditHistory } from '../../src/audit/history.js';
import { tokenize } from '../../src/audit/lexical.js';
import { suggestPages } from '../../src/audit/opportunities.js';
import { deterministicTodos, insertTodos } from '../../src/audit/recon.js';
import { clusterKeywordList } from '../../src/audit/keywordList.js';
import { AuditDatabase } from '../../src/core/AuditDatabase.js';
import { auditCard } from '../../src/core/auditCard.js';
import { auditBrief } from '../../src/core/auditCommentary.js';
import { getDashboardData } from '../../src/core/dashboardData.js';
import { dbPathFor } from '../../src/core/paths.js';
import { buildPrintReport } from '../../src/core/printReport.js';
import { ensureTlsSchema } from '../../src/core/tlsProbe.js';
import { tmpDir } from './tmp.js';

type Db = AuditDatabase['db'];
const dir = tmpDir('judgement'), day = (n: number): string => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
let made = 0, crawls = 0;
/** A site of invented pages and figures, in a database of its own. */
function site() {
  const host = `s${++made}.example`, prop = `sc-domain:${host}`, file = dbPathFor(dir, prop), at = (p: string): string => `https://${host}${p}`;
  const open = <T>(f: (db: Db) => T): T => { const a = new AuditDatabase(file); try { return f(a.db); } finally { a.close(); } };
  open(db => db.prepare("INSERT OR IGNORE INTO property_meta (site_url, host_form) VALUES (?, 'apex')").run(prop));
  /** A crawl of these pages, in place of the last one. */
  const crawl = (pages: [string, Record<string, unknown>?][], meta: { max?: number; crawled?: number; found?: number } = {}): void => open(db => {
    const id = `c${++crawls}`, when = new Date(Date.now() - 36e5 + crawls * 1000).toISOString();
    db.exec('DELETE FROM links; DELETE FROM pages');
    db.prepare("INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status, max_pages, urls_crawled, urls_discovered, started_at, finished_at) VALUES (?, ?, ?, 'completed', ?, ?, ?, ?, ?)").run(id, at('/'), host, meta.max ?? 9000, meta.crawled ?? pages.length, meta.found ?? pages.length, when, when);
    for (const [p, o] of pages) {
      const row: Record<string, unknown> = { crawl_id: id, url: at(p), url_key: at(p), status_code: 200, content_type: 'text/html', content_encoding: 'br', is_internal: 1, indexable: 1, noindex: 0, title: `Title ${p}`, title_length: 12, meta_description: `About ${p}`, meta_description_length: 12, h1: `Title ${p}`, h1_count: 1, word_count: 500, inlink_count: 3, ipr: 20, ipr_share: 0.01, click_depth: 1, ...o }, k = Object.keys(row);
      db.prepare(`INSERT INTO pages (${k.join(', ')}) VALUES (${k.map(x => `@${x}`).join(', ')})`).run(row);
    }
  });
  const shown = (from: number, to: number, query: string, p: string, clicks: number, impressions: number, position = 5): void => open(db => {
    const add = db.prepare("INSERT OR REPLACE INTO search_analytics (date, query, page, page_key, device, country, clicks, impressions, ctr, position) VALUES (?, ?, ?, ?, '', '', ?, ?, 0, ?)");
    for (let n = from; n <= to; n++) add.run(day(n), query, at(p), at(p), clicks, impressions, position);
  });
  const audit = () => runAudit(dir, prop);
  const found = (check: string): { url_key: string | null; evidence: any; rec: any }[] => open(db => (db.prepare('SELECT url_key, evidence, recommendation r FROM findings WHERE check_id = ? AND run_id = (SELECT run_id FROM audit_runs ORDER BY rowid DESC LIMIT 1)').all(check) as { url_key: string | null; evidence: string; r: string }[]).map(x => ({ url_key: x.url_key, evidence: JSON.parse(x.evidence), rec: JSON.parse(x.r) })));
  const delta = () => open(db => auditHistory(db).auditDeltas.at(-1)!);
  return { host, prop, at, open, crawl, shown, audit, found, delta };
}
const many = (n: number, f: (i: number) => [string, Record<string, unknown>?]): [string, Record<string, unknown>?][] => Array.from({ length: n }, (_, i) => f(i));
const only = (id: string, db: Db, gscMaxDate: string | null = null): { note: string | null; found: RawFinding[] } => { const c = CHECKS.find(x => x.id === id)!, ctx: CheckContext = { db, gscMaxDate }; return { note: c.collected?.(ctx) ?? null, found: c.run(ctx) }; };

describe('opened and resolved', () => {
  it('says nothing between crawls of very different size', () => {
    const s = site(); s.crawl(many(60, i => [`/p${i}`, { title: null }])); s.audit(); s.crawl(many(10, i => [`/p${i}`, { title: null }])); s.audit();
    expect(s.delta()).toMatchObject({ skipped: 'crawl-size-changed', opened: null, resolved: null });
  });
  it('leaves out a check that found more than is kept', () => {
    const s = site(), same = (mended: number) => many(600, i => [`/p${i}`, i < mended ? {} : { title: 'Same title' }]);
    s.crawl(same(0)); s.audit(); s.crawl(same(100)); s.audit();
    expect(s.delta()).toMatchObject({ opened: 0, resolved: 0, excluded: { checkIds: expect.arrayContaining(['duplicate-title']), note: expect.stringMatching(/only part of what they found is kept/) } });
  });
  it('leaves out a check that had data last time and none now', () => {
    const s = site(), pages = many(5, i => [`/p${i}`] as [string]); s.crawl(pages);
    s.open(db => db.prepare("INSERT INTO url_inspection (url_key, url, coverage_state) VALUES (?, ?, 'Crawled - currently not indexed')").run(s.at('/p1'), s.at('/p1'))); s.audit();
    s.open(db => db.exec('DELETE FROM url_inspection')); s.audit();
    expect(s.delta()).toMatchObject({ resolved: 0, excluded: { checkIds: ['coverage-not-indexed'], note: expect.stringMatching(/only one of the two audits/) } });
  });
  it('knows the same image when another page of ours becomes the busiest', () => {
    const s = site(), img = s.at('/hero.png'); s.crawl([['/a'], ['/b']]); s.shown(3, 32, 'one', '/a', 5, 50); s.shown(3, 32, 'two', '/b', 4, 50);
    s.open(db => { for (const p of ['/a', '/b']) db.prepare("INSERT INTO page_resources (crawl_id, page_key, resource_url, type, party, position) VALUES ('x', ?, ?, 'img', 'first', 'body')").run(s.at(p), img); db.prepare("INSERT INTO image_assets (url, bytes, status, content_type, used_on, accept) VALUES (?, 900000, 200, 'image/png', 2, 'image/*')").run(img); });
    s.audit(); expect(s.found('image-oversized')[0].url_key).toBe(s.at('/a'));
    s.shown(3, 32, 'two', '/b', 9, 50); s.audit(); expect(s.found('image-oversized')[0].url_key).toBe(s.at('/b'));
    expect(s.delta()).toMatchObject({ opened: 0, resolved: 0 });
  });
  it('tells two broken sitemaps apart', () => {
    const s = site(), broken = (...names: string[]): void => s.open(db => { db.exec('DELETE FROM sitemap_files'); for (const n of names) db.prepare("INSERT INTO sitemap_files (url, source, outcome, http_status, invalid_locs, walk_capped) VALUES (?, 'robots', 'http-error', 500, 0, 0)").run(s.at(n)); });
    s.crawl([['/a']]); broken('/one.xml', '/two.xml'); s.audit(); broken('/two.xml'); s.audit();
    expect(s.delta()).toMatchObject({ opened: 0, resolved: 1 });
  });
});

describe('what a crawl or a sync did not reach', () => {
  it('a crawl that found as many addresses as its limit is not the whole site', () => {
    const s = site(); s.crawl([['/'], ['/a', { inlink_count: 0 }]], { max: 30, crawled: 27, found: 30 }); s.open(db => expect(only('orphan-with-impressions', db).note).toMatch(/stopped before the end/));
    // A crawl that recorded whether its limit left anything out is taken at its word, both ways.
    for (const [capped, note] of [[0, null], [1, expect.stringMatching(/stopped before the end/)]] as const) s.open(db => { db.prepare('UPDATE crawl_metadata SET capped = ?').run(capped); expect(only('orphan-with-impressions', db).note).toEqual(note); });
    s.crawl([['/']], { max: 30, crawled: 27, found: 29 }); s.open(db => expect(only('orphan-with-impressions', db).note).toBeNull());
  });
  it('a sitemap that could not be read says nothing about missing pages', () => {
    const s = site(); s.crawl(many(6, i => [`/p${i}`]));
    s.open(db => {
      db.prepare('INSERT INTO sitemap_urls (url_key, url) VALUES (?, ?)').run(s.at('/p0'), s.at('/p0'));
      expect(only('indexable-not-in-sitemap', db)).toMatchObject({ note: null, found: { length: 5 } });
      db.prepare("INSERT INTO sitemap_files (url, source, outcome, http_status, walk_capped) VALUES (?, 'index', 'http-error', 500, 0)").run(s.at('/posts.xml'));
      expect(only('indexable-not-in-sitemap', db)).toMatchObject({ note: expect.stringMatching(/posts\.xml could not be read/), found: [] });
    });
  });
  it('a quiet site with days nobody saw it is still compared', () => {
    const s = site(); s.crawl([['/']]);
    s.shown(3, 30, 'tents', '/', 1, 3); for (let n = 31; n <= 58; n += 2) s.shown(n, n, 'tents', '/', 0, 3);
    s.open(db => expect(only('rising-pages', db, day(3)).note).toBeNull());
  });
  it('days missing from either window are not a rise or a fall', () => {
    const s = site(); s.crawl([['/a']]); s.shown(3, 90, 'flat', '/a', 5, 50);
    const gap = (from: number, to: number) => s.open(db => { db.prepare('DELETE FROM search_analytics WHERE date BETWEEN ? AND ?').run(day(to), day(from)); return ['rising-pages', 'traffic-decay'].map(id => only(id, db, day(3))); });
    s.open(db => expect(only('rising-pages', db, day(3))).toMatchObject({ note: null, found: [] }));
    for (const r of gap(36, 54)) expect(r).toMatchObject({ note: expect.stringMatching(/Days are missing/), found: [] });
    s.shown(3, 90, 'flat', '/a', 5, 50); for (const r of gap(8, 26)) expect(r).toMatchObject({ note: expect.stringMatching(/Days are missing/), found: [] });
  });
});

describe('what a check says', () => {
  it('a search still shown has not dropped out; one no longer shown has', () => {
    const s = site(); s.crawl([['/a']]); s.shown(31, 90, 'still shown', '/a', 1, 200); s.shown(3, 30, 'still shown', '/a', 0, 200); s.shown(31, 90, 'gone', '/a', 1, 200); s.audit();
    expect(s.found('lost-queries').map(f => f.evidence)).toEqual([expect.objectContaining({ query: 'gone', currentImpressions: 0 })]);
  });
  it('a page Google has not read is not called crawled', () => {
    const s = site(); s.crawl([['/a'], ['/b']]);
    s.open(db => { for (const [p, st] of [['/a', 'Discovered - currently not indexed'], ['/b', 'Crawled - currently not indexed']]) db.prepare('INSERT INTO url_inspection (url_key, url, coverage_state) VALUES (?, ?, ?)').run(s.at(p), s.at(p), st); }); s.audit();
    const l = s.found('coverage-not-indexed'); expect(l.map(f => f.evidence.note)).toEqual(['Google has not read this page yet', 'Google read this page and left it out']); expect(l[0].rec.title).not.toMatch(/crawled/i);
  });
  it('a page Google stopped showing has no position', () => {
    const s = site(); s.crawl([['/a'], ['/b']]); s.shown(31, 90, 'q', '/a', 5, 50); s.shown(3, 90, 'other', '/b', 1, 10); s.audit();
    expect(s.found('traffic-decay')[0]).toMatchObject({ url_key: s.at('/a'), evidence: { currentClicks: 0, position: null } });
    expect(getDashboardData(dir, s.prop).contentDecay![0].position).toBeNull();
  });
  it('filter pages are never to be blocked in robots.txt, and a product variant is not junk', () => {
    const s = site(); s.crawl([['/']]); s.shown(3, 32, 'a', '/coat?variant=12', 1, 50); s.shown(3, 32, 'b', '/coats?pf_t_colour=red', 1, 50); s.audit();
    const l = s.found('indexed-junk-url'); expect(l.map(f => f.url_key)).toEqual([s.at('/coats?pf_t_colour=red')]); expect(l[0].rec.text).toMatch(/leave it open to crawling/); expect(l[0].rec.text).not.toMatch(/robots-block/);
  });
  it('a missing title is only a fault where Google may index the page', () => { const s = site(); s.crawl([['/a'], ['/hidden', { title: null, indexable: 0, noindex: 1 }]]); s.audit(); expect(s.found('missing-title')).toEqual([]); });
  it('a certificate made for a few weeks is not failing because it is short', () => {
    const s = site(), now = new Date(), on = (d: number): string => new Date(now.getTime() + d * 864e5).toISOString();
    const with_ = (from: number, to: number) => s.open(db => { ensureTlsSchema(db); db.exec('DELETE FROM tls_certs'); db.prepare("INSERT INTO tls_certs (host, reached, valid_from, valid_to, fetched_at) VALUES ('a.example', 1, ?, ?, ?)").run(on(from), on(to), on(0)); return tlsProblems({ db, gscMaxDate: null }, now).length; });
    expect([with_(-1, 5.5), with_(-29, 16.5), with_(-36, 9.5), with_(-70, TLS_WARN_DAYS - 0.5)]).toEqual([0, 0, 1, 1]);
  });
  it('advice on robots.txt and hreflang matches what Google does', () => {
    const fix = (id: string): string => CHECKS.find(c => c.id === id)!.fix;
    expect(fix('robots-txt-unreachable')).toMatch(/first 12 hours, then goes by the last good copy/); expect(fix('broken-hreflang-target')).not.toMatch(/whole cluster/);
  });
});

describe('how many', () => {
  it('every fault is counted, and a shortlist says how long the whole list is', () => {
    const s = site(); s.crawl(many(300, i => [`/quiet${i}`])); s.shown(3, 110, 'home', '/', 1, 10);
    for (let i = 0; i < 60; i++) s.shown(3, 12, `search ${i}`, '/', 0, 10, 14);
    const r = s.audit(); expect(s.found('index-bloat')).toHaveLength(300); expect(s.found('striking-distance')).toHaveLength(50);
    expect(r.truncatedChecks).toEqual([{ checkId: 'striking-distance', stored: 50, totalFound: 60 }]);
  });
  it('the card, the facts and the PDF give the same number of pages', () => {
    const s = site(); s.crawl(many(700, i => [`/p${i}`, { title: null }])); s.audit();
    const d = getDashboardData(dir, s.prop), card = auditCard(d)!, html = buildPrintReport({ data: d, portfolio: null, domain: s.host, version: '0' });
    expect(card.first.find(x => x.check === 'missing-title')!.pages).toBe(700); expect(card.findings.serious).toBe(700); expect(card.findings.all).toBeGreaterThanOrEqual(700);
    expect(auditBrief(d)).toMatch(/missing-title, crit, 700 pages/); expect(html.split('Findings by area')[0]).not.toMatch(/>500</); // by area says "at least"
  });
  it('page 2 of an archive is no duplicate, in the dashboard as in the audit', () => {
    const s = site(); s.crawl([['/blog', { title: 'Blog' }], ...many(4, i => [`/blog/page/${i + 2}`, { title: 'Blog', meta_description: '' }])]); s.shown(3, 40, 'blog', '/blog', 1, 10); s.audit();
    expect(s.found('duplicate-title')).toEqual([]); const h = JSON.stringify(getDashboardData(dir, s.prop).crawlHealth); expect(h).not.toMatch(/"Duplicate"/); expect(h).not.toMatch(/\{"label":"Missing",/);
  });
});

describe('new pages to write', () => {
  it('none without a crawl', () => { const s = site(); s.shown(3, 30, 'garden office heating', '/garden-office-heating', 0, 20, 18); s.open(db => expect(suggestPages(db)).toMatchObject({ proposals: [], needsCrawl: true })); });
  it('not for a page that exists with accents in its title', () => {
    const s = site(); s.crawl([['/p1', { title: 'Teléfono móvil económico', h1: null }]]); s.shown(3, 30, 'telefono movil economico', '/p1', 0, 20, 18); s.shown(3, 30, 'купить чайник', '/p1', 0, 20, 18);
    s.open(db => { expect(suggestPages(db).proposals.map(p => p.headTerm)).toEqual(['купить чайник']); expect(clusterKeywordList(db, ['café ouvert', 'cafe ouvert tard']).clusters).toHaveLength(1); });
    expect(tokenize('Größe über-Größe')).toEqual(['große', 'uber', 'große']);
  });
});

it('a page to refresh is one open job, whatever its age that day', () => {
  const s = site(); s.crawl([['/a']]);
  const todos = (today: string) => deterministicTodos({ urlKey: s.at('/a'), query: 'widgets', impressions: 900, clicks: 9, position: 6, priorPosition: null, slipped: false, competingUrls: 0 }, { hasProductOrReview: true, jsonLdTypes: [], dateModified: '2026-01-01' } as any,
    { ourOrganicRank: 6, aioPresent: false, aioCitesUs: null, aioReferences: [], organicAbove: [], videoItems: [], videoPresent: false } as any, { verdict: 'competitive-gap', note: '' } as any, today).filter(t => t.type === 'freshness');
  s.open(db => expect(['2026-06-01', '2026-06-02'].map(d => insertTodos(db, s.at('/a'), 'widgets', todos(d), {}, 'auto'))).toEqual([1, 0]));
});
