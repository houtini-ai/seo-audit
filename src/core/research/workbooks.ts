/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * Research as workbooks: one saved result, one keyword list, one outreach list, every domain in the
 * portfolio, or a table as it stands on the page. Free: they read only what is stored.
 */
import { BASIS_LABEL, type Payload, type ResultTable, type Cell as ResultCell } from './types.js';
import { existsSync } from 'node:fs';
import { listView, withSite, ownPages, type ListView } from './lists.js';
import { CRAWL, DFS, EST, GOOGLE, GSC, LIST_SAYS, MEASURED, ORIGIN, SAMPLED } from './origin.js';
import { outreachList, withoutNever } from './outreach.js';
import { ResearchStore, type SavedResult } from './store.js';
import type { SerpPage } from './serp.js';
import { VIEWS } from './views.js';
import { featureName } from '../serpFeatures.js';
import { LOCATION_LABEL, portfolioDbPath, PortfolioStore } from '../PortfolioStore.js';
import { targetForProperty } from '../portfolioTarget.js';
import { queryTabIfAny, today, writeTabs, type ExportFormat, type QueryTab, type Tab } from '../exportTabs.js';
import type { Cell, SheetColumn } from '../workbook.js';

type Result = SavedResult & { input: Record<string, unknown>; payload: Payload };

/** Views that read Google results pages: the pages themselves go in the workbook, AI Overview text and sources included. */
const READS_GOOGLE = new Set(['keyword', 'questions', 'serp', 'features', 'aigaps', 'audience']);

const UNIT: Partial<Record<ResultTable['columns'][number]['kind'], string>> = { money: '$', pct: '%', change: '%' };
const ISO = /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/;
/** A result's table as a sheet: numbers stay numbers, units go in the heading, dates become dates. */
export function resultColumns(t: Pick<ResultTable, 'columns' | 'rows'>): SheetColumn[] {
  return t.columns.map((c, i): SheetColumn => {
    const unit = UNIT[c.kind], label = unit && !c.label.includes(unit) ? `${c.label} (${unit})` : c.label;
    if (c.kind === 'url') return { label, kind: 'url' };
    if (unit || c.kind === 'num' || c.kind === 'position') return { label, kind: 'num' };
    let any = false;
    for (const r of t.rows) { const v = r[i]; if (v == null || v === '') continue; if (typeof v !== 'string' || !ISO.test(v)) return { label, width: c.kind === 'domain' ? 28 : 40 }; any = true; }
    return any ? { label, kind: 'date' } : { label, width: 40 };
  });
}
const viewLabel = (id: string): string => VIEWS.find(v => v.id === id)?.label ?? id;
const place = (r: Result): string | undefined => {
  const v = VIEWS.find(x => x.id === r.view), code = Number(r.input.locationCode);
  return v && (!v.free || v.country) && code ? LOCATION_LABEL[code] ?? `Location ${code}` : undefined;
};
const FIELD_VALUE = (v: unknown): Cell => (v == null || v === '' ? null : Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v));

function summaryTab(r: Result, says: Omit<Tab, 'sheet' | 'about'>): Tab {
  const p = r.payload, v = VIEWS.find(x => x.id === r.view), rows: Cell[][] = [['Question', v?.question ?? viewLabel(r.view), null], ['About', r.title, null]];
  for (const f of v?.fields ?? []) {
    const x = r.input[f.id], shown = r.input[`${f.id}Label`] ?? (f.kind === 'choice' ? f.options.find(o => o.value === x)?.label : undefined) ?? x;
    if (f.kind !== 'file' && FIELD_VALUE(shown) != null) rows.push([`Asked: ${f.label}`, FIELD_VALUE(shown), null]);
  }
  if (r.input.siteUrl) rows.push(['Your site', String(r.input.siteUrl).replace(/^sc-domain:/, ''), null]);
  if (p.verdict) rows.push(['In short', p.verdict, null]);
  for (const f of p.facts ?? []) rows.push([`${f.label}${UNIT[f.kind] && !f.label.includes(UNIT[f.kind]!) ? ` (${UNIT[f.kind]})` : ''}`, f.value, f.note ?? null]);
  for (const n of p.notes ?? []) rows.push(['Note', n, null]);
  rows.push(['Read on', r.createdAt.slice(0, 10), null], ['Cost of the lookups ($)', r.costUsd, null]);
  return { ...says, about: 'What was asked, the answer in short, and the notes that go with it.', sheet: { name: 'Summary', columns: [{ label: 'What', width: 34 }, { label: 'Value', width: 80 }, { label: 'Note', width: 70 }], rows } };
}

