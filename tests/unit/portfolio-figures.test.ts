/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AuditDatabase } from '../../src/core/AuditDatabase.js';
import { DataForSeoClient } from '../../src/core/DataForSeoClient.js';
import { addTrackedKeywords, changeLabel, parseSerpPositions, positionLabel, readTrackedPositions, runKeywordCheck, writeCheck } from '../../src/core/keywordTracking.js';
import { dbPathFor } from '../../src/core/paths.js';
import { getPortfolioData } from '../../src/core/portfolioData.js';
import { runPortfolioRefresh } from '../../src/core/PortfolioRefresh.js';
import { languageAt, locationFromTld, PortfolioStore } from '../../src/core/PortfolioStore.js';
import { RankTracker } from '../../src/core/RankTracker.js';
import { reconSerp } from '../../src/core/reconJob.js';
import { storedWorkbook } from '../../src/core/research/workbooks.js';
import { tmpDir } from './tmp.js';

type Body = Record<string, any>;
/** A client whose every live call is noted, charged and answered. */
function vendor(dir: string, reply: (at: string, b: Body) => unknown): { dfs: DataForSeoClient; calls: { at: string; b: Body }[]; charged: () => number } {
  const calls: { at: string; b: Body }[] = [];
  return { calls, charged: () => Math.round(calls.length * 100) / 10000, dfs: new DataForSeoClient('u', 'p', path.join(dir, 'c.db'), 20, { fetchImpl: (async (u: string, o: { body: string }) => {
    const at = u.split('/v3/')[1], b = JSON.parse(o.body)[0] as Body; calls.push({ at, b }); return new Response(JSON.stringify({ status_code: 20000, cost: 0.01, tasks: [{ status_code: 20000, result: [reply(at, b)] }] }));
  }) as unknown as typeof fetch }) };
}
const own = (dir: string, site: string): void => { const a = new AuditDatabase(dbPathFor(dir, site)); a.upsertProperty(site, 'non-www'); a.db.prepare("UPDATE property_meta SET last_synced_at = '2026-12-01'").run(); a.close(); };
const refresh = (dir: string, dfs: DataForSeoClient): ReturnType<typeof runPortfolioRefresh> => runPortfolioRefresh(dir, dfs, new RankTracker(dfs, dir), { tier: 'all', trigger: 'manual' }, () => { /* quiet */ }, new AbortController().signal);

describe('the country of a site', () => {
  it('comes from a country ending only', () => {
    expect(['a.co.uk', 'a.com.au', 'a.de', 'a.at'].map(locationFromTld)).toEqual([2826, 2036, 2276, 2040]);
    expect(['a.tech', 'a.services', 'a.fit', 'a.chat', 'a.house', 'a.berlin', 'a.guide', 'a.movie', 'a.com', 'acode'].map(locationFromTld)).toEqual(Array(10).fill(null));
  });
  it('sets the language Google is asked in', () => { expect([2276, 'Germany', 2840, 'United Kingdom', undefined].map(languageAt)).toEqual(['de', 'de', 'en', 'en', 'en']); });
});

it('a refresh asks for ranking history once, in the site\'s country, and keeps that answer for the site', async () => {
  const dir = tmpDir('history'), site = 'sc-domain:shop.co.uk'; own(dir, site);
  const { dfs, calls, charged } = vendor(dir, (_, b) => ({ items: [{ year: 2026, month: 11, metrics: { organic: { etv: b.location_code === 2826 ? 700 : 1, count: 5 } } }] })), r = await refresh(dir, dfs);
  expect(calls.filter(c => c.at.includes('historical_rank')).map(c => c.b.location_code)).toEqual([2826]); expect(r.spent).toBe(charged());
  const a = new AuditDatabase(dbPathFor(dir, site)); expect(a.db.prepare('SELECT period, etv FROM rank_history').all()).toEqual([{ period: '2026-11', etv: 700 }]);
  expect(a.getDfsLocation(site)).toBeUndefined(); a.close(); // the country was worked out, not chosen by the user
});

it('ranking history asked for by itself is that of the site\'s own country too', async () => {
  const dir = tmpDir('home'), site = 'sc-domain:shop.co.uk'; own(dir, site); const { dfs, calls } = vendor(dir, () => ({ items: [] }));
  await new RankTracker(dfs, dir).run(site, {}, () => { /* quiet */ }, new AbortController().signal);
  expect(calls.map(c => c.b.location_code)).toEqual([2826]);
});

