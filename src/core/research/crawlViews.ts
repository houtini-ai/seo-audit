/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import vm from 'node:vm';
import * as cheerio from '../../vendor/cheerio.js';
import { loadHtml } from '../safeHtml.js';
import { collectTypedNodes, typesOf } from '../../audit/schemaTypes.js';
import { LATEST_COMPLETED_RUN_WHERE } from '../../audit/history.js';
import type { AuditDatabase } from '../AuditDatabase.js';
import { MAX_HTML_BYTES, readCapped } from '../cappedBody.js';
import { decodeHtmlBody, extractPage, isInternalHost } from '../extract.js';
import { gscFreshness } from '../gscFreshness.js';
import { pageRowsFor } from '../gscPageTotals.js';
import { hasGscRows } from '../gscRows.js';
import { each, NotRead } from '../politeReader.js';
import { sectionMatcher, writeSections } from '../segments.js';
import { BOTS, botLists, readLog, type Proof } from '../serverLog.js';
import { siteSections } from '../siteSections.js';
import { HTML_CT } from '../sql.js';
import { textOf, uploadPath } from '../uploads.js';
import { hostFormForProperty, urlKey } from '../url-key.js';
import { notes, round, rows, share, short, type View } from './base.js';
import { withSite } from './lists.js';
import { DASH_NOTE, type Cell, type Column } from './types.js';

/** What the crawl can't say alone: the site by section, values pulled out of its pages, what crawlers asked for, and staging against live. */
const NO_CRAWL = 'This site has not been crawled yet. Press Crawl in the sidebar first, which is free.';
const siteTitle = (s: string | null): string => String(s).replace(/^sc-domain:|^https?:\/\/|\/$/g, '');
const hostOfSite = (s: string): string => siteTitle(s).replace(/\/.*$/, '').replace(/^www\./, '');
const URL_COL: Column = { key: 'page', label: 'Page', kind: 'url' };
const c = (key: string, label: string, kind: Column['kind'] = 'num'): Column => ({ key, label, kind });
const clicksOf = (adb: AuditDatabase, days: number, before = 0): Map<string, { clicks: number; impressions: number; at: number }> => {
  const end = hasGscRows(adb.db) ? gscFreshness(adb.db).effectiveMax : null; if (!end) return new Map();
  return new Map((adb.db.prepare(`SELECT page_key k, SUM(clicks) clicks, SUM(impressions) impressions, SUM(position * impressions) at FROM ${pageRowsFor(adb.db, end, days + before).table} WHERE date > date(@end, '-${days + before} days') AND date <= date(@end, '-${before} days') GROUP BY page_key`).all({ end }) as { k: string; clicks: number; impressions: number; at: number }[]).map(r => [r.k, r]));
};

/** Whether the figures go back this many days. A window filled in part would show a rise that never happened. */
const goesBack = (adb: AuditDatabase, days: number): boolean => { const end = hasGscRows(adb.db) ? gscFreshness(adb.db).effectiveMax : null; if (!end) return false; const min = adb.db.prepare(`SELECT MIN(date) FROM ${pageRowsFor(adb.db, end, days).table}`).pluck().get() as string | null; return !!min && Date.parse(end) - Date.parse(min) >= (days - 4) * 86400000; };

