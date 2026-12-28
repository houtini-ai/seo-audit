/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import * as cheerio from '../../vendor/cheerio.js';
import type { AuditDatabase } from '../AuditDatabase.js';
import { gscFreshness } from '../gscFreshness.js';
import { queryRowsFor } from '../gscQueryTotals.js';
import { LOCATION_ISO } from '../PortfolioStore.js';
import { getSiteProfile } from '../siteProfile.js';
import { notes, short, type View } from './base.js';
import { cleanKeyword, withSite, words } from './lists.js';
import { DASH_NOTE, type Cell } from './types.js';

/** What is coming in the next 12 months that a story could be tied to: known dates, never a forecast. */
export interface Happening { date: string; /** Set when only the month is known. */ month?: true; name: string; kind: 'Public holiday' | 'Awareness day' | 'Shopping date' | 'Statistics release' | 'Your busy month'; source: string; url: string | null }
/** Work back from the day: a story needs weeks to make and to place. */
const LEAD_DAYS = 42, DAY = 86400000;
const iso = (d: Date): string => d.toISOString().slice(0, 10), utc = (y: number, m: number, d: number): Date => new Date(Date.UTC(y, m - 1, d));

// Fixed international days from the UN's own list (un.org/en/observances/list-days-weeks).
const DAYS: [string, string][] = [
  ['01-24', 'International Day of Education'], ['02-04', 'World Cancer Day'], ['02-11', 'International Day of Women and Girls in Science'], ['02-13', 'World Radio Day'], ['03-03', 'World Wildlife Day'], ['03-08', "International Women's Day"], ['03-20', 'International Day of Happiness'], ['03-21', 'International Day of Forests'], ['03-22', 'World Water Day'],
  ['04-02', 'World Autism Awareness Day'], ['04-07', 'World Health Day'], ['04-22', 'International Mother Earth Day'], ['04-23', 'World Book and Copyright Day'], ['04-28', 'World Day for Safety and Health at Work'], ['05-03', 'World Press Freedom Day'], ['05-15', 'International Day of Families'], ['05-17', 'World Telecommunication and Information Society Day'], ['05-20', 'World Bee Day'], ['05-31', 'World No-Tobacco Day'],
  ['06-03', 'World Bicycle Day'], ['06-05', 'World Environment Day'], ['06-08', 'World Oceans Day'], ['06-14', 'World Blood Donor Day'], ['06-21', 'International Day of Yoga'], ['07-11', 'World Population Day'], ['07-30', 'International Day of Friendship'], ['08-12', 'International Youth Day'], ['08-19', 'World Humanitarian Day'], ['09-08', 'International Literacy Day'], ['09-21', 'International Day of Peace'], ['09-27', 'World Tourism Day'],
  ['10-01', 'International Day of Older Persons'], ['10-05', "World Teachers' Day"], ['10-10', 'World Mental Health Day'], ['10-16', 'World Food Day'], ['11-14', 'World Diabetes Day'], ['11-20', "World Children's Day"], ['12-01', 'World AIDS Day'], ['12-03', 'International Day of Persons with Disabilities'], ['12-05', 'International Volunteer Day'], ['12-10', 'Human Rights Day'],
];
/** The nth weekday of a month (0 = Sunday). */
const nth = (y: number, m: number, weekday: number, n: number): Date => { const first = utc(y, m, 1).getUTCDay(); return utc(y, m, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7); };
/** Western Easter Sunday (the Gregorian computus). */
export function easter(y: number): Date {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, g = Math.floor((8 * b + 13) / 25), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 19 * l) / 433);
  const month = Math.floor((h + l - 7 * m + 90) / 25), day = (h + l - 7 * m + 33 * month + 19) % 32;
  return utc(y, month, day);
}
export function shoppingDates(y: number, country: string): [Date, string][] {
  const friday = new Date(nth(y, 11, 4, 4).getTime() + DAY), out: [Date, string][] = [[utc(y, 2, 14), "Valentine's Day"], [utc(y, 10, 31), 'Halloween'], [friday, 'Black Friday'], [new Date(friday.getTime() + 3 * DAY), 'Cyber Monday']];
  if (country === 'GB' || country === 'IE') out.push([new Date(easter(y).getTime() - 21 * DAY), 'Mothering Sunday'], [nth(y, 6, 0, 3), "Father's Day"]);
  else if (country === 'AU' || country === 'NZ') out.push([nth(y, 5, 0, 2), "Mother's Day"], [nth(y, 9, 0, 1), "Father's Day"]);
  else if (country === 'US' || country === 'CA') out.push([nth(y, 5, 0, 2), "Mother's Day"], [nth(y, 6, 0, 3), "Father's Day"]);
  return out;
}

