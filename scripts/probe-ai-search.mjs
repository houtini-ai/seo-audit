// Google's AI, Lens and Discover data: the sync, what is stored, the dashboard figures and the CTR check.
// A fake Search Console, no network. Also the link lists and prompts the dashboard builds on.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GscSync } from '../dist/core/GscSync.js';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { dbPathFor } from '../dist/core/paths.js';
import { buildAiSearch, aiByPage, AI_DATA_START } from '../dist/core/gscSurfaces.js';
import { buildBacklinkProfile, getDashboardData } from '../dist/core/dashboardData.js';
import { CHECKS } from '../dist/audit/checks.js';
import { diagnosePrompt, aiPagePrompt } from '../dist/core/prompts.js';
import { DataForSeoClient } from '../dist/core/DataForSeoClient.js';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m}`); } };
const dir = mkdtempSync(path.join(os.tmpdir(), 'ai-search-'));
const site = 'sc-domain:example.com';
const END = '2026-12-20';
const day = n => new Date(Date.parse(END) - n * 864e5).toISOString().slice(0, 10);
const days = [...Array(70).keys()].map(day);
const P = 'https://example.com/guide', Q = 'https://example.com/plain';
// Web: /guide 1000 impressions and 10 clicks a day, /plain the same. AI: 600 impressions, 1 click a day, /guide only.
const reply = o => {
  const inRange = days.filter(d => d >= o.startDate && d <= o.endDate);
  const row = (d, page, clicks, impressions) => ({ keys: o.dimensions.map(x => ({ date: d, page, query: 'q', device: '', country: '' })[x]), clicks, impressions, ctr: clicks / impressions, position: o.scope ? undefined : 4 });
  if (o.scope === 'generativeAi' && o.searchType === 'web') return inRange.map(d => row(d, P, fakeAi.clicks, 600));
  if (o.searchType === 'discover' && !o.scope) return inRange.map(d => row(d, P, 2, 50));
  if (o.scope || o.searchType === 'webMultimodal' || o.searchType === 'discover') return [];
  // Google repeats /guide's impressions on a row for the section link shown under its result.
  return inRange.flatMap(d => [row(d, P, 10, 1000), row(d, `${P}#part`, 0, 800), row(d, Q, 10, 1000)]);
};
const fakeAi = { clicks: 1 };
const client = (over = {}) => ({ calls: [], async fetchSearchAnalytics(_s, o, _sig, on) { this.calls.push(o); if (over.failOn?.(o)) throw new Error('refused'); const rows = o.dimensions?.join() === 'date' ? [] : reply(o); if (rows.length) on({ rows }); return rows.length; } });
const run = (c, o = {}) => new GscSync(c, dir).run(site, { startDate: day(69), endDate: END, ...o }, () => {}, new AbortController().signal);
const open = () => new AuditDatabase(dbPathFor(dir, site));

