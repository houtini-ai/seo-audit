/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { loadHtml } from '../safeHtml.js';
import { each, NotRead, type PageRead } from '../politeReader.js';
import { notes, short, type RunCtx, type View } from './base.js';
import { OwnPassages } from './coverage.js';
import { withSiteAsync } from './lists.js';
import { DASH_NOTE, type Cell, type Payload } from './types.js';

/**
 * Pages other people cite that could be bettered: gone, moved to a general page, replaced by a newer
 * edition, old, about another country, or with no method. Every reason is something read on the page.
 */
const WORTH = new Set(['Official data', 'Study', 'Survey', 'Statistics page', 'Tool', 'Reference', 'Company or other site']), DATA = new Set(['Study', 'Survey', 'Statistics page', 'Official data']);
export interface CitedPage { url: string; kind: string; pubs: number; sentence: string; articles: { publication: string; url: string }[] }
export interface Reading { state: 'gone' | 'moved' | 'read' | 'unknown'; reasons: string[]; title: string; why: string | null; from: string | null }

const COUNTRY: Record<number, RegExp> = {
  2840: /\b(U\.?S\.?A?\.?|United States|America(n|ns)?)\b/, 2826: /\b(UK|U\.K\.|United Kingdom|Britain|British|England|English|Scotland|Wales)\b/, 2036: /\b(Australia|Australian|Aussie)\b/,
  2124: /\b(Canada|Canadian)\b/, 2276: /\b(Germany|German|Deutschland)\b/, 2250: /\b(France|French)\b/, 2372: /\b(Ireland|Irish)\b/, 2554: /\b(New Zealand)\b/, 2356: /\b(India|Indian)\b/,
};
const YEAR = /(?<![\d.])(20[012]\d)(?![\d.])/g;
const years = (s: string): number[] => [...s.matchAll(YEAR)].map(m => Number(m[1]));

/** What is wrong with a cited page. `old` is the age in months at which figures count as old. */
export function readCited(p: PageRead, asked: string, o: { kind: string; old: number; market: number; now?: Date }): Reading {
  const now = o.now ?? new Date(), year = now.getUTCFullYear(), $ = loadHtml(p.text), was = new URL(asked), at = new URL(p.url);
  const h1 = $('h1').first().text().replace(/\s+/g, ' ').trim(), title = h1 || $('title').text().replace(/\s+/g, ' ').trim(), depth = (u: URL): number => u.pathname.split('/').filter(Boolean).length;
  if (depth(was) >= 2 && depth(at) === 0) return { state: 'moved', reasons: ['Now goes to the home page'], title, why: `${asked} goes to ${p.url}`, from: null };
  if (/\b(page not found|404 not found|no longer available|page (has been|was) removed)\b/i.test(`${title} ${$('title').text()}`)) return { state: 'gone', reasons: ['Says the page is gone'], title, why: title, from: null };
  const reasons: string[] = []; let why: string | null = null;
  const say = (r: string, w: string): void => { reasons.push(r); why ??= w; };
  // A newer edition: the page links to itself with a later year in the address.
  const inPath = years(at.pathname).pop();
  if (inPath) {
    const shape = (s: string): string => s.replace(YEAR, '#').replace(/\/$/, ''), next = $('a[href]').map((_, a) => { try { const u = new URL($(a).attr('href')!, p.url); return u.hostname === at.hostname && shape(u.pathname) === shape(at.pathname) ? years(u.pathname).pop() ?? 0 : 0; } catch { return 0; } }).get().filter(y => y > inPath && y <= year + 1);
    if (next.length) say('A newer edition exists', `This is the ${inPath} edition; the page links to one for ${Math.max(...next)}`);
  }
  $('script,style,nav,footer,header,aside').remove();
  const text = $('body').text().replace(/\s+/g, ' '), named = [...years(title), ...(inPath ? [inPath] : [])].filter(y => y <= year + 1), period = named.length ? Math.max(...named) : null;
  // Data named for a year runs to its end, so it is that old at the least.
  if (DATA.has(o.kind) && period && (now.getTime() - Date.UTC(period + 1, 0)) / 2_629_800_000 >= o.old) say('Old figures', `Its title or address says ${period}`);
  const here = COUNTRY[o.market], others = Object.entries(COUNTRY).filter(([c, r]) => Number(c) !== o.market && r.test(title));
  if (here && DATA.has(o.kind) && !here.test(title) && others.length) say('Another country', `Its title names another country: "${title.slice(0, 120)}"`);
  const figures = (text.match(/\d+(\.\d+)?\s?(%|per cent|percent)/g) ?? []).length;
  if ((o.kind === 'Survey' || o.kind === 'Statistics page' || o.kind === 'Study') && figures >= 3 && text.length > 1500 && !/\b(methodology|method|sample size|respondents|participants|n\s?=\s?\d|we (surveyed|analy[sz]ed|asked|polled|studied|looked at)|(surveyed|polled|based on|sample of|survey of|poll of|analysis of)\s+(\w+\s){0,3}[\d,]{2,}|sources?:|data (from|source))\b/i.test(text)) say('No method or source given', `${figures} percentages, and no sample, method or source is named on the page`);
  return { state: 'read', reasons, title, why, from: period ? String(period) : null };
}