/** Searches with one month far above the rest, after taking out the site's own growth. Needs 12 whole months. */
export function busyMonths(adb: AuditDatabase, limit = 40): { query: string; month: number; times: number; shown: number }[] {
  const end = gscFreshness(adb.db).effectiveMax; if (!end) return [];
  // Whole months only: a part-month reads as a quiet one.
  const e = utc(Number(end.slice(0, 4)), Number(end.slice(5, 7)), 1), to = iso(e), from = iso(utc(e.getUTCFullYear() - 1, e.getUTCMonth() + 1, 1)), src = queryRowsFor(adb.db, iso(new Date(e.getTime() - DAY)), Math.round((e.getTime() - Date.parse(from)) / DAY)).table;
  const total = new Map((adb.db.prepare(`SELECT substr(date,1,7) m, SUM(impressions) n FROM ${src} WHERE date >= ? AND date < ? GROUP BY 1`).all(from, to) as { m: string; n: number }[]).map(r => [r.m, r.n]));
  if (total.size < 12) return [];
  const by = new Map<string, Map<string, number>>();
  for (const r of adb.db.prepare(`SELECT query q, substr(date,1,7) m, SUM(impressions) n FROM ${src} WHERE date >= @from AND date < @to AND query IN (SELECT query FROM ${src} WHERE date >= @from AND date < @to AND query IS NOT NULL GROUP BY query HAVING SUM(impressions) >= 600 ORDER BY SUM(impressions) DESC LIMIT 1500) GROUP BY 1, 2`).iterate({ from, to }) as Iterable<{ q: string; m: string; n: number }>) (by.get(r.q) ?? by.set(r.q, new Map()).get(r.q)!).set(r.m, r.n);
  const out: { query: string; month: number; times: number; shown: number }[] = [];
  for (const [query, m] of by) {
    if (m.size < 8) continue; // a page that ranked for a few months, not a season
    const share = [...total].map(([k, t]) => ({ k, v: (m.get(k) ?? 0) / t })), sorted = share.map(s => s.v).sort((a, b) => a - b), mid = (sorted[5] + sorted[6]) / 2, top = share.reduce((a, b) => (b.v > a.v ? b : a));
    if (mid > 0 && top.v / mid >= 2.5 && (m.get(top.k) ?? 0) >= 100) out.push({ query, month: Number(top.k.slice(5)), times: Math.round((top.v / mid) * 10) / 10, shown: m.get(top.k)! });
  }
  return out.sort((a, b) => b.shown - a.shown).slice(0, limit);
}
export function releases(xml: string): Happening[] {
  const $ = cheerio.load(xml, { xmlMode: true });
  return $('item').map((_, e): Happening => ({ date: (() => { const t = Date.parse($(e).find('pubDate').text()); return Number.isFinite(t) ? iso(new Date(t)) : ''; })(), name: $(e).find('title').text().replace(/\s+/g, ' ').trim(), kind: 'Statistics release', source: 'Office for National Statistics', url: $(e).find('link').text().trim() || null })).get().filter(h => h.date && h.name);
}
const DULL = new Set(['world', 'international', 'day', 'days', 'national', 'uk', 'great', 'britain', 'england', 'wales', 'month', 'year', 'quarter', 'latest', 'new']);

