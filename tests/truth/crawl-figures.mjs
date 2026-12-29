/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// CALCULATED FIGURES. Every crawl and audit figure on the dashboard, worked out again from the stored rows by the
// plain meaning of its label, not by its code. Prints to the screen only.
//   node tests/truth/crawl-figures.mjs --data <folder of COPIES> [--only example.com,...] [--audit] [--show 80]
// --data must be a copy: the dashboard writes to the database it reads. --audit first runs a fresh audit on the
// copy, judgement checks included, and counts the links again, so both are this version's; without it, stored findings are compared
// only when they were made from the crawl now held.
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { DATA, open, properties, Report } from './lib.mjs';
import { getDashboardData } from '../../dist/core/dashboardData.js'; // the values under test
import { crawlExplorer } from '../../dist/core/crawlExplorer.js';
import { runAudit } from '../../dist/audit/engine.js';
import { AuditDatabase } from '../../dist/core/AuditDatabase.js';
import { finalizeLinkGraph } from '../../dist/core/linkGraph.js';

const folder = f => path.resolve(f).toLowerCase();
if ([path.join(os.homedir(), 'Documents', 'seo-audit-console'), process.env.SAC_DATA_DIR].some(f => f && folder(f) === folder(DATA))) {
  console.error('Give --data a folder of copies: this check writes to the databases it reads.'); process.exit(2);
}
const AUDIT = process.argv.includes('--audit');
const R = new Report('Calculated crawl and audit figures'), notes = [];
const r1 = x => Math.round(x * 10) / 10, by = (l, f) => { const m = new Map(); for (const x of l) { const k = f(x); (m.get(k) ?? m.set(k, []).get(k)).push(x); } return m; };
const count = (l, f) => l.reduce((n, x) => n + (f(x) ? 1 : 0), 0), sum = (l, f) => l.reduce((n, x) => n + (Number(f(x)) || 0), 0);
const json = s => { try { return JSON.parse(s); } catch { return null; } };
const blank = s => s == null || String(s).trim() === '', low = s => String(s ?? '').trim().toLowerCase();
const isHtml = p => /^(text\/html|application\/xhtml\+xml)/i.test(p.content_type ?? '');
const loads = p => p.status_code === 200 && isHtml(p), idx = p => loads(p) && p.indexable === 1;
const repeated = (l, f) => { const g = by(l.filter(x => !blank(f(x))), x => low(f(x))); return l.filter(x => !blank(f(x)) && g.get(low(f(x))).length > 1); };
const pathOf = u => { const m = /^https?:\/\/[^/]*(\/.*)?$/.exec(u); return m?.[1] ?? '/'; };
const section = u => { try { const p = new URL(u).pathname.replace(/^\/+|\/+$/g, ''); return !p ? 'homepage' : p.includes('/') ? p.split('/')[0] : 'content'; } catch { return 'other'; } };
const paged = u => /\/page\/\d|[?&]paged?=\d/.test(u);
const middle = l => { const s = [...l].sort((a, b) => a - b); return s[Math.floor((s.length - 1) / 2)] ?? 0; };
/** Both directions: what should be listed and is not, what is listed and should not be. */
function sameSet(site, what, got, want) {
  const g = new Set(got), w = new Set(want), missed = [...w].filter(x => !g.has(x)), extra = [...g].filter(x => !w.has(x));
  R.near(site, `${what}: should be listed and is not`, missed.length ? `${missed.length} missed, e.g. ${missed.slice(0, 2).join(' ')}` : 'none', 'none');
  R.near(site, `${what}: listed and should not be`, extra.length ? `${extra.length} extra, e.g. ${extra.slice(0, 2).join(' ')}` : 'none', 'none');
}