// ── The site by section ─────────────────────────────────────────────────────────────────────
export const sectionsView: View = {
  id: 'sections', group: 'Crawl', label: 'Your site by section', question: 'Which parts of my site earn their keep?',
  free: true, live: true, needsSite: true, fields: [],
  title: a => siteTitle(a.siteUrl),
  plan: () => [],
  run: async (a, ctx) => {
  const held = withSite(ctx.dataDir, a.siteUrl, adb => {
    const run = adb.db.prepare(`SELECT run_id FROM audit_runs WHERE ${LATEST_COMPLETED_RUN_WHERE} ORDER BY started_at DESC, rowid DESC LIMIT 1`).pluck().get() as string | undefined;
    return {
      ...siteSections(adb.db), now: clicksOf(adb, 28), was: clicksOf(adb, 28, 28), before: goesBack(adb, 56), gsc: hasGscRows(adb.db),
      pages: adb.db.prepare(`SELECT p.url_key k, (p.indexable = 1 AND p.status_code = 200 AND ${HTML_CT}) ok FROM pages p WHERE p.is_internal IS NOT 0`).all() as { k: string; ok: number }[],
      issues: run ? new Map((adb.db.prepare(`SELECT url_key k, COUNT(*) n FROM findings WHERE run_id = ? AND url_key IS NOT NULL AND severity IN ('crit','high','med') GROUP BY url_key`).all(run) as { k: string; n: number }[]).map(r => [r.k, r.n])) : null,
    };
  });
  if (!held?.pages.length) throw new Error(NO_CRAWL);
  const of = sectionMatcher(held.sections), REST = 'Everything else';
  const at = new Map([...held.sections.map(s => s.name), REST].map(n => [n, { pages: 0, ok: 0, clicks: 0, before: 0, impressions: 0, pos: 0, issues: 0, idle: 0 }]));
  const box = (k: string): NonNullable<ReturnType<typeof at.get>> => at.get(of(k) ?? REST)!;
  for (const p of held.pages) { const b = box(p.k); b.pages++; b.issues += held.issues?.get(p.k) ?? 0; if (p.ok) { b.ok++; if (!held.now.get(p.k)?.clicks) b.idle++; } }
  for (const [k, r] of held.now) { const b = box(k); b.clicks += r.clicks; b.impressions += r.impressions; b.pos += r.at; }
  for (const [k, r] of held.was) box(k).before += r.clicks;
  const l = [...at].filter(([, b]) => b.pages || b.clicks).map(([name, b]) => ({ name, ...b })), all = l.reduce((s, b) => s + b.clicks, 0), indexable = l.reduce((s, b) => s + b.ok, 0);
  l.sort((x, y) => Number(x.name === REST) - Number(y.name === REST) || y.clicks - x.clicks || y.pages - x.pages);
  const g = (v: number): number | null => (held.gsc ? v : null), named = l.filter(b => b.name !== REST), best = named[0], idle = held.gsc && all > 0 ? named.filter(b => b.ok >= 10 && b.ok / indexable - b.clicks / all > 0.15).sort((x, y) => y.ok - x.ok)[0] : undefined;
  return {
    verdict: !best ? 'Your site has no folders to split it by. Name your own sections below.' : !held.gsc || !all ? `"${best.name}" is the biggest section, with ${short(best.pages)} pages.` :
      idle ? `"${idle.name}" is ${Math.round((idle.ok / indexable) * 100)}% of the pages Google can index and brings ${share(idle.clicks, all) ?? 0}% of the clicks.` : `"${best.name}" brings ${share(best.clicks, all)}% of your clicks from ${short(best.ok)} pages.`,
    facts: [{ label: 'Sections', value: named.length, kind: 'num', note: held.own ? 'Named by you' : 'From your biggest folders' }, { label: 'Pages crawled', value: held.pages.length, kind: 'num' }, { label: 'Clicks in 28 days', value: g(all), kind: 'num' }],
    charts: [], sections: { text: held.own ? writeSections(held.sections) : '', from: writeSections(held.sections) },
    tables: [{ id: 'sections', label: 'Sections', empty: 'No sections yet.',
      columns: [c('section', 'Section', 'text'), c('where', 'Addresses', 'text'), c('pages', 'Pages'), c('ok', 'Google can index'), c('clicks', 'Clicks (28 days)'), c('change', 'Change', 'change'), c('share', 'Share of clicks', 'pct'), c('idle', 'Pages with no clicks'), c('position', 'Average position', 'position'), c('issues', 'Issues, medium and up')],
      rows: l.map((b): Cell[] => [b.name, held.sections.find(s => s.name === b.name)?.patterns.join(', ') ?? null, b.pages, b.ok, g(b.clicks), held.before && b.before >= 10 ? round(((b.clicks - b.before) / b.before) * 100, 1) : null, held.gsc ? share(b.clicks, all) : null, g(b.idle), b.impressions ? round(b.pos / b.impressions, 1) : null, held.issues ? b.issues : null]) }],
    notes: notes('A page counts in the first section it fits. "Everything else" is what is left.', 'Crawl and Issues in the sidebar can be narrowed to one section.', held.gsc && !held.before && 'There are under 56 days of figures here, so no change is shown.', held.before && 'Change is against the 28 days before, and left out under 10 clicks.', !held.issues && 'Run an audit to count the issues.', DASH_NOTE),
  };
  },
};

