// Excel for everything: every stored table and every Research view has a download, or a reason not to;
// what is in the file is right; and nothing private is. Invented data, this machine only, nothing paid.
// Run: node scripts/probe-excel.mjs   (after npm run build)
import http from 'node:http';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { inflateRawSync } from 'node:zlib';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { dbPathFor } from '../dist/core/paths.js';
import { ensureCruxSchema } from '../dist/core/cruxSchema.js';
import { ensureExternalSchema } from '../dist/core/externalLinks.js';
import { ensureAppearanceSchema } from '../dist/core/gscAppearance.js';
import { ensurePageTotalsSchema } from '../dist/core/gscPageTotals.js';
import { ensureSurfaceSchema } from '../dist/core/gscSurfaces.js';
import { ensureMarketTable } from '../dist/core/marketSizing.js';
import { ensureRobotsTxtSchema } from '../dist/core/robotsStore.js';
import { ensureClickRateSchema } from '../dist/core/clickRates.js';
import { ensureCommentarySchema } from '../dist/core/auditCommentary.js';
import { ensureWikiSchema } from '../dist/core/research/wikiClicks.js';
import { ensureFootprintTable } from '../dist/core/serpFootprint.js';
import { ensureTlsSchema } from '../dist/core/tlsProbe.js';
import { PortfolioStore } from '../dist/core/PortfolioStore.js';
import { ResearchStore } from '../dist/core/research/store.js';
import { VIEWS } from '../dist/core/research/views.js';
import { ORIGIN } from '../dist/core/research/origin.js';
import { postedWorkbook, storedWorkbook, writeResearchWorkbook } from '../dist/core/research/workbooks.js';
import { writeDataExport } from '../dist/core/dataExport.js';
import { MAX_LINKS, writeWorkbook } from '../dist/core/workbook.js';
import { startDashboardServer, stopDashboardServer } from '../dist/core/webServer.js';

let pass = 0, fail = 0;
const check = (name, cond, detail) => { if (cond) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`FAIL  ${name} :: ${JSON.stringify(detail)?.slice(0, 600)}`); } };

function unzip(b) {
  const out = new Map(); let end = b.length - 22; while (b.readUInt32LE(end) !== 0x06054b50) end--;
  let p = b.readUInt32LE(end + 16);
  for (let i = 0; i < b.readUInt16LE(end + 10); i++) {
    const size = b.readUInt32LE(p + 20), n = b.readUInt16LE(p + 28), at = b.readUInt32LE(p + 42), name = b.toString('utf8', p + 46, p + 46 + n);
    const start = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28);
    out.set(name, inflateRawSync(b.subarray(start, start + size)).toString('utf8'));
    p += 46 + n + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return out;
}
const plain = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
/** A workbook read back: each tab's cells, as text, a number, or { date }. */
function read(buf) {
  const f = unzip(buf), tabs = {};
  [...f.get('xl/workbook.xml').matchAll(/<sheet name="([^"]+)"/g)].forEach(([, name], i) => {
    const x = f.get(`xl/worksheets/sheet${i + 1}.xml`);
    tabs[plain(name)] = [...x.matchAll(/<row>(.*?)<\/row>/gs)].map(([, r]) => [...r.matchAll(/<c\/>|<c([^>]*)>(.*?)<\/c>/gs)].map(m => (m[2] == null ? null : /inlineStr/.test(m[1]) ? plain(/<t[^>]*>(.*?)<\/t>/s.exec(m[2])[1]) : /s="2"/.test(m[1]) ? { date: Number(/<v>(.*?)<\/v>/.exec(m[2])[1]) } : Number(/<v>(.*?)<\/v>/.exec(m[2])[1]))));
  });
  return { tabs, files: f, all: [...f.values()].join('\n') };
}
const dir = mkdtempSync(path.join(tmpdir(), 'sac-excel-')), site = 'sc-domain:shop.test', host = 'shop.test', now = new Date().toISOString();
const open = file => read(readFileSync(file));

