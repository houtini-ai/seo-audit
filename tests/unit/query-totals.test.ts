/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { checkIdsWithGrain, regroupedBetween } from '../../src/audit/history.js';
import { ensureQueryTotalsSchema, queryRowsFor, queryTotals, queryTotalsMap, totalsCover } from '../../src/core/gscQueryTotals.js';
import { gscRetentionStart, planQueryTotals } from '../../src/core/GscSync.js';

const NOW = new Date('2026-11-17T12:00:00Z'), NONE = { min: null, max: null };
const day = (d: string, n: number): string => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);

describe('what a sync fetches', () => {
  it('goes back to the first stored day the first time', () => expect(planQueryTotals(NONE, '2026-03-11', '2026-08-19', '2026-11-17', false, NOW)).toMatchObject({ startDate: '2026-03-11', backfill: true, noop: false }));
  it('never asks for days Google no longer keeps', () => expect(planQueryTotals(NONE, '2024-01-01', '2026-08-19', '2026-11-17', false, NOW).startDate).toBe(gscRetentionStart(NOW)));
  it('then only fetches the last days, and replaces them', () => expect(planQueryTotals({ min: '2026-03-11', max: '2026-11-15' }, '2026-03-11', '2026-08-19', '2026-11-17', false, NOW)).toMatchObject({ startDate: '2026-11-11', replaceFrom: '2026-11-11', backfill: false }));
  it('goes back to the first stored day on a first full resync too', () => expect(planQueryTotals(NONE, '2026-03-11', '2026-08-19', '2026-11-17', true, NOW)).toMatchObject({ startDate: '2026-03-11', backfill: true }));
  it('fetches the asked window on a later full resync', () => expect(planQueryTotals({ min: '2026-03-11', max: '2026-11-15' }, '2026-03-11', '2026-08-19', '2026-11-17', true, NOW)).toMatchObject({ startDate: '2026-08-19', replaceFrom: null }));
});

describe('when the totals answer a window', () => {
  const to = '2026-11-15';
  it('covers a window they span', () => expect(totalsCover({ min: '2026-08-01', max: to }, { min: '2026-08-01', max: to }, to, 90)).toBe(true));
  it('covers a window longer than the site has history', () => expect(totalsCover({ min: '2026-10-10', max: to }, { min: '2026-10-10', max: to }, to, 90)).toBe(true));
  it('does not cover days only the page rows hold', () => expect(totalsCover({ min: '2026-10-10', max: to }, { min: '2026-01-01', max: to }, to, 90)).toBe(false));
  it('does not cover the newest days when they stopped earlier', () => expect(totalsCover({ min: '2026-01-01', max: '2026-11-01' }, { min: '2026-01-01', max: to }, to, 28)).toBe(false));
  it('covers nothing when empty', () => expect(totalsCover(NONE, { min: '2026-01-01', max: to }, to, 28)).toBe(false));
});

describe('the reader', () => {
  const to = '2026-11-15', make = (totals: boolean): Database.Database => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE search_analytics (date TEXT, query TEXT, page TEXT, page_key TEXT, clicks INTEGER, impressions INTEGER, position REAL)');
    ensureQueryTotalsSchema(db);
    const row = db.prepare('INSERT INTO search_analytics VALUES (?, ?, ?, ?, ?, ?, ?)'), tot = db.prepare('INSERT INTO gsc_query_totals (date, query, clicks, impressions, position) VALUES (?, ?, ?, ?, ?)');
    for (let i = 0; i < 60; i++) {
      for (const [p, pos] of [['/a', 1], ['/b', 4], ['/c', 7]] as const) row.run(day(to, -i), 'example', p, p, 1, 10, pos);
      if (totals) tot.run(day(to, -i), 'example', 3, 10, i < 28 ? 1 : 2);
    }
    return db;
  };
  it('says which figures it uses', () => {
    expect(queryRowsFor(make(true), to, 56)).toEqual({ table: 'gsc_query_totals', source: 'query-totals' });
    expect(queryRowsFor(make(false), to, 56)).toEqual({ table: 'search_analytics', source: 'added-up' });
    expect(queryTotals(make(false), to, 56)).toBeNull(); expect(queryTotalsMap(make(false), to, 28)).toBeNull();
  });
  it('works on a database that has no totals table', () => { const db = make(false); db.exec('DROP TABLE gsc_query_totals'); expect(queryRowsFor(db, to, 28).source).toBe('added-up'); });
  it('reads this window, the one before and every search at once', () => {
    const db = make(true), one = queryTotals(db, to, 56)!;
    expect(one('example', { days: 28 })).toEqual({ impressions: 280, clicks: 84, position: 1 });
    expect(one('example', { days: 28, skip: 28 })).toEqual({ impressions: 280, clicks: 84, position: 2 });
    expect(one('unknown')).toBeNull();
    expect(queryTotalsMap(db, to, 28)!.get('example')).toEqual({ impressions: 280, clicks: 84, position: 1 });
  });
});

describe('the audit history', () => {
  const db = new Database(':memory:'), ids = ['striking-distance', 'lost-queries', 'position-slipping', 'nonbrand-decline-masked', 'title-missing-top-query', 'keyword-cannibalisation'];
  db.exec('CREATE TABLE findings (run_id TEXT, check_id TEXT, evidence TEXT)');
  const run = (run_id: string, check_ids: string) => ({ run_id, check_ids });
  const totals = run('b', checkIdsWithGrain(db, 'b', ids, { queryTotals: true }));
  it('leaves out only the checks whose figures changed, once', () => {
    const before = run('a', JSON.stringify(ids.map(id => `${id}@3`)));
    expect(regroupedBetween(db, before, totals)).toEqual(['lost-queries', 'nonbrand-decline-masked', 'position-slipping', 'striking-distance']);
    expect(regroupedBetween(db, totals, { ...totals, run_id: 'c' })).toEqual([]);
  });
  it('before the sync, leaves out only the check that now raises one finding per search', () => {
    const before = run('a', JSON.stringify(ids.map(id => `${id}@3`)));
    expect(regroupedBetween(db, before, run('b', checkIdsWithGrain(db, 'b', ids, {})))).toEqual(['striking-distance']);
  });
});