function extraTabs(p: Payload, says: Omit<Tab, 'sheet' | 'about'>): Tab[] {
  const out: Tab[] = [], text = (label: string, width = 60): SheetColumn => ({ label, width }), num = (label: string): SheetColumn => ({ label, kind: 'num' });
  if (p.charts?.length) out.push({ ...says, about: 'The points behind each chart.', sheet: { name: 'Chart figures', columns: [text('Chart', 40), text('When', 14), num('Value'), num('Forecast, low'), num('Forecast, high'), text('What happened')], rows: p.charts.flatMap(c => c.points.map((x): Cell[] => [c.label, x.x, x.y, x.lo, x.hi, x.mark])) } });
  if (p.tree?.length) out.push({ ...says, about: 'People also ask: each question, and the one that opened it.', sheet: { name: 'Question tree', columns: [text('Question'), text('Shown after')], rows: p.tree.map(q => [q.question, q.after]) } });
  if (p.outline?.length) out.push({ ...says, about: 'The site drawn as groups of pages, now and as proposed.', sheet: { name: 'Site outline', columns: [text('Drawing', 24), text('Group', 36), num('Pages in the group'), text('Page'), { label: 'Address', kind: 'url' }, text('What to do', 24)], rows: p.outline.flatMap(o => o.nodes.flatMap((n): Cell[][] => (n.children.length ? n.children.map(c => [o.label, n.label, n.count, c.label, c.url, c.mark]) : [[o.label, n.label, n.count, null, null, null]]))) } });
  if (p.sources?.length) out.push({ ...says, about: 'Every source found, and in how many of the searches.', sheet: { name: 'Sources compared', columns: [text('Kind', 16), text('Name'), num('Searches it was in'), num('Of')], rows: p.sources.map(s => [s.kind, s.name, s.searches, s.of]) } });
  if (p.chartNotes?.length) out.push({ ...says, about: 'Your own notes on the timeline.', sheet: { name: 'Your notes', columns: [{ label: 'Date', kind: 'date' }, text('Note', 90)], rows: p.chartNotes.map(n => [n.date, n.text]) } });
  if (p.copy) out.push({ ...says, about: p.copy.about, sheet: { name: p.copy.label, columns: [text('Line', 110)], rows: p.copy.text.split('\n').map(l => [l]) } });
  return out;
}

const resultTab = (r: Result, t: ResultTable, says: Omit<Tab, 'sheet' | 'about'>, name = t.label): Tab => ({ ...says, about: t.about ?? `${viewLabel(r.view)}: ${t.label.toLowerCase()}.`, sheet: { name, columns: resultColumns(t), rows: t.rows } });

/** The Google results pages held for these searches: who ranks, what else shows, and the AI Overview in full. */
function googleTabs(store: ResearchStore, searches: Iterable<string>, locationCode: number): Tab[] {
  const get = store.db.prepare('SELECT keyword, fetched_at at, depth, data FROM research_serp WHERE keyword = ? COLLATE NOCASE AND location_code = ? ORDER BY complete DESC, fetched_at DESC LIMIT 1');
  const pages: { k: string; at: string; depth: number; p: SerpPage }[] = [];
  for (const s of new Set([...searches].map(x => x.trim().toLowerCase()))) {
    const r = get.get(s, locationCode) as { keyword: string; at: string; depth: number; data: string } | undefined;
    if (r) try { pages.push({ k: r.keyword, at: r.at, depth: r.depth, p: JSON.parse(r.data) as SerpPage }); } catch { /* an unreadable page is left out */ }
  }
  if (!pages.length) return [];
  const at = pages.map(x => x.at.slice(0, 10)).sort(), says = { source: GOOGLE, basis: SAMPLED, read: at[at.length - 1], place: LOCATION_LABEL[locationCode], dates: at[0] === at[at.length - 1] ? at[0] : `${at[0]} to ${at[at.length - 1]}` };
  const search: SheetColumn = { label: 'Search', width: 40 }, read: SheetColumn = { label: 'Read on', kind: 'date' }, n = (label: string): SheetColumn => ({ label, kind: 'num' }), url = (label: string): SheetColumn => ({ label, kind: 'url' }), w = (label: string, width: number): SheetColumn => ({ label, width });
  const tab = (name: string, about: string, columns: SheetColumn[], rows: Cell[][]): Tab[] => (rows.length ? [{ ...says, about, sheet: { name, columns, rows } }] : []);
  return [
    ...tab('Google results', 'The normal results for each search, in order. Google hides many addresses: those are empty.', [search, read, n('Position'), w('Site', 28), w('Title', 70), url('Page')], pages.flatMap(x => x.p.organic.map((o): Cell[] => [x.k, x.at, o.position, o.host ?? o.shownAs, o.title, o.url]))),
    ...tab('Other results shown', 'Everything on those pages that is not a normal result.', [search, read, w('Feature', 30), w('Title', 70), w('Site', 28), w('By', 28), url('Page')], pages.flatMap(x => (x.p.shown ?? []).map((e): Cell[] => [x.k, x.at, featureName(e.type), e.title, e.host, e.by, e.url]))),
    ...tab('AI Overviews', 'Whether each search showed an AI Overview, and whether its sources could be read.', [search, read, w('AI Overview', 16), w('Sources read', 40), n('Sources')], pages.map((x): Cell[] => [x.k, x.at, x.p.ai.present ? 'Yes' : 'No', !x.p.ai.present ? null : x.p.ai.read ? 'Yes' : 'No: who it cites is not known', x.p.ai.present && x.p.ai.read ? x.p.ai.sources.length : null])),
    ...tab('AI Overview text', 'The text of each AI Overview, a statement a row, with the sources it names.', [search, read, w('Heading', 34), w('Statement', 110), w('Cites', 50)], pages.flatMap(x => (x.p.ai.answer?.statements ?? []).map((s): Cell[] => [x.k, x.at, s.heading || null, s.text, s.cites.map(i => x.p.ai.answer!.sources[i]).map(c => c?.host ?? c?.name).filter(Boolean).join(', ') || null]))),
    ...tab('AI Overview sources', 'Every page an AI Overview lists as a source.', [search, read, w('Site', 28), w('Title', 80), url('Page')], pages.flatMap(x => x.p.ai.sources.map((s): Cell[] => [x.k, x.at, s.host ?? s.name ?? null, s.title, s.url]))),
  ];
}

