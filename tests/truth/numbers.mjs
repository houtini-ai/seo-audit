/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// NUMBER CHECK. Google's answer, asked directly, against what the database holds and what the dashboard is given.
//   node tests/truth/numbers.mjs [--only houtini.com,...] [--data dir]
import { arg, ask, DATA, day, open, properties, Report, total } from './lib.mjs';
import { getDashboardData } from '../../dist/core/dashboardData.js'; // the value under test

const R = new Report('Numbers against Google'), r1 = x => Math.round(x * 10) / 10;
// Google re-counts the last few days and answers by page a little differently each time it is asked.
const CLICKS = { slack: 0.01, abs: 2 }, SHOWN = { slack: 0.02, abs: 5 }, PLACE = { abs: 0.15 };
// Google lists a result's jump links (page#section) as pages of their own, each counted as shown when the one
// result was. The product leaves them out; so does this, and Google's own headline below is the proof it should.
const whole = rows => rows.filter(x => !x.keys.some(k => k.includes('#')));
for (const p of properties()) {
  const d = getDashboardData(DATA, p.site), w = d.clickWindows;
  if (!w?.window) { console.log(`${p.site}: no Search Console window held, not checked`); continue; }
  const { start, end } = w.window, prior = w.priorWindow, db = open(p.file), sameKey = new Map();
  try {
    if (Date.parse(end) < Date.now() - 8 * 864e5) console.log(`${p.site}: data ends ${end}; compared for its own dates`);
    const [allPages, allBefore, byProperty] = await Promise.all([ask(p.site, start, end, ['page']), ask(p.site, prior.start, prior.end, ['page']), ask(p.site, start, end)]);
    const pages = whole(allPages), before = whole(allBefore);
    const now = total(pages), was = total(before);
    R.near(p.site, 'site clicks: last 28 days', w.current, now.clicks, CLICKS);
    if (w.prior == null) R.near(p.site, 'site clicks: no comparison only where there is next to nothing before', was.clicks < 10, true); else R.near(p.site, 'site clicks: the 28 before', w.prior, was.clicks, CLICKS);
    R.near(p.site, 'site shown: last 28 days', w.search.current.impressions, now.impressions, SHOWN);
    if (now.impressions > 200) R.near(p.site, 'site position: last 28 days', r1(w.search.current.position), r1(now.position), PLACE);
    R.near(p.site, 'headline: clicks as Search Console itself shows them', w.current, byProperty[0]?.clicks ?? 0, { slack: 0.02, abs: 3 });
    R.near(p.site, 'headline: shown as Search Console itself shows it', w.search.current.impressions, byProperty[0]?.impressions ?? 0, { slack: 0.05, abs: 10 });
    // Stored rows, added up here.
    const held = db.prepare("SELECT SUM(clicks) c, SUM(impressions) i FROM gsc_page_totals WHERE search_type = 'web' AND instr(page, '#') = 0 AND date BETWEEN ? AND ?").get(start, end);
    R.near(p.site, 'stored: clicks add up to the headline', w.current, held.c ?? 0); R.near(p.site, 'stored: shown adds up', w.search.current.impressions, held.i ?? 0);
    // Pages: ours are grouped (http, www, tracking and #parts folded), so group Google's the same plain way.
    const fold = u => { const x = new URL(u); return `${x.hostname.replace(/^www\./, '')}${x.pathname.replace(/\/$/, '')}${[...x.searchParams].filter(([k]) => !/^(utm_|gclid|fbclid|srsltid)/.test(k)).sort().map(([k, v]) => `&${k}=${v}`).join('')}`.toLowerCase(); };
    for (const x of pages) { const k = fold(x.keys[0]), g = sameKey.get(k) ?? { clicks: 0, impressions: 0, pw: 0 }; g.clicks += x.clicks; g.impressions += x.impressions; g.pw += x.position * x.impressions; sameKey.set(k, g); }
    for (const x of (d.pagePerformance ?? []).slice(0, 25)) {
      const g = sameKey.get(fold(x.urlKey)); if (!g) { R.near(p.site, `page: ${x.urlKey} is known to Google`, false, true); continue; }
      R.near(p.site, `page clicks: ${x.urlKey}`, x.clicks, g.clicks, { slack: 0.02, abs: 2 }); R.near(p.site, `page shown: ${x.urlKey}`, x.impressions, g.impressions, { slack: 0.03, abs: 5 });
      if (g.impressions > 100) R.near(p.site, `page position: ${x.urlKey}`, x.position, r1(g.pw / g.impressions), { abs: 0.2 });
    }
    // The page Google sends most clicks to has to be our first too.
    const best = [...sameKey].sort((a, b) => b[1].clicks - a[1].clicks)[0]; if (best && best[1].clicks > 10) R.near(p.site, 'page order: the busiest page', fold(d.pagePerformance?.[0]?.urlKey ?? 'https://none/'), best[0]);
    // Searches.
    const q = new Map((await ask(p.site, start, end, ['query'])).map(x => [x.keys[0], x]));
    for (const x of (d.topKeywords ?? []).slice(0, 25)) { const g = q.get(x.query); if (g) { R.near(p.site, `search clicks: ${x.query}`, x.clicks, g.clicks, { slack: 0.05, abs: 2 }); if (g.impressions > 100) { R.near(p.site, `search position: ${x.query}`, x.position, r1(g.position), PLACE); if (x.impressions != null) R.near(p.site, `search shown: ${x.query}`, x.impressions, g.impressions, SHOWN); } } else if (x.clicks > 1) R.near(p.site, `search: "${x.query}" is known to Google`, false, true); }
    // Whole months.
    const months = (d.monthly?.months ?? []).filter(m => !m.partial).slice(-4);
    for (const m of months) { const a = `${m.month}-01`, z = day(day(a, 31).slice(0, 8) + '01', -1); const g = total(whole(await ask(p.site, a, z, ['page']))); R.near(p.site, `month clicks: ${m.month}`, m.clicks, g.clicks, CLICKS); R.near(p.site, `month shown: ${m.month}`, m.impressions, g.impressions, SHOWN); }
    // Percentages, from the two numbers beside them.
    const ctr = w.search.current.impressions ? d.summary?.current.clicks / d.summary?.current.impressions : null; if (ctr != null) R.near(p.site, 'click rate: clicks over shown', Number(d.summary.current.ctr.toFixed(6)), Number(ctr.toFixed(6)));
    for (const x of d.pagePerformance ?? []) if (x.prevClicks > 0 && x.clicksChangePct != null) R.near(p.site, `change: ${x.urlKey}`, x.clicksChangePct, Math.round(((x.clicks - x.prevClicks) / x.prevClicks) * 100), { abs: 1 });
    console.log(`${p.site}: ${w.current} clicks, checked`);
  } catch (e) { console.log(`${p.site}: NOT CHECKED, ${e.message}`); R.bad.push({ site: p.site, what: 'not checked', got: e.message, want: 'an answer' }); }
  db.close();
}
process.exit(R.end() ? 1 : 0);