{
  const c = client();
  const r = await run(c);
  const ai = c.calls.find(o => o.scope && o.searchType === 'web');
  ok(ai && ai.dimensions.join() === 'date,page' && ai.startDate === AI_DATA_START, `the AI request asks by date and page from the first day Google holds (${ai?.startDate})`);
  ok(c.calls.filter(o => o.scope).every(o => !o.dimensions.includes('query')), 'no AI request groups by query, which Google refuses');
  ok(r.surfaces.rows.ai_web === 70 && r.surfaces.rows.discover === 70 && !Object.keys(r.surfaces.errors).length, 'AI and Discover rows are stored, one per day and page');
}
{
  const db = open();
  const a = buildAiSearch(db.db, END, 28);
  ok(a.surfaces.ai_web.clicks === 28 && a.surfaces.ai_web.impressions === 16800, `28-day AI totals (${a.surfaces.ai_web.clicks} clicks, ${a.surfaces.ai_web.impressions} impressions)`);
  const raw = db.db.prepare("SELECT COUNT(*) n FROM gsc_page_totals WHERE page LIKE '%#%'").get().n;
  const seen = t => db.db.prepare(`SELECT SUM(impressions) i FROM ${t} WHERE date BETWEEN ? AND ?`).get(day(27), END).i;
  ok(raw === 70 && seen('gsc_page_rows') === 56000 && seen('gsc_rows') === 56000, 'jump-link rows stay stored, and neither the page nor the query figures count them');
  ok(getDashboardData(dir, site).summary.current.impressions === 56000, 'the dashboard total leaves them out');
  ok(a.web.clicks === 560 && a.web.impressions === 56000, 'web totals hold the AI part, not web plus AI');
  ok(a.surfaces.ai_web.prevImpressions === 16800 && a.surfaces.visual.prevClicks === null, 'a comparison needs that surface to reach back far enough');
  ok(a.daily.at(-1).ai === 1 && a.daily.at(-1).other === 19, 'the daily chart splits a day into AI and the rest');
  ok(a.pages.length === 1 && a.pages[0].webImpressions === 28000 && a.pages[0].aiImpressions === 16800, 'each page carries its AI figures beside its web totals');
  ok(aiByPage(db.db, '2026-09-01', 28) === null, 'a window before the stored AI days is unknown, not zero');
  const found = CHECKS.find(k => k.id === 'ctr-below-expected').run({ db: db.db, siteUrl: site, gscMaxDate: END });
  const g = found.find(f => /guide/.test(f.urlKey))?.evidence, p = found.find(f => /plain/.test(f.urlKey))?.evidence;
  ok(g?.shareShownInGoogleAi === '60%' && g.ctrInGoogleAi === '0.2%' && g.ctrOutsideGoogleAi === '2.3%' && /outside them/.test(g.note), `a low-CTR finding says how much is Google's AI (${JSON.stringify(g)})`);
  ok(p?.shareShownInGoogleAi === '0%' && !/large share/.test(p.note ?? ''), 'a page with no AI impressions is not excused by them');
  db.close();
}
{
  fakeAi.clicks = 3;
  const c = client();
  await run(c);
  const db = open();
  const last = db.db.prepare("SELECT clicks FROM gsc_surface_totals WHERE surface='ai_web' AND date=?");
  ok(c.calls.find(o => o.scope && o.searchType === 'web').startDate === day(4), 'the next sync re-pulls only the last days');
  ok(last.get(END).clicks === 3 && last.get(day(10)).clicks === 1, 'restated days are replaced, older ones kept');
  db.close();
  const bad = await run(client({ failOn: o => !!o.scope }));
  const db2 = open();
  ok(bad.surfaces.errors.ai_web === 'refused' && bad.rowsFetched > 0 && db2.db.prepare("SELECT COUNT(*) n FROM gsc_surface_totals WHERE surface='ai_web'").get().n === 70, 'an AI request that fails leaves the web sync and the stored AI days alone');
  // ── links ──
  db2.db.prepare('UPDATE property_meta SET backlinks_fetched_at = ?, total_backlinks = 9, referring_domains = 4').run(END);
  const ins = db2.db.prepare('INSERT INTO referring_domains (snapshot_at, domain, rank, backlinks, referring_pages, nofollow_pages, spam_score, first_seen, lost_date) VALUES (?,?,?,?,?,?,?,?,?)');
  for (const r of [['good.com', 90, 5, 5, 0, 2, '2024-01-01', null], ['new.com', 40, 1, 1, 0, 0, day(10), null], ['nofollow.com', 50, 2, 2, 2, 1, '2024-01-01', null], ['spam.com', 10, 1, 1, 0, 60, '2024-01-01', null], ['gone.com', 70, 3, 3, 0, 0, '2023-01-01', day(30)]]) ins.run(END, ...r);
  const rd = buildBacklinkProfile(db2.db, site).referringDomains;
  ok(rd.quality.good === 2 && rd.quality.nofollowOnly === 1 && rd.quality.highSpam === 1, `link quality counts live domains only (${JSON.stringify(rd.quality)})`);
  ok(rd.gained.map(d => d.domain).join() === 'new.com' && rd.lostList.map(d => d.domain).join() === 'gone.com' && rd.lostList[0].lostDate === day(30), 'gained and lost domains are listed with their dates');
  db2.close();
}
{
  const d = diagnosePrompt('example.com', { title: 'CTR far below position-expected', url: P, evidence: ['Position: 4', 'CTR: 1%'], clicks: 280, impressions: 28000 });
  ok(d.includes(P) && d.includes('CTR: 1%') && /ruled out/.test(d) && /tell me what it cost/.test(d), 'the diagnosis prompt holds the evidence, asks what was ruled out, and has a paid lookup say its cost');
  ok(!/[a-z]+_[a-z]+/.test(d.replace(P, '') + aiPagePrompt('example.com', { url: '', aiImpressions: 1, aiClicks: 0, aiShare: '1%', ctrOutside: '1%' })), 'no prompt names a tool');
  const sent = [];
  const c = new DataForSeoClient('u', 'p', path.join(dir, 'c.db'), 20, { fetchImpl: async (_u, i) => { sent.push(JSON.parse(i.body)[0]); return new Response(JSON.stringify({ status_code: 20000, tasks: [{ status_code: 20000, result: [{ items: [] }] }] })); } });
  await c.relatedTerms('x'); await c.serpOrganic('x', undefined, 'en', 20, { resolvePoisonedResults: true }); await c.searchIntent(['x']);
  ok(sent[0].resolve_poisoned_results === false && sent[1].resolve_poisoned_results === true, "DataForSEO's billed clean-up is off unless asked for");
  ok(!('language_code' in sent[2]), 'search intent sends only fields in the schema');
  c.close();
}
try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may still hold a file */ }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