const searchesIn = (r: Result): string[] => {
  const out = Object.entries(r.input).filter(([k]) => k !== 'siteUrl' && k !== 'country').flatMap(([, v]) => (Array.isArray(v) ? v : [v])).filter((x): x is string => typeof x === 'string' && !!x);
  for (const t of r.payload.tables ?? []) t.columns.forEach((c, i) => { if (c.kind === 'keyword' || c.key === 'keyword') for (const x of t.rows) if (typeof x[i] === 'string') out.push(x[i] as string); });
  return out;
};

const NEVER_KEY = 'Keys, webhooks and passwords are never written to a download.';
export interface Workbook { name: string; tabs: Tab[]; notes: string[] }

export function resultWorkbook(store: ResearchStore, id: number): Workbook | null {
  const r = store.result(id) as Result | null;
  if (!r) return null;
  r.payload = withoutNever(store, r.payload);
  const says = { ...ORIGIN[r.view], read: r.createdAt, place: place(r) };
  return { name: `${r.view}-${r.title}`, tabs: [
    summaryTab(r, says), ...(r.payload.tables ?? []).filter(t => t.rows.length).map(t => resultTab(r, t, says)), ...extraTabs(r.payload, says),
    ...(READS_GOOGLE.has(r.view) ? googleTabs(store, searchesIn(r), Number(r.input.locationCode)) : []),
  ], notes: [`${viewLabel(r.view)}: ${r.title}, saved on ${r.createdAt.slice(0, 10)}, downloaded on ${today()}.`, ...(r.payload.tables ?? []).filter(t => !t.rows.length).map(t => `"${t.label}" is left out because it is empty. ${t.empty ?? ''}`.trim()), NEVER_KEY] };
}

const KW: SheetColumn[] = [{ label: 'Group', width: 34 }, { label: 'Keyword', width: 44 }, { label: 'Searches a month', kind: 'num' }, { label: 'Difficulty (0-100)', kind: 'num' }, { label: 'Reason for searching', width: 18 }, { label: 'Cost per click ($)', kind: 'num' }, { label: 'Your position', kind: 'num' }, { label: 'Your page', kind: 'url' }, { label: 'Tags', width: 24 }, { label: 'Figures read on', kind: 'date' }, { label: 'Added', kind: 'date' }];
const kwRows = (d: ListView): Cell[][] => { const g = new Map(d.clusters.map(c => [c.id, c.name])); return d.keywords.map(k => [k.clusterId != null ? g.get(k.clusterId) : null, k.keyword, k.volume, k.difficulty, k.intent, k.cpc, k.position, k.page, k.tags.join(', '), k.measuredAt, k.addedAt]); };
const GROUPS: SheetColumn[] = [{ label: 'Group', width: 34 }, { label: 'Keywords', kind: 'num' }, { label: 'Searches a month', kind: 'num' }, { label: 'Your best position', kind: 'num' }, { label: 'Page to answer it', kind: 'url' }, { label: 'Why this page', width: 34 }];
const groupRows = (d: ListView): Cell[][] => d.clusters.map(c => {
  const ks = d.keywords.filter(k => k.clusterId === c.id), vol = ks.filter(k => k.volume != null), pos = ks.map(k => k.position).filter((x): x is number => x != null);
  return [c.name, ks.length, vol.length ? vol.reduce((s, k) => s + k.volume!, 0) : null, pos.length ? Math.min(...pos) : null, c.page ?? 'A new page', BASIS_LABEL[c.basis] ?? null];
});

