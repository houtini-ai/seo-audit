// Faults found by reading the whole change since 1.2.1 again, each with the honest case nearest to it.
// Fixture databases and stand-ins only: nothing is read from or sent to the network.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { dbPathFor } from '../dist/core/paths.js';
import { runAudit } from '../dist/audit/engine.js';
import { getDashboardData } from '../dist/core/dashboardData.js';
import { issueText, pagesText } from '../dist/core/issueText.js';
import { shownAmounts, isShown } from '../dist/core/amounts.js';
import { sectionsView } from '../dist/core/research/crawlViews.js';
import { rule } from '../dist/core/research/filterPages.js';
import { notifyGoogle } from '../dist/core/research/jobs.js';
import { sayings, sentenceWith } from '../dist/core/research/linksToAdd.js';
import { sitePages } from '../dist/core/research/siteText.js';
import { digest, send } from '../dist/core/research/alerts.js';
import { ResearchStore } from '../dist/core/research/store.js';
import { LINK_CHECKS } from '../dist/audit/checks-links.js';
import { PAID_CALLS } from '../dist/core/research/types.js';
import { readBudget, withLedger } from '../dist/core/paidGate.js';
import { PortfolioStore } from '../dist/core/PortfolioStore.js';

let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)?.slice(0, 900)}`); } };
const dirs = [], tmp = () => { const d = mkdtempSync(path.join(os.tmpdir(), 'review-')); dirs.push(d); return d; };
const SITE = 'sc-domain:site.test', B = 'https://site.test', day = n => new Date(Date.parse('2026-12-20') - n * 864e5).toISOString().slice(0, 10);
function site(dir, urls, { days = 0, clicks = () => 1 } = {}) {
  const adb = new AuditDatabase(dbPathFor(dir, SITE)), db = adb.db; adb.upsertProperty(SITE, 'apex');
  db.prepare("INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status, started_at, finished_at) VALUES ('c', ?, 'site.test', 'completed', '2026-12-20 10:00:00', '2026-12-20 10:10:00')").run(B);
  const add = db.prepare("INSERT INTO pages (crawl_id, url, url_key, status_code, content_type, is_internal, indexable, title, h1, word_count) VALUES ('c', @u, @u, 200, 'text/html', 1, 1, NULL, 'Heading', 400)");
  const g = db.prepare('INSERT INTO gsc_page_totals (date, page, page_key, clicks, impressions, ctr, position) VALUES (?, ?, ?, ?, 10, 0, 5)'), sa = db.prepare('INSERT INTO search_analytics (date, query, page, page_key, clicks, impressions, ctr, position) VALUES (?, ?, ?, ?, ?, 10, 0, 5)');
  db.transaction(() => { for (const u of urls) { add.run({ u: B + u }); for (let d = 0; d < days; d++) { g.run(day(d), B + u, B + u, clicks(u, d)); sa.run(day(d), 'a thing', B + u, B + u, clicks(u, d)); } } })();
  return adb;
}

// 1. The 500 a check keeps are not all there is.
{
  const dir = tmp(), a = site(dir, Array.from({ length: 640 }, (_, i) => `/p${i}`)); a.close();
  runAudit(dir, SITE); const d = getDashboardData(dir, SITE), c = d.findings.byCheck.find(x => x.count === 500), few = d.findings.byCheck.find(x => x.count < 500);
  ok('a check that found more than it keeps gives the real number', c?.capped?.found >= 640 && pagesText(c, String) === `${c.capped.found} pages`, c);
  ok('one under the limit is left as it is', !few || few.capped === undefined, few);
  ok('an older audit says "at least"', pagesText({ urls: 500, capped: { found: null } }, String) === 'at least 500 pages' && pagesText({ urls: 1 }, String) === '1 page');
  ok('the text for GitHub names the full number', /2 most valuable of 5000/.test(issueText({ site: 'a', title: 't', fix: '', severity: 'high', urls: ['https://a/1', 'https://a/2'], total: 5000 })));
}

// 2. A window filled in part is not a rise.
for (const [days, want] of [[35, 'none'], [60, 'some']]) {
  const dir = tmp(), a = site(dir, Array.from({ length: 12 }, (_, i) => `/guides/p${i}`), { days, clicks: (u, d) => (d < 28 ? 2 : 1) }); a.close();
  const r = await sectionsView.run({ siteUrl: SITE }, { dataDir: dir }), t = r.tables[0], at = t.columns.findIndex(c => c.key === 'change'), v = t.rows.map(x => x[at]).filter(x => x != null);
  ok(`${days} days of figures: ${want === 'none' ? 'no change is claimed' : 'the change is shown'}`, want === 'none' ? v.length === 0 : v.includes(100), t.rows);
}

// 3. Sentences by their words: the same answers as reading them all, and quick on a big site.
{
  const text = new Map([['/a', [{ heading: 'One', text: 'We wrote about Trail-Shoes in some detail last year. Another line that says nothing much at all.' }]], ['/b', [{ heading: null, text: 'This retrail shoesmith makes some very fine things indeed.' }]], ['/c', [{ heading: 'C', text: 'Short trail shoes.' }]]]), say = await sayings(text), got = say('trail shoes');
  ok('whole words only, in a real sentence, as written there', got.length === 1 && got[0].page === '/a' && got[0].as === 'Trail-Shoes' && got[0].heading === 'One' && got[0].sentence === sentenceWith(text.get('/a')[0].text, 'trail shoes').sentence, got);
  ok('a phrase of signs only finds nothing', say('--').length === 0);
  const w = Array.from({ length: 900 }, (_, i) => `word${i}`), pick = n => w[(n * 7919) % 900], big = new Map(Array.from({ length: 400 }, (_, p) => [`/p${p}`, Array.from({ length: 30 }, (_, c) => ({ heading: null, text: Array.from({ length: 12 }, (_, s) => `S${Array.from({ length: 12 }, (_, k) => pick(p * 31 + c * 17 + s * 5 + k * 3)).join(' ')}.`).join(' ') }))]));
  let beats = 0; const beat = setInterval(() => beats++, 5), t0 = Date.now(), find = await sayings(big); for (let i = 0; i < 4000; i++) find(`${pick(i)} ${pick(i + 3)}`); clearInterval(beat); const ms = Date.now() - t0;
  ok('400 long pages and 4,000 phrases in seconds, without holding up the rest', ms < 8000 && beats > 0, { ms, beats });
}

// 4. Smaller rules.
ok('a filter nobody measured is not told to hide', rule({ products: 9, demand: null, page: null }) === 'Not measured' && rule({ products: 9, demand: false, page: null }) === 'Keep it out of Google');
{ const s = shownAmounts('Washers £0.45 each'); ok('a price under one is read', isShown(s, 0.45) && !isShown(s, 0.55), s); }
{
  const dir = tmp(), a = site(dir, ['/shipping-containers', '/contact-lenses', '/shipping', '/about-us', '/privacy-policy', '/returns-and-refunds', '/terms-and-conditions', '/en-gb/contact-us']), kind = Object.fromEntries(sitePages(a).pages.map(p => [p.path, p.kind]));
  ok('a product is not a policy page because of its first word', kind['/shipping-containers'] === 'content' && kind['/contact-lenses'] === 'content' && ['/shipping', '/about-us', '/privacy-policy', '/returns-and-refunds', '/terms-and-conditions', '/en-gb/contact-us'].every(k => kind[k] === 'support'), kind);
  a.db.prepare("INSERT INTO pages (crawl_id, url, url_key, status_code, content_type, is_internal, indexable) VALUES ('c', ?, ?, 200, 'text/html', 1, 1), ('c', ?, ?, 200, 'text/html', 1, 1)").run(`${B}/fr/`, `${B}/fr`, `${B}/range`, `${B}/range`);
  const l = a.db.prepare("INSERT INTO links (crawl_id, source_url, target_url, source_key, target_key, is_internal, placement) VALUES ('c', ?, ?, ?, ?, 1, 'nav')"); for (const t of ['/fr', '/range']) l.run(`${B}/shipping`, B + t, `${B}/shipping`, B + t);
  const f = LINK_CHECKS.find(c => c.id === 'menu-only-pages').run({ db: a.db, gscMaxDate: null, siteUrl: SITE }).map(x => x.urlKey); ok("a language's home page belongs in the menu", f.length === 1 && f[0] === `${B}/range`, f); a.close();
}

// 5. Telling Google: pages passed over don't keep the others waiting.
{
  const s = new ResearchStore(tmp()), rows = Array.from({ length: 60 }, (_, i) => [`${B}/j${i}`, 'New or changed', '', null]), payload = { tables: [{ id: 'tell', columns: [], rows }] }, sent = [];
  const go = () => notifyGoogle({ store: s, payload, google: { email: 'x', call: async (_u, o) => { sent.push(o.body.url); } }, probe: async urls => urls.map(url => ({ url, status: Number(url.split('/j')[1]) < 30 ? 404 : 200 })) });
  const a = await go(), b = await go(), c = await go(); ok('the ones behind get their turn', sent.length === 30 && sent.every(u => Number(u.split('/j')[1]) >= 30), [a, b, c].map(x => [x.sent, x.skipped.length])); s.close();
}

// 6. Alerts and money.
{
  const p = { tables: [{ id: 'stories', columns: ['title', 'from', 'link', 'up'].map(key => ({ key })), rows: Array.from({ length: 25 }, (_, i) => [`T${i} <!channel> @everyone`, 'x.test', `https://x.test/${i}`, null]) }] }, d = digest('Q', p, new Set()), listed = (d.text.match(/https:\/\/x\.test\//g) ?? []).length;
  ok('only stories really listed count as sent', d.urls.length === listed && listed < 25, [d.urls.length, listed]);
  const bodies = [], f = async (_u, o) => { bodies.push(JSON.parse(o.body)); return { status: 200, body: null }; }; await send('https://hooks.slack.com/x', d.text, f); await send('https://discord.com/x', d.text, f); await send('https://hooks.example.com/x', 'a < b', f);
  ok('a headline can never call a whole channel', !bodies[0].text.includes('<!channel>') && bodies[1].allowed_mentions.parse.length === 0 && bodies[2].text === 'a < b', bodies);
  ok('saving and testing a schedule need the page itself', PAID_CALLS.has ? PAID_CALLS.has('schedule_test') && PAID_CALLS.has('schedule_save') : PAID_CALLS.includes('schedule_test') && PAID_CALLS.includes('schedule_save'));
  const dir = tmp(), st = new PortfolioStore(dir); let during; await withLedger(st.db, { tier: 'research', quotedUsd: 0.5, note: 'x' }, async spend => { spend(0.1, false); during = readBudget(dir); }); const after = readBudget(dir);
  ok('a run counts at its quote while it goes, then at what it cost', Math.abs(during.spent - 0.1) < 1e-9 && Math.abs(during.promised - 0.4) < 1e-9 && after.promised === 0 && Math.abs(after.spent - 0.1) < 1e-9, [during, after]); st.close();
}
console.log(`\n${pass} passed, ${fail} failed`);
for (const d of dirs) try { rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* Windows may still hold a file */ }
process.exit(fail ? 1 : 0);