for (const prop of properties()) {
  let db = open(prop.file);
  const site = prop.site, has = t => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
  if (!has('pages') || !db.prepare('SELECT 1 FROM pages LIMIT 1').get()) { console.log(`${site}: no crawl held, not checked`); db.close(); continue; }
  const said = R.bad.length;
  if (AUDIT) {
    db.close(); { const m = new AuditDatabase(prop.file); m.close?.(); } // brings the copy's columns up to date
    const w = new Database(prop.file), c = w.prepare('SELECT crawl_id id FROM pages LIMIT 1').get().id;
    finalizeLinkGraph(w, c, null);
    w.close(); runAudit(DATA, site, { includeJudgement: true }); db = open(prop.file);
  }
  const all = t => (has(t) ? db.prepare(`SELECT * FROM ${t}`).all() : []);
  const d = getDashboardData(DATA, site), pages = all('pages'), links = all('links'), imgs = all('page_images'), assets = new Map(all('image_assets').map(a => [a.url, a]));
  const imgCount = new Map(); for (const i of imgs) if (i.kind === 'img') imgCount.set(i.page_key, (imgCount.get(i.page_key) ?? 0) + 1);
  const redirects = all('redirect_sources'), maps = all('sitemap_urls'), res = all('page_resources'), P = new Map(pages.map(p => [p.url_key, p])), RS = new Map(redirects.map(r => [r.url_key, r]));
  const eq = (what, got, want, slack) => R.near(site, what, got, want, slack);
  const good = pages.filter(idx), html = pages.filter(loads), inner = links.filter(l => l.is_internal === 1), n = pages.length;

  // ── 1. Links in, clicks from the homepage, authority ──
  // Where a link really ends: through redirects, then to the page a copy names as the original.
  const ends = k => { const seen = new Set(); while (!seen.has(k)) { seen.add(k); const p = P.get(k), r = RS.get(k); if (!p && r?.final_key) k = r.final_key; else if (p && p.indexable_reason === 'canonicalised' && P.has(p.canonical_key)) k = p.canonical_key; else break; } return k; };
  const inN = new Map(), whole = [], body = new Map(), push = (m, k, x) => (m.get(k) ?? m.set(k, []).get(k)).push(x);
  for (const l of inner) {
    const t = l.target_key, e = ends(t), s = l.source_key;
    if (s !== t) inN.set(t, (inN.get(t) ?? 0) + 1); // the address the link names
    if (e !== t && s !== e && ends(s) !== e) inN.set(e, (inN.get(e) ?? 0) + 1); // and the page it reaches
    if (s !== t && P.has(s) && P.has(e) && s !== e) { whole.push([s, e, l.placement === 'body' ? 1 : 0.2]); if (l.placement === 'body') push(body, s, e); }
  }
  const root = pages.filter(p => pathOf(p.url) === '/').sort((a, b) => (a.depth ?? 9) - (b.depth ?? 9))[0] ?? pages.find(p => p.depth === 0);
  const walk = next => { const at = new Map(root ? [[root.url_key, 0]] : []), q = [...at.keys()]; for (const u of q) for (const v of next.get(u) ?? []) if (!at.has(v)) { at.set(v, at.get(u) + 1); q.push(v); } return at; };
  const depth = walk(body);
  const badIn = pages.filter(p => (p.inlink_count ?? 0) !== (inN.get(p.url_key) ?? 0));
  eq('links in: pages with the right count', badIn.length ? `${badIn.length} wrong, e.g. ${badIn[0].url_key} ${badIn[0].inlink_count} for ${inN.get(badIn[0].url_key) ?? 0}` : 'all', 'all');
  const badDepth = root ? pages.filter(p => (p.click_depth ?? null) !== (depth.get(p.url_key) ?? null)) : [];
  eq('clicks from home: pages with the right depth', badDepth.length ? `${badDepth.length} wrong, e.g. ${badDepth[0].url_key} ${badDepth[0].click_depth} for ${depth.get(badDepth[0].url_key) ?? null}` : 'all', 'all');
  // Internal PageRank to convergence, on numbered nodes.
  const at = new Map(pages.map((p, i) => [p.url_key, i])), out = new Float64Array(n);
  for (const [s, , w] of whole) out[at.get(s)] += w;
  let pr = new Float64Array(n).fill(1 / n);
  for (let k = 0; k < 500; k++) {
    const x = new Float64Array(n); let loose = 0, moved = 0;
    for (let i = 0; i < n; i++) if (!out[i]) loose += pr[i];
    for (const [s, t, w] of whole) x[at.get(t)] += (pr[at.get(s)] * w) / out[at.get(s)];
    for (let i = 0; i < n; i++) { x[i] = 0.15 / n + 0.85 * (x[i] + loose / n); moved += Math.abs(x[i] - pr[i]); }
    pr = x; if (moved < 1e-12) break;
  }
  const lg = [...pr].map(Math.log), lo = Math.min(...lg), hi = Math.max(...lg), score = lg.map(x => (hi - lo > 1e-9 ? ((x - lo) / (hi - lo)) * 100 : 0));
  const badPr = pages.map((p, i) => ({ u: p.url_key, got: p.ipr ?? -1, want: score[i] })).filter(x => Math.abs(x.got - x.want) > 1.51);
  eq('authority: pages within 1 point', badPr.length ? `${badPr.length} off, e.g. ${badPr[0].u} ${badPr[0].got} for ${r1(badPr[0].want)}` : 'all', 'all');
  let turned = 0; const step = Math.max(1, Math.floor(n / 400)); for (let i = 0; i < n; i += step) for (let j = 0; j < n; j += step) if (score[i] - score[j] > 2 && pages[i].ipr <= pages[j].ipr) turned++;
  eq('authority: pairs of pages in the wrong order', turned, 0);
  const most = [...pages].map(p => inN.get(p.url_key) ?? 0).sort((a, b) => b - a).slice(0, 30);
  (d.topLinkedPages ?? []).forEach((x, i) => { eq('most linked: links in, in order', x.inlinks, most[i]); eq('most linked: status', x.status, P.get(x.url)?.status_code ?? null); });

  // ── 2. Site health ──
  const run = all('audit_runs').filter(x => x.status === 'completed' && !/^categories:/.test(x.scope ?? '')).reverse().sort((a, b) => (a.started_at < b.started_at ? 1 : a.started_at > b.started_at ? -1 : 0));
  const now = run[0], F = now ? db.prepare('SELECT * FROM findings WHERE run_id = ?').all(now.run_id) : [], sev = f => f.severity === 'crit' || f.severity === 'high';
  if (now && !d.healthScore) eq('health: no score only where no page can be indexed or has a fault', count(pages, idx), 0);
  if (now && d.healthScore) {
    const wrong = new Set([...F.filter(sev), ...all('audit_error_pages').filter(x => x.run_id === now.run_id)].map(f => f.url_key).filter(k => P.has(k)));
    eq('health: pages with a critical or high finding', d.healthScore.errorPages, wrong.size);
    // The claim, as a reader takes it: the pages of the site. An address that is gone, redirects, is a file or is
    // kept out of search on purpose is not a clean page.
    const real = pages.filter(p => idx(p) || wrong.has(p.url_key)), fair = real.length ? Math.round((1 - wrong.size / real.length) * 100) : null;
    if (!good.length) eq('health, as read: a site with no page to index has no score', d.healthScore.score, null);
    else eq('health, as read: over indexable pages and pages with a fault', d.healthScore.score, wrong.size && fair === 100 ? 99 : fair); eq('health: pages counted', d.healthScore.totalPages, real.length);
    notes.push(`${site}: health ${d.healthScore.score}: ${wrong.size} of ${n} addresses; ${good.length} indexable, ${count(pages, p => p.status_code >= 400)} gone or refused, ${count(pages, p => p.status_code >= 300 && p.status_code < 400)} redirect, ${count(pages, p => loads(p) && !p.indexable)} kept out of search, ${count(pages, p => p.status_code === 200 && !isHtml(p))} files. Over the ${real.length} that matter: ${fair ?? 'no score'}.`);
  }

  // ── 3. Findings ──
  if (now && d.findings) {
    const f = d.findings, cut = json(now.capped) ?? {}, u = l => new Set(l.map(x => x.url_key).filter(Boolean)).size;
    eq('findings: latest finished audit is the one shown', f.runId, now.run_id); eq('findings: total', f.total, F.length);
    const checks = by(F, x => x.check_id); eq('findings: checks listed', f.byCheck.length, checks.size);
    for (const c of f.byCheck) {
      const l = checks.get(c.check_id) ?? []; eq('findings by check: count', c.count, l.length); eq('findings by check: pages', c.urls, u(l)); eq('findings by check: severity', c.severity, l[0]?.severity);
      eq('findings by check: share of pages', c.coveragePct, u(l) ? Math.min(100, r1(((cut[c.check_id] ?? u(l)) / n) * 100)) : null); eq('findings by check: says when it was cut short', !!c.capped, cut[c.check_id] != null || (now.capped == null && l.length >= 500));
      const clicks = [...by(l.filter(x => x.url_key), x => x.url_key).values()].map(g => Math.max(...g.map(x => json(x.traffic_at_risk)?.clicks ?? 0))); if (clicks.length) eq('findings by check: clicks', c.clicksAtRisk, sum(clicks, x => x));
    }
    for (const s of ['crit', 'high', 'med', 'low']) eq(`findings by severity: ${s}`, sum(f.byCheck.filter(c => c.severity === s), c => c.count), count(F, x => x.severity === s));
    const areas = by(F, x => x.category ?? 'other'), key = x => { const e = json(x.evidence); return `${x.check_id}|${x.url_key ?? `site|${e?.query ?? ''}|${e?.page ?? ''}`}`; };
    const delta = (d.auditDeltas ?? []).filter(x => x.runId === now.run_id).pop(), prev = delta?.prevRunId ? db.prepare('SELECT * FROM findings WHERE run_id = ?').all(delta.prevRunId) : [], left = new Set(delta?.excluded?.checkIds ?? []);
    const A = new Map(F.filter(x => !left.has(x.check_id)).map(x => [key(x), x])), B = new Map(prev.filter(x => !left.has(x.check_id)).map(x => [key(x), x]));
    for (const c of f.byCategory) {
      const l = areas.get(c.category) ?? [], here = x => (x.category ?? 'other') === c.category; eq('findings by area: count', c.findings, l.length); eq('findings by area: pages', c.pages, u(l));
      for (const [name, s] of [['crit', ['crit']], ['high', ['high']], ['med', ['med']], ['low', ['low', 'info']]]) eq(`findings by area: ${name}`, c[name], new Set(l.filter(x => s.includes(x.severity)).map(x => x.url_key ?? 'site')).size);
      if (c.opened != null) { eq('change by area: new', c.opened, count([...A], ([k, x]) => here(x) && !B.has(k))); eq('change by area: gone', c.resolved, count([...B], ([k, x]) => here(x) && !A.has(k))); }
    }
    if (delta) {
      const was = run.find(x => x.run_id === delta.prevRunId), ids = s => JSON.stringify([...new Set((json(s) ?? []).map(x => x.replace(/@\d+$/, '')))].sort());
      eq('change: compared with the audit before', delta.prevRunId, run[1]?.run_id); eq('change: only like with like', !delta.skipped, !!was && was.scope === now.scope && !!was.check_ids && ids(was.check_ids) === ids(now.check_ids));
      if (!delta.skipped) { eq('change: new', delta.opened, count([...A.keys()], k => !B.has(k))); eq('change: gone', delta.resolved, count([...B.keys()], k => !A.has(k))); eq('change: still there', delta.carried, count([...A.keys()], k => B.has(k))); }
    }
  }

  // ── 4. Crawl counts ──
  const h = d.crawlHealth, val = (l, label) => (l ?? []).find(x => label.test(x.label))?.count ?? 0, st = (a, z) => count(pages, p => p.status_code >= a && p.status_code <= z);
  const weight = u => assets.get(u) ?? {};
  if (!h) eq('crawl counts: given', null, 'counts'); else {
    const T = h.titles, M = h.metas, O = h.onPage;
    eq('crawl: pages', h.totalPages, n); eq('codes: 200', val(h.responseCodes, /^200/), st(200, 200)); eq('codes: 3xx', val(h.responseCodes, /^3xx/), st(300, 399)); eq('codes: 4xx', val(h.responseCodes, /^4xx/), st(400, 499)); eq('codes: 5xx', val(h.responseCodes, /^5xx/), st(500, 599));
    eq('codes: failed', val(h.responseCodes, /failed/), count(all('errors'), e => e.error_type === 'fetch' && (e.crawl_id == null || e.crawl_id === pages[0].crawl_id)));
    eq('indexable: count', val(h.indexability, /^Indexable$/), count(pages, p => p.indexable === 1)); eq('indexable: parts add up to the pages answered', sum(h.indexability, x => x.count), count(pages, p => p.status_code != null));
    eq('titles: missing', val(T, /Missing/), count(good, p => blank(p.title))); eq('titles: duplicate', val(T, /Dup/), repeated(good, p => p.title).length); eq('titles: long', val(T, /Over/), count(good, p => (p.title ?? '').trim().length > 60)); eq('titles: short', val(T, /Under/), count(good, p => !blank(p.title) && p.title.trim().length < 30));
    eq('descriptions: missing', val(M, /Missing/), count(good, p => blank(p.meta_description))); eq('descriptions: duplicate', val(M, /Dup/), repeated(good, p => p.meta_description).length); eq('descriptions: long', val(M, /Over/), count(good, p => (p.meta_description ?? '').trim().length > 160)); eq('descriptions: short', val(M, /Under/), count(good, p => !blank(p.meta_description) && p.meta_description.trim().length < 70));
    eq('on page: no H1', val(O, /Missing H1/), count(good, p => blank(p.h1))); eq('on page: several H1s', val(O, /Multiple/), count(good, p => p.h1_count > 1)); eq('on page: skipped headings', val(O, /skips/), count(good, p => p.heading_skips > 0)); eq('on page: mixed content', val(O, /Mixed/), count(good, p => p.mixed_content_count > 0));
    if (imgs.length) { const tag = by(imgs.filter(i => i.kind === 'img'), i => i.page_key); eq('on page: images with no alt, at least those with an address', val(O, /alt/) >= count(good, p => (tag.get(p.url_key) ?? []).some(i => i.alt == null)), true); eq('on page: images with no size', val(O, /dimensions/), count(good, p => (tag.get(p.url_key) ?? []).some(i => i.width == null || i.height == null))); }
    const ms = (a, z) => count(pages, p => isHtml(p) && p.response_time_ms != null && p.response_time_ms >= a && p.response_time_ms < z), kb = (a, z) => count(html, p => { const b = Math.trunc(p.content_encoding ? p.bytes * 0.22 : p.bytes); return b >= a && b < z; });
    eq('response time: under 200 ms', val(h.speed, /^Under/), ms(0, 200)); eq('response time: 200 to 500', val(h.speed, /^200/), ms(200, 500)); eq('response time: 500 to 1000', val(h.speed, /^500/), ms(500, 1000)); eq('response time: over 1 s', val(h.speed, /^Over/), ms(1000, 1e9));
    eq('size: under 30 KB', val(h.htmlSize, /^Under/), kb(0, 30000)); eq('size: 30 to 60', val(h.htmlSize, /^30/), kb(30000, 60000)); eq('size: 60 to 100', val(h.htmlSize, /^60/), kb(60000, 100000)); eq('size: over 100', val(h.htmlSize, /^Over/), kb(100000, 1e12));
    // "Average crawl depth, from the start URL": links followed from the homepage, whatever part of the page they are in.
    const any = new Map(); for (const [s, t] of whole) push(any, s, t);
    const reached = walk(any), far = new Map([...reached].filter(([k]) => P.get(k)?.status_code === 200)), shown = (h.depth ?? []).flatMap(x => Array(x.count).fill(parseInt(x.label.replace(/\D/g, ''), 10))), avg = l => (l.length ? r1(sum(l, x => x) / l.length) : null);
    if (inner.length && root) { eq('crawl depth, as read: average from the start URL', avg(shown), avg([...far.values()].map(x => Math.min(x, 6))), { abs: 0.15 }); eq('crawl depth, as read: pages reached from the start URL', shown.length, far.size); }
    const flow = l => (h.urlFlow ?? []).find(x => l.test(x.label))?.count ?? 0; eq('addresses: not found', flow(/404/), st(404, 404)); eq('addresses: gone', flow(/410/), st(410, 410)); eq('addresses: canonical elsewhere', flow(/Canonicalised/), count(pages, p => p.status_code === 200 && p.indexable_reason === 'canonicalised')); eq('addresses: no canonical', flow(/Missing/), count(good, p => blank(p.canonical_url)));
    const moved = s => [301, 302, 303, 307, 308].includes(s); eq('addresses: redirects', flow(/Permanent/) + flow(/Temporary/), new Set([...redirects.filter(r => moved(r.status)), ...pages.filter(p => moved(p.status_code))].map(p => p.url_key)).size);
    const weighed = [...assets.values()].filter(a => a.bytes != null); if (h.imageStats) { eq('images: weighed', h.imageStats.sampled, weighed.length); eq('images: over 100 KB', h.imageStats.over100kb, count(weighed, a => a.bytes > 102400)); eq('images: over 300 KB', h.imageStats.over300kb, count(weighed, a => a.bytes > 300000)); }
    if (imgs.length) { const uses = by(imgs, i => i.url); for (const x of h.largeImages ?? []) eq('images: pages using it', x.usedOn, new Set((uses.get(x.url) ?? []).map(i => i.page_key)).size); }
  }
  // The Crawl tab's lists: each count against the rows behind it, and the plain rule against both.
  const linkedTo = new Set(links.filter(l => l.source_key !== l.target_key).map(l => l.target_key)), og = (p, k) => json(p.og_tags)?.[k], head = (p, k) => json(p.security_headers)?.[k], robots = p => `${p.robots ?? ''} ${p.x_robots_tag ?? ''}`.toLowerCase(), mapped = new Set(maps.map(s => s.url_key)), rel = l => ` ${l.rel ?? ''} `.toLowerCase();
  const file = f => [...by(imgs.filter(f), i => i.url).keys()], parts = f => new Set(res.filter(f).map(r => `${r.resource_url} ${r.type}`)).size, cross = l => l.source_key !== l.target_key && l.is_internal === 1;
  const ok = pages.filter(p => p.status_code === 200), code = (a, z) => pages.filter(p => p.status_code >= a && p.status_code <= z);
  const RULE = {
    'pages.all': () => pages, 'pages.indexable': () => good, 'pages.not-indexable': () => html.filter(p => !p.indexable), 'pages.other-files': () => ok.filter(p => !isHtml(p)),
    'status.ok': () => ok, 'status.4xx': () => code(400, 499), 'status.4xx-linked': () => code(400, 499).filter(p => linkedTo.has(p.url_key)), 'status.5xx': () => code(500, 599),
    'redirects.all': () => redirects, 'redirects.linked': () => redirects.filter(r => linkedTo.has(r.url_key)), 'redirects.chains': () => redirects.filter(r => r.hops > 1), 'redirects.temporary': () => redirects.filter(r => [302, 303, 307].includes(r.status)),
    'directives.noindex': () => pages.filter(p => /noindex|\bnone\b/.test(robots(p))), 'directives.nofollow': () => pages.filter(p => /nofollow|\bnone\b/.test(robots(p))), 'directives.nosnippet': () => pages.filter(p => /nosnippet|max-snippet:\s*0(?!\d)/.test(robots(p))), 'directives.header': () => pages.filter(p => p.x_robots_tag), 'directives.refresh': () => pages.filter(p => p.meta_refresh != null),
    'titles.missing': () => good.filter(p => blank(p.title)), 'titles.duplicate': () => repeated(good, p => p.title), 'titles.long': () => good.filter(p => (p.title ?? '').trim().length > 60), 'titles.short': () => good.filter(p => !blank(p.title) && p.title.trim().length < 30), 'titles.same-h1': () => good.filter(p => !blank(p.title) && low(p.title) === low(p.h1)), 'titles.multiple': () => html.filter(p => p.title_count > 1), 'titles.in-body': () => html.filter(p => (p.head_tags_in_body ?? '').split(/,\s*/).includes('title')),
    'descriptions.missing': () => good.filter(p => blank(p.meta_description)), 'descriptions.duplicate': () => repeated(good, p => p.meta_description), 'descriptions.long': () => good.filter(p => (p.meta_description ?? '').trim().length > 160), 'descriptions.short': () => good.filter(p => !blank(p.meta_description) && p.meta_description.trim().length < 70), 'descriptions.multiple': () => html.filter(p => p.meta_description_count > 1),
    'headings.h1-missing': () => good.filter(p => blank(p.h1)), 'headings.h1-duplicate': () => repeated(good, p => p.h1), 'headings.h1-multiple': () => good.filter(p => p.h1_count > 1), 'headings.h1-long': () => good.filter(p => (p.h1 ?? '').length > 70), 'headings.h2-missing': () => good.filter(p => !p.h2_count), 'headings.skips': () => good.filter(p => p.heading_skips > 0),
    'content.thin': () => good.filter(p => p.word_count < 200), 'content.duplicate': () => repeated(good, p => p.content_hash), 'content.hard': () => good.filter(p => p.reading_ease != null && p.reading_ease < 30), 'content.placeholder': () => html.filter(p => p.placeholder_text), 'content.low-text': () => good.filter(p => p.text_ratio != null && p.text_ratio < 5),
    'images.all': () => file(() => true), 'images.no-alt': () => file(i => i.kind === 'img' && i.alt == null), 'images.empty-alt': () => file(i => i.kind === 'img' && i.alt === '' && i.in_content), 'images.long-alt': () => file(i => (i.alt ?? '').length > 100), 'images.heavy': () => file(i => weight(i.url).bytes > 102400), 'images.no-size': () => file(i => i.kind === 'img' && i.width == null && i.height == null), 'images.broken': () => file(i => weight(i.url).status >= 400), 'images.old-format': () => file(i => /^image\/(jpe?g|png|gif)$/i.test(weight(i.url).content_type ?? '')), 'images.background': () => file(i => i.kind === 'background'),
    'speed.fast': () => html.filter(p => p.response_time_ms != null && p.response_time_ms < 500), 'speed.slow': () => html.filter(p => p.response_time_ms >= 1000 && p.response_time_ms <= 3000), 'speed.very-slow': () => html.filter(p => p.response_time_ms > 3000), 'speed.heavy-html': () => html.filter(p => p.bytes > 512000),
    'canonicals.self': () => html.filter(p => p.canonical_key === p.url_key), 'canonicals.elsewhere': () => html.filter(p => p.canonical_key && p.canonical_key !== p.url_key), 'canonicals.missing': () => good.filter(p => blank(p.canonical_url) && p.canonical_http == null), 'canonicals.multiple': () => html.filter(p => p.canonical_count > 1), 'canonicals.relative': () => html.filter(p => p.canonical_relative), 'canonicals.dead': () => html.filter(p => p.canonical_key && p.canonical_key !== p.url_key && P.get(ends(p.canonical_key))?.status_code >= 400),
    'links.none-in': () => good.filter(p => !inN.get(p.url_key)), 'links.deep': () => good.filter(p => depth.get(p.url_key) >= 4), 'links.no-out': () => { const o = new Set(inner.filter(cross).map(l => l.source_key)); return good.filter(p => !o.has(p.url_key)); }, 'links.many-out': () => { const o = by(inner, l => l.source_key); return good.filter(p => (o.get(p.url_key)?.length ?? 0) > 300); },
    'links.to-broken': () => links.filter(l => cross(l) && P.get(ends(l.target_key))?.status_code >= 400), 'links.nofollow': () => links.filter(l => cross(l) && rel(l).includes(' nofollow ')), 'links.no-text': () => links.filter(l => cross(l) && l.placement === 'body' && blank(l.anchor_text) && !l.img_alt), 'links.all': () => links.filter(cross),
    'schema.with': () => good.filter(p => p.json_ld), 'schema.without': () => good.filter(p => !p.json_ld && !p.has_microdata && !p.has_rdfa), 'social.no-image': () => good.filter(p => !og(p, 'og:image')), 'social.no-title': () => good.filter(p => !og(p, 'og:title')),
    'international.hreflang': () => html.filter(p => p.hreflang), 'international.no-lang': () => good.filter(p => blank(p.lang)), 'pagination.all': () => html.filter(p => p.rel_next || p.rel_prev),
    'sitemaps.all': () => maps, 'sitemaps.not-indexable': () => maps.filter(s => P.has(s.url_key) && !P.get(s.url_key).indexable), 'sitemaps.redirecting': () => maps.filter(s => !P.has(s.url_key) && RS.has(s.url_key)), 'sitemaps.not-crawled': () => maps.filter(s => !P.has(s.url_key) && !RS.has(s.url_key)), 'sitemaps.missing': () => (maps.length ? good.filter(p => !mapped.has(p.url_key)) : []),
    'security.http': () => ok.filter(p => /^http:/i.test(p.url)), 'security.mixed': () => html.filter(p => p.mixed_content_count > 0), 'security.hsts': () => html.filter(p => !head(p, 'hsts')), 'security.csp': () => html.filter(p => !head(p, 'csp')), 'security.nosniff': () => html.filter(p => !head(p, 'xContentType')), 'security.frame': () => html.filter(p => !head(p, 'xFrame')), 'security.referrer': () => html.filter(p => !head(p, 'referrerPolicy')),
    'urls.params': () => ok.filter(p => p.url.includes('?')), 'urls.long': () => ok.filter(p => p.url.length > 115), 'urls.uppercase': () => ok.filter(p => /[A-Z]/.test(pathOf(p.url).replace(/%[0-9a-f]{2}/gi, ''))), 'urls.underscores': () => ok.filter(p => pathOf(p.url).includes('_')), 'urls.slashes': () => ok.filter(p => pathOf(p.url).includes('//')),
    'files.js': () => parts(r => r.type === 'js'), 'files.css': () => parts(r => r.type === 'css'), 'files.third-party': () => parts(r => ['js', 'css', 'font'].includes(r.type) && r.party === 'third'), 'files.blocking': () => parts(r => r.type === 'js' && r.position === 'head' && !r.is_async && !r.is_defer && !r.is_module && !r.is_preload),
  };
  const o = crawlExplorer(DATA, site, {}); eq('crawl tab: pages', o.pages, n);
  for (const g of o.groups) for (const w of g.views) {
    if (w.count == null) continue;
    const rows = [], byUrl = !/^(links\.(to-broken|nofollow|no-text|vague-text|all)|files\..*)$/.test(w.id);
    const READ = 5000; // a longer list (links, a sitemap of 100,000) is held to its total and its first 5,000 rows
    for (let k = 0; k < Math.max(1, Math.min(READ, w.count)); k += 1000) { const p = crawlExplorer(DATA, site, { view: w.id, offset: k, limit: 1000 }); eq('crawl tab: total above a list', p.total, w.count); rows.push(...p.rows); if (p.rows.length < 1000) break; }
    eq('crawl tab: rows behind a count', rows.length, Math.min(READ, w.count));
    if (byUrl) eq('crawl tab: no row twice', new Set(rows.map(x => x[0])).size, rows.length);
    const want = RULE[w.id]?.(); if (want == null) continue;
    if (!byUrl) eq(`list ${w.id}`, w.count, typeof want === 'number' ? want : want.length);
    else { const all = want.map(x => (typeof x === 'string' ? x : /^(redirects\.|sitemaps\.(?!missing))/.test(w.id) ? x.url : x.url_key)), got = rows.map(x => x[0]); if (w.count <= READ) sameSet(site, `list ${w.id}`, got, all); else { const ok = new Set(all); eq(`list ${w.id}: total`, w.count, ok.size); eq(`list ${w.id}: listed and should not be`, got.filter(x => !ok.has(x)).length, 0); } }
  }

  // ── 5. Everything else drawn from the crawl ──
  const s = d.speedCauses, part = x => s?.parts.find(p => p.part === x), lead = x => Number((/[\d,]+/.exec(x?.found ?? '')?.[0] ?? '0').replace(/,/g, ''));
  if (s) {
    const live = new Set(html.map(p => p.url_key)), on = res.filter(r => live.has(r.page_key)), shownImgs = imgs.filter(i => i.kind === 'img' && live.has(i.page_key) && weight(i.url).bytes > 0 && weight(i.url).status >= 200 && weight(i.url).status < 300), heavy = shownImgs.filter(i => weight(i.url).bytes > 300000);
    eq('speed: pages read', s.pagesRead, html.length); eq('speed: heavy images', lead(part('Heavy images')), new Set(heavy.map(i => i.url)).size); eq('speed: pages with a heavy image', part('Heavy images')?.pages ?? 0, new Set(heavy.map(i => i.page_key)).size);
    const wait = by(on.filter(r => r.position === 'head' && !r.is_preload && ((r.type === 'js' && !r.is_async && !r.is_defer && !r.is_module) || (r.type === 'css' && ['', 'all', 'screen', 'only screen'].includes(low(r.media))))), r => r.page_key), block = new Map([...wait].map(([k, l]) => [k, new Set(l.map(r => r.resource_url)).size]));
    // "A typical page waits for N files": over every page read, not only over the pages that wait.
    const typical = middle(html.map(p => block.get(p.url_key) ?? 0)), hold = part('Files that hold up the first paint');
    if (hold) { eq('speed: files a typical page waits for', Number(/waits for ([\d,]+)/.exec(hold.found)?.[1].replace(/,/g, '')), typical); eq('speed: pages that wait', hold.pages, block.size); } else eq('speed: nothing said while a typical page waits for under 3', typical < 3, true);
    const away = on.filter(r => r.party === 'third' && (['js', 'css'].includes(r.type) || (r.type === 'font' && r.is_preload))); eq('speed: other hosts', lead(part('Code from other hosts')), new Set(away.map(r => new URL(r.resource_url).hostname)).size); eq('speed: pages with other hosts', part('Code from other hosts')?.pages ?? 0, new Set(away.map(r => r.page_key)).size);
    const timed = html.filter(p => p.response_time_ms != null && !json(p.redirects)?.length); eq('speed: slow answers', part('Slow answers from the server')?.pages ?? 0, count(timed, p => p.response_time_ms >= 800)); eq('speed: large HTML', part('Large HTML')?.pages ?? 0, count(html, p => p.bytes > 500000));
    for (const p of s.pages) { const mine = shownImgs.filter(i => i.page_key === p.page), once = new Set(mine.filter(i => low(i.loading) !== 'lazy').map(i => i.url)); eq('speed table: images loaded straight away', p.imageKb, once.size ? Math.round(sum([...once], u => weight(u).bytes) / 1000) : null); eq('speed table: files before first paint', p.blocking, block.get(p.page) ?? 0); eq('speed table: HTML', p.htmlKb, Math.round(P.get(p.page).bytes / 1000)); }
  }
  // "Internal PageRank share" is a share of PageRank, not of its 0-100 score, which is a logarithm.
  if (d.templateMismatch?.length) {
    const kinds = by(good, p => section(p.url_key)), tot = sum(good, p => pr[at.get(p.url_key)]), auth = sum(d.templateMismatch, t => t.iprPct), traffic = sum(d.templateMismatch, t => t.trafficPct);
    if (kinds.size <= 8) { if (tot) eq('page kinds: authority adds up to 100', auth, 100, { abs: 0.5 }); if (traffic) eq('page kinds: traffic adds up to 100', traffic, 100, { abs: 0.5 }); } else notes.push(`${site}: ${kinds.size} kinds of page, 8 shown: authority shown adds up to ${r1(auth)}%, traffic to ${r1(traffic)}%, and nothing says so.`);
    for (const t of d.templateMismatch) { const l = kinds.get(t.template) ?? []; eq('page kinds: pages', t.pages, l.length); if (tot && inner.length) eq(`page kinds, as read: share of internal PageRank: ${t.template}`, t.iprPct, r1((sum(l, p => pr[at.get(p.url_key)]) / tot) * 100), { abs: 0.3 }); }
  }
  if (d.linkFlows) {
    const outN = new Map(), flow = new Map(), bodyLinks = inner.filter(l => l.placement === 'body' && l.source_key !== l.target_key); for (const l of bodyLinks) outN.set(l.source_key, (outN.get(l.source_key) ?? 0) + 1);
    for (const l of bodyLinks) { const a = section(l.source_key), b = section(l.target_key); if (a !== b) flow.set(`${a}|${b}`, (flow.get(`${a}|${b}`) ?? 0) + (at.has(l.source_key) ? pr[at.get(l.source_key)] * 100 : 0) / outN.get(l.source_key)); }
    for (const f of d.linkFlows.flows) eq('flows between sections', f.value, flow.get(`${f.source}|${f.target}`) ?? 0, { abs: 0.05 });
  }
  const kindsOf = p => { const t = new Set(); for (const b of json(p.json_ld) ?? []) { const x = typeof b === 'string' ? json(b) : b; for (const top of Array.isArray(x) ? x : [x]) for (const node of Array.isArray(top?.['@graph']) ? top['@graph'] : [top]) for (const k of [node?.['@type']].flat()) if (typeof k === 'string') t.add(k); } return t; };
  const kinds = ok.map(kindsOf), marked = ok.filter(p => (json(p.json_ld) ?? []).length);
  if (d.schemaCoverage || marked.length) { eq('structured data: pages with it', d.schemaCoverage?.pagesWithSchema ?? 0, marked.length); for (const t of d.schemaCoverage?.types ?? []) eq('structured data: pages per type', t.pages, count(kinds, k => k.has(t.type))); eq('structured data, as read: out of pages that load', d.schemaCoverage?.totalPages, html.length); }
  const lang = pages.map(p => { const x = json(p.hreflang); return new Set(Array.isArray(x) ? x.map(y => low(y.lang ?? y.hreflang)) : []); }).filter(x => x.size);
  if (d.hreflangCoverage || lang.length) { eq('hreflang: pages', d.hreflangCoverage?.pagesWithHreflang ?? 0, lang.length); for (const l of d.hreflangCoverage?.langs ?? []) eq('hreflang: pages per language', l.pages, count(lang, x => x.has(l.lang))); }
  if (ok.length) { eq('security: pages counted', d.securityCoverage?.total ?? 0, ok.length); for (const k of d.securityCoverage?.headers ?? []) eq('security: pages with the header', k.present, count(ok, p => !!head(p, k.key))); }
  const hops = new Map(); for (const r of redirects) hops.set(r.url, r.hops); for (const p of pages) { const c = json(p.redirects); if (c?.length) hops.set(c[0].from, c.length); }
  eq('redirect chains, as read: total with more than one hop', d.redirectChains?.total ?? 0, count([...hops.values()], x => x > 1)); eq('redirect chains, as read: none listed with one hop', count(d.redirectChains?.chains ?? [], c => c.hops < 2), 0);

  // ── 6. Which pages each simple check should name ──
  const crawl = db.prepare('SELECT * FROM crawl_metadata WHERE crawl_id = ?').get(pages[0].crawl_id);
  if (now && now.crawl_id === pages[0].crawl_id) {
    const cut = json(now.capped) ?? {}, ran = new Set((json(now.check_ids) ?? []).map(x => x.replace(/@\d+$/, ''))), done = crawl?.status === 'completed' && !(crawl.max_pages != null && crawl.urls_crawled >= crawl.max_pages);
    const end = now.gsc_window_end, clicks = new Map(end && has('gsc_page_totals') ? db.prepare("SELECT page_key k, SUM(clicks) c FROM gsc_page_totals WHERE search_type = 'web' AND date <= ? AND date > date(?, '-28 days') GROUP BY page_key").all(end, end).map(x => [x.k, x.c]) : []);
    const noAlt = new Set(imgs.filter(i => i.kind === 'img' && i.alt == null).map(i => i.page_key)), named = new Set(inner.filter(cross).map(l => l.target_key));
    const hopFrom = new Set(pages.flatMap(p => (json(p.redirects) ?? []).map(x => x.from)));
    const isDead = k => { const c = P.get(k)?.status_code; return c >= 400 && c !== 429 && c !== 503; };
    const SHOULD = {
      'missing-title': html.filter(p => blank(p.title)), 'duplicate-title': repeated(good.filter(p => !paged(p.url_key)), p => p.title), 'title-too-long': good.filter(p => (p.title ?? '').trim().length > 60),
      'missing-meta-description': good.filter(p => !paged(p.url_key) && blank(p.meta_description)), 'duplicate-meta-description': repeated(good.filter(p => !paged(p.url_key)), p => p.meta_description), 'meta-description-length': good.filter(p => (p.meta_description ?? '').trim().length > 160),
      'missing-h1': good.filter(p => !p.h1_count), 'multiple-h1': html.filter(p => p.h1_count > 1), 'thin-content': good.filter(p => p.word_count < 200), 'image-alt': imgs.length ? good.filter(p => noAlt.has(p.url_key) || (p.images_without_alt > 0 && p.image_count > (imgCount.get(p.url_key) ?? 0))) : null, // an image written into the page has no address, so no row of its own
     
      'broken-internal-links': [...new Set([...named].map(k => (isDead(k) ? k : isDead(ends(k)) ? ends(k) : null)).filter(Boolean))].map(k => ({ url_key: k })), 'deep-pages': good.filter(p => depth.get(p.url_key) >= 4),
      'broken-canonical-target': html.filter(p => { const k = p.canonical_key, t = P.get(k); if (/^https:/.test(p.url) && /^http:/.test(p.canonical_url ?? '')) return !!t || RS.has(k); if (!k || k === p.url_key) return false; if (t && t.status_code == null) return false; /* never read: unknown, not broken */ return t ? t.status_code !== 200 || t.noindex === 1 || (t.canonical_key && t.canonical_key !== t.url_key) : RS.has(k); }),
      'noindex-with-traffic': clicks.size ? html.filter(p => /noindex|\bnone\b/.test(robots(p)) && clicks.get(p.url_key) > 0) : null,
      'sitemap-non-indexable': maps.filter(m => { const p = P.get(m.url_key); return p ? !p.indexable && p.status_code != null && !(p.status_code === 200 && !isHtml(p)) : RS.has(m.url_key); }),
      'indexable-not-in-sitemap': maps.length ? good.filter(p => !mapped.has(p.url_key) && !paged(p.url_key)) : [], 'sitemap-orphan': done ? good.filter(p => mapped.has(p.url_key) && !inN.get(p.url_key)) : [], 'non-https': ok.filter(p => /^http:/i.test(p.url)),
      // Also a hop between two spellings of one address (http, a trailing slash), which is held on the page it ends at.
      'internal-links-to-redirects': [...redirects.filter(r => named.has(r.url_key)), ...inner.filter(l => hopFrom.has(l.target_url.split('#')[0])).map(l => ({ url_key: l.target_key }))],
    };
    for (const [id, l] of Object.entries(SHOULD)) if (l && ran.has(id) && cut[id] == null) sameSet(site, `check ${id}`, F.filter(x => x.check_id === id).map(x => x.url_key), l.map(p => p.url_key));
    // One finding for the whole site, with the number of pages in it.
    if (ran.has('missing-lang')) eq('check missing-lang: pages', json(F.find(x => x.check_id === 'missing-lang')?.evidence)?.pages ?? 0, count(good, p => blank(p.lang)));
    const bare = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return null; } }, stops = c => [...c.map(x => x.from), c[c.length - 1].to];
    const chains = [...redirects.map(r => json(r.chain)), ...pages.map(p => json(p.redirects))].filter(c => c?.length > 1 && new Set(stops(c)).size === c.length + 1 && stops(c).every(u => bare(u) && bare(u) === bare(c[0].from))).map(c => c[0].from);
    if (cut['redirect-chain'] == null) sameSet(site, 'check redirect-chain (by first address)', F.filter(x => x.check_id === 'redirect-chain').map(x => json(x.evidence)?.source), chains);
  } else console.log(`${site}: ${now ? 'the last audit read another crawl' : 'no audit held'}, so the check rules were not compared`);
  db.close(); console.log(`${site}: ${n} addresses, ${R.bad.length - said} differences`);
}
for (const x of notes) console.log(`note  ${x}`);
const bad = R.end();
if (!R.n) console.log('Nothing was compared: not a pass.');
process.exit(bad || !R.n ? 1 : 0);
