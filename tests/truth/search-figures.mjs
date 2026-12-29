/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// SEARCH FIGURES CHECK. Every calculated search figure on the dashboard, in the PDF and in the written audit's
// facts, worked out again here from the stored Search Console rows and what the page says the figure is.
//   node tests/truth/search-figures.mjs --data <folder of COPIES> [--only example.com,...] [--show 100] [--notes]
// It needs copies: the dashboard opens a database for writing. It leaves out the stored dashboard answer, so what
// is tested is the code as built. --notes prints how solid some correct figures are (counts only).
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { build } from 'esbuild';
import { arg, DATA, day, open, properties, Report } from './lib.mjs';
import { getDashboardData } from '../../dist/core/dashboardData.js'; // the values under test, here and in the next three
import { buildPrintReport } from '../../dist/core/printReport.js';
import { auditBrief } from '../../dist/core/auditCommentary.js';
import { usualRateText } from '../../dist/core/estimates.js';

const live = path.join(os.homedir(), 'Documents', 'seo-audit-console');
if (path.resolve(DATA).toLowerCase() === live.toLowerCase() || !arg('data')) { console.error('Give --data a folder of copies: this check opens the databases for writing.'); process.exit(2); }

const R = new Report('Search figures'), notes = process.argv.includes('--notes');
const r1 = x => Math.round(x * 10) / 10, whole = x => Math.sign(x) * Math.round(Math.abs(x));
const group = (rows, key) => { const m = new Map(); for (const r of rows) { const k = key(r); if (k == null) continue; const g = m.get(k) ?? { clicks: 0, impressions: 0, pw: 0 }; g.clicks += r.clicks; g.impressions += r.impressions; g.pw += r.position * r.impressions; m.set(k, g); } return m; };
const place = g => (g?.impressions ? g.pw / g.impressions : null);
const add = (rows, f) => rows.reduce((s, r) => s + f(r), 0);
const between = (rows, a, b) => rows.filter(r => r.date >= a && r.date <= b);
const days = rows => new Set(rows.map(r => r.date)).size;

// ── The Summary tab's own code, as the browser runs it ──
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const bundled = await build({ entryPoints: [path.join(root, 'src/ui/summary.ts')], bundle: true, write: false, format: 'esm', platform: 'browser', logLevel: 'silent', loader: { '.css': 'empty' },
  plugins: [{ name: 'open-up', setup(b) { b.onLoad({ filter: /[\\/]ui[\\/]summary\.ts$/ }, async a => ({ loader: 'ts', contents: `${(await import('node:fs')).readFileSync(a.path, 'utf8')}\nexport { whyMoved, rankingMix, movers, clicksTile, verdict }; export { rankDelta, countDelta as countDeltaUi } from './lib/index.js';` })); } }] });
globalThis.document ??= { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {}, classList: { contains: () => false } }, addEventListener() {}, body: { dataset: {} } }; globalThis.window ??= globalThis; globalThis.location ??= { search: '', href: '', pathname: '' };
const ui = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const plain = html => String(html).replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/−/g, '-').replace(/\s+/g, ' ').trim();
const number = t => Number(String(t).replace(/,/g, '').replace('−', '-'));

// ── Arrows, whatever the site ──
for (const [now, was, better] of [[4, 9, true], [9, 4, false], [1.2, 1.6, true], [12, 11.5, false]]) R.near('any site', `arrow: position ${was} to ${now}`, /class="chg up"/.test(ui.rankDelta(now, was)), better);
for (const [now, was] of [[5, 5.2], [5, 5]]) R.near('any site', `arrow: position ${was} to ${now} is not called`, /class="chg flat"/.test(ui.rankDelta(now, was)), true);
for (const [now, was, text] of [[1, 0, '+1 click'], [6, 2, '+4 clicks'], [150, 100, '50%'], [102, 100, '2% up'], [50, 100, '50%'], [3, 9, '-6 clicks']]) R.near('any site', `change: ${was} clicks to ${now}`, plain(ui.countDeltaUi(now, was)), text);