/** The cited pages worth testing, out of a saved "What publications cite" result. */
export function citedPages(p: Payload): CitedPage[] {
  const t = p.tables.find(x => x.id === 'evidence'); if (!t) return [];
  const at = (k: string): number => t.columns.findIndex(c => c.key === k), m = new Map<string, CitedPage & { sites: Set<string> }>();
  for (const r of t.rows) {
    const url = String(r[at('url')]), kind = String(r[at('kind')]);
    if (!WORTH.has(kind) || new URL(url).pathname.length < 2) continue;
    const x = m.get(url) ?? { url, kind, pubs: 0, sentence: String(r[at('sentence')]), articles: [], sites: new Set<string>() };
    x.sites.add(String(r[at('publication')])); x.pubs = x.sites.size; x.articles.push({ publication: String(r[at('publication')]), url: String(r[at('article')]) }); m.set(url, x);
  }
  // Figures age and lose their method; a company's page mostly just dies. Data first within a tie.
  return [...m.values()].sort((a, b) => b.pubs - a.pubs || Number(DATA.has(b.kind)) - Number(DATA.has(a.kind)) || b.articles.length - a.articles.length).map(({ sites: _, ...x }) => x);
}

/** Pages compared with the site's own, the most worth beating first. */
const COMPARED = 40;
export const beatable: View = {
  id: 'beatable', group: 'Stories and PR', label: 'Cited pages to beat', question: 'Which pages that others cite are dead, old or weak?', free: true, country: true,
  fields: [
    { id: 'from', kind: 'choice', label: 'Sources from', options: [], saved: 'cited', help: 'A saved "What publications cite" result.' },
    { id: 'old', kind: 'choice', label: 'Figures are old after', options: [{ value: '24', label: '2 years' }, { value: '12', label: '1 year, for fast topics' }, { value: '36', label: '3 years' }] },
    { id: 'limit', kind: 'choice', label: 'Pages to check', options: ['50', '100', '200'].map(v => ({ value: v, label: v })) },
  ],
  title: a => String(a.fromLabel ?? 'Saved sources').replace(/ \(\d{4}-\d\d-\d\d\)$/, ''),
  seconds: a => Number(a.limit) / 2 + 20,
  plan: a => [{ label: `Reading up to ${a.limit} cited pages, politely`, usd: 0 }],
  run: async (a, ctx: RunCtx) => {
    const r = ctx.store.result(Number(a.from));
    if (!r || r.view !== 'cited') throw new Error('Choose a saved result first. Run "What publications cite" if there is none.');
    const all = citedPages(r.payload as Payload), list = all.slice(0, Number(a.limit)); let done = 0;
    if (!list.length) throw new Error('That result has no cited pages to check.');
    const got = await each(list, 6, async (c): Promise<{ c: CitedPage; x: Reading }> => {
      try { const p = await ctx.visit(c.url);
        if (!/html/.test(p.type) || p.text.length < 500) return { c, x: { state: 'unknown', reasons: [], title: '', why: /pdf/.test(p.type) ? 'It is a PDF, which is not read here.' : 'It is not an ordinary web page.', from: null } };
        return { c, x: readCited(p, c.url, { kind: c.kind, old: Number(a.old), market: a.locationCode }) }; }
      catch (e) {
        const m = e instanceof Error ? e.message : String(e), code = /answered (404|410)/.exec(m)?.[1];
        return { c, x: code ? { state: 'gone', reasons: [`Dead link (${code})`], title: '', why: m, from: null } : { state: 'unknown', reasons: [], title: '', why: e instanceof NotRead ? m : 'It could not be read.', from: null } };
      } finally { ctx.say(`Checking cited pages: ${++done} of ${list.length}`); }
    });
    const rows = got.filter((g): g is { c: CitedPage; x: Reading } => !!g), bad = rows.filter(g => g.x.reasons.length), unknown = rows.filter(g => g.x.state === 'unknown'), sure = (g: { x: Reading }): number => (g.x.state === 'gone' ? 2 : g.x.state === 'moved' ? 1 : 0);
    bad.sort((x, y) => sure(y) - sure(x) || y.c.pubs - x.c.pubs || y.x.reasons.length - x.x.reasons.length || y.c.articles.length - x.c.articles.length);
    // Something of ours to offer instead, or nothing: the site's own passages answer the citing sentence, or they don't.
    const own = new Map<string, string>(), held = !!a.siteUrl && !!await withSiteAsync(ctx.dataDir, a.siteUrl, async adb => {
      const o = new OwnPassages(adb, ctx.score);
      for (const [i, g] of bad.slice(0, COMPARED).entries()) { ctx.say(`Comparing with your pages: ${i + 1} of ${Math.min(COMPARED, bad.length)}`); const b = await o.best(g.x.title || g.c.sentence); if (b?.state === 'yes') own.set(g.c.url, b.page!); }
      return true;
    });
    const dead = bad.filter(g => g.x.state !== 'read').length;
    return {
      verdict: bad.length ? `${short(bad.length)} of ${short(rows.length - unknown.length)} cited pages read could be beaten${dead ? `, and ${dead} ${dead === 1 ? 'is' : 'are'} gone` : ''}. "Who cites them" is your first list to write to.` : 'None of the cited pages that could be read is dead, old or without a method.',
      facts: [{ label: 'Cited pages checked', value: rows.length, kind: 'num', note: `of ${short(all.length)}` }, { label: 'Could be beaten', value: bad.length, kind: 'num' }, { label: 'Gone or moved', value: dead, kind: 'num' }, { label: 'You may have better', value: held ? own.size : null, kind: 'num' }, { label: 'Could not be read', value: unknown.length, kind: 'num' }],
      charts: [],
      tables: [
        { id: 'pages', label: 'To beat', opens: { table: 'who', column: 'cited' }, columns: [{ key: 'cited', label: 'Cited page', kind: 'url' }, { key: 'reasons', label: 'What is wrong', kind: 'text' }, { key: 'why', label: 'How we know', kind: 'text' }, { key: 'kind', label: 'Cited as', kind: 'text' }, { key: 'pubs', label: 'Publications citing it', kind: 'num' }, { key: 'said', label: 'Cited like this', kind: 'text' }, ...(held ? [{ key: 'own', label: 'Your page on this', kind: 'url' as const }] : [])],
          rows: bad.map((g): Cell[] => [g.c.url, g.x.reasons.join('; '), g.x.why, g.c.kind, g.c.pubs, g.c.sentence, ...(held ? [own.get(g.c.url) ?? null] : [])]), empty: 'Nothing here is clearly weak.' },
        { id: 'who', label: 'Who cites them', contacts: 'page', facet: 'reasons', about: 'Pages that link to something dead, old or weak. Offer a fix only when you have a page that is really better.', columns: [{ key: 'article', label: 'Article', kind: 'url' }, { key: 'publication', label: 'Publication', kind: 'text' }, { key: 'cited', label: 'Links to', kind: 'url' }, { key: 'reasons', label: 'What is wrong with it', kind: 'text' }, ...(held ? [{ key: 'own', label: 'Your page on this', kind: 'url' as const }] : [])],
          rows: bad.flatMap(g => [...new Map(g.c.articles.map(x => [x.url, x])).values()].map((x): Cell[] => [x.url, x.publication, g.c.url, g.x.reasons.join('; '), ...(held ? [own.get(g.c.url) ?? null] : [])])) },
        { id: 'fine', label: 'Nothing wrong found', columns: [{ key: 'cited', label: 'Cited page', kind: 'url' }, { key: 'title', label: 'Its title', kind: 'text' }, { key: 'kind', label: 'Cited as', kind: 'text' }, { key: 'pubs', label: 'Publications citing it', kind: 'num' }], rows: rows.filter(g => g.x.state === 'read' && !g.x.reasons.length).map((g): Cell[] => [g.c.url, g.x.title, g.c.kind, g.c.pubs]) },
        { id: 'unread', label: 'Could not be read', about: 'These may be fine. The site refused, asks automated readers to stay out, or did not answer, so nothing is claimed about them.', columns: [{ key: 'cited', label: 'Cited page', kind: 'url' }, { key: 'why', label: 'Why', kind: 'text' }, { key: 'pubs', label: 'Publications citing it', kind: 'num' }], rows: unknown.map((g): Cell[] => [g.c.url, g.x.why, g.c.pubs]) },
      ],
      notes: notes(
        all.length > list.length && `Checked the ${short(list.length)} most cited of ${short(all.length)}.`, 'News reports are left out: a news story is meant to be of its day.',
        'A page can be old and still right. Open it before you say so to anyone.', held ? `"Your page on this" is a page whose own words answer it. A dash means none was found${bad.length > COMPARED ? `, except below the first ${COMPARED} rows, which were not compared` : ', so there may be nothing to offer yet'}.` : 'Choose your site to see which of your pages could be offered instead.',
        'Paying for links, or swapping goods for them, breaks Google\'s spam rules.', DASH_NOTE),
    };
  },
};