// ── Every stored table: the tab it goes to, or why it has none ──
const NO = why => ({ why });
const COVER = {
  property: {
    search_analytics: 'Google queries', search_analytics_segments: 'Google countries', gsc_page_totals: 'Google pages', gsc_query_totals: 'Google queries', gsc_site_totals: NO('the site by day: the totals on the first sheet'), gsc_surface_totals: 'Google AI, Lens, Discover', gsc_appearance_totals: 'Special results in Google',
    pages: 'Crawled pages', links: 'Internal links', page_images: 'Images', image_assets: 'Images', redirect_sources: 'Redirects', sitemap_urls: 'Sitemap URLs', sitemap_files: 'Sitemap files', page_snapshots: 'Page history', crawl_metadata: 'Crawl history', errors: 'Crawl problems',
    page_resources: 'Scripts and styles', resource_assets: 'Files checked', probes: 'Test requests', robots_txt: 'Robots.txt', tls_certs: 'Security certificates', external_link_status: 'External links',
    findings: 'Findings', audit_runs: 'Audit history', url_inspection: 'Google index status', inspection_change: 'Changes at Google', rank_history: 'Rankings by month', crux_metrics: 'Field speed', crux_fractions: 'Field speed details', page_cwv: 'Page speed tests',
    referring_domains: 'Referring domains', page_backlinks: 'Backlinks by page', backlink_anchors: 'Backlink anchors', backlink_history: 'Backlinks by month', link_prospects: 'Link prospects',
    recon_page: 'Content studied', recon_todo: 'Content to-dos', keyword_intent: 'Search intent', near_duplicates: 'Similar pages', render_audit: 'Pages after scripts run', page_entity: 'Pages by topic', entity_edge: 'Topic links', agent_readiness: 'Ready for AI agents',
    audit_commentary: 'Audit commentary', click_rate: 'Usual click rates', wiki_interest: 'Wikipedia clicks', result_history: 'Earlier results', serp_footprint: 'Search features', market_sizing: 'Market size', site_profile: 'Site profile', site_section: 'Site sections',
    property_meta: NO('settings of the property'), dashboard_cache: NO('a copy of figures held elsewhere'), audit_error_pages: NO('working rows behind the health score'), crux_targets: NO('a log of what was asked'), fts_meta: NO('search index'), sa_queries: NO('search index'),
    gsc_appearance_state: NO('sync log'), gsc_day_shape: NO('sync log'), gsc_day_shape_state: NO('sync log'), gsc_storage_state: NO('sync log'), gsc_surface_state: NO('sync log'),
  },
  research: {
    research_result: 'Saved research', research_list: 'Keyword lists', research_keyword: 'Keyword lists', research_cluster: 'Keyword groups', research_gap: 'AI answer gaps', chart_note: 'Your timeline notes', google_links: 'Links Google lists', google_link: 'Links Google lists', indexnow_sent: 'Pages Bing was told about', indexing_sent: 'Jobs Google was told about',
    passage_score: NO('kept so that a report need not work it out again'), text_vector: NO('kept so that a report need not work it out again'),
    research_serp: { own: 'Google results' }, outreach_list: { own: 'Contacts' }, outreach_contact: { own: 'Contacts' },
    outreach_never: NO('people who asked to be left alone'), research_baseline: NO('a sample used for comparison'), indexnow_key: NO('a key'), key_check: NO('about keys'), story_alert: NO('holds a private address'), site_schedule: NO('a setting that holds a private address'),
    source_cache: NO('copies of public feeds'), source_host: NO('when each public feed was last read'), source_state: NO('when each public feed was last read'),
  },
  portfolio: {
    domain_month: 'Domains by month', domain_country: 'Domains by country', domain_top_page: 'Top pages by domain', domain_cited_source: 'Sources AI cites', keyword_position: 'Tracked keywords',
    portfolio_domain: { own: 'Domains' }, domain_snapshot: { own: 'Domains' }, ai_prompt_answer: { own: 'AI answers' }, portfolio_run: { own: 'Spending' }, ai_prompt: { own: 'AI answers' },
    tracked_keyword: NO('a setting: its checks are in Tracked keywords'), keyword_check: NO('a log of the checks'), portfolio_domain_property: NO('settings'), portfolio_fetch: NO('a log of what was asked'), paid_promise: NO('money held for a job about to begin'), portfolio_schedule: NO('settings'),
  },
};
const ELSEWHERE = new Set(['dataforseo_cache', 'dataforseo_archive', 'majestic_metrics', 'jobs', 'runners']); // vendor caches and the job list: other files, never a site's data
const known = new Set([...Object.values(COVER).flatMap(x => Object.keys(x)), ...ELSEWHERE]);
const srcFiles = d => readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? srcFiles(path.join(d, e.name)) : /\.ts$/.test(e.name) ? [path.join(d, e.name)] : []));
const made = new Set(srcFiles('src').flatMap(f => [...readFileSync(f, 'utf8').matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map(m => m[1])));

console.log('Coverage');
const missing = [...made].filter(t => !known.has(t));
check('every table the console creates has an export, or a reason not to', !missing.length, missing);
check('a table nobody thought of would be caught', ![...made, 'brand_new_data'].every(t => known.has(t)), 'not caught');

// ── One row in every table ──
const adb = new AuditDatabase(dbPathFor(dir, site)), db = adb.db;
for (const make of [ensureCruxSchema, ensureExternalSchema, ensureAppearanceSchema, ensurePageTotalsSchema, ensureSurfaceSchema, ensureMarketTable, ensureRobotsTxtSchema, ensureFootprintTable, ensureTlsSchema, ensureClickRateSchema, ensureWikiSchema, ensureCommentarySchema]) make(db);
const day = new Date(Date.now() - 4 * 864e5).toISOString().slice(0, 10);
/** Fills a table's columns: what the test names, else something of the right kind. */
function seed(d, table, over = {}) {
  const cols = d.prepare(`PRAGMA table_info("${table}")`).all().filter(c => !(c.pk && /INTEGER/i.test(c.type) && c.name === 'id' && !('id' in over)));
  const val = c => (c.name in over ? over[c.name] : /url_key|page_key|_key$/.test(c.name) ? `https://${host}/a` : /url|page$|origin|target$/.test(c.name) ? `https://${host}/a` : c.name === 'date' || c.name === 'month' || c.name === 'period' ? day : /_at$|date|_from$|_to$/.test(c.name) ? now : /INT|REAL|NUM/i.test(c.type) ? 1 : table === 'pages' && !c.notnull ? null : 'x');
  d.prepare(`INSERT OR REPLACE INTO "${table}" (${cols.map(c => `"${c.name}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map(val));
}
db.pragma('foreign_keys = OFF');
const J = JSON.stringify, special = {
  audit_commentary: { body: J([{ heading: 'Search', text: 'Steady.' }]) }, wiki_interest: { next: J([{ name: 'Tea', clicks: 12, search: 40 }]) }, result_history: { data: J({ score: 40, level: 'Fair' }) },
  search_analytics: { query: '=HYPERLINK("http://bad.test")', device: null, country: null, date: day, page: `https://${host}/a`, page_key: `https://${host}/a`, clicks: 5, impressions: 50, ctr: 0.1, position: 4, search_type: 'web', search_appearance: null },
  search_analytics_segments: { country: 'usa', device: null, date: day, query: 'q', search_type: 'web', search_appearance: null }, gsc_page_totals: { date: day, page: `https://${host}/a`, search_type: 'web', clicks: 7, impressions: 90 }, gsc_query_totals: { date: day, query: '=HYPERLINK("http://bad.test")', search_type: 'web', clicks: 5, impressions: 40, position: 2 },
  gsc_surface_totals: { surface: 'discover', date: day }, gsc_appearance_totals: { appearance: 'VIDEO' }, audit_runs: { status: 'completed', run_id: 'r1', error: null, scope: 'full' }, findings: { run_id: 'r1', check_id: 'missing-title', severity: 'high', evidence: '{"n":1}', recommendation: '{"title":"t","text":"Write one"}', labels: '["D"]', category: 'on-page', traffic_at_risk: '{}' },
  pages: { status_code: 200, is_internal: 1, indexable: 1, content_type: 'text/html', json_ld: '[]', og_tags: '{}', hreflang: '[]', redirects: '[]', body_chunks: '[]', crawl_id: 'c1' }, links: { is_internal: 1, source_key: `https://${host}/a`, target_key: `https://${host}/b`, target_url: `https://${host}/b`, crawl_id: 'c1', placement: 'body' }, crawl_metadata: { crawl_id: 'c1', status: 'completed' },
  page_images: { url: `https://${host}/i.png`, crawl_id: 'c1' }, image_assets: { url: `https://${host}/i.png`, accept: null, status: 200 }, redirect_sources: { status: 301, url: `https://${host}/old`, url_key: `https://${host}/old`, chain: '[]', hops: 1, crawl_id: 'c1' }, external_link_status: { redirect_chain: '[]' },
  link_prospects: { linked_targets: '["a.test"]', contact_email: 'someone@private.test', competitors_set: '[]', link_types: '[]', topical_trust_flow: '[]' }, recon_todo: { evidence: '{}', baseline: '{}', type: 'other', status: 'open' }, serp_footprint: { features: J([{ label: 'Video', keywords: 3, volume: 30, volumeSharePct: 10, page1Keywords: 1, page1SharePct: 5 }]) },
  market_sizing: { payload: J({ location: 'Australia', clusters: [{ head: 'shoes', keywords: 2, volume: 20, sov: { 'a.test': 40, 'b.test': 60 } }] }) }, agent_readiness: { checks: J([{ category: 'Content', label: 'llms.txt', present: false, detail: 'none', fix: 'add it' }]), by_category: '[]', bots: J([{ bot: 'GPTBot', operator: 'OpenAI', group: 'training', verdict: 'not-stated', inherits: 'allowed' }]), origin: `https://${host}` },
  robots_txt: { body: 'User-agent: *\r\nDisallow: /cart "x"\\y', status: 200, origin: `https://${host}` }, site_profile: { site_url: site, site_type: 'ecommerce', brand_names: '["Shop"]', competitors: '["a.test"]', markets: '[2036]', topics: '["shoes"]' }, site_section: { name: 'Guides', patterns: '["/guides/*"]' },
  probes: { redirect_chain: '[]', cache: '{}', crawl_id: 'c1' }, crux_metrics: { form_factor: 'PHONE' }, page_snapshots: { status_code: 404 }, backlink_anchors: { kind: 'brand' }, render_audit: { sample_new_links: '[]' },
};
for (const t of Object.keys(COVER.property)) if (typeof COVER.property[t] === 'string') try { seed(db, t, special[t]); } catch (e) { check(`the fixture fills ${t}`, false, e.message); }
const held = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all().filter(t => !/^sqlite_|_fts|_query_fts/.test(t) && !known.has(t));
check('and so has every table in a real database, whatever made it', !held.length, held);
adb.close();

const rs = new ResearchStore(dir), HOOK = 'https://hooks.test/secret-hook-9', KEY = 'indexnow-key-77';
const table = (id, label, extra = {}) => ({ id, label, columns: [{ key: 'keyword', label: 'Keyword', kind: 'keyword' }, { key: 'v', label: 'Searches', kind: 'num' }, { key: 'd', label: 'Added', kind: 'text' }, { key: 'u', label: 'Page', kind: 'url' }, { key: 'm', label: 'Cost', kind: 'money' }], rows: [['=1+1', 40, '2026-01-02', `https://${host}/a?x=1&y=2`, 1.5], ['shoes', null, null, 'not a link', null]], ...extra });
const full = { verdict: 'All is well', facts: [{ label: 'Pages', value: 3, kind: 'num' }, { label: 'Share', value: 12, kind: 'pct', note: 'of all' }, { label: 'Unknown', value: null, kind: 'num' }], charts: [{ label: 'Clicks', points: [{ x: '2026-01', y: 5 }, { x: '2026-02', y: null }] }], tables: [table('t', 'Main table'), table('e', 'Empty one', { rows: [], empty: 'None were found.' })],
  tree: [{ question: 'Which shoe?', after: null }], outline: [{ label: 'Now', nodes: [{ label: 'Guides', count: 1, children: [{ label: 'A', url: `https://${host}/a`, mark: null }] }] }], sources: [{ kind: 'Site', name: 'a.test', searches: 2, of: 5 }], register: { account: 'robot@project.test' }, indexNow: { key: KEY, pages: 1, most: 1 }, chartNotes: [{ id: 1, date: '2026-02-03', text: 'Moved' }], copy: { label: 'Rules', about: 'To paste', text: 'one\ntwo' }, notes: ['A note'] };
const ids = {};
for (const v of VIEWS) ids[v.id] = rs.saveResult(v.id, `k-${v.id}`, `About ${v.id}`, { siteUrl: site, locationCode: 2036, keyword: 'shoes' }, v.id === 'serp' ? full : { facts: [], charts: [], notes: [], tables: [table('t', 'Main table')] }, 0.01);
const people = { facts: [], charts: [], notes: [], tables: [table('w', 'Writers', { contacts: 'writer', columns: [{ key: 'w', label: 'Writer', kind: 'text' }], rows: [['Ann Writer'], ['Bo Leftalone']] }), table('s', 'Sources')] };
ids.cited = rs.saveResult('cited', 'k-cited', 'About cited', { siteUrl: site, locationCode: 2036 }, people, 0);
const elsewhere = rs.saveResult('serp', 'other', 'Another site result', { siteUrl: 'sc-domain:rival.test', locationCode: 2036, keyword: 'zebra' }, full, 0);
const page = { organic: [{ position: 1, host: null, url: null, shownAs: 'Hidden shop', title: 'Shoes' }], features: [], questions: [], related: [], shown: [{ type: 'video', title: 'V', host: null, by: 'Chan', url: null }], ai: { present: true, read: true, repaired: false, sources: [{ host: 'a.test', name: null, url: 'https://a.test/p', title: 'P' }], answer: { statements: [{ heading: 'H', text: 'Shoes go on feet.', cites: [0] }], sources: [{ host: 'a.test', name: null, url: 'https://a.test/p', title: 'P', year: null }] } } };
const putSerp = rs.db.prepare('INSERT INTO research_serp VALUES (?,2036,\'en\',10,1,?,?)');
putSerp.run('shoes', now, J(page)); putSerp.run('unrelated', now, J(page));
const mine = rs.createList('Mine', { siteUrl: site, locationCode: 2036, languageCode: 'en' }), loose = rs.createList('Loose list', { siteUrl: null, locationCode: 2036, languageCode: 'en' });
for (const l of [mine, loose]) { const g = rs.db.prepare("INSERT INTO research_cluster (list_id, name, page, page_basis) VALUES (?, 'Shoe group', NULL, 'new')").run(l).lastInsertRowid; rs.db.prepare("INSERT INTO research_keyword (list_id, keyword, cluster_id, volume, difficulty, cpc, intent, measured_at, tags, added_at) VALUES (?, ?, ?, NULL, 5, 1.2, 'buy', ?, '[\"t1\"]', ?)").run(l, l === mine ? 'shoes' : 'loose word', g, now, now); }
rs.db.prepare('INSERT INTO research_gap (site_url, view, ask, query, data, found_at) VALUES (?,?,?,?,?,?)').run(site, 'aigaps', 'a', 'shoes', '{"kind":"ai","what":"Do it","why":"Because"}', now);
rs.db.prepare('INSERT INTO chart_note (site_url, date, text) VALUES (?,?,?)').run(site, day, 'My note');
rs.db.prepare("INSERT INTO google_links (id, site_url, kind, taken_at) VALUES (1, ?, 'sites', ?)").run(site, now); rs.db.prepare("INSERT INTO google_link VALUES (1, 'a.test', NULL, 5, 2)").run();
rs.db.prepare('INSERT INTO indexnow_sent VALUES (?,?,?)').run(site, `https://${host}/a`, now); rs.db.prepare('INSERT INTO indexnow_key VALUES (?,?)').run(site, KEY);
rs.db.prepare("INSERT INTO indexing_sent VALUES (?, 'URL_UPDATED', ?, ?)").run(`https://www.${host}/job`, now, day); rs.db.prepare("INSERT INTO indexing_sent VALUES ('https://notshop.test/job', 'URL_UPDATED', ?, ?)").run(now, day);
rs.db.prepare("INSERT INTO story_alert (title, ask, every, webhook, next_at) VALUES ('A','{}','week',?,?)").run(HOOK, now); rs.db.prepare("INSERT INTO site_schedule (site_url, every, day, webhook, next_at) VALUES (?, 'week', 1, ?, ?)").run(site, HOOK, now);
const out = Number(rs.db.prepare("INSERT INTO outreach_list (name, created_at, updated_at) VALUES ('People', ?, ?)").run(now, now).lastInsertRowid);
for (const n of ['Cy Contact', 'Bo Leftalone']) rs.db.prepare("INSERT INTO outreach_contact (list_id, key, kind, name, contact, why, added_at) VALUES (?,?,?,?,?,?,?)").run(out, `writer:${n.toLowerCase()}`, 'Writer', n, 'https://pub.test/contact', 'fits', now);
rs.db.prepare('INSERT INTO outreach_never VALUES (?,?,?)').run('writer:bo leftalone', 'Bo Leftalone', now);
rs.close();

const ps = new PortfolioStore(dir);
for (const [t, o] of Object.entries({ portfolio_domain: { kind: 'owned', removed_at: null, group_label: null }, domain_snapshot: {}, domain_month: { source: 'labs', platform: '' }, domain_country: { country_code: 2826 }, domain_top_page: { kind: 'traffic', metrics_json: '{"etv":3}' }, domain_cited_source: {}, tracked_keyword: {}, keyword_position: { position: null, keyword: 'shoes' }, ai_prompt: {}, ai_prompt_answer: { status: 'ok', answer_text: 'A shared answer', citations_json: '[{"host":"a.test","url":"https://a.test/p","title":"P"}]' }, portfolio_run: { trigger: 'manual', status: 'done' } }))
  for (const d of t.startsWith('ai_') || t === 'portfolio_run' ? [host] : [host, 'rival.test']) seed(ps.db, t, { domain: d, location_code: 2036, ...o });
ps.close();

// ── The site's own workbook ──
console.log('\nOne site');
const x = writeDataExport(dir, site, 'xlsx', 28, dir), S = open(x.file), names = Object.keys(S.tabs);
for (const [where, tables] of Object.entries(COVER)) { const gone = Object.entries(tables).filter(([, v]) => typeof v === 'string' && !(S.tabs[v]?.length > 1)).map(([t, v]) => `${t} -> ${v}`); check(`each ${where} table with a row fills its tab`, !gone.length, gone); }
check('every tab name is unique and fits Excel', new Set(names.map(n => n.toLowerCase())).size === names.length && names.every(n => n.length <= 31), names.filter(n => n.length > 31));
check('the first tab lists every other one, with a count', names[0] === 'Read me' && names.slice(1).every(n => S.tabs['Read me'].some(r => r[0] === n && r[1] === S.tabs[n].length - 1)), names.slice(1).filter(n => !S.tabs['Read me'].some(r => r[0] === n && r[1] === S.tabs[n].length - 1)));
const bare = S.tabs['Read me'].filter(r => names.slice(1).includes(r[0]) && (!r[2] || !r[3])).map(r => r[0]);
check('each says what it is and where it came from', !bare.length, bare);
const unsaid = S.tabs['Read me'].filter(r => names.slice(1).includes(r[0]) && !r[4]).map(r => r[0]).filter(n => !['Site profile', 'Site sections', 'Your timeline notes', 'Saved research'].includes(n));
check('each says whether it is measured, estimated or sampled', !unsaid.length, unsaid);
const everyView = VIEWS.filter(v => v.id !== 'serp' && v.id !== 'cited' && !names.some(n => v.label.startsWith(n.replace(/ \d$/, '')) || n.startsWith(v.label.replace(/[?[\]:*/\\]/g, ' ').trim().slice(0, 28)))).map(v => v.label);
check('every Research view has its table in it', !everyView.length, everyView);
check('nothing of another site is in it', !/rival\.test|Another site result|notshop\.test|loose word/.test(S.all), S.all.match(/.{0,60}(rival\.test|Another site result|notshop\.test|loose word).{0,30}/)?.[0]);
check('the list left out is mentioned', S.tabs['Read me'].some(r => /1 keyword list belongs to another site or to none/.test(r[0] ?? '')), S.tabs['Read me'].slice(-6));
check('no contact, writer or email address', !/Cy Contact|Ann Writer|Leftalone|private\.test/.test(S.all) && S.tabs['Read me'].some(r => /Outreach lists hold contact details/.test(r[0] ?? '')), S.all.match(/.{0,40}(Cy Contact|Ann Writer|Leftalone|private\.test)/)?.[0]);
check('no key, webhook or account address', !S.all.includes(HOOK) && !S.all.includes(KEY) && !S.all.includes('robot@project.test'), 'found');
check('AI prompts, shared by every domain, are left out and that is said', !S.all.includes('A shared answer') && S.tabs['Read me'].some(r => /AI prompt answers cover every domain/.test(r[0] ?? '')), 'found');
check('robots.txt is there line by line, quotes and all', S.tabs['Robots.txt'][2]?.[3] === 'Disallow: /cart "x"\\y', S.tabs['Robots.txt']);
check('a position not found is empty, not zero', S.tabs['Tracked keywords'][1][4] === null, S.tabs['Tracked keywords']);
const z = writeDataExport(dir, site, 'csv', 28, dir);
check('the CSV files hold the same tables', J(Object.keys(z.counts).sort()) === J(Object.keys(x.counts).sort()), [Object.keys(z.counts).length, Object.keys(x.counts).length]);

// ── One result, list, outreach list, every domain ──
console.log('\nResearch');
const book = (what, id) => { const w = storedWorkbook(dir, what, id); return w && open(writeResearchWorkbook(w, dir).file); };
const noOrigin = VIEWS.filter(v => !ORIGIN[v.id]?.source || !ORIGIN[v.id]?.basis).map(v => v.id), stale = Object.keys(ORIGIN).filter(k => !VIEWS.some(v => v.id === k));
check('every view says where its figures come from', !noOrigin.length && !stale.length, [noOrigin, stale]);
const bad = VIEWS.filter(v => { const b = book('result', ids[v.id]); return !b?.tabs.Summary || !(b.tabs['Main table'] ?? b.tabs.Sources)?.length; }).map(v => v.id);
check('every view downloads as a workbook', !bad.length, bad);
const r = book('result', ids.serp);
const keys = [.../export interface Payload \{([\s\S]*?)\n\}/.exec(readFileSync('src/core/research/types.ts', 'utf8'))[1].matchAll(/^ {2}(\w+)\??:/gm)].map(m => m[1]);
const TAB = { verdict: 'Summary', facts: 'Summary', notes: 'Summary', charts: 'Chart figures', tables: 'Main table', tree: 'Question tree', outline: 'Site outline', sources: 'Sources compared', chartNotes: 'Your notes', copy: 'Rules', register: null, indexNow: null, notify: null, sections: null };
check('every part of a result has its tab, or is a control on the page', keys.length > 10 && keys.every(k => k in TAB && (TAB[k] === null || r.tabs[TAB[k]]?.length > 1)), keys.filter(k => !(k in TAB) || (TAB[k] && !r.tabs[TAB[k]])));
const m = r.tabs['Main table'];
check('numbers are numbers, dates are dates, the unknown is blank', m[1][1] === 40 && m[1][2].date === 46024 && m[1][4] === 1.5 && m[2][1] === null && m[2][2] === null && m[2][4] === null, m);
check('units are in the heading', m[0][4] === 'Cost ($)' && r.tabs.Summary.some(x => x[0] === 'Share (%)' && x[1] === 12), [m[0], r.tabs.Summary]);
check('a web address is a link, other text is not', (r.all.match(/Target="https:\/\/shop\.test\/a\?x=1&amp;y=2" TargetMode="External"/g) ?? []).length === 1 && !/Target="not a link/.test(r.all), r.all.match(/Target="http[^"]*"/g));
check('text like a formula stays text', m[1][0] === '=1+1' && !/<f>/.test(r.all), m[1]);
check('an empty table is named, with why', r.tabs['Read me'].some(x => /"Empty one" is left out because it is empty. None were found/.test(x[0] ?? '')), r.tabs['Read me']);
check('the pages Google showed are there, with the AI Overview in words', r.tabs['Google results'][1][3] === 'Hidden shop' && r.tabs['AI Overview text'][1][3] === 'Shoes go on feet.' && r.tabs['AI Overview text'][1][4] === 'a.test' && r.tabs['AI Overview sources'].length === 2, r.tabs['AI Overview text']);
check('but not pages from other research', !r.all.includes('unrelated'), 'found');
const w = book('result', ids.cited);
check('someone on the never-contact list is left out, and that is said', /Ann Writer/.test(w.all) && !/Leftalone/.test(w.all) && /1 left out: on your/.test(w.all), w.tabs.Writers);
const l = book('list', mine);
check('a list downloads whole: keywords, groups, tags and an unknown volume left blank', l.tabs.Keywords[1][1] === 'shoes' && l.tabs.Keywords[1][2] === null && l.tabs.Keywords[1][8] === 't1' && l.tabs.Groups[1][2] === null && l.tabs['Google results'], [l.tabs.Keywords, l.tabs.Groups]);
const o = book('outreach', out);
check('an outreach list downloads from its own page, without anyone to be left alone', /Cy Contact/.test(o.all) && !/Leftalone/.test(o.all), o.tabs.Contacts);
const d = book('domains', 0);
const ownTabs = [...Object.values(COVER.portfolio)].map(v => (typeof v === 'string' ? v : v.own)).filter(Boolean);
check('every domain downloads together, AI answers and spending too', ownTabs.every(t => d.tabs[t]?.length > 1) && d.tabs['Domains by country'][1][2] === 'United Kingdom', ownTabs.filter(t => !d.tabs[t]));
check('another site\'s result still downloads from its own page', !!book('result', elsewhere), 'none');
check('a result that is gone has no file', storedWorkbook(dir, 'result', 99999) === null, 'made one');

console.log('\nThe writer');
const many = path.join(dir, 'links.xlsx');
writeWorkbook(many, [{ name: 'L', columns: [{ label: 'U', kind: 'url' }], rows: (function* () { for (let i = 0; i < MAX_LINKS + 5; i++) yield [`https://a.test/${i}`]; yield ['https://a.test/bad path']; yield ['https://a.test/%zz']; yield ['javascript:alert(1)']; })() }]);
const L = open(many);
check('links stop at Excel\'s limit and the rest stay as text', (L.all.match(/TargetMode/g) ?? []).length === MAX_LINKS && L.tabs.L.length === MAX_LINKS + 9, [(L.all.match(/TargetMode/g) ?? []).length, L.tabs.L.length]);
writeWorkbook(many, [{ name: 'L', columns: [{ label: 'U', kind: 'url' }], rows: [['https://a.test/bad path'], ['https://a.test/%zz'], ['javascript:alert(1)'], ['https://a.test/a#b#c']] }]);
check('an address Excel can\'t open is never made a link', !/TargetMode/.test(open(many).all), 'linked');

// ── Over the wire ──
console.log('\nThe server');
const { port } = await startDashboardServer({ dataDir: () => dir, uiHtml: () => '<head></head>', call: {} });
const ask = (method, p, headers = {}, body) => new Promise((ok, no) => { const q = http.request({ port, host: '127.0.0.1', method, path: p, headers }, res => { const b = []; res.on('data', c => b.push(c)); res.on('end', () => ok({ status: res.statusCode, type: res.headers['content-type'], name: res.headers['content-disposition'], body: Buffer.concat(b) })); }); q.on('error', no); q.end(body); });
const own = { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }, post = J({ title: 'Shown table', source: 'Here', tables: [{ name: 'T/1', columns: [{ label: 'A', kind: 'num' }, { label: 'B', kind: 'nonsense' }], rows: [[1, { evil: 1 }], ['=x', null]] }] });
const good = await ask('POST', '/api/workbook', own, post), G = good.status === 200 ? read(good.body) : { tabs: {} };
check('a table on the page comes back as a workbook', /spreadsheetml/.test(good.type) && /Shown-table-table-.*\.xlsx/.test(good.name) && G.tabs['T 1']?.[1][0] === 1 && G.tabs['T 1'][1][1] === null && G.tabs['T 1'][2][0] === '=x', [good.status, good.name, G.tabs]);
check('only for this dashboard\'s own page', (await ask('POST', '/api/workbook', { 'content-type': 'application/json' }, post)).status === 403 && (await ask('POST', '/api/workbook', { ...own, origin: 'https://evil.test' }, post)).status === 403 && (await ask('POST', '/api/workbook', { ...own, 'content-type': 'text/plain' }, post)).status === 415, 'let through');
check('nonsense is refused in words', (await ask('POST', '/api/workbook', own, '{"tables":[{}]}')).status === 400 && (await ask('POST', '/api/workbook', own, 'x')).status === 400, 'let through');
const got = await ask('GET', `/export/research?result=${ids.serp}`);
check('a stored result downloads', got.status === 200 && !!read(got.body).tabs.Summary, got.status);
check('another site\'s page can\'t start a download', (await ask('GET', `/export/research?outreach=${out}`, { 'sec-fetch-site': 'cross-site' })).status === 403, 'let through');
check('what isn\'t there is said plainly', (await ask('GET', '/export/research?result=99999')).status === 409 && (await ask('GET', '/export/research?list=99999')).status === 404 && (await ask('GET', '/export/research?result=x')).status === 400 && (await ask('GET', '/export/research')).status === 400, 'wrong status');
await stopDashboardServer();

console.log('\nThe page');
const noExcel = readdirSync('src/ui').filter(f => f.endsWith('.ts')).filter(f => { const t = readFileSync(path.join('src/ui', f), 'utf8'); return />(?:Download|Export) CSV</.test(t) && !/canExcel\(\)/.test(t); });
check('every screen with a CSV button has Excel beside it', !noExcel.length, noExcel);
const ui = readFileSync('src/ui/research.ts', 'utf8');
check('each "Download everything" button does something', (ui.match(/data-all title=/g) ?? []).length === (ui.match(/\[data-all\]'\)/g) ?? []).length && ['result', 'list'].every(k => ui.includes(`'${k}', ${k === 'list' ? 'l' : 'r'}.id)`)), 'a button is not wired');
rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