export function listWorkbook(store: ResearchStore, dataDir: string, id: number): Workbook {
  const d = listView(store, dataDir, id), l = d.list, says = { ...LIST_SAYS, read: l.updatedAt, place: LOCATION_LABEL[l.locationCode] };
  const own = withSite(dataDir, l.siteUrl, adb => ownPages(adb, d.keywords.map(k => k.keyword)));
  const pages = own ? [...own].flatMap(([k, ps]) => ps.map((p): Cell[] => [k, p.page, p.position, p.impressions, p.clicks])) : [];
  const choices = d.clusters.flatMap(c => c.choices.map((x): Cell[] => [c.name, x.page, BASIS_LABEL[x.basis] ?? null, x.note, x.page === c.page ? 'Yes' : 'No']));
  return { name: l.name, tabs: [
    { ...says, about: 'Every keyword in the list, with its group.', sheet: { name: 'Keywords', columns: KW, rows: kwRows(d) } },
    ...(d.clusters.length ? [{ ...says, about: 'One row a group, with the page to answer it.', sheet: { name: 'Groups', columns: GROUPS, rows: groupRows(d) } }] : []),
    ...(choices.length ? [{ source: `${GSC}; ${CRAWL}`, basis: MEASURED, about: 'The pages of yours that could answer each group, and which one is in use.', sheet: { name: 'Page choices', columns: [{ label: 'Group', width: 34 }, { label: 'Page', kind: 'url' as const }, { label: 'Why', width: 34 }, { label: 'Detail', width: 60 }, { label: 'In use', width: 10 }], rows: choices } }] : []),
    ...(pages.length ? [{ source: GSC, basis: MEASURED, dates: 'The last 90 days held', about: 'Every page of yours Google showed for each keyword.', sheet: { name: 'Your pages by keyword', columns: [{ label: 'Keyword', width: 44 }, { label: 'Page', kind: 'url' as const }, { label: 'Average position', kind: 'num' as const }, { label: 'Impressions', kind: 'num' as const }, { label: 'Clicks', kind: 'num' as const }], rows: pages } }] : []),
    ...googleTabs(store, d.keywords.map(k => k.keyword), l.locationCode),
  ], notes: [`Keyword list "${l.name}"${l.siteUrl ? ` for ${targetForProperty(l.siteUrl)}` : ', not tied to one of your sites'}, downloaded on ${today()}.`, NEVER_KEY] };
}

/** Contact details of people at work: only ever from the list's own page, and never anyone who asked to be left alone. */
export function outreachWorkbook(store: ResearchStore, id: number): Workbook {
  const d = outreachList(store, id), never = new Set(d.never.map(n => n.key)), keys = new Map((store.db.prepare('SELECT id, key FROM outreach_contact WHERE list_id = ?').all(id) as { id: number; key: string }[]).map(x => [x.id, x.key]));
  const rows = d.contacts.filter(c => !never.has(keys.get(c.id) ?? '')).map((c): Cell[] => [c.name, c.kind, c.status, c.why, c.link, c.contact, c.note, c.addedAt, c.contactedAt]);
  return { name: d.list.name, tabs: [{ about: 'Who you may want to contact, and why. Public business contact pages only.', source: 'Your saved Research results', basis: 'As published', read: d.list.updatedAt,
    sheet: { name: 'Contacts', columns: [{ label: 'Name', width: 34 }, { label: 'Kind', width: 16 }, { label: 'Status', width: 16 }, { label: 'Why', width: 80 }, { label: 'Link', kind: 'url' }, { label: 'Contact page', kind: 'url' }, { label: 'Your note', width: 50 }, { label: 'Added', kind: 'date' }, { label: 'Contacted', kind: 'date' }], rows } }],
  notes: [`Outreach list "${d.list.name}", downloaded on ${today()}.`, 'Anyone on your "never contact" list is left out.', 'Keep this file only as long as you need it, and take people out when they ask.'] };
}

