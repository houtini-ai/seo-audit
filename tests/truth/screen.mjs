/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */


// SCREEN CHECK. Reads the numbers a person sees on the dashboard and holds them against the data the page was given.
//   node tests/truth/screen.mjs [--url http://127.0.0.1:8788] [--only houtini.com]
import { chromium } from 'playwright';
import { arg, properties, Report } from './lib.mjs';

const R = new Report('What the screen shows'), URL_ = arg('url') ?? 'http://127.0.0.1:8788';
/** "67.5k", "1,204", "5%", "−12" as the number it stands for, and how far rounding can have moved it. */
function read(t) {
  const m = /([-−–]?)\s*([\d,]*\.?\d+)\s*([km](?![a-z])|%)?/i.exec(t ?? ''); if (!m) return null;
  const by = { k: 1e3, m: 1e6 }[m[3]?.toLowerCase()] ?? 1, dec = (m[2].split('.')[1] ?? '').length;
  return { value: (m[1] ? -1 : 1) * Number(m[2].replace(/,/g, '')) * by, half: (by / 10 ** dec) / 2 };
}
const same = (site, what, text, want) => { const r = read(text); if (want == null) return R.near(site, what, /\d/.test(text ?? '') ? text : 'nothing', 'nothing'); R.near(site, what, r?.value ?? text, want, { abs: (r?.half ?? 0) * 1.001 }); };
const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
for (const p of properties()) {
  let d = null; const got = async r => { if (!/\/api\//.test(r.url())) return; try { const j = await r.json(), all = [j, j?.structuredContent, j?.result, j?.result?.structuredContent, j?.data]; d = all.find(x => x?.clickWindows || x?.crawlHealth) ?? d; } catch { /* not JSON */ } }; page.on('response', got);
  await page.goto(`${URL_}/dashboard?siteUrl=${encodeURIComponent(p.site)}`); try { await page.waitForFunction(() => document.querySelector('.do-first, .sum-tiles, .kpis'), undefined, { timeout: 120_000 }); } catch { console.log(`${p.site}: did not load`); page.off('response', got); continue; }
  for (let i = 0; !d && i < 240; i++) await page.waitForTimeout(500); await page.waitForTimeout(1500); page.off('response', got); if (!d) { console.log(`${p.site}: no data seen, not checked`); continue; }
  const s = await page.evaluate(async () => {
    const out = { tabs: {}, text: {} }; for (const b of document.querySelectorAll('.tab-btn')) { if (b.hidden) continue; b.click(); await new Promise(x => setTimeout(x, 900)); if (b.dataset.panel === 'market') for (let i = 0; i < 40 && !document.querySelector('.pf-kpi-tile'); i++) await new Promise(x => setTimeout(x, 250)); const P = document.querySelector('.tab-panel.active'); for (const e of P.querySelectorAll('details')) e.open = true; await new Promise(x => setTimeout(x, 250));
      out.text[b.dataset.panel] = P.innerText; out.tabs[b.dataset.panel] = Object.fromEntries([...P.querySelectorAll('table')].map(t => [t.id || t.closest('[id]')?.id, [...t.querySelectorAll('tbody tr')].slice(0, 30).map(r => ({ title: r.querySelector('[title]')?.getAttribute('title') ?? null, cells: [...r.cells].map(c => c.innerText.trim().replace(/\s+/g, ' ')), up: !!r.querySelector('.up, .delta-up, .good'), down: !!r.querySelector('.down, .delta-down, .bad') }))])); }
    out.sum = [...document.querySelectorAll('[data-panel="summary"] .sum-tiles > *, [data-panel="summary"] .kpis > *')].map(e => e.textContent.replace(/\s+/g, ' ').trim()); out.kpi = [...document.querySelectorAll('.pf-kpi-tile')].map(e => ['.pf-kpi-label', '.pf-kpi-value'].map(q => e.querySelector(q)?.textContent.trim())); return out;
  });
  const tile = n => s.sum.find(t => t.startsWith(n))?.slice(n.length), T = (tab, id) => s.tabs[tab]?.[id] ?? [], w = d.clickWindows;
  if (w) { same(p.site, 'summary: clicks', tile('Clicks in 28 days'), w.current); if (w.prior >= 10) { const c = Math.round(((w.current - w.prior) / w.prior) * 100), shown = /(\d+)%/.exec((tile('Clicks in 28 days') ?? '').replace(/^\s*[\d.,]+k?/, '')); if (shown && Math.abs(c) >= 5) R.near(p.site, 'summary: clicks change', Number(shown[1]), Math.abs(c), { abs: 1 }); } }
  if (d.healthScore) same(p.site, 'summary: health', tile('Site health'), d.healthScore.score);
  T('search', 'spPages').forEach((r, i) => { const x = d.pagePerformance?.[i]; if (x) { same(p.site, `top pages: clicks, row ${i + 1}`, r.cells[1], x.clicks); same(p.site, `top pages: position, row ${i + 1}`, r.cells[3], x.position); } });
  T('search', 'spKeywords').forEach((r, i) => { const x = d.topKeywords?.[i]; if (x) { R.near(p.site, `top keywords: name, row ${i + 1}`, r.title ?? r.cells[0], r.title ?? r.cells[0].includes('…') ? r.title ?? r.cells[0] : x.query); same(p.site, `top keywords: clicks, row ${i + 1}`, r.cells[1], x.clicks); same(p.site, `top keywords: position, row ${i + 1}`, r.cells[3], x.position); } });
  T('opportunities', 'contentDecayTable').forEach((r, i) => { const x = d.contentDecay?.[i]; if (x) { same(p.site, `decay: was, row ${i + 1}`, r.cells[1], x.prevClicks); same(p.site, `decay: now, row ${i + 1}`, r.cells[2], x.clicks); same(p.site, `decay: drop, row ${i + 1}`, r.cells[3].replace(/[−–-]/, ''), Math.round(((x.prevClicks - x.clicks) / x.prevClicks) * 100)); } });
  T('architecture', 'topLinkedTable').forEach((r, i) => { const x = d.topLinkedPages?.[i]; if (x) { same(p.site, `top linked: links, row ${i + 1}`, r.cells[1], x.inlinks); if (x.status != null) same(p.site, `top linked: status, row ${i + 1}`, r.cells[2], x.status); } });
  T('health', 'urlFlow').forEach((r, i) => { const x = d.crawlHealth?.urlFlow?.[i]; if (x) same(p.site, `crawl types: count, row ${i + 1}`, r.cells[1], x.count); });
  // The same thing on two tabs has to be the same number.
  const kpi = n => s.kpi.find(k => k[0] === n), mk = kpi('Clicks, 28 days'); if (mk && w) same(p.site, 'two tabs agree: 28-day clicks on Market and Summary', mk[1], w.current); const mi = kpi('Impressions, 28 days'); if (mi && w?.search) same(p.site, 'two tabs agree: 28-day impressions', mi[1], w.search.current.impressions);
  for (const [tab, text] of Object.entries(s.text)) { const odd = text.match(/\b(?:NaN|undefined|Infinity|null|\[object Object\])\b/g); R.near(p.site, `no broken text: ${tab}`, odd?.[0] ?? 'none', 'none'); }
  console.log(`${p.site}: ${Object.keys(s.tabs).length} tabs read`);
}
await browser.close(); process.exit(R.end() ? 1 : 0);