// ── 1. The site's own click rates, from the rules it states ──
const OLDER = [0.28, 0.15, 0.11, 0.08, 0.06, 0.05, 0.04, 0.032, 0.028, 0.025, 0.025]; // "older published studies"
const older = p => OLDER[Math.max(1, Math.min(10, Math.round(p))) - 1];
const line = pts => p => { const x = Math.min(11, Math.max(1, p)), i = Math.floor(x), j = Math.min(11, i + 1); return pts[i - 1] + (pts[j - 1] - pts[i - 1]) * (x - i); };
const AI_FROM = [0, 0.05, 0.2, 0.5];
/** A list that never rises: neighbours out of order take their weighted average. */
function level(rate, weight) {
  const out = [...rate];
  for (let again = true; again;) { // plain and slow on purpose: join blocks until none rises
    again = false;
    const blocks = []; let i = 0;
    while (i < out.length) { let j = i; while (j + 1 < out.length && Math.abs(out[j + 1] - out[i]) < 1e-15) j++; blocks.push([i, j]); i = j + 1; }
    for (let b = 0; b + 1 < blocks.length; b++) if (out[blocks[b][0]] < out[blocks[b + 1][0]]) {
      const [a] = blocks[b], [, z] = blocks[b + 1]; let w = 0, s = 0; for (let k = a; k <= z; k++) { w += weight[k]; s += out[k] * weight[k]; }
      for (let k = a; k <= z; k++) out[k] = s / w; again = true; break;
    }
  }
  return out.map(x => Math.min(1, x));
}
/** What each place earned. No search counts for more than a twentieth of its place. */
function measured(rows) {
  const by = new Map();
  for (const r of rows) {
    if (r.position >= 20.5 || !r.impressions) continue;
    const p = r.position < 10.5 ? Math.max(1, Math.round(r.position)) : 11, m = by.get(p) ?? new Map(), g = m.get(r.query) ?? [0, 0]; g[0] += r.impressions; g[1] += r.clicks; m.set(r.query, g); by.set(p, m);
  }
  return Array.from({ length: 11 }, (_, i) => {
    const l = [...(by.get(i + 1)?.values() ?? [])], shown = l.reduce((s, x) => s + x[0], 0), n = l.map(x => x[0]); let most = Infinity; for (let k = 0; k < 500; k++) { const next = n.reduce((t, x) => t + Math.min(x, most), 0) / 20; if (!(next < most)) break; most = next; } most = Math.max(most, n.reduce((a, b) => Math.min(a, b), Infinity)); // held until it is a twentieth of what is left
    const even = l.map(x => [Math.min(x[0], most), x[0] > most ? x[1] * most / x[0] : x[1]]);
    return { searches: l.length, impressions: shown, clicks: l.reduce((s, x) => s + x[1], 0), i: even.reduce((s, x) => s + x[0], 0), c: even.reduce((s, x) => s + x[1], 0), biggest: Math.max(0, ...even.map(x => x[0])), ok: shown >= 1000 && l.length >= 50 };
  });
}
function curve(m, base, scale) { return level(m.map((x, i) => (x.ok ? (x.c + base(i + 1) * scale * 500) / (x.i + 500) : base(i + 1) * scale)), m.map(x => (x.ok ? x.impressions : 500))); }
function ownRates(rows, share) {
  const m = measured(rows), good = m.map((x, i) => ({ ...x, p: i + 1 })).filter(x => x.ok && x.p < 11);
  if (good.length < 3 || m.reduce((s, x) => s + x.clicks, 0) < 100) return { source: 'published', m, at: older, groupFor: () => null, groups: [] };
  const pts = curve(m, older, good.reduce((s, x) => s + x.c, 0) / good.reduce((s, x) => s + x.i * older(x.p), 0)), at = line(pts);
  let groups = [];
  if (share) {
    const g = [0, 1, 2, 3].map(n => { const l = measured(rows.filter(r => { const s = share.get(r.key) ?? 0; return s >= AI_FROM[n] && (n === 3 || s < AI_FROM[n + 1]); })), due = l.reduce((s, x, i) => s + x.i * at(i + 1), 0); return { l, judged: due >= 50, w: l.map(x => (due >= 50 && x.ok ? x.impressions : 500)), r: due >= 50 ? curve(l, at, l.reduce((s, x) => s + x.c, 0) / due) : [...pts] }; });
    if (g.filter(x => x.judged).length >= 2) {
      for (let t = 0; t < 5; t++) { for (let p = 0; p < 11; p++) level(g.map(x => x.r[p]), g.map(x => x.w[p])).forEach((v, n) => { g[n].r[p] = v; }); for (const x of g) x.r = level(x.r, x.w); }
      g.forEach((x, n) => x.r.forEach((v, p) => { x.r[p] = Math.min(v, p ? x.r[p - 1] : 1, n ? g[n - 1].r[p] : 1); }));
      groups = g.map(x => x.r);
    }
  }
  return { source: 'own', m, pts, at: (p, n) => (n != null && groups[n] ? line(groups[n]) : at)(p), groups,
    groupFor: (s, seen) => (!groups.length || (s == null && seen == null) ? null : seen === false ? 0 : Math.max(AI_FROM.filter(f => (s ?? 0) >= f).length - 1, seen ? 2 : 0)) };
}

// ── Brand: whole words that spell the domain's name ──
const spells = (q, token) => { const w = q.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean); for (let i = 0; i < w.length; i++) for (let j = i + 1; j <= w.length; j++) { const l = w.slice(i, j); if (l.join('') === token && (l.length === 1 || l.every(x => x.length > 1))) return l.length; } return 0; };
function branded(rows, token) {
  const kind = new Map(), tot = { one: [0, 0], many: [0, 0] };
  for (const r of rows) { if (!r.query) continue; let k = kind.get(r.query); if (k === undefined) { const n = spells(r.query, token); k = n === 0 ? null : n === 1 ? 'one' : 'many'; kind.set(r.query, k); } if (k) { tot[k][0] += r.impressions; tot[k][1] += r.clicks; } }
  const aside = tot.many[0] > tot.one[0] && tot.one[1] === 0; // the stated rule for a name that is also a plain search
  return new Set([...kind].filter(([, k]) => k === 'one' || (k === 'many' && !aside)).map(([q]) => q));
}

const folder = k => { try { const p = new URL(k).pathname.replace(/^\/+|\/+$/g, ''); return !p ? 'homepage' : p.includes('/') ? p.split('/')[0] : 'content'; } catch { return 'other'; } };
const YIELD = { indexation: 0.8, crawlability: 0.7, merged: 0.4, security: 0.5, schema: 0.3, content: 0.25, onpage: 0.2, performance: 0.5, 'war-stories': 0.5 }, HARD = { crit: 1.1, high: 1, med: 0.7, low: 0.15, info: 0.05 };
const SITEWIDE = { crit: 0.25, high: 0.12, med: 0.04, low: 0.01, info: 0.005 }, LEAST = { crit: 5, high: 2, med: 0.5, low: 0.1, info: 0.05 };
const STAKE = { 'striking-distance': 'rank', 'ctr-below-expected': 'ctr', 'title-missing-top-query': 'ctr', 'traffic-decay': 'lost', 'stale-content': 'lost', 'clicks-down-on-last-year': 'lost' };