// ── Every domain watched ──
const PORTFOLIO: QueryTab[] = [
  { name: 'Domains', needs: 'portfolio_domain', about: 'Every domain watched, with its latest figures.', source: DFS, basis: EST,
    sql: `SELECT d.domain "Domain", d.location_code "Country", CASE d.kind WHEN 'owned' THEN 'Yours' ELSE 'Watched' END "Kind", d.group_label "Group", s.captured_at "Read on|d", ROUND(s.organic_count) "Keywords in Google|n", ROUND(s.organic_etv) "Estimated monthly visits|n", ROUND(s.paid_count) "Paid keywords|n", ROUND(s.referring_main_domains) "Sites linking|n", ROUND(s.backlinks) "Links|n", s.rank "Site rank|n", ROUND((SELECT m.mentions FROM domain_month m WHERE m.domain = d.domain AND m.location_code = d.location_code AND m.source = 'llm' AND m.platform = 'google' AND m.mentions IS NOT NULL AND m.month < strftime('%Y-%m', 'now') ORDER BY m.month DESC LIMIT 1)) "AI Overview mentions, latest full month|n", ROUND((SELECT m.mentions FROM domain_month m WHERE m.domain = d.domain AND m.location_code = d.location_code AND m.source = 'llm' AND m.platform = 'chat_gpt' AND m.mentions IS NOT NULL AND m.month < strftime('%Y-%m', 'now') ORDER BY m.month DESC LIMIT 1)) "ChatGPT mentions, latest full month|n"
      FROM portfolio_domain d LEFT JOIN domain_snapshot s ON s.domain = d.domain AND s.location_code = d.location_code AND s.captured_at = (SELECT MAX(captured_at) FROM domain_snapshot x WHERE x.domain = d.domain AND x.location_code = d.location_code) WHERE d.removed_at IS NULL ORDER BY d.kind, d.domain` },
  { name: 'Domains by month', needs: 'domain_month', about: 'The same figures month by month.', source: DFS, basis: EST,
    sql: `SELECT domain "Domain", location_code "Country", month "Month", CASE source WHEN 'labs' THEN 'Rankings' WHEN 'backlinks' THEN 'Links' ELSE 'AI mentions' END "Figures", platform "Where", ROUND(organic_count) "Keywords in Google|n", ROUND(organic_etv) "Estimated monthly visits|n", pos_1_3 "Positions 1-3|n", pos_4_10 "Positions 4-10|n", pos_11_20 "Positions 11-20|n", pos_21_50 "Positions 21-50|n", pos_51_100 "Positions 51-100|n", rank "Site rank|n", referring_main_domains "Sites linking|n", new_referring_main_domains "Sites gained|n", lost_referring_main_domains "Sites lost|n", mentions "AI mentions|n", fetched_at "Read on|d" FROM domain_month WHERE @domain IS NULL OR domain = @domain ORDER BY domain, location_code, month DESC` },
  { name: 'Domains by country', needs: 'domain_country', about: 'Where each domain\'s estimated visits come from.', source: DFS, basis: EST,
    sql: `SELECT domain "Domain", captured_at "Read on|d", country_code "Visits from", ROUND(etv) "Estimated monthly visits|n", ROUND(count) "Keywords|n" FROM domain_country WHERE @domain IS NULL OR domain = @domain ORDER BY domain, captured_at DESC, etv DESC` },
  { name: 'Top pages by domain', needs: 'domain_top_page', about: 'The pages with the most visits, links or AI citations.', source: DFS, basis: 'Visits estimated; links and citations sampled',
    sql: `SELECT domain "Domain", location_code "Country", captured_at "Read on|d", CASE kind WHEN 'traffic' THEN 'Most visits' WHEN 'links' THEN 'Most links' ELSE 'Most cited by AI' END "List", platform "Where", rank_order "Place|n", url "Page|u", ROUND(json_extract(metrics_json, '$.etv')) "Estimated monthly visits|n", json_extract(metrics_json, '$.count') "Keywords|n", json_extract(metrics_json, '$.referringMainDomains') "Sites linking|n", json_extract(metrics_json, '$.mentions') "AI mentions|n" FROM domain_top_page WHERE @domain IS NULL OR domain = @domain ORDER BY domain, captured_at DESC, kind, platform, rank_order` },
  { name: 'Sources AI cites', needs: 'domain_cited_source', about: 'Sites AI answers cite where they mention each domain.', source: DFS, basis: 'Sampled',
    sql: `SELECT domain "Domain", location_code "Country", captured_at "Read on|d", platform "Where", source_domain "Site cited", mentions "Mentions|n" FROM domain_cited_source WHERE @domain IS NULL OR domain = @domain ORDER BY domain, captured_at DESC, mentions DESC` },
  { name: 'Tracked keywords', needs: 'keyword_position', about: 'Where each domain ranked for the keywords you track, at each check. An empty position means not in the results read.', source: GOOGLE, basis: SAMPLED,
    sql: `SELECT keyword "Keyword", location_code "Country", checked_at "Checked|d", domain "Domain", position "Position|n", serp_depth "Results read|n", url "Page|u", results "Results held|n" FROM keyword_position WHERE @domain IS NULL OR domain = @domain ORDER BY checked_at DESC, keyword, position IS NULL, position` },
];
/** Shared by every domain, so only in the workbook of them all. */
const PROMPTS: QueryTab[] = [
  { name: 'AI answers', needs: 'ai_prompt_answer', about: 'Each prompt you wrote, and what each AI answered.', source: 'ChatGPT, Claude, Gemini, Perplexity and Google AI Mode, through DataForSEO', basis: SAMPLED,
    sql: `SELECT prompt "Prompt", location_code "Country", engine "AI", model "Model", answered_at "Answered|d", CASE status WHEN 'ok' THEN 'Yes' ELSE 'No' END "Answered at all", answer_text "Answer", CASE text_truncated WHEN 1 THEN 'Yes' ELSE 'No' END "Cut short", json_array_length(citations_json) "Sources cited|n" FROM ai_prompt_answer WHERE @domain IS NULL ORDER BY answered_at DESC, prompt, engine` },
  { name: 'AI answer sources', needs: 'ai_prompt_answer', about: 'Every page those answers cite. A site is empty where it could not be told.', source: 'The same answers', basis: SAMPLED,
    sql: `SELECT prompt "Prompt", engine "AI", answered_at "Answered|d", json_extract(j.value, '$.host') "Site", json_extract(j.value, '$.title') "Title", json_extract(j.value, '$.url') "Page|u" FROM ai_prompt_answer, json_each(citations_json) j WHERE @domain IS NULL ORDER BY answered_at DESC, prompt, engine` },
  { name: 'Spending', needs: 'portfolio_run', about: 'Every paid run from this console: what was quoted, and what it cost.', source: 'This console', basis: MEASURED,
    sql: `SELECT started_at "Started|d", tier "What", note "For", quoted_usd "Quoted ($)|n", spent_usd "Spent ($)|n", calls "Lookups|n", cache_hits "Answered from storage|n", status "Result" FROM portfolio_run ORDER BY started_at DESC` },
];
/** Country codes read as names. */
const named = (t: Tab): Tab => {
  const at = t.sheet.columns.flatMap((c, i) => (c.label === 'Country' || c.label === 'Visits from' ? [i] : []));
  if (!at.length || typeof t.sheet.rows === 'function') return t;
  const rows = t.sheet.rows;
  return { ...t, sheet: { ...t.sheet, rows: { *[Symbol.iterator]() { for (const r of rows) { for (const i of at) r[i] = LOCATION_LABEL[Number(r[i])] ?? `Location ${r[i]}`; yield r; } } } } };
};
const portfolioTabs = (store: PortfolioStore, domain: string | null, which: QueryTab[]): Tab[] => which.map(t => queryTabIfAny(store.db, { ...t, args: t.sql.includes('@domain') ? [{ domain }] : [] })).filter((t): t is Tab => !!t).map(named);
export function portfolioWorkbook(store: PortfolioStore): Workbook {
  return { name: 'all-domains', tabs: portfolioTabs(store, null, [...PORTFOLIO, ...PROMPTS]), notes: [`Every domain watched, downloaded on ${today()}.`, NEVER_KEY] };
}