// ── Pull data from pages ────────────────────────────────────────────────────────────────────
export interface Pull { name: string; css?: string; attr?: string; count?: true; pattern?: string }
/** "Price = .price", "Author = meta[name=author] @content", "Reviews = .review @count", "SKU = /"sku":"(.+?)"/". */
export function readPulls(lines: string[]): Pull[] {
  const out = lines.map(l => l.trim()).filter(Boolean).map((l): Pull => {
    const cut = l.search(/\s=\s/), name = l.slice(0, cut).trim(), what = l.slice(cut).replace(/^\s*=\s*/, '').trim();
    if (cut < 1 || !what) throw new Error(`Write each one like this: Price = .price. This line is different: ${l.slice(0, 80)}`);
    const re = /^\/(.+)\/$/.exec(what);
    if (re) { try { new RegExp(re[1]); } catch { throw new Error(`"${name}" has a pattern that can't be read.`); } return { name, pattern: re[1] }; }
    const m = /^(.*?)(?:\s+@([\w:-]+))?$/.exec(what)!; try { cheerio.load('<p></p>')(m[1]); } catch { throw new Error(`"${name}" has a selector that can't be read: ${m[1].slice(0, 60)}`); }
    return { name, css: m[1], ...(m[2] === 'count' ? { count: true as const } : m[2] ? { attr: m[2] } : {}) };
  });
  if (!out.length) throw new Error('Say what to pull out, one a line.');
  if (new Set(out.map(p => p.name.toLowerCase())).size < out.length) throw new Error('Two lines have the same name.');
  return out;
}
export interface Found { value: string | number | null; more: number }
export function pullFrom(html: string, pulls: Pull[]): Found[] {
  const $ = loadHtml(html), tidy = (s: string): string => s.replace(/\s+/g, ' ').trim().slice(0, 500);
  return pulls.map(p => {
    if (p.pattern) {
      // Run apart, with a time limit: a careless pattern can take for ever on one page.
      let m: string[] = []; try { m = JSON.parse(vm.runInNewContext('JSON.stringify([...t.matchAll(new RegExp(p, "g"))].slice(0, 1000).map(m => m[1] ?? m[0]))', { t: html, p: p.pattern }, { timeout: 1000 }) as string) as string[]; } catch { return { value: null, more: 0 }; }
      return { value: m.length ? tidy(m[0]) : null, more: Math.max(0, m.length - 1) };
    }
    const l = $(p.css!); if (p.count) return { value: l.length, more: 0 };
    const v = l.toArray().map(e => tidy(p.attr ? $(e).attr(p.attr) ?? '' : /^(script|style)$/i.test((e as { name?: string }).name ?? '') ? $(e).html() ?? '' : $(e).text())).filter(Boolean);
    return { value: v[0] ?? null, more: Math.max(0, v.length - 1) };
  });
}
export const pullData: View = {
  id: 'pull-data', group: 'Crawl', label: 'Pull data from pages', question: 'What does each of my pages say for price, author, date or anything else?',
  free: true, needsSite: true,
  fields: [
    { id: 'pulls', kind: 'lines', must: true, what: 'address', max: 20, label: 'What to pull out, one a line', example: 'Price = .product-price\nAuthor = meta[name=author] @content\nReviews = .review @count', help: 'A name, then a CSS selector. Add @ and an attribute to read that instead of the text, or @count to count them. A pattern between slashes searches the page\'s HTML.' },
    { id: 'pages', kind: 'lines', what: 'address', max: 200, label: 'Only these pages (optional)', example: '/products/*' },
    { id: 'most', kind: 'choice', label: 'Read up to', options: rows(50, 200, 1000, 3000).map(o => ({ ...o, label: `${o.label} pages` })) },
  ],
  title: a => `${readPulls(a.pulls as string[] ?? []).map(p => p.name).join(', ')} on ${siteTitle(a.siteUrl)}`,
  seconds: a => Math.round(Number(a.most) * 1.3),
  plan: a => { readPulls(a.pulls as string[] ?? []); return []; },
  run: async (a, ctx) => {
    const pulls = readPulls(a.pulls as string[] ?? []), only = (a.pages as string[] | null)?.filter(p => p.trim()) ?? [], most = Number(a.most) || 50;
    const all = withSite(ctx.dataDir, a.siteUrl, adb => { const t = clicksOf(adb, 28); return (adb.db.prepare(`SELECT p.url_key k, p.url FROM pages p WHERE p.is_internal IS NOT 0 AND p.status_code = 200 AND ${HTML_CT} ORDER BY COALESCE(p.ipr, 0) DESC, p.url_key`).all() as { k: string; url: string }[]).map(p => ({ ...p, clicks: t.get(p.k)?.clicks ?? 0 })).sort((x, y) => y.clicks - x.clicks); });
    if (!all?.length) throw new Error(NO_CRAWL);
    const of = only.length ? sectionMatcher([{ name: 'x', patterns: only }]) : null, chosen = of ? all.filter(p => of(p.k)) : all;
    if (!chosen.length) throw new Error('None of the pages crawled match those addresses.');
    let done = 0; const why = new Map<string, number>();
    const got = await each(chosen.slice(0, most), 3, async p => {
      try { const r = await ctx.visitOwn(p.url), f = pullFrom(r.text, pulls); return { page: p.k, f }; }
      catch (e) { const m = e instanceof NotRead ? e.message : 'The page could not be read.'; why.set(m, (why.get(m) ?? 0) + 1); return null; }
      finally { if (++done % 10 === 0) ctx.say(`Read ${short(done)} of ${short(Math.min(most, chosen.length))} pages`); }
    });
    const read = got.filter(x => x != null); if (!read.length) throw new Error(`No page could be read. ${[...why.keys()][0] ?? ''}`);
    const has = pulls.map((_, i) => read.filter(r => r.f[i].value != null && r.f[i].value !== 0).length), worst = has.indexOf(Math.min(...has));
    return {
      verdict: has.every(n => n === read.length) ? `Every page read has ${pulls.length === 1 ? 'it' : `all ${pulls.length}`}.` : has.every(n => !n) ? 'Nothing was found on any page. Check the selectors: this reads the HTML the server sends, before any scripts run.' : `${short(read.length - has[worst])} of ${short(read.length)} pages ${read.length - has[worst] === 1 ? 'has' : 'have'} no "${pulls[worst].name}".`,
      facts: [{ label: 'Pages read', value: read.length, kind: 'num', note: chosen.length > most ? `of ${short(chosen.length)}, those with the most clicks first` : undefined }, ...pulls.slice(0, 5).map((p, i) => ({ label: `With "${p.name}"`, value: share(has[i], read.length), kind: 'pct' as const, note: `${short(has[i])} pages` }))],
      charts: [],
      tables: [{ id: 'values', label: 'Every page', columns: [URL_COL, ...pulls.flatMap((p, i) => [c(`v${i}`, p.name, p.count ? 'num' : 'text'), ...(read.some(r => r.f[i].more) ? [c(`m${i}`, `More of "${p.name}"`)] : [])])], rows: read.map(r => [r.page, ...pulls.flatMap((_, i) => [r.f[i].value, ...(read.some(x => x.f[i].more) ? [r.f[i].more || null] : [])])]) },
        ...pulls.map((p, i) => { const n = new Map<string, number>(); for (const r of read) { const v = r.f[i].value; if (v != null) n.set(String(v), (n.get(String(v)) ?? 0) + 1); } return { p, n }; }).filter(x => x.n.size > 1 && x.n.size <= Math.max(30, read.length / 2)).map((x, i) => ({ id: `by${i}`, label: x.p.name, columns: [c('value', x.p.name, 'text'), c('pages', 'Pages')], rows: [...x.n].sort((p, q) => q[1] - p[1]).slice(0, 1000) as Cell[][] }))],
      notes: notes(why.size > 0 && `Not read: ${[...why].slice(0, 3).map(([m, n]) => `${short(n)}: ${m}`).join(' ')}`, 'The first match on each page is shown, and how many more there were. It reads the HTML the server sends, so text added by scripts is not there.', DASH_NOTE),
    };
  },
};