for (const p of properties()) {
  const write = new Database(p.file); try { write.exec('DELETE FROM dashboard_cache'); } catch { /* none yet */ } write.close();
  const S = p.site, d = getDashboardData(DATA, S), db = open(p.file), eq = (w, a, b, o) => R.near(S, w, a, b, o);
  if (!d.dateRange) { console.log(`${S}: no Search Console data, not checked`); db.close(); continue; }
  const cols = 'date, query, page, page_key key, clicks, impressions, position';
  const has = t => !!db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(t);
  // Jump links (/page#part) repeat the page's own figures, so they are left out, as the product says.
  const newest = db.prepare('SELECT MAX(date) FROM search_analytics').pluck().get(), from = day(newest, -560);
  const Q = db.prepare(`SELECT ${cols} FROM search_analytics WHERE date > ? AND instr(page, '#') = 0`).all(from), PT = db.prepare(`SELECT date, page_key key, clicks, impressions, position FROM gsc_page_totals WHERE date > ? AND instr(page, '#') = 0`).all(from);

  // ── 4a. The last day: settled (two days old or more), then up to three days under half the usual are left off ──
  const perDay = [...group(Q, r => r.date)].map(([date, g]) => ({ date, i: g.impressions })).sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-40), cutoff = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
  const settled = perDay.filter(x => x.date <= cutoff); let end = settled.at(-1)?.date;
  if (settled.length >= 8) { const l = settled.slice(-24, -3).map(x => x.i).sort((a, b) => a - b), usual = l[Math.floor(l.length / 2)]; let n = 0; while (n < 3 && settled.at(-1 - n).i < usual / 2) n++; end = settled.at(-1 - n).date; }
  eq('window: the last day', d.dateRange.maxDate, end); end = d.dateRange.maxDate;
  const start = day(end, -27), pEnd = day(end, -28), pStart = day(end, -55), w = d.clickWindows;
  eq('window: 28 days, end to end', [w.window.start, w.window.end, w.priorWindow.start, w.priorWindow.end].join(), [start, end, pStart, pEnd].join());
  eq('window: the two meet and do not overlap', day(w.priorWindow.end, 1), w.window.start);
  eq('window: is 28 days long', (Date.parse(w.window.end) - Date.parse(w.window.start)) / 864e5 + 1, 28);
  // The site is Google's own total for each day where held; pages are the page rows; else the rows by search.
  const ST = has('gsc_site_totals') ? db.prepare('SELECT date, clicks, impressions, position FROM gsc_site_totals WHERE date > ?').all(from) : [], whole1 = ST.length > 0;
  const cover = n => PT.length && PT.reduce((m, r) => (r.date < m ? r.date : m), '9') <= day(end, -(n - 1) + 3) && PT.reduce((m, r) => (r.date > m ? r.date : m), '0') >= day(end, -3);
  const T28 = cover(28) ? PT : Q, T56 = cover(28) ? PT : Q, first = l => l.reduce((m, r) => (r.date < m ? r.date : m), '9');
  const c = between(T28, start, end), b4 = between(T28, pStart, pEnd), c56 = between(T56, start, end), b56 = between(T56, pStart, pEnd);
  const held = (l, a, b) => first(l) <= pStart && days(b) >= days(a) * 0.9, prior = held(T28, c, b4), prior56 = held(T56, c56, b56);
  const T1 = whole1 ? ST : T28, s1 = between(T1, start, end), s0 = between(T1, pStart, pEnd), siteHeld = held(T1, s1, s0);
  eq('headline: clicks', w.current, add(s1, r => r.clicks)); eq('headline: clicks before', w.prior, siteHeld ? add(s0, r => r.clicks) : null);
  eq('headline: the tile and the table agree', d.summary.current.clicks, w.current);
  eq('headline: days with data', `${w.currentDays} ${w.priorDays}`, `${days(s1)} ${days(s0)}`);
  eq('headline: click rate', d.summary.current.ctr, d.summary.current.impressions ? add(s1, r => r.clicks) / add(s1, r => r.impressions) : 0, { abs: 1e-9 });
  eq('headline: position', d.summary.current.position, add(s1, r => r.position * r.impressions) / (add(s1, r => r.impressions) || 1), { abs: 1e-6 });

  // ── 3. Why the clicks moved ──
  const why = plain(ui.whyMoved(d)), a1 = add(s1, r => r.impressions), a0 = add(s0, r => r.impressions), k1 = w.current, k0 = w.prior;
  const moved = k0 && Math.abs(whole((k1 - k0) / k0 * 100)) >= 5 && k1 && a1 && a0;
  eq('why: said only when clicks moved 5% or more', !!why, !!moved);
  if (why && moved) {
    const get = re => number(why.match(re)?.[1] ?? 'none'), shown = get(/([+-][\d,]+) from being shown/), clicked = get(/([+-][\d,]+) from a (?:higher|lower)/);
    eq('why: the two parts add up to the change', shown + clicked, k1 - k0, { abs: 1 });
    eq('why: from being shown', shown, Math.round((a1 - a0) * (k1 / a1 + k0 / a0) / 2), { abs: 1 }); eq('why: from the click rate', clicked, Math.round((k1 / a1 - k0 / a0) * (a1 + a0) / 2), { abs: 1 });
    eq('why: the word fits the sign', `${/shown more/.test(why)} ${/higher click/.test(why)}`, `${a1 > a0} ${k1 / a1 > k0 / a0}`);
    const q1 = place(group(s1, () => 1).get(1)), q0 = place(group(s0, () => 1).get(1)), step = r1(Math.abs(q1 - q0));
    eq('why: a lower position number has improved', /improved/.test(why) ? 1 : /slipped/.test(why) ? -1 : 0, step < 0.3 ? 0 : q1 < q0 ? 1 : -1);
  }
  // ── 4b. Percentages on small numbers: under 10 before, a change is a count, never a percentage ──
  const said = plain(ui.verdict(d)), small = n => n != null && n > 0 && n < 10 && n !== undefined;
  if (small(k0)) eq('small numbers: the Summary\'s first line gives no percentage', /Organic clicks are (up|down) [\d,]+%/.test(said), false);
  if (d.brandedSplit && small(d.brandedSplit.priorNonBrandedClicks)) eq('small numbers: the Summary gives no percentage for non-brand', /non-brand (up|down) [\d,]+%/.test(said), false);
  if (k0 >= 10) { const n = whole((k1 - k0) / k0 * 100); eq('change: the Summary\'s first line', said.match(/Organic clicks are (flat|up [\d,]+%|down [\d,]+%)/)?.[1], Math.abs(n) < 5 ? 'flat' : `${n > 0 ? 'up' : 'down'} ${Math.abs(n)}%`); }
  const tile = plain(ui.clicksTile(d));

  // ── Year on year and months ──
  const oldest = db.prepare('SELECT MIN(date) FROM search_analytics').pluck().get(), y0 = day(start, -364), y1 = day(end, -364), y = d.yoy;
  if (oldest > y0) eq('last year: not said without the history', y.available, false);
  else {
    const T = cover((Date.parse(end) - Date.parse(y0)) / 864e5 + 1) || whole1 ? (whole1 ? ST : PT) : Q, now = between(T, start, end), then = between(T, y0, y1), ok = days(then) >= days(now) * 0.9;
    eq('last year: said only when held', y.available, ok);
    if (y.available) { eq('last year: same weekdays', new Date(y.priorWindow.start).getUTCDay(), new Date(y.window.start).getUTCDay()); eq('last year: clicks', `${y.clicks} ${y.priorYearClicks}`, `${add(now, r => r.clicks)} ${add(then, r => r.clicks)}`); eq('last year: this year\'s side is the headline', y.clicks, w.current);
      if (small(y.priorYearClicks)) eq('small numbers: no percentage on last year', /(Up|Down) [\d,]+% on a year ago/.test(tile), false); }
  }
  const mo = d.monthly.months, mT = cover((Date.parse(end) - Date.parse(mo[0].month === oldest.slice(0, 7) ? oldest : `${mo[0].month}-01`)) / 864e5 + 1) || whole1 ? (whole1 ? ST : PT) : Q;
  mo.forEach((m, i) => { const l = mT.filter(r => r.date.startsWith(m.month) && r.date >= oldest && r.date <= end), n = days(l), len = new Date(Date.UTC(+m.month.slice(0, 4), +m.month.slice(5), 0)).getUTCDate(); if (i || mT !== Q || oldest.slice(0, 7) !== m.month) eq(`month clicks: ${m.month}`, m.clicks, n ? add(l, r => r.clicks) : null); eq(`month partial: ${m.month}`, m.partial, n < len); });
  eq('month: none missing', mo.length, new Set(mo.map(m => m.month)).size); eq('month: the last one', mo.at(-1).month, end.slice(0, 7));

  // ── 4c. Pages: change, trend word, movers, decay ──
  const now = group(c, r => r.key), was = group(b4, r => r.key), m1 = group(c56, r => r.key), m0 = group(b56, r => r.key);
  eq('pages: busiest first', d.pagePerformance.map(x => x.clicks).join(), [...now.values()].map(g => g.clicks).sort((a, b) => b - a).slice(0, 40).join());
  for (const x of d.pagePerformance) {
    const g = now.get(x.urlKey), h = was.get(x.urlKey), before = h?.clicks ?? 0; eq(`page: ${x.urlKey}`, `${x.clicks} ${x.impressions} ${x.position} ${x.prevClicks}`, `${g.clicks} ${g.impressions} ${r1(place(g))} ${prior ? before : null}`);
    eq(`page change: ${x.urlKey}`, x.clicksChangePct, prior && before >= 10 ? whole((g.clicks - before) / before * 100) : null); if (!prior) continue;
    const pct = before ? whole((g.clicks - before) / before * 100) : g.clicks ? 100 : 0, seen = h?.impressions ? (g.impressions - h.impressions) / h.impressions * 100 : 0;
    eq(`page trend: ${x.urlKey}`, x.category, Math.max(g.clicks, before) < 10 ? 'few clicks' : pct >= 15 ? 'growing' : pct <= -15 ? 'falling' : h && seen <= -20 ? 'declining visibility' : h && h.clicks && g.clicks / g.impressions < h.clicks / h.impressions * 0.85 ? 'improve click rate' : 'stable');
  }
  const mv = d.pageMovers, all = [...m0].filter(([, g]) => g.clicks >= 10).map(([k, g]) => (m1.get(k)?.clicks ?? 0) - g.clicks);
  if (!prior56) eq('movers: none named when the 28 days before are not fully held', mv.gaining.length + mv.losing.length, 0);
  else { eq('movers: gaining', mv.gaining.map(x => x.change).join(), all.filter(x => x > 0).sort((a, b) => b - a).slice(0, 3).join()); eq('movers: losing', mv.losing.map(x => x.change).join(), all.filter(x => x < 0).sort((a, b) => a - b).slice(0, 3).join()); eq('movers: pages ranked', mv.eligible, all.length); }
  for (const x of [...mv.gaining, ...mv.losing]) eq(`mover: ${x.urlKey}`, `${x.clicks} ${x.prevClicks}`, `${m1.get(x.urlKey)?.clicks ?? 0} ${m0.get(x.urlKey)?.clicks}`);
  const lost = [...was].map(([k, g]) => ({ k, was: g.clicks, now: now.get(k)?.clicks ?? 0 })).filter(x => x.was >= 10 && Math.round((x.was - x.now) / x.was * 100) >= 20).sort((a, b) => (b.was - b.now) - (a.was - a.now));
  if (prior) eq('decay: which pages, by clicks lost', d.contentDecay.map(x => x.lost).join(), lost.slice(0, 30).map(x => x.was - x.now).join()); else eq('decay: none named when the period before is not fully held', d.contentDecay.length, 0);
  for (const x of d.contentDecay) { const g = lost.find(l => l.k === x.urlKey); eq(`decay: ${x.urlKey}`, `${x.prevClicks} ${x.clicks} ${x.dropPct}`, g ? `${g.was} ${g.now} ${Math.round((g.was - g.now) / g.was * 100)}` : 'not a fall of a fifth'); }

  // ── Searches ──
  // What a search did is Google's own total for it (numbers.mjs holds those against Google); what a page did for a
  // search is the row that names both. A database not synced since totals were kept has only the second kind.
  const totalsKept = has('gsc_query_totals') ? db.prepare('SELECT date, query, clicks, impressions, position FROM gsc_query_totals WHERE date > ?').all(from) : [], S1 = totalsKept.length ? totalsKept : Q, both = l => l.filter(r => r.query);
  const q28 = both(between(S1, start, end)), q0 = both(between(S1, pStart, pEnd)), q90 = both(between(S1, day(end, -89), end)), sq = group(q28, r => r.query), sq0 = group(q0, r => r.query);
  eq('searches: most clicks first', d.topKeywords.map(x => x.clicks).join(), [...sq.values()].map(g => g.clicks).sort((a, b) => b - a).slice(0, 15).join());
  for (const x of d.topKeywords) eq(`search: ${x.query}`, `${x.clicks} ${x.prevClicks} ${x.clicksChange} ${x.position} ${x.prevPosition}`, `${sq.get(x.query).clicks} ${prior ? sq0.get(x.query)?.clicks ?? 0 : null} ${prior ? sq.get(x.query).clicks - (sq0.get(x.query)?.clicks ?? 0) : null} ${r1(place(sq.get(x.query)))} ${prior && sq0.has(x.query) ? r1(place(sq0.get(x.query))) : null}`);
  const near = [...sq].map(([q, g]) => ({ q, i: g.impressions, p: place(g) })).filter(x => x.p > 10 && x.p <= 20).sort((a, b) => b.i - a.i);
  eq('striking distance: every one is between 10 and 20', d.strikingDistance.filter(x => { const v = place(sq.get(x.query)); return v <= 10 || v > 20; }).length, 0);
  eq('striking distance: most shown first', d.strikingDistance.map(x => x.impressions).join(), near.slice(0, 40).map(x => x.i).join());
  for (const x of d.strikingDistance) eq(`striking distance: ${x.query}`, `${x.position} ${x.impressions} ${x.clicks}`, `${r1(place(sq.get(x.query)))} ${sq.get(x.query).impressions} ${sq.get(x.query).clicks}`);

  // Movement: the average place in the first and the last 28 of the 90 days, for searches shown 25 times or more in both.
  const early = group(q90.filter(r => r.query && r.date <= day(end, -62)), r => r.query), late = group(q90.filter(r => r.query && r.date > day(end, -28)), r => r.query), steps = [];
  for (const [q, g] of early) { const h = late.get(q); if (g.impressions < 25 || !(h?.impressions >= 25)) continue; const a = place(g), z = place(h), word = a > 3 && z <= 3 ? 'entered top 3' : a <= 3 && z > 3 ? 'dropped from top 3' : a - z >= 3 ? 'gained' : a - z <= -3 ? 'lost' : null; if (word) steps.push({ q, a, z, word, by: r1(a - z) }); }
  steps.sort((a, b) => Math.abs(b.by) - Math.abs(a.by)); eq('movement: the biggest moves', d.keywordMovement.map(x => Math.abs(x.delta)).join(), steps.slice(0, 40).map(x => Math.abs(x.by)).join());
  for (const x of d.keywordMovement) { const s = steps.find(s => s.q === x.query); eq(`movement: ${x.query}`, `${x.firstPos} ${x.lastPos} ${x.delta} ${x.category}`, s ? `${r1(s.a)} ${r1(s.z)} ${s.by} ${s.word}` : 'no move'); }

  // ── 5. Brand, places, clusters, competing pages, devices and countries ──
  const token = S.replace(/^sc-domain:|^https?:\/\//g, '').replace(/^www\./, '').split(/[./]/)[0].toLowerCase().replace(/[^a-z0-9]/g, '');
  const everything = db.prepare("SELECT query, SUM(impressions) impressions, SUM(clicks) clicks FROM search_analytics WHERE query IS NOT NULL AND instr(page, '#') = 0 GROUP BY query").all();
  const profile = has('site_profile') ? db.prepare('SELECT brand_names FROM site_profile WHERE site_url = ?').pluck().get(S) : null, names = token.length >= 3 && !(profile && JSON.parse(profile).length), brand = names ? branded(everything, token) : new Set();
  if (names && d.brandedSplit) {
    const B = q28.filter(r => brand.has(r.query)), N = q28.filter(r => !brand.has(r.query)), s = d.brandedSplit;
    eq('brand: with the name', `${s.branded.clicks} ${s.branded.impressions}`, `${add(B, r => r.clicks)} ${add(B, r => r.impressions)}`); eq('brand: without it', `${s.nonBranded.clicks} ${s.nonBranded.impressions}`, `${add(N, r => r.clicks)} ${add(N, r => r.impressions)}`);
    eq('brand: before', `${s.priorBrandedClicks} ${s.priorNonBrandedClicks}`, prior ? `${add(q0.filter(r => brand.has(r.query)), r => r.clicks)} ${add(q0.filter(r => !brand.has(r.query)), r => r.clicks)}` : 'null null');
    if (cover(28)) eq('brand: the two never exceed the clicks', s.branded.clicks + s.nonBranded.clicks <= w.current, true);
  }
  const band = x => (x <= 3 ? 'b1' : x <= 10 ? 'b2' : x <= 20 ? 'b3' : 'b4'), dist = new Map(); for (const r of q90) { const g = dist.get(r.date) ?? { b1: 0, b2: 0, b3: 0, b4: 0 }; g[band(r.position)] += r.impressions; dist.set(r.date, g); }
  eq('places: days', d.rankingDistribution.length, dist.size); for (const x of d.rankingDistribution) { const g = dist.get(x.date); eq(`places: ${x.date}`, `${x.b1} ${x.b2} ${x.b3} ${x.b4}`, g && `${g.b1} ${g.b2} ${g.b3} ${g.b4}`); }
  const mix = plain(ui.rankingMix(d)), top10 = (a, b) => { let t = 0, n = 0; for (const [k, g] of dist) if (k >= a && k <= b) { t += g.b1 + g.b2; n += g.b1 + g.b2 + g.b3 + g.b4; } const s = n ? t / n * 100 : 0; return !t ? '0' : s < 1 ? '<1' : t < n && s >= 99.5 ? '>99' : String(Math.round(s)); };
  const mixNow = mix.match(/Last 28 days ?([<>\d]+)%/)?.[1], mixWas = mix.match(/Prior 28 days ?([<>\d]+)%/)?.[1];
  if (mixNow) eq('ranking mix: last 28 days', mixNow, top10(start, end)); if (mixWas) eq('ranking mix: prior 28 days', mixWas, top10(pStart, pEnd));

  // Pairs of search and page.
  const pair = l => { const m = new Map(); for (const r of l) { if (!r.query || !r.key) continue; const t = m.get(r.query) ?? new Map(), g = t.get(r.key) ?? { clicks: 0, impressions: 0, pw: 0 }; g.clicks += r.clicks; g.impressions += r.impressions; g.pw += r.position * r.impressions; t.set(r.key, g); m.set(r.query, t); } return m; };
  const p28 = pair(both(between(Q, start, end))), p90 = pair(between(Q, day(end, -89), end)), shown90 = group(q90, r => r.query), kind = x => (x <= 10 ? 'covered' : x <= 20 ? 'thin' : 'gap'); let hidden = 0, gapsN = 0;
  for (const t of d.topicClusters?.clusters ?? []) {
    let won = 0, seen = 0;
    for (const m of t.members) { const l = [...p28.get(m.topic)], total = l.reduce((s, [, g]) => s + g.impressions, 0), lead = Math.max(...l.map(([, g]) => g.impressions)), g = p28.get(m.topic).get(m.page), own = totalsKept.length && sq.get(m.topic), at = place(own || g), all = own ? own.impressions : total; eq(`cluster search: ${m.topic}`, `${m.impressions} ${m.position} ${m.status} ${g.impressions}`, `${all} ${r1(at)} ${kind(at)} ${lead}`); seen += all; if (at <= 10) won += all; }
    const lo = Math.round(won / t.totalImpressions * 100), hi = Math.round((won + t.totalImpressions - seen) / t.totalImpressions * 100); // at most twelve searches are listed
    eq(`cluster covered: ${t.pillar.label}`, t.coverage >= lo && t.coverage <= hi, true);
    for (const g of t.gaps) { gapsN++; const best = [...p28.get(g.topic)].filter(([, x]) => x.impressions >= Math.max(5, g.impressions * 0.1) && place(x) <= 10); if (best.length) hidden++; eq(`cluster gap has no page in the top ten: ${g.topic}`, best.length ? `${best[0][0]} at ${r1(place(best[0][1]))}, shown ${best[0][1].impressions}` : 'none', 'none'); }
  }
  const fights = [...p90].map(([q, m]) => ({ q, l: [...m].map(([k, g]) => ({ k, i: g.impressions, c: g.clicks, p: place(g) })).filter(x => x.p < 20 && x.i >= 30) })).filter(x => x.l.length > 1).map(x => { const i = x.l.reduce((s, y) => s + y.i, 0); return { ...x, i: totalsKept.length ? shown90.get(x.q)?.impressions ?? i : i, c: x.l.reduce((s, y) => s + y.c, 0), one: Math.max(...x.l.map(y => y.i)) / i >= 0.7, cross: new Set(x.l.map(y => folder(y.k))).size > 1 }; }).sort((a, b) => b.cross - a.cross || a.one - b.one || b.i - a.i);
  eq('competing pages: the order', d.cannibalisationTable.map(x => x.totalImpressions).join(), fights.slice(0, 40).map(x => x.i).join());
  for (const x of d.cannibalisationTable) { const f = fights.find(f => f.q === x.query); eq(`competing pages: ${x.query}`, `${x.urlCount} ${x.totalImpressions} ${x.totalClicks} ${x.verdict} ${x.crossType}`, f ? `${f.l.length} ${f.i} ${f.c} ${f.one ? 'dominant' : 'split'} ${f.cross}` : 'not competing'); }
  if (has('search_analytics_segments')) for (const [what, col, list] of [['device', 'device', d.deviceBreakdown], ['country', 'country', d.countryBreakdown]]) {
    if (!list?.length) continue;
    const lastSeg = db.prepare('SELECT MAX(date) FROM search_analytics_segments').pluck().get(), e = lastSeg < end && lastSeg >= start ? lastSeg : end, seg = db.prepare(`SELECT date, ${col} v, clicks, impressions, position FROM search_analytics_segments WHERE ${col} <> '' AND date > ? AND date <= ? AND instr(page, '#') = 0`).all(day(e, -56), e);
    const g1 = group(between(seg, day(e, -27), e), r => r.v), g0 = group(between(seg, day(e, -55), day(e, -28)), r => r.v), named = between(Q, day(e, -27), e);
    for (const x of list) { const g = g1.get(x[col]); eq(`${what}: ${x[col]}`, `${x.clicks} ${x.impressions}`, `${g?.clicks} ${g?.impressions}`); if (x.prevClicks != null) eq(`${what} before: ${x[col]}`, x.prevClicks, g0.get(x[col])?.clicks ?? 0); }
    eq(`${what}: adds up to no more clicks than the whole`, add(list, x => x.clicks) <= Math.max(add(named, r => r.clicks), w.current), true); eq(`${what}: shown no more than the whole`, add(list, x => x.impressions) <= Math.max(add(named, r => r.impressions), w.search.current.impressions), true);
  }

  // ── 1 and 2. Click rates, then what they are used for ──
  const rated = z => { // the curve for the 90 days to a day
    const f = day(z, -89), web = group(between(PT, f, z), r => r.key), ai = has('gsc_surface_totals') ? db.prepare("SELECT date, page_key key, impressions FROM gsc_surface_totals WHERE surface = 'ai_web'").all() : [];
    const covers = ai.length && first(ai) <= day(f, 3) && ai.some(r => r.date >= day(z, -3)); let share = null;
    if (covers) { const m = new Map(); for (const r of between(ai, f, z)) m.set(r.key, (m.get(r.key) ?? 0) + r.impressions); share = new Map([...web].filter(([, g]) => g.impressions > 0).map(([k, g]) => [k, Math.min(1, (m.get(k) ?? 0) / g.impressions)])); }
    return { ...ownRates(between(Q, f, z).filter(r => r.query && !brand.has(r.query)), share), share };
  };
  if (!names) { console.log(`${S}: brand names set by hand, click rates not checked`); db.close(); continue; }
  const rate = rated(end), cr = d.clickRates; eq('click rate: own or published', cr.source, rate.source); eq('click rate: 90 days', `${cr.from} ${cr.to}`, `${day(end, -89)} ${end}`);
  cr.points.forEach((x, i) => { eq(`click rate: place ${i + 1}`, x.rate, rate.source === 'own' ? rate.pts[i] : OLDER[i], { abs: 1e-9 }); eq(`click rate counts: place ${i + 1}`, `${x.searches} ${x.impressions} ${x.clicks} ${x.measured}`, `${rate.m[i].searches} ${rate.m[i].impressions} ${rate.m[i].clicks} ${rate.source === 'own' && rate.m[i].ok}`); if (i) eq(`click rate never rises: place ${i + 1}`, x.rate <= cr.points[i - 1].rate + 1e-12, true); });
  eq('click rate: groups by AI share', cr.byAi.length, rate.groups.length); cr.byAi.forEach((g, n) => g.points.forEach((x, i) => eq(`click rate, AI group ${n}: place ${i + 1}`, x.rate, rate.groups[n]?.[i], { abs: 1e-9 })));
  if (rate.source === 'own') {
    rate.m.forEach((x, i) => { if (x.ok) eq(`click rate: no search over a twentieth of place ${i + 1}`, x.biggest / x.i > 0.0501 ? `${r1(x.biggest / x.i * 100)}%` : 'at most 5%', 'at most 5%'); });
    if (/Your first place gets/.test(usualRateText(cr))) eq('click rate: "your first place gets" was measured', cr.points[0].measured, true);
  }
  const quick = [...sq].map(([q, g]) => ({ q, i: g.impressions, c: g.clicks, p: place(g) })).filter(x => x.i >= 50 && x.p <= 20).sort((a, b) => b.i - a.i), wins = d.quickWins;
  eq('to gain: how many searches', wins.length, Math.min(300, quick.length));
  for (const x of wins) {
    const g = quick.find(z => z.q === x.query); if (!g) { eq(`to gain: ${x.query} belongs`, false, true); continue; }
    let si = 0, sw = 0; if (rate.share) for (const [k, v] of p28.get(x.query) ?? []) if (rate.share.has(k)) { si += v.impressions; sw += rate.share.get(k) * v.impressions; } const n = rate.groupFor(si ? sw / si : null, x.aiSeen ?? null), usual = rate.at(g.p, n), ctr = g.c / g.i;
    const type = g.p > 10 ? 'striking' : g.i * usual < 5 ? 'ok' : ctr < usual * 0.1 ? 'serp' : ctr < usual * 0.6 ? 'snippet' : 'ok', gain = type === 'striking' ? g.i * rate.at(8, n) - g.c : type === 'snippet' ? g.i * usual - g.c : 0;
    eq(`usual rate: ${x.query}`, x.expectedCtr, Math.round(usual * 1000) / 10, { abs: 0.051 }); eq(`kind: ${x.query}`, x.type, type); eq(`to gain: ${x.query}`, x.potential, Math.round(Math.max(0, gain)), { abs: 0.51 });
    if (x.prevPosition != null) eq(`position before: ${x.query}`, x.prevPosition, r1(place(sq0.get(x.query))));
  }
  eq('to gain: most first', wins.every((x, i) => !i || x.potential <= wins[i - 1].potential), true);
  if (d.dateRange.days === 28) eq('to gain: never more than the times shown', wins.every(x => x.potential + x.clicks <= x.impressions), true);

  // ── 6. The audit's order: (clicks at stake x yield x certainty) / hours ──
  const f = d.findings;
  if (f) {
    const run = db.prepare('SELECT * FROM audit_runs WHERE run_id = ?').get(f.runId), rows = db.prepare('SELECT *, rowid n FROM findings WHERE run_id = ?').all(f.runId), found = JSON.parse(run.capped ?? '{}'), z = run.gsc_window_end, count = new Map(); for (const r of rows) count.set(r.check_id, (count.get(r.check_id) ?? 0) + 1);
    const at = z ? between(T28, day(z, -27), z) : [], pages = group(at, r => r.key), site = add(at, r => r.clicks), then = z === end ? rate : z ? rated(z) : rate; let changed = 0;
    // An audit from before the site had click rates of its own used the published ones, and its evidence doesn't say "your own results".
    const ownThen = rows.some(r => /"usualFrom"/.test(r.evidence)) || !rows.some(r => r.check_id === 'ctr-below-expected'), rateThen = (p, n) => (ownThen ? then.at(p, n) : older(p));
    if (notes && !ownThen && then.source === 'own') console.log(`  note ${S}: the audit shown was priced on published click rates, the lists beside it on the site's own`);
    const order = [...rows].sort((a, b) => b.priority - a.priority);
    for (const r of order.slice(0, 20)) {
      const ev = JSON.parse(r.evidence), ef = JSON.parse(r.effort), tr = JSON.parse(r.traffic_at_risk), n = found[r.check_id] == null ? count.get(r.check_id) : null, scale = ef.fixType === 'global' ? 1 : ef.fixType === 'automated' ? 1.2 : n ? Math.log10(n + 9) : ef.scale, pg = pages.get(r.url_key), what = `priority: ${r.check_id} ${r.url_key ?? ev.query ?? 'site'}`;
      const own = pg ? { clicks: pg.clicks, impressions: pg.impressions, position: place(pg) } : null; let t = ev.query ? { clicks: ev.clicks ?? 0, impressions: ev.impressions ?? 0 } : own ?? { clicks: ev.clicks ?? 0, impressions: ev.impressions ?? 0, position: 0 };
      if (!ev.query && own && (tr.clicks !== own.clicks || tr.impressions !== own.impressions)) { changed++; t = tr; } // the page's figures were synced again since the audit
      const stake = STAKE[r.check_id], n2 = then.groupFor(then.share?.get(r.url_key) ?? null, null); let T;
      if (stake === 'lost') T = ev.clicks; else if (t.impressions || t.clicks) T = stake ? Math.max(0, t.impressions * rateThen(stake === 'rank' ? 8 : t.position || 10, n2) - t.clicks) : t.clicks; else T = r.url_key ? 0 : site * SITEWIDE[r.severity];
      if (stake === 'lost' && r.check_id === 'stale-content') T = ev.clicks * 28 / 90; // its evidence is 90 days; a stake is said to be a month
      T = Math.max(T * (ef.stakeShare ?? 1), LEAST[r.severity]); const Y = /^discover-/.test(r.check_id) ? ef.yield : Math.min(1, (YIELD[r.category] ?? 0.25) * HARD[r.severity]);
      eq(what, r.priority, T * Y * r.certainty / Math.max(ef.base * scale, 0.0001), { slack: /^discover-/.test(r.check_id) ? 0.13 : 0.02, abs: 0.05 }); // their yield is stored to two places: 0.045 reads 0.05
    }
    if (notes && changed) console.log(`  note ${S}: ${changed} of the top 20 use page figures that have been synced again since the audit`);
    eq('order: the list shown is by priority', f.top.slice(0, 50).map(x => x.priority).join(), order.slice(0, 50).map(x => x.priority).join()); const best = Math.max(1, order[0]?.priority ?? 1); eq('order: impact out of 100', f.top.slice(0, 50).map(x => x.impact).join(), order.slice(0, 50).map(x => Math.round(x.priority / best * 100)).join());
    const kinds = l => [...new Set(l.map(x => x.check_id))], firstFive = kinds(order).slice(0, 5); eq('do this first: five different jobs, most to gain first', kinds(f.top).slice(0, 5).join(), firstFive.join());
    for (const b of f.byCheck) eq(`issue worth: ${b.check_id}`, b.best, order.filter(x => x.check_id === b.check_id).slice(0, 10).reduce((s, x) => s + x.priority, 0), { slack: 1e-6 });
  }

  // ── 7. The PDF and the facts say what the dashboard says ──
  const html = buildPrintReport({ data: d, portfolio: null, domain: 'example.com', version: '0' }), text = plain(html), facts = auditBrief(d), fmt = n => Math.round(n).toLocaleString('en-GB');
  const table = title => { const at = html.indexOf(`<h3>${title}</h3>`); if (at < 0) return []; const t = html.slice(at, html.indexOf('</table>', at)); return [...t.split('<tbody>')[1].matchAll(/<tr>(.*?)<\/tr>/gs)].map(m => [...m[1].matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map(c => plain(c[1]))); };
  const clickTile = text.match(/([\d,]+)Search Console clicks, last 28 days(?: \(([+-][\d,]+%) vs the prior 28\))?/) ?? text.match(/([\d,]+) ?Search Console clicks, last 28 days(?: \(([+-][\d,]+%) vs the prior 28\))?/);
  eq('PDF: clicks', number(clickTile?.[1]), w.current); if (k0 >= 10) eq('PDF: change in clicks', number(clickTile?.[2]?.replace('%', '')), whole((k1 - k0) / k0 * 100)); else eq('small numbers: the PDF gives no percentage', clickTile?.[2], undefined);
  eq('PDF: first line is the dashboard\'s', said.startsWith(plain(html.match(/<p class="verdict">(.*?)<\/p>/s)?.[1] ?? '?').slice(0, 60)), true);
  if (d.healthScore) { eq('PDF: health', number(text.match(/([\d,]+)\/100/)?.[1]), d.healthScore.score); eq('facts: health', number(facts.match(/Site health (\d+)/)?.[1]), d.healthScore.score); }
  table('Biggest page movers').forEach((x, i) => { const m = [...mv.gaining, ...mv.losing][i]; eq(`PDF mover: ${i + 1}`, `${number(x[2])} ${number(x[3])} ${number(x[4])}`, `${m.prevClicks} ${m.clicks} ${m.change}`); });
  if (d.brandedSplit) { const t = table('Branded and non-branded search'), s = d.brandedSplit; eq('PDF: brand', `${number(t[0][1])} ${number(t[1][1])} ${number(t[0][2])} ${number(t[1][2])}`, `${s.branded.clicks} ${s.nonBranded.clicks} ${s.branded.impressions} ${s.nonBranded.impressions}`); eq('facts: brand', facts.includes(`${fmt(s.nonBranded.clicks)} clicks without the brand name`) && facts.includes(`${fmt(s.branded.clicks)} with it`), true); }
  if (prior) { const s = d.summary; eq('facts: clicks and times shown', facts.includes(`clicks ${fmt(s.current.clicks)} (${fmt(s.prior.clicks)}), times shown ${fmt(s.current.impressions)} (${fmt(s.prior.impressions)}), average position ${s.current.position.toFixed(1)} (${s.prior.position.toFixed(1)})`), true); } else eq('facts: the clicks are given even with nothing to compare', facts.includes(`clicks ${fmt(d.summary.current.clicks)}`), true);
  table('Pages to refresh').forEach((x, i) => { const m = d.contentDecay[i]; eq(`PDF refresh: ${i + 1}`, `${number(x[1])} ${number(x[2])}`, `${m.prevClicks} ${m.clicks}`); });
  const gain = wins.filter(x => x.potential > 0 && x.type !== 'ok'); table('Searches worth more clicks').forEach((x, i) => eq(`PDF to gain: ${i + 1}`, `${x[1]} ${number(x[2])} ${number(x[3])}`, `${gain[i].position.toFixed(1)} ${gain[i].impressions} ${gain[i].potential}`));
  eq('PDF off page one: the most shown first', table('Searches just off the first page').map(x => number(x[2])).join(), near.slice(0, 8).map(x => x.i).join());
  if (f) { const jobs = table('Do this first'); eq('PDF: do this first', jobs.map(x => x[2]).join().toLowerCase(), [...new Map(f.top.slice().reverse().map(x => [x.check_id, x])).values()].sort((a, b) => f.top.indexOf(a) - f.top.indexOf(b)).slice(0, 5).map(x => ({ crit: 'critical', med: 'medium' })[x.severity] ?? x.severity).join());
    if (f.byCheck.some(b => b.capped)) for (const x of jobs) for (const b of f.byCheck.filter(b => b.capped?.found)) if (f.top.find(t => t.check_id === b.check_id) && number(x[3]) === b.urls) eq(`PDF: pages of ${b.check_id}`, number(x[3]), b.capped.found); }
  console.log(`${S}: ${w.current} clicks, checked`); db.close();
}
process.exit(R.end() ? 1 : 0);