// ── What Research and the portfolio hold for one site: more tabs for its own workbook ──
const SITE: QueryTab[] = [
  { name: 'AI answer gaps', needs: 'research_gap', about: 'What a look at AI answers, or at the facts on a page, left to act on.', source: 'Your saved Research results', basis: SAMPLED,
    sql: `SELECT CASE json_extract(data, '$.kind') WHEN 'fact' THEN 'Fact to correct' ELSE 'AI answer' END "Kind", query "Search or page", json_extract(data, '$.what') "What to do", json_extract(data, '$.why') "Why", json_extract(data, '$.page') "Page|u", json_extract(data, '$.seen') "Seen in|n", json_extract(data, '$.of') "Of|n", found_at "Found|d" FROM research_gap WHERE site_url = @site ORDER BY found_at DESC` },
  { name: 'Your timeline notes', needs: 'chart_note', about: 'Notes you added to the timeline.', source: 'You', sql: `SELECT date "Date|d", text "Note" FROM chart_note WHERE site_url = @site ORDER BY date DESC` },
  { name: 'Links Google lists', needs: 'google_link', about: 'The latest links file you added from Search Console. What the two counts mean depends on the file.', source: 'Search Console', basis: 'Sampled by Google',
    sql: `SELECT g.kind "File", g.taken_at "Taken|d", l.at "Page or site", l.date "Last crawled|d", l.a "First count|n", l.b "Second count|n" FROM google_link l JOIN google_links g ON g.id = l.import_id WHERE g.id IN (SELECT MAX(id) FROM google_links WHERE site_url = @site GROUP BY kind) ORDER BY g.kind, l.at` },
  { name: 'Pages Bing was told about', needs: 'indexnow_sent', about: 'Changed pages sent with IndexNow, when you pressed the button.', source: 'This console', basis: MEASURED, sql: `SELECT url "Page|u", sent_at "Sent|d" FROM indexnow_sent WHERE site_url = @site ORDER BY sent_at DESC` },
  { name: 'Jobs Google was told about', needs: 'indexing_sent', about: 'Job pages sent to Google, when you pressed the button.', source: 'This console', basis: MEASURED,
    sql: `SELECT url "Page|u", CASE type WHEN 'URL_DELETED' THEN 'Removed' ELSE 'New or changed' END "What", sent_at "Sent|d" FROM indexing_sent WHERE url LIKE 'http%://' || @host || '/%' OR url LIKE 'http%://%.' || @host || '/%' ORDER BY sent_at DESC` },
];