// ── What crawlers asked for ─────────────────────────────────────────────────────────────────
const PROOF: Record<Proof, string> = { real: 'Real', fake: 'Not the real one', unchecked: 'Not checked' };
const FILE = /\.(?:js|mjs|css|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|mp4|webm|pdf|json|xml|txt|map)$/i, ROWS = 2000;
export const serverLog: View = {
  id: 'server-log', group: 'Crawl', label: 'What crawlers read', question: 'What do Google and the AI crawlers really ask my server for?',
  free: true, needsSite: true,
  fields: [{ id: 'file', kind: 'file', label: 'Your server\'s access log', accept: '.log,.txt,.gz,.json,.jsonl,.ndjson,.csv', help: 'Apache, nginx, IIS, CloudFront or Cloudflare, plain or .gz. It is read on this computer and then deleted. Visitors are skipped and no visitor\'s address is kept.' }],
  title: a => `Log for ${siteTitle(a.siteUrl)}`,
  seconds: () => 60,
  plan: () => [],
  run: async (a, ctx) => {
    const site = a.siteUrl!, host = hostOfSite(site), hostForm = hostFormForProperty(site) ?? 'asis';
    ctx.say('Reading the crawlers\' published address lists');
    const lists = await botLists(BOTS.map(b => b.name), ctx.botList);
    const log = await readLog(textOf(uploadPath(ctx.dataDir, a.file)), { ours: h => isInternalHost(h, host), proof: (b, ip) => { const f = lists.has.get(b); return f ? (f(ip) ? 'real' : 'fake') : 'unchecked'; }, say: n => ctx.say(`Read ${short(n)} lines`) });
    const held = withSite(ctx.dataDir, site, adb => ({ now: clicksOf(adb, 28), pages: new Map((adb.db.prepare(`SELECT p.url_key k, p.status_code s, (p.indexable = 1 AND p.status_code = 200 AND ${HTML_CT}) ok, p.indexable_reason why, p.inlink_count links FROM pages p`).all() as { k: string; s: number; ok: number; why: string | null; links: number | null }[]).map(r => [r.k, r])) }));
    const pages = new Map<string, { google: number; search: number; ai: number; last: string; status: number; path: string }>();
    for (const [path, v] of log.pages) { let k: string; try { k = urlKey(`https://${host}${path}`, { hostForm }); } catch { continue; } const o = pages.get(k); if (!o) pages.set(k, { ...v, path }); else { o.google += v.google; o.search += v.search; o.ai += v.ai; if (v.last > o.last) { o.last = v.last; o.status = v.status; } } }
    const kindOf = (k: string, p: { path: string; status: number }): string => { const h = held?.pages.get(k); return p.status >= 500 ? 'Server errors' : p.status >= 400 ? 'Pages that are not there' : p.status >= 300 && p.status !== 304 ? 'Redirects' : FILE.test(p.path.split('?')[0]) ? 'Images, scripts and other files' : h?.ok ? 'Pages Google can index' : h ? 'Pages kept out of Google' : p.path.includes('?') ? 'Addresses with parameters, not in your crawl' : 'Other addresses not in your crawl'; };
    const spent = new Map<string, { n: number; pages: number; top: string; most: number }>(); let google = 0;
    for (const [k, p] of pages) if (p.google) { google += p.google; const w = kindOf(k, p), s = spent.get(w) ?? { n: 0, pages: 0, top: k, most: 0 }; s.n += p.google; s.pages++; if (p.google > s.most) { s.most = p.google; s.top = k; } spent.set(w, s); }
    const days = Math.round((Date.parse(log.to!) - Date.parse(log.from!)) / 86400000) + 1, G = log.bots.get('Googlebot');
    const never = google && held ? [...held.pages.values()].filter(p => p.ok && !pages.get(p.k)?.google).map(p => ({ ...p, clicks: held.now.get(p.k)?.clicks ?? null })).sort((x, y) => (y.clicks ?? 0) - (x.clicks ?? 0) || (y.links ?? 0) - (x.links ?? 0)) : [];
    const sum = (f: (b: { real: number; fake: number; unchecked: number }) => number, use?: string[]): number => [...log.bots].filter(([n]) => !use || use.includes(BOTS.find(b => b.name === n)!.use)).reduce((s, [, b]) => s + f(b), 0);
    const sure = lists.has.has('Googlebot'), claimed = G ? G.real + G.unchecked : 0, ai = sum(b => b.real + b.unchecked, ['AI answers', 'AI training']), fake = sum(b => b.fake), good = spent.get('Pages Google can index')?.n ?? 0, cdn = G && G.fake > 20 && G.real < G.fake * 0.02;
    const dayList: string[] = []; for (let t = Date.parse(log.from!), i = 0; t <= Date.parse(log.to!) && i < 400; t += 86400000, i++) dayList.push(new Date(t).toISOString().slice(0, 10));
    const list = [...pages].sort((x, y) => y[1].google - x[1].google || y[1].ai + y[1].search - x[1].ai - x[1].search);
    return {
      verdict: !sure && claimed ? `${short(claimed)} requests name Googlebot. Google's list of its addresses could not be read just now, so some of them may be pretenders. Try again later.` : cdn ? 'Almost nothing that calls itself Googlebot came from Google\'s addresses. If your site sits behind a service such as Cloudflare, the log may hold that service\'s address: export the log from there, or log the visitor\'s real address.' :
        !google ? `No request in this log came from the real Googlebot, in ${short(days)} ${days === 1 ? 'day' : 'days'}.` : `Googlebot spent ${share(good, google)}% of its ${short(google)} requests on pages it can index.${never.length && held ? ` It did not ask for ${short(never.length)} of your ${short([...held.pages.values()].filter(p => p.ok).length)} such pages in ${short(days)} ${days === 1 ? 'day' : 'days'}.` : ''}`,
      facts: [{ label: 'Real Googlebot requests', value: sure ? G?.real ?? 0 : null, kind: 'num', note: sure ? `${log.from} to ${log.to}` : `${short(claimed)} name it, not checked` }, { label: 'Requests by AI crawlers', value: ai, kind: 'num' }, { label: 'Pretending to be a crawler', value: fake, kind: 'num', note: 'The name of a crawler, from an address its owner does not list' }, { label: 'Lines read', value: log.lines, kind: 'num', note: log.lines > log.read ? `${short(log.lines - log.read)} were not requests` : undefined }],
      charts: dayList.length > 1 ? [{ label: 'Googlebot requests a day', daily: true, points: dayList.map(x => ({ x, y: log.days.get(x)?.google ?? 0 })) }, { label: 'AI crawler requests a day', daily: true, points: dayList.map(x => ({ x, y: log.days.get(x)?.ai ?? 0 })) }] : [],
      tables: [
        { id: 'bots', label: 'Crawlers', empty: 'No crawler we know is in this log.', facet: 'use', columns: [c('bot', 'Crawler', 'text'), c('use', 'What it is for', 'text'), c('real', PROOF.real), c('unchecked', PROOF.unchecked), c('fake', PROOF.fake), c('paths', 'Different addresses'), c('errors', 'Answered with an error'), c('last', 'Last seen', 'text')],
          rows: [...log.bots].map(([n, b]): Cell[] => { const d = BOTS.find(x => x.name === n)!, ok = lists.has.has(n); return [n, d.use, ok ? b.real : null, ok ? null : b.unchecked, ok ? b.fake : null, b.paths.size, b.errors, b.last || null]; }).sort((x, y) => Number(y[2] ?? 0) + Number(y[3] ?? 0) - Number(x[2] ?? 0) - Number(x[3] ?? 0)) },
        { id: 'spent', label: 'Where Googlebot goes', about: 'Requests by what your crawl and the answers in the log say about each address.', empty: sure ? 'No real Googlebot request in this log.' : 'No request in this log names Googlebot.', columns: [c('kind', 'Kind of address', 'text'), c('requests', 'Requests'), c('share', 'Share', 'pct'), c('pages', 'Different addresses'), c('top', 'Asked for most', 'url')], rows: [...spent].sort((x, y) => y[1].n - x[1].n).map(([k, s]) => [k, s.n, share(s.n, google), s.pages, s.top]) },
        { id: 'pages', label: 'Pages', empty: 'No page was asked for by a crawler we know.', columns: [URL_COL, c('google', 'Googlebot'), c('search', 'Other search crawlers'), c('ai', 'AI crawlers'), c('last', 'Last asked for', 'text'), c('status', 'Last answer'), c('clicks', 'Clicks (28 days)')], rows: list.slice(0, ROWS).map(([k, p]) => [k, p.google, p.search, p.ai, p.last, p.status || null, held?.now.size ? held.now.get(k)?.clicks ?? 0 : null]) },
        { id: 'never', label: 'Not asked for by Googlebot', about: `Pages Google can index that ${sure ? 'the real Googlebot' : 'nothing calling itself Googlebot'} ${sure ? 'did not ask' : 'asked'} for in these ${short(days)} days.`, empty: google ? 'Googlebot asked for every page it can index.' : 'No real Googlebot request in this log to compare with.', columns: [URL_COL, c('clicks', 'Clicks (28 days)'), c('links', 'Internal links to it')], rows: never.slice(0, ROWS).map(p => [p.k, p.clicks, p.links]) },
      ],
      notes: notes('Each crawler\'s address was checked against the list its owner publishes. "Not checked" means its owner publishes none.', lists.failed.length > 0 && `These lists could not be read today, so their crawlers are not checked: ${lists.failed.join(', ')}.`, log.elsewhere > 0 && `${short(log.elsewhere)} crawler requests were for other sites in the same log, so they are left out.`, (list.length > ROWS || never.length > ROWS) && `The page tables show the first ${short(ROWS)} rows.`, log.cut > 0 && `${short(log.cut)} requests were for addresses past the first 300,000, so those pages are not listed.`, days < 14 && 'Under two weeks of log says little about pages not asked for: Google comes back to many pages only once a month.', 'The file was deleted once read. No address of any visitor or crawler was kept.', DASH_NOTE),
    };
  },
};