it('every figure of a German domain is asked for in German, and ChatGPT in English', async () => {
  const dir = tmpDir('german'), st = new PortfolioStore(dir); st.addWatched('laden.example', { locationCode: 2276 }); st.addWatched('winkel.example', { locationCode: 2056, languageCode: 'fr' });
  expect(st.list().map(d => d.languageCode)).toEqual(['de', 'fr']); addTrackedKeywords(st, ['stiefel'], 2276); addTrackedKeywords(st, ['boots'], 2276, 'en'); expect(st.db.prepare('SELECT language_code FROM tracked_keyword ORDER BY keyword').pluck().all()).toEqual(['en', 'de']); st.close();
  const { dfs, calls } = vendor(dir, () => ({ items: [] })); await refresh(dir, dfs); await reconSerp(dfs, 'stiefel', 'Germany'); await dfs.competitorsDomain('laden.example', 2276);
  const asked = calls.filter(c => c.b.language_code).map(c => `${c.b.location_code ?? c.b.location_name} ${c.b.language_code}`); expect([...new Set(asked)].sort()).toEqual(['2056 fr', '2276 de', '2840 en', 'Germany de']); expect(asked.filter(x => x === '2276 de')).toHaveLength(8);
});

it('AI mentions are only added up for months that hold both sources', () => {
  const dir = tmpDir('mentions'), st = new PortfolioStore(dir); st.addWatched('rival.example', {});
  const put = st.db.prepare("INSERT INTO domain_month (domain, location_code, month, source, platform, mentions) VALUES ('rival.example', 2840, ?, 'llm', ?, ?)");
  for (const m of ['2026-09', '2026-10']) { put.run(m, 'google', 100); put.run(m, 'chat_gpt', 400); } put.run('2026-11', 'google', 105); st.close();
  const row = getPortfolioData(dir, new Date('2026-12-15')).rows[0]; expect(row.attention).toEqual([]); expect(row.aiMentions).toMatchObject({ value: 500, asOf: '2026-10', month: { to: '2026-10', diff: 0 }, platforms: { google: 100, chat_gpt: 400 } });
  // The download names both, each at its own latest full month.
  const t = storedWorkbook(dir, 'domains', 0)!.tabs.find(x => x.sheet.name === 'Domains')!, at = (l: string): number => t.sheet.columns.findIndex(c => c.label.startsWith(l));
  expect([...(t.sheet.rows as Iterable<unknown[]>)].map(r => [r[at('AI Overview')], r[at('ChatGPT')]])).toEqual([[105, 400]]);
});

describe('a tracked keyword', () => {
  const page = (n: number, mine?: number) => ({ items: Array.from({ length: n }, (_, i) => ({ type: 'organic', rank_group: i + 1, url: `https://${i + 1 === mine ? 'shop.example' : `s${i}.example`}/` })) });
  const read = (st: PortfolioStore) => readTrackedPositions(st.db)[0].positions[0];
  it('missing from a page that came back short is not known, never "not ranking"', () => {
    const st = new PortfolioStore(tmpDir('short')); addTrackedKeywords(st, ['boots'], 2840);
    const check = (day: string, p: object): void => { writeCheck(st.db, 'boots', 2840, parseSerpPositions({ tasks: [{ result: [p] }] }, ['shop.example'], 100), { cost: 0, cached: false }, new Date(day)); };
    check('2026-12-01', page(100, 4)); check('2026-12-02', page(30)); expect([positionLabel(read(st)), changeLabel(read(st))]).toEqual(['not known (not in the 30 results Google gave)', 'change not known']);
    check('2026-12-03', page(100)); expect(positionLabel(read(st))).toBe('not in top 100'); check('2026-12-04', page(100, 7)); expect(changeLabel(read(st))).toBe('new in top 100');
    check('2026-12-05', page(60, 5)); expect([positionLabel(read(st)), changeLabel(read(st))]).toEqual(['#5', 'up 2']);
    check('2026-12-06', page(83)); expect([positionLabel(read(st)), changeLabel(read(st))]).toEqual(['not in top 83', 'was #5, now not in top 100']); st.close(); // Google often runs out before 100
  });
  it('is not recorded at all from an empty page, and what it cost is', async () => {
    const dir = tmpDir('empty'), st = new PortfolioStore(dir); st.addWatched('shop.example', {}); addTrackedKeywords(st, ['boots'], 2840);
    await expect(runKeywordCheck(dir, vendor(dir, () => ({ items: null })).dfs, {}, () => { /* quiet */ }, new AbortController().signal)).rejects.toThrow(/came back empty/);
    expect(st.db.prepare('SELECT COUNT(*) FROM keyword_position').pluck().get()).toBe(0); expect(st.spentThisMonth()).toBe(0.01); st.close();
  });
});