export function siteTabs(dataDir: string, siteUrl: string): { tabs: Tab[]; notes: string[] } {
  const tabs: Tab[] = [], notes: string[] = [], domain = targetForProperty(siteUrl);
  if (existsSync(portfolioDbPath(dataDir))) { const p = new PortfolioStore(dataDir); try { tabs.push(...portfolioTabs(p, domain, PORTFOLIO.slice(1))); if (p.db.prepare('SELECT 1 FROM ai_prompt_answer LIMIT 1').get()) notes.push('AI prompt answers cover every domain at once. They have their own download on the All domains page.'); } finally { p.close(); } }
  if (!ResearchStore.exists(dataDir)) return { tabs, notes };
  const store = new ResearchStore(dataDir);
  try {
    const all = (store.db.prepare(`SELECT id FROM research_result WHERE json_extract(input, '$.siteUrl') = ? ORDER BY created_at DESC`).pluck().all(siteUrl) as number[]).map(id => store.result(id) as Result).map(r => ({ ...r, payload: withoutNever(store, r.payload) })).filter(r => VIEWS.some(v => v.id === r.view));
    const lists = store.lists().filter(l => l.siteUrl === siteUrl), rest = store.lists().filter(l => l.siteUrl !== siteUrl).length;
    for (const t of SITE) { const x = queryTabIfAny(store.db, { ...t, args: [t.sql.includes('@host') ? { host: domain } : { site: siteUrl }] }); if (x) tabs.push(x); }
    if (lists.length) {
      const views = lists.map(l => listView(store, dataDir, l.id));
      tabs.push({ ...LIST_SAYS, about: 'The keyword lists saved for this site.', sheet: { name: 'Keyword lists', columns: [{ label: 'List', width: 30 }, ...KW, { label: 'Country', width: 18 }], rows: views.flatMap(d => kwRows(d).map(r => [d.list.name, ...r, LOCATION_LABEL[d.list.locationCode]])) } });
      if (views.some(d => d.clusters.length)) tabs.push({ ...LIST_SAYS, about: 'The groups in those lists, with the page to answer each.', sheet: { name: 'Keyword groups', columns: [{ label: 'List', width: 30 }, ...GROUPS], rows: views.flatMap(d => groupRows(d).map(r => [d.list.name, ...r])) } });
    }
    if (all.length) {
      const newest = new Set<string>(), latest = all.filter(r => !newest.has(r.view) && !!newest.add(r.view));
      tabs.push({ about: 'Every Research result saved for this site. The newest of each kind has its tables in the tabs that follow; the rest can be downloaded from their own page.', source: 'Research', sheet: { name: 'Saved research', columns: [{ label: 'Kind', width: 30 }, { label: 'About', width: 60 }, { label: 'Saved', kind: 'date' }, { label: 'In short', width: 90 }, { label: 'Rows', kind: 'num' }, { label: 'Tables in this file', width: 18 }], rows: all.map((r): Cell[] => [viewLabel(r.view), r.title, r.createdAt, r.payload.verdict, (r.payload.tables ?? []).reduce((s, t) => s + t.rows.length, 0), latest.includes(r) ? 'Yes' : 'No']) } });
      let writers = 0;
      for (const v of VIEWS) {
        const r = latest.find(x => x.view === v.id);
        if (!r) continue;
        const says = { ...ORIGIN[r.view], read: r.createdAt, place: place(r) };
        for (const t of r.payload.tables ?? []) {
          if (t.contacts === 'writer') { writers += t.rows.length; continue; }
          if (t.rows.length) { const x = resultTab(r, t, says, (r.payload.tables ?? []).filter(x => x.rows.length).length === 1 ? v.label : `${v.label} - ${t.label}`); tabs.push({ ...x, about: `${v.label}, "${r.title}". ${x.about}` }); }
        }
      }
      if (writers) notes.push('Writers found by Research are people, so they are only in that result\'s own download.');
    }
    if (rest) notes.push(`${rest} keyword ${rest === 1 ? 'list belongs' : 'lists belong'} to another site or to none, so ${rest === 1 ? 'it is' : 'they are'} not here. Each has its own download on the Research page.`);
    if (store.db.prepare('SELECT 1 FROM outreach_contact LIMIT 1').get()) notes.push('Outreach lists hold contact details, so they can only be downloaded from their own page.');
  } finally { store.close(); }
  return { tabs, notes };
}