export const calendar: View = {
  id: 'calendar', group: 'Stories and PR', label: 'Story calendar', question: 'What is coming up that a story could be tied to?', free: true, country: true,
  fields: [{ id: 'topics', kind: 'lines', label: 'Your topics (optional, one per line)', example: 'running shoes', what: 'topic', max: 30, help: 'Also uses the topics in the site profile.' }, { id: 'stats', kind: 'tick', label: 'Statistics releases', on: true, help: 'From the UK statistics office, about three months ahead. For the UK only.' }],
  title: a => `Next 12 months${a.siteUrl ? `, ${String(a.siteUrl).replace(/^sc-domain:|^https?:\/\/|\/$/g, '')}` : ''}`,
  plan: () => [],
  run: async (a, ctx) => {
    const now = new Date(), today = iso(now), until = iso(new Date(now.getTime() + 365 * DAY)), cc = LOCATION_ISO[a.locationCode] ?? 'US', all: Happening[] = [], problems: string[] = [];
    for (const y of [now.getUTCFullYear(), now.getUTCFullYear() + 1]) {
      ctx.say('Looking up public holidays');
      try { for (const h of await ctx.sources.json<{ date: string; name: string; global: boolean }[]>('nager', `https://date.nager.at/api/v3/PublicHolidays/${y}/${cc}`)) all.push({ date: h.date, name: h.global ? h.name : `${h.name} (some regions)`, kind: 'Public holiday', source: 'Nager.Date', url: 'https://date.nager.at/' }); }
      catch (e) { if (!problems.length) problems.push(`Public holidays could not be read: ${e instanceof Error ? e.message : String(e)}`); }
      for (const [d, name] of DAYS) all.push({ date: `${y}-${d}`, name, kind: 'Awareness day', source: 'United Nations', url: 'https://www.un.org/en/observances/list-days-weeks' });
      for (const [d, name] of shoppingDates(y, cc)) all.push({ date: iso(d), name, kind: 'Shopping date', source: 'Worked out from the calendar', url: null });
    }
    if (a.stats && cc === 'GB') for (const page of [1, 2, 3]) {
      ctx.say(`Looking up statistics releases: page ${page} of 3`);
      try { const l = releases((await ctx.sources.get('ons', `https://www.ons.gov.uk/releasecalendar?rss&limit=100&page=${page}&release-type=type-upcoming`)).body); all.push(...l); if (l.length < 100) break; } catch (e) { problems.push(`Statistics releases could not be read: ${e instanceof Error ? e.message : String(e)}`); break; }
    }
    const mine = withSite(ctx.dataDir, a.siteUrl, adb => ({ busy: busyMonths(adb), topics: getSiteProfile(adb, a.siteUrl!).topics }));
    for (const b of mine?.busy ?? []) { const y = now.getUTCFullYear() + (b.month <= now.getUTCMonth() + 1 ? 1 : 0); all.push({ date: iso(utc(y, b.month, 1)), month: true, name: `"${b.query}": shown ${b.times} times its usual share`, kind: 'Your busy month', source: 'Your Search Console, last year', url: null }); }
    const topics = [...new Set([...(a.topics as string[] | null ?? []), ...(mine?.topics ?? [])].map(cleanKeyword).filter(Boolean))], tw = topics.map(t => ({ t, w: [...words(t)].filter(x => !DULL.has(x)) }));
    const fit = (h: Happening): string | null => { if (h.kind === 'Your busy month') return 'Your own search'; const w = words(h.name); return tw.find(t => t.w.some(x => w.has(x)))?.t ?? null; };
    const seen = new Set<string>(), rows = all.filter(h => h.date >= today && h.date <= until && !seen.has(h.date + h.name) && !!seen.add(h.date + h.name)).sort((x, y) => x.date.localeCompare(y.date) || x.name.localeCompare(y.name)).map(h => ({ h, fit: fit(h), start: iso(new Date(Date.parse(h.date) - LEAD_DAYS * DAY)) }));
    const fits = rows.filter(r => r.fit), next = fits.find(r => r.start >= today) ?? null, soon = rows.filter(r => r.start <= today && r.h.kind !== 'Statistics release').length;
    return {
      verdict: next ? `Next that fits you with time to prepare: ${next.h.name}, ${next.h.month ? next.h.date.slice(0, 7) : next.h.date}. Start by ${next.start}.` : topics.length || mine?.busy.length ? 'Nothing known in the next 12 months matches your topics by name.' : 'Add your topics to see which dates fit you.',
      facts: [{ label: 'Dates', value: rows.length, kind: 'num' }, { label: 'Fit your topics', value: fits.length, kind: 'num' }, { label: 'Your busy months', value: mine ? mine.busy.length : null, kind: 'num' }], charts: [],
      tables: [{ id: 'dates', label: 'Dates', facet: 'kind', columns: [{ key: 'date', label: 'Date', kind: 'text' }, { key: 'name', label: 'What', kind: 'text' }, { key: 'kind', label: 'Kind', kind: 'text' }, { key: 'fit', label: 'Matches your topic', kind: 'text' }, { key: 'start', label: 'Start by', kind: 'text' }, { key: 'source', label: 'Source', kind: 'text' }, { key: 'link', label: 'Link', kind: 'url' }],
        rows: [...fits, ...rows.filter(r => !r.fit)].map((r): Cell[] => [r.h.month ? r.h.date.slice(0, 7) : r.h.date, r.h.name, r.h.kind, r.fit, r.h.kind === 'Statistics release' ? null : r.start < today ? 'Now, it is close' : r.start, r.h.source, r.h.url]) }],
      notes: notes(`"Start by" is ${LEAD_DAYS} days before. That is our default, not a rule.`, 'Dates that share a word with your topics come first. A shared word is a hint, so read them yourself.', soon > 0 && `${short(soon)} dates are less than ${LEAD_DAYS} days away.`,
        mine && !mine.busy.length ? 'No busy month was found. That needs 12 whole months of Search Console data and a search with a clear peak.' : mine ? 'A busy month comes from one year of data, so it may have been a one-off.' : null,
        a.stats && cc !== 'GB' ? 'Statistics releases are listed for the UK only so far.' : null, ...problems, DASH_NOTE),
    };
  },
};