// ── Staging against live ────────────────────────────────────────────────────────────────────
export function stagingArg(v: unknown, site: string): URL {
  const s = String(v ?? '').trim(); let u: URL; try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { throw new Error('Type the address of your staging site, such as https://staging.example.com.'); }
  if (u.username || u.password) throw new Error('Leave the user name and password out: they would be saved with the result. Let this computer\'s address in instead.');
  if (!u.hostname.includes('.') && u.hostname !== 'localhost' && !u.hostname.startsWith('[')) throw new Error('Type the address of your staging site, such as https://staging.example.com.');
  if (/^169\.254\.|^\[fe80/i.test(u.hostname)) throw new Error('That is not the address of a site.');
  if (u.hostname.replace(/^www\./, '') === hostOfSite(site)) throw new Error('That is the live site. Type the address of the copy.');
  return u;
}
interface Copy { status: number; path: string; title: string; description: string; h1: string; canonical: string | null; noindex: boolean; words: number; links: Set<string>; schema: Set<string>; hreflang: number; html: boolean }
export type Weight = 'Fix first' | 'Check';
/** What is different, live against copy, for one page. */
export function differences(live: Copy, copy: Copy): { what: string; live: string; copy: string; weight: Weight }[] {
  const out: ReturnType<typeof differences> = [], add = (weight: Weight, what: string, l: string | number | null, s: string | number | null): void => { out.push({ what, live: l == null || l === '' ? 'None' : String(l), copy: s == null || s === '' ? 'None' : String(s), weight }); };
  if (copy.status !== live.status) { add('Fix first', 'Answer', live.status, copy.status); return out; }
  if (copy.path !== live.path) { add('Fix first', 'Redirects to', live.path, copy.path); return out; }
  if (!live.html || !copy.html) return out;
  if (copy.title !== live.title) add(copy.title ? 'Check' : 'Fix first', 'Title', live.title, copy.title);
  if (copy.description !== live.description) add('Check', 'Meta description', live.description, copy.description);
  if (copy.h1 !== live.h1) add('Check', 'Main heading', live.h1, copy.h1);
  if (copy.canonical !== live.canonical) add('Fix first', 'Canonical', live.canonical, copy.canonical);
  if (live.words >= 50 ? Math.abs(copy.words - live.words) / live.words > 0.25 : Math.abs(copy.words - live.words) > 50) add(copy.words < live.words * 0.5 ? 'Fix first' : 'Check', 'Words', live.words, copy.words);
  const lost = [...live.schema].filter(t => !copy.schema.has(t)), gained = [...copy.schema].filter(t => !live.schema.has(t)); if (lost.length) add('Fix first', 'Structured data missing', lost.join(', '), null); if (gained.length) add('Check', 'Structured data added', null, gained.join(', '));
  const gone = [...live.links].filter(x => !copy.links.has(x)); if (gone.length > Math.max(2, live.links.size * 0.1)) add('Check', 'Internal links missing', `${live.links.size} links`, `${gone.length} missing, such as ${gone.slice(0, 3).join(', ')}`);
  if (copy.hreflang !== live.hreflang) add('Fix first', 'Language versions', live.hreflang, copy.hreflang);
  return out;
}
export function readCopy(html: string, at: URL, status: number, type: string, robots: string | null, base: string): Copy {
  const isHtml = /html/i.test(type), x = isHtml && status === 200 ? extractPage(html, at.href, at.hostname, { hostForm: 'asis' }, robots) : null, ours = new Set([at.hostname, base]);
  const path = (u: string | null): string | null => { if (!u) return null; try { const v = new URL(u, at); const h = v.hostname.replace(/^www\./, ''); return ours.has(v.hostname) || ours.has(h) || h === at.hostname.replace(/^www\./, '') ? v.pathname + v.search : v.href; } catch { return u; } };
  return { status, html: !!x, path: at.pathname + at.search, title: x?.title ?? '', description: x?.metaDescription ?? '', h1: x?.h1 ?? '', canonical: path(x?.canonicalUrl ?? null), noindex: x?.noindex ?? false, words: x?.wordCount ?? 0,
    links: new Set((x?.links ?? []).map(l => path(l.targetUrl)).filter((p): p is string => !!p?.startsWith('/'))), schema: new Set(collectTypedNodes(x?.jsonLd ?? null).flatMap(typesOf)), hreflang: x?.hreflang ? (JSON.parse(x.hreflang) as unknown[]).length : 0 };
}
export type OwnFetch = (url: string) => Promise<{ status: number; headers: { get(n: string): string | null }; body: unknown }>;
/** One of the user's own two sites, redirects followed only inside it. */
async function readOwn(start: URL, get: OwnFetch, base: string): Promise<Copy> {
  let at = start;
  for (let hop = 0; hop <= 5; hop++) {
    const r = await get(at.href), to = r.headers.get('location'), body = r as { body: ReadableStream<Uint8Array> | null };
    if (r.status >= 300 && r.status < 400 && to) { await body.body?.cancel(); const next = new URL(to, at); if (next.hostname.replace(/^www\./, '') !== start.hostname.replace(/^www\./, '')) return { ...readCopy('', at, r.status, '', null, base), path: next.href }; at = next; continue; }
    const type = r.headers.get('content-type') ?? '', { buf } = await readCapped(body, MAX_HTML_BYTES);
    return readCopy(decodeHtmlBody(buf, type), at, r.status, type, r.headers.get('x-robots-tag'), base);
  }
  return readCopy('', at, 310, '', null, base);
}
export const staging: View = {
  id: 'staging', group: 'Crawl', label: 'Staging against live', question: 'Will the new version of my site lose anything Google relies on?',
  free: true, needsSite: true,
  fields: [
    { id: 'staging', kind: 'text', must: true, what: 'address', label: 'Address of your staging site', example: 'https://staging.example.com', help: 'A copy on this computer works too, such as http://localhost:3000. If it asks for a password, let this computer\'s address in first.' },
    { id: 'pages', kind: 'lines', what: 'address', max: 200, label: 'Only these pages (optional)', example: '/products/*' },
    { id: 'most', kind: 'choice', label: 'Compare up to', options: rows(50, 200, 500).map(o => ({ ...o, label: `${o.label} pages` })) },
  ],
  title: a => `${stagingArg(a.staging, a.siteUrl!).host} against ${siteTitle(a.siteUrl)}`,
  seconds: a => Math.round(Number(a.most) * 0.8),
  plan: a => { stagingArg(a.staging, a.siteUrl!); return []; },
  run: async (a, ctx) => {
    const copyAt = stagingArg(a.staging, a.siteUrl!), base = hostOfSite(a.siteUrl!), only = (a.pages as string[] | null)?.filter(p => p.trim()) ?? [], most = Number(a.most) || 50;
    const all = withSite(ctx.dataDir, a.siteUrl, adb => { const t = clicksOf(adb, 90); return (adb.db.prepare(`SELECT p.url_key k, p.url FROM pages p WHERE p.is_internal IS NOT 0 AND p.status_code = 200 AND p.indexable = 1 AND ${HTML_CT} ORDER BY COALESCE(p.ipr, 0) DESC, p.url_key`).all() as { k: string; url: string }[]).map(p => ({ ...p, clicks: t.get(p.k)?.clicks ?? 0 })).sort((x, y) => y.clicks - x.clicks); });
    if (!all?.length) throw new Error(NO_CRAWL);
    const of = only.length ? sectionMatcher([{ name: 'x', patterns: only }]) : null, chosen = of ? all.filter(p => of(p.k)) : all; if (!chosen.length) throw new Error('None of the pages crawled match those addresses.');
    const on = (u: string): URL => { const l = new URL(u); return new URL(l.pathname + l.search, copyAt.origin); };
    try { await readOwn(on(chosen[0].url), ctx.fetchOwn, base); } catch { throw new Error(`${copyAt.host} did not answer. Is it running, and can this computer reach it?`); }
    let done = 0, down = 0, liveDown = 0;
    const got = await each(chosen.slice(0, most), 3, async p => {
      const [l, s] = await Promise.all([readOwn(new URL(p.url), ctx.fetchOwn, base).catch(() => null), readOwn(on(p.url), ctx.fetchOwn, base).catch(() => null)]);
      if (++done % 10 === 0) ctx.say(`Compared ${short(done)} of ${short(Math.min(most, chosen.length))} pages`);
      if (!l || l.status !== 200) { liveDown++; return null; } if (!s) { down++; return null; }
      return { page: p.k, clicks: p.clicks, l, s, d: differences(l, s) };
    });
    const read = got.filter(x => x != null); if (!read.length) throw new Error('No page could be read on both sites.');
    const locked = read.filter(r => r.s.status === 401 || r.s.status === 403).length; if (locked > read.length / 2) throw new Error(`${copyAt.host} refused the pages (it answered ${read.find(r => r.s.status === 401 || r.s.status === 403)!.s.status}). Let this computer's address in, then try again.`);
    const fix = read.filter(r => r.d.some(d => d.weight === 'Fix first')), same = read.filter(r => !r.d.length).length, missing = read.filter(r => r.s.status >= 400).length, hidden = read.filter(r => r.s.html && r.s.noindex).length, loaded = read.filter(r => r.s.html).length, liveHid = read.filter(r => r.s.html && r.l.noindex).length;
    const out = read.flatMap(r => r.d.map(d => ({ ...d, page: r.page, clicks: r.clicks }))).sort((x, y) => Number(y.weight === 'Fix first') - Number(x.weight === 'Fix first') || y.clicks - x.clicks || x.page.localeCompare(y.page));
    const kinds = new Map<string, { n: number; w: Weight; clicks: number }>(); for (const d of out) { const k = kinds.get(d.what) ?? { n: 0, w: 'Check' as Weight, clicks: 0 }; k.n++; k.clicks += d.clicks; if (d.weight === 'Fix first') k.w = 'Fix first'; kinds.set(d.what, k); }
    return {
      verdict: !out.length ? `All ${short(read.length)} pages say the same to Google on both.` : fix.length ? `${short(fix.length)} of ${short(read.length)} pages would lose something Google relies on.${missing ? ` ${short(missing)} ${missing === 1 ? 'is' : 'are'} not there at all.` : ''}` : `Nothing Google relies on is lost. ${short(read.length - same)} of ${short(read.length)} pages have smaller differences to check.`,
      facts: [{ label: 'Pages compared', value: read.length, kind: 'num', note: chosen.length > most ? `of ${short(chosen.length)}, those with the most clicks first` : undefined }, { label: 'To fix first', value: fix.length, kind: 'num', note: `${short(fix.reduce((s, r) => s + r.clicks, 0))} clicks in 90 days` }, { label: 'The same', value: same, kind: 'num' },
        { label: 'Staging is hidden from Google', value: !loaded ? null : hidden === loaded ? 'Yes' : hidden - liveHid > 0 ? 'Partly' : 'Not by noindex', kind: 'text', note: !loaded ? undefined : hidden === loaded ? 'Take the noindex off when it goes live' : hidden - liveHid > 0 ? `${short(hidden)} of ${short(loaded)} pages` : 'A public copy can end up in Google' }],
      charts: [],
      tables: [
        { id: 'diff', label: 'Differences', facet: 'what', empty: 'No differences.', columns: [URL_COL, c('what', 'What differs', 'text'), c('weight', 'How much it matters', 'text'), c('live', 'Live', 'text'), c('copy', 'Staging', 'text'), c('clicks', 'Clicks (90 days)')], rows: out.map(d => [d.page, d.what, d.weight, d.live.slice(0, 300), d.copy.slice(0, 300), d.clicks]) },
        { id: 'kinds', label: 'By kind', empty: 'No differences.', columns: [c('what', 'What differs', 'text'), c('weight', 'How much it matters', 'text'), c('pages', 'Pages'), c('clicks', 'Clicks (90 days)')], rows: [...kinds].sort((x, y) => Number(y[1].w === 'Fix first') - Number(x[1].w === 'Fix first') || y[1].n - x[1].n).map(([k, v]) => [k, v.w, v.n, v.clicks]) },
      ],
      notes: notes('Both sites were read just now. It reads the HTML each server sends, so text added by scripts is not there.', 'Only pages of the live site are looked for: pages new on staging are not listed.', down > 0 && `${short(down)} pages did not answer on staging.`, liveDown > 0 && `${short(liveDown)} pages no longer load on the live site, so they are left out.`, 'Clicks are 0 where Search Console has none.'),
    };
  },
};