// ── A table as it stands on the page ──
export interface PostedTable { name: string; about?: string; columns: { label: string; kind?: string }[]; rows: ResultCell[][] }
const TEXT = (v: unknown, max: number): string => String(v ?? '').slice(0, max);
/** Checked cell by cell: it comes from the page, and only text and numbers may go in a workbook. */
export function postedWorkbook(body: unknown): Workbook {
  const b = (body ?? {}) as { title?: unknown; source?: unknown; basis?: unknown; dates?: unknown; read?: unknown; place?: unknown; notes?: unknown; tables?: unknown };
  const list = Array.isArray(b.tables) ? b.tables.slice(0, 60) as PostedTable[] : [];
  const tabs = list.map((t): Tab => {
    if (!Array.isArray(t?.columns) || !t.columns.length || t.columns.length > 200 || !Array.isArray(t.rows)) throw new Error('That table could not be read.');
    const KINDS = new Set(['keyword', 'text', 'num', 'money', 'pct', 'change', 'position', 'url', 'domain']);
    const columns = t.columns.map((c, i) => ({ key: String(i), label: TEXT(c?.label, 200), kind: (KINDS.has(String(c?.kind)) ? c.kind : 'text') as ResultTable['columns'][number]['kind'] }));
    const rows = t.rows.map(r => columns.map((_, i): ResultCell => { const v = Array.isArray(r) ? r[i] : null; return typeof v === 'number' || typeof v === 'string' ? v : null; }));
    return { about: TEXT(t.about, 1000), source: TEXT(b.source, 300) || undefined, basis: TEXT(b.basis, 300) || undefined, dates: TEXT(b.dates, 300) || undefined, read: TEXT(b.read, 30) || undefined, place: TEXT(b.place, 100) || undefined, sheet: { name: TEXT(t.name, 60), columns: resultColumns({ columns, rows }), rows } };
  });
  if (!tabs.length) throw new Error('There is no table to download.');
  return { name: TEXT(b.title, 120) || 'table', tabs, notes: [`${TEXT(b.title, 200)}, downloaded on ${today()}.`, ...(Array.isArray(b.notes) ? b.notes.slice(0, 20).map(n => TEXT(n, 1000)) : [])] };
}

/** A stored thing by its number. Null when nothing is stored at all. */
export function storedWorkbook(dataDir: string, what: 'result' | 'list' | 'outreach' | 'domains', id: number): Workbook | null {
  if (what === 'domains') {
    if (!existsSync(portfolioDbPath(dataDir))) return null;
    const p = new PortfolioStore(dataDir); let w: Workbook;
    try { w = portfolioWorkbook(p); } finally { p.close(); }
    return w.tabs.length ? w : null;
  }
  if (!ResearchStore.exists(dataDir)) return null;
  const s = new ResearchStore(dataDir);
  try { return what === 'result' ? resultWorkbook(s, id) : what === 'list' ? listWorkbook(s, dataDir, id) : outreachWorkbook(s, id); } finally { s.close(); }
}

export const writeResearchWorkbook = (w: Workbook, outDir: string, format: ExportFormat = 'xlsx'): { file: string; counts: Record<string, number> } => writeTabs(outDir, format, w.tabs, w.notes);
