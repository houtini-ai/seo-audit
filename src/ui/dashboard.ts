/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { safeHref, showInMenu } from './lib/h.js';
import { chartFonts } from './lib/echart.js';
import { App, applyDocumentTheme, applyHostStyleVariables, type McpUiStyles } from '@modelcontextprotocol/ext-apps';
import {
  esc, fmtNum, fmtCompact, fmtDate, fmtMonth, fmtWeek, icons, sevBadge, statusBadge, badge, kpiGrid, filterGroup,
  sortableTables, showSort, type SortChange, accordionItem, accordionSection, accordionControls,
  EChartWrapper, chartPalette, axisDefaults, tooltipDefaults, emptyState, countDelta, rankDelta, placeMoved, countMoved, NO_PRIOR_HTML,
} from './lib/index.js';
import { shareText, sharePct, quickWinsEmptyReason, trappedEmptyReason, CATEGORY_LABEL, categoryLabel, breakdownsEmptyReason as emptyBreakdowns } from '../core/displayRules.js';
import { toCsv } from '../core/csv.js';
import { licenceHtml } from '../core/licenceLine.js';
import { saveReply } from './lib/excel.js';
import { toast, copyText, browserDownload, hostDownload, openExternal, routeLinksThroughHost } from './lib/host-io.js';
import { TITLE_MAX_CHARS, META_DESC_MAX_CHARS } from '../core/onPageLimits.js';
import { renderSearchTop, renderHealthTop, renderSideFreshness, drawNetwork, pctChg, SEV_ORDER, SEV_LABEL, type OverviewCtx } from './panels.js';
import { renderSummary, aiSignalsHtml, repaintAges, type SummaryCtx } from './summary.js';
import { renderFieldCwv } from './cwv.js';
import { setupCrawl, openCrawlFromAddress } from './crawl.js';
import { renderJobs } from './issues.js';
import { rememberSection, sectionPicker } from './sectionPicker.js';
import type { SectionIssues } from '../core/findingsQuery.js';
import { paintNoData } from './first-run.js';
import { NO_DATA } from '../core/firstRunText.js';
import { buildDomainPicker, showDomainsView, showWatchedDomain, showSettingsView, showResearchView, setupAppNav, setupOverviewTabs, setupActions, repaintDomainViews, type WebBoot } from './shell.js';
import { explain, wireExplain } from './explain.js';
import { AI_TEXT, gainText, usualRateText, WIKI_TEXT } from '../core/estimates.js';
import { clickCta, askChip, askButton, askClaudePrompt, promptTarget, actionTo, actionPhrase, setCtaContext, getCtaMode, ctaButton } from './askClaude.js';
import { diagnosePrompt, lostLinksPrompt, aiPagePrompt } from '../core/prompts.js';

import { startRedacting } from './redact.js';

// For a picture to share: before anything is drawn, so nothing is ever readable first.
if ((window as any).__DASH_REDACT__ || new URLSearchParams(location.search).get('redact') === '1') startRedacting();

// Local view types (avoid importing core, which pulls node-only deps into the bundle).
interface Totals { clicks: number; impressions: number; ctr: number; position: number }
// The dashboard payload's type is the server's own (src/core/dashboardData.ts), not a copy here -
// a local partial drifted and silently dropped fields (topicClusters, structureGraph, urlFlow, ...).
export type DashboardData = import('../core/dashboardData.js').DashboardData;

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const fmt = fmtNum;
const safeJson = (s: string): any => { try { return JSON.parse(s || '{}'); } catch { return {}; } };
const catClass = (c: string): string => /(growing|gained|entered)/.test(c) ? 'cat-up' : /(falling|lost|dropped)/.test(c) ? 'cat-down' : /declining/.test(c) ? 'cat-warn' : /improve/.test(c) ? 'cat-info' : 'cat-neutral';
const tableHtml = (headers: string[], rows: string[]): string => `<table><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
// Domain-stripped path, middle-truncated when long so the meaningful slug END survives (an SEO
// reads the page identifier at the end of the path - never truncate that off). Callers esc() it.
const shortPath = (u: string, max = 56): string => {
  const p = (u || '').replace(/^https?:\/\/[^/]+/, '') || '/';
  if (p.length <= max) return p;
  const keep = Math.floor((max - 1) / 2);
  return `${p.slice(0, keep)}…${p.slice(-keep)}`;
};

/** Category-axis label width (px): ~40% of the content width, capped, so long labels truncate
 *  with an ellipsis instead of being clipped at the card edge on a phone. */
const labelW = (max: number): number => {
  const cw = (document.getElementById('content')?.clientWidth || 900) - 48;
  return Math.max(70, Math.min(max, Math.round(cw * 0.4)));
};
const catAxis = (axis: any, max: number): any => ({ ...axis, axisLabel: { ...axis.axisLabel, width: labelW(max), overflow: 'truncate' } });
/** Ordered position buckets: categorical hues, not status colours (top-3 isn't "healthy"). */
const bucketColors = (col: any): string[] => [col.categorical[0], col.categorical[1], col.categorical[2], getComputedStyle(document.documentElement).getPropertyValue('--chart-context').trim() || col.grey];

// Chart palette - the semantic tokens plus the names the render code reads.
function palette() {
  const c = chartPalette();
  return {
    ...c,
    green: c.success, red: c.danger, amber: c.warning,
    blue: c.categorical[4], teal: c.categorical[1], grey: c.categorical[7],
  };
}

// One EChartWrapper per chart element - lifecycle (ResizeObserver, theming,
// echarts.connect groups) lives in the wrapper; re-renders re-tint in place.
const chartsReg = new Map<string, EChartWrapper>();
function wrap(id: string, group?: string): EChartWrapper {
  let w = chartsReg.get(id);
  if (!w) { w = new EChartWrapper(id, { group }); chartsReg.set(id, w); }
  return w;
}

// Blob downloads are blocked inside MCP-App sandboxed iframes, so there the host saves the file (or
// the clipboard takes it); a real browser (web mode, an exported report) downloads it normally.
async function downloadCsv(filename: string, rows: unknown[][]): Promise<void> {
  const csv = toCsv(rows);
  if ((window as any).__DASH_FIXTURE__ || __sacWeb) browserDownload(filename, csv);
  else await hostDownload(app, filename, csv);
}

let currentData: DashboardData | null = null;
// The full Network force layout is expensive; when its tab is hidden at render time the draw is
// deferred until the tab is first shown.
let pendingNetworkDraw: (() => void) | null = null;
// Each chart's holder says what it shows (its aria-label, and a summary beside it). ECharts' own description would
// replace that with a list of its first points, "NaN" wherever a point is an object.

const app = new App({ name: 'SEO Audit Console', version: '0.1.0' });

// Web mode: served by the local serve_dashboard webserver - data comes over plain HTTP
// from the same origin instead of the MCP-App host bridge. No host, no sandbox, no cache.
const __sacWeb = (window as any).__SAC_WEB__ as WebBoot | undefined;

/** One data path for both worlds: /api/call in web mode, app.callServerTool under an MCP host. */
async function callServer(name: string, args: Record<string, unknown>): Promise<any> {
  if (__sacWeb) {
    const r = await fetch('/api/call', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, arguments: args }),
    });
    if (!r.ok) {
      const body = await r.json().catch(() => null) as { error?: string } | null;
      throw new Error(body?.error ?? `HTTP ${r.status}`);
    }
    return await r.json();
  }
  // A tool that throws comes back as a result marked isError, not as a rejection: surface it as an
  // error here, so no caller reads an error result as "no data".
  const res = await app.callServerTool({ name, arguments: args });
  if (res?.isError) throw new Error(toolErrorText(res));
  return res;
}
function toolErrorText(res: { content?: unknown }): string {
  const c = Array.isArray(res.content) ? res.content.find((x: any) => x?.type === 'text' && typeof x.text === 'string') as { text: string } | undefined : undefined;
  return c?.text?.trim().slice(0, 300) || 'the server returned an error';
}
/** An exported report: the payload is inlined and there is no server or host to call. */
const __isExport = !!(window as any).__DASH_FIXTURE__ && !__sacWeb;
/** The in-chat widget, under an MCP host: no Actions panel, no page reload, but Claude is there. */
const __embedded = !__sacWeb && !(window as any).__DASH_FIXTURE__;
/** Opens external pages when embedded; a browser opens them itself. */
const linkHost = __embedded ? app : null;

function applyHostContext(ctx: { theme?: 'light' | 'dark'; styles?: { variables?: McpUiStyles } } | undefined) {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.classList.toggle('dark', ctx.theme === 'dark');
  }
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

app.onhostcontextchanged = (ctx) => {
  applyHostContext(ctx as any);
  recolour();
  repaintDomainViews();
};

// get_dashboard returns only { siteUrl } (keeps the big payload out of the model context).
// The widget fetches the full dataset itself via the app-only get_dashboard_data tool -
// results route to the iframe, bypassing the model token cap.
let dataLoaded = false;
/** The Search Console window (days) the non-Summary tabs compare: current N days vs the N before. */
const WINDOWS = [7, 28, 90, 180];
/** The window the data on screen was loaded for: a failed window change falls back to it. */
let loadedWinDays = 28;
let winDays = ((): number => { const d = Number(new URLSearchParams(location.search).get('days')); return WINDOWS.includes(d) ? d : 28; })();
let loadedSite = '';
async function loadDashboard(siteUrl: string): Promise<void> {
  if (dataLoaded || !siteUrl) return;
  dataLoaded = true;
  if (!loadedSite) overviewTabs = setupOverviewTabs(siteUrl, callServer, () => (currentData ? aiSignalsHtml(currentData) : ''));
  loadedSite = siteUrl;
  setCtaContext(__embedded ? 'ask' : getCtaMode(), siteUrl);
  // A cold build after a sync can take a minute on a big property: say so instead of a bare spinner.
  const slow = setTimeout(() => {
    const l = document.getElementById('loading');
    if (l && l.style.display !== 'none') l.textContent = 'Building the dashboard from the latest data. The first load after a sync, crawl or audit can take a minute on a large property; later loads are instant.';
  }, 4000);
  try {
    const res = await callServer('get_dashboard_data', { siteUrl, ...(winDays !== 28 ? { days: winDays } : {}) });
    const data = res?.structuredContent as DashboardData | undefined;
    if (!data) throw new Error('no data');
    clearTimeout(slow);
    currentData = data;
    loadedWinDays = winDays;
    render(data);
    if (__embedded) { const rb = document.getElementById('refreshBtn'); if (rb) rb.hidden = false; }
  } catch (e) {
    clearTimeout(slow);
    dataLoaded = false; // allow a retry on a later tool result
    const why = e instanceof Error ? ` (${e.message})` : '';
    // A refresh or a window change that failed: keep what is on screen and say so.
    if (currentData) { toast(`Couldn’t reload the dashboard data${why}`, 'warn'); return; }
    // A site nobody has audited yet is where a new user starts, not a fault.
    if (__sacWeb && e instanceof Error && e.message.startsWith(NO_DATA)) { noData(siteUrl); return; }
    $('loading').style.display = 'none';
    const empty = $('empty');
    empty.style.display = 'flex';
    empty.textContent = `Couldn’t load dashboard data${why}. ` + (getCtaMode() === 'actions' ? 'Reload, or run a crawl and sync from the Actions panel.'
      : __embedded ? 'Use Refresh to try again, or ask Claude to refresh this property.' : 'Reload to try again.');
  }
}

/** The browser's page for a site with nothing stored: its first audit, or how far that is. */
function noData(siteUrl: string): void {
  $('loading').style.display = 'none'; const el = $('empty'); el.style.display = 'block'; el.textContent = '';
  void paintNoData(el, callServer, siteUrl);
}

app.ontoolresult = (result) => {
  const sc = result.structuredContent as { siteUrl?: string; empty?: boolean } | undefined;
  if (sc?.siteUrl) loadDashboard(sc.siteUrl);
};

// Window/container resizes are handled per-chart by the wrapper's ResizeObserver.

// One label per area, shared with the Summary and the run_audit report (displayRules.ts).
const CAT_LABEL: Record<string, string> = CATEGORY_LABEL;

// Turn a finding's evidence JSON into a one-line, human example of the problem.
function evidenceSummary(ev: Record<string, unknown>): string {
  if (!ev || typeof ev !== 'object') return '';
  const issues = (ev as any).issues;
  if (Array.isArray(issues)) {
    const first = issues[0]?.detail ?? '';
    return issues.length > 1 ? `${first} (+${issues.length - 1} more)` : first;
  }
  return Object.entries(ev)
    .filter(([, v]) => v != null && typeof v !== 'object')
    .slice(0, 3).map(([k, v]) => `${humanizeKey(k)}: ${v}`).join(', ');
}

// Human labels for the evidence keys our checks emit (the rest fall back to a camelCase splitter).
const FI_LABEL: Record<string, string> = {
  competingUrls: 'Competing URLs', expectedCtr: 'Usual click rate', shareShownInGoogleAi: 'Share shown in Google AI', ctrInGoogleAi: 'Click rate in Google AI', ctrOutsideGoogleAi: 'Click rate outside Google AI', ctr: 'Click rate (CTR)', position: 'Position', positions: 'Position range',
  inboundInContentLinks: 'Inbound in-content links', linkingPages: 'Linking pages', impressionsChange: 'Impressions change',
  previousImpressions: 'Impressions before', currentImpressions: 'Current impressions', previousClicks: 'Clicks before',
  currentClicks: 'Current clicks', previousPosition: 'Position before', currentPosition: 'Current position',
  slippedBy: 'Slipped by', clicksLost: 'Clicks lost', dropPercent: 'Drop', dropPct: 'Drop', h1Count: 'H1 count', titleLength: 'Title length',
};
// Long/free-text evidence reads better as a full-width note than a stat chip.
const FI_NOTE_KEYS = new Set(['note', 'metaDescription', 'title', 'googleCanonical', 'userCanonical', 'found']);
const humanizeKey = (k: string): string =>
  FI_LABEL[k] ?? ((s) => s.charAt(0).toUpperCase() + s.slice(1))(k.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' '));
const fmtEvVal = (k: string, v: unknown): string =>
  typeof v === 'number' ? (/position/i.test(k) ? v.toFixed(1) : fmt(v)) : String(v);

// The expanded row: the full recommendation (untruncated) + every evidence field as a readable
// snapshot - stat chips for scalars, notes for free text - plus traffic-at-risk and the effort/payoff.
function findingDetailHtml(f: any): string {
  const rec = safeJson(f.recommendation), ev = safeJson(f.evidence) as Record<string, unknown>;
  const traf = safeJson(f.traffic_at_risk), eff = safeJson(f.effort);
  const chips: string[] = [], notes: string[] = [];
  for (const [k, v] of Object.entries(ev)) {
    if (v == null || typeof v === 'object') continue;
    if (k === 'query' || k === 'url') continue; // query is in the row label; url is linked below
    const sv = String(v);
    if (FI_NOTE_KEYS.has(k) || sv.length > 48) {
      const val = (k === 'googleCanonical' || k === 'userCanonical') ? `<code>${esc(sv)}</code>` : esc(sv);
      notes.push(`<div class="fi-note"><span class="fi-k">${esc(humanizeKey(k))}</span> ${val}</div>`);
    } else {
      chips.push(`<div class="fi-stat"><span class="fi-v">${esc(fmtEvVal(k, v))}</span><span class="fi-k">${esc(humanizeKey(k))}</span></div>`);
    }
  }
  const issues = (ev as any).issues;
  if (Array.isArray(issues) && issues.length) {
    notes.push(`<div class="fi-note"><span class="fi-k">Issues</span> ${issues.slice(0, 6).map((i: any) => esc(String(i?.detail ?? i))).join('; ')}${issues.length > 6 ? ` (+${issues.length - 6} more)` : ''}</div>`);
  }
  const meta: string[] = [];
  if (traf.clicks != null || traf.impressions != null) {
    meta.push(`<span class="fi-m"><b>${fmt(traf.clicks || 0)}</b> clicks · <b>${fmt(traf.impressions || 0)}</b> impressions${traf.position != null ? ` · position <b>${Number(traf.position).toFixed(1)}</b>` : ''} <span class="fi-mlbl">at risk</span></span>`);
  }
  if (eff && (eff.hours || eff.expectedClicks)) {
    meta.push(`<span class="fi-m">~<b>${eff.hours || 0}</b>h · ≈<b>${fmt(Math.round(eff.expectedClicks || 0))}</b> clicks${eff.fixType ? ` · ${esc(String(eff.fixType))}` : ''} <span class="fi-mlbl">payoff</span></span>`);
  }
  const url = f.url_key ? `<a class="fi-link" href="${safeHref(f.url_key)}" target="_blank" rel="noopener">${esc(f.url_key)}</a>` : '';
  // Two columns: what we measured (evidence) and what to do (the fix), with the two things you do
  // next: copy the fix, and check the live URL now (a free probe of your own host, browser only).
  const evidence = (chips.length ? `<div class="fi-grid">${chips.join('')}</div>` : '') + notes.join('') +
    (meta.length || url ? `<div class="fi-meta">${meta.join('')}${url}<code class="fi-check">${esc(f.check_id)}</code></div>` : '');
  const canVerify = !!__sacWeb && !!f.url_key && /^https?:\/\//.test(String(f.url_key));
  const fix = `<p class="fi-rec">${rec.text ? esc(rec.text) : 'No fix text for this check.'}</p>` +
    `<div class="fi-actions">` +
    (rec.text ? `<button type="button" class="fi-btn primary" data-copy-fix>Copy fix</button>` : '') +
    askButton(diagnosePrompt(currentData ? promptTarget(currentData.siteUrl) : 'my site', {
      title: String(rec.title ?? f.check_id), url: f.url_key ?? null, clicks: traf.clicks, impressions: traf.impressions,
      evidence: Object.entries(ev).filter(([k, v]) => v != null && typeof v !== 'object' && k !== 'url').slice(0, 12).map(([k, v]) => `${humanizeKey(k)}: ${fmtEvVal(k, v).slice(0, 160)}`),
    }), 'Diagnose with Claude') +
    (canVerify ? `<button type="button" class="fi-btn" data-verify="${esc(String(f.url_key))}">Verify live URL</button>` : '') +
    `</div><div class="fi-verify" aria-live="polite"></div>` +
    `<div class="fi-hint">Diagnose with Claude copies a prompt holding this evidence. Paste it into Claude to find the cause and get a ready-to-apply fix.</div>`;
  return `<div class="fi-detail fi-split" data-fix-text="${esc([rec.title, rec.text, f.url_key].filter(Boolean).join('\n'))}">` +
    `<div class="fi-col"><div class="fi-col-h">Evidence</div>${evidence || '<p class="muted">No evidence fields.</p>'}</div>` +
    `<div class="fi-col"><div class="fi-col-h">Fix</div>${fix}</div>` +
    `</div>`;
}

/** Copy fix / Verify live URL inside an expanded finding (one delegated listener per table). */
function wireFindingActions(tableEl: HTMLElement): void {
  if (tableEl.dataset.fiWired) return;
  tableEl.dataset.fiWired = '1';
  tableEl.addEventListener('click', ev => {
    const t = ev.target as HTMLElement;
    const copy = t.closest<HTMLButtonElement>('[data-copy-fix]');
    const verify = t.closest<HTMLButtonElement>('[data-verify]');
    if (!copy && !verify) return;
    ev.stopPropagation();
    const detail = t.closest<HTMLElement>('.fi-detail');
    if (copy && detail) {
      const text = detail.dataset.fixText ?? '';
      const done = (ok: boolean): void => { copy.textContent = ok ? 'Copied' : 'Copy failed'; setTimeout(() => { copy.textContent = 'Copy fix'; }, 1800); };
      void copyText(text).then(done);
    }
    if (verify && detail && currentData) {
      const out = detail.querySelector<HTMLElement>('.fi-verify');
      verify.disabled = true; verify.textContent = 'Checking...';
      void callServer('verify_url', { siteUrl: currentData.siteUrl, url: verify.dataset.verify })
        .then(res => {
          const r = (res?.structuredContent ?? res) as { status: number | null; finalUrl: string | null; finalStatus: number | null; redirects: number; canonical: string | null; metaRobots: string | null; xRobotsTag: string | null; ms: number; error?: string | null; rateLimited?: boolean };
          const robots = [r.metaRobots, r.xRobotsTag].filter(Boolean).join(', ');
          if (out) out.innerHTML = `<div class="fi-live"><b>Live now:</b> ${r.status ?? (r.rateLimited ? 'the site is rate limiting requests, so the page was not checked: try again later' : `no response${r.error ? ` (${esc(r.error)})` : ''}`)}` +
            (r.redirects ? ` → ${esc(String(r.finalStatus ?? ''))} at <code>${esc(r.finalUrl ?? '')}</code> (${r.redirects} redirect${r.redirects === 1 ? '' : 's'})` : '') +
            (r.canonical ? ` · canonical <code>${esc(r.canonical)}</code>` : '') + (robots ? ` · robots ${esc(robots)}` : '') + ` · ${r.ms} ms</div>`;
        })
        .catch(e => { if (out) out.innerHTML = `<div class="fi-live err">${esc(e instanceof Error ? e.message : String(e))}</div>`; })
        .finally(() => { verify.disabled = false; verify.textContent = 'Verify live URL'; });
    }
  });
}

// Branded vs non-branded split - transparent brand match, surfaced so the user can verify it.
function renderBrandedSplit(data: DashboardData): void {
  const el = $('brandedSplit'); if (!el) return;
  const b = data.brandedSplit;
  if (!b) { el.innerHTML = '<p class="muted">Brand could not be auto-detected from this property.</p>'; return; }
  const hint = $('brandedHint');
  const un = b.uncertain;
  if (hint) hint.innerHTML = `Branded = queries that spell <strong>“${esc(b.brand)}”</strong> in whole words (auto-detected from the domain${b.variants?.length ? `; counted: ${b.variants.map(v => `“${esc(v)}”`).join(', ')}` : ''}). How much of your demand is people looking for you vs discovering you - last ${winDays} days.` +
    (un ? ` <span class="brand-uncertain" title="${esc(`On an exact-match domain the spaced spelling is also the generic search, so it counts as brand only when people also search the brand as one word: spaced spellings are set aside when they draw more impressions than the one-word brand and the one-word brand has earned no click. Here: ${fmt(un.impressions)} impressions on the spaced spelling, ${fmt(un.joinedImpressions)} and ${fmt(un.joinedClicks)} clicks on the one-word brand, over the held history.`)}"><strong>Uncertain (exact-match domain):</strong> ${un.spellings.map(v => `“${esc(v)}”`).join(', ')} (${fmt(un.queries)} quer${un.queries === 1 ? 'y' : 'ies'}) counted as non-brand - it is also the generic search, and nobody has clicked the brand typed as one word.</span>` : '');
  const bc = b.branded.clicks, nc = b.nonBranded.clicks, tc = bc + nc;
  const bpct = tc ? (bc / tc) * 100 : 0, npct = tc ? 100 - bpct : 0;
  el.innerHTML =
    `<div class="split-bar"><span class="split-branded" style="width:${bpct}%"></span><span class="split-nonbranded" style="width:${npct}%"></span></div>` +
    `<div class="split-legend">` +
    `<div class="split-item"><span class="split-dot dot-branded"></span><div><div class="split-k">Branded · ${shareText(bc, tc)}%</div><div class="split-v">${fmt(bc)} clicks ${countDelta(bc, b.priorBrandedClicks)} · ${fmt(b.branded.impressions)} impressions</div></div></div>` +
    `<div class="split-item"><span class="split-dot dot-nonbranded"></span><div><div class="split-k">Non-branded · ${shareText(nc, tc)}%</div><div class="split-v">${fmt(nc)} clicks ${countDelta(nc, b.priorNonBrandedClicks)} · ${fmt(b.nonBranded.impressions)} impressions</div></div></div>` +
    `</div>`;
}

// Content architecture: topic clusters (pillar + supporting demand) with coverage / gap / funnel.
function renderTopicClusters(d: DashboardData): void {
  const card = document.getElementById('topicClustersCard');
  if (!card) return;
  const tc = d.topicClusters;
  if (!tc || !tc.clusters.length) { card.style.display = 'none'; return; }
  card.style.display = '';
  const funnelLabel: Record<string, string> = { informational: 'TOFU · info', commercial: 'MOFU · commercial', transactional: 'BOFU · transactional', navigational: 'navigational', mixed: 'mixed', unknown: '' };
  const dot = (s: string): string => `<span class="ca-dot ca-${s}" title="${s}"></span>`;
  const html = tc.clusters.map(c => {
    const covColor = c.coverage >= 70 ? 'var(--intent-success)' : c.coverage >= 40 ? 'var(--intent-warning)' : 'var(--intent-danger)';
    const members = c.members.map(m => `<span class="ca-member">${dot(m.status)}${esc(m.topic)}<span class="ca-pos">${m.position}</span></span>`).join('');
    const gaps = c.gaps.length ? `<div class="ca-gaps"><span class="ca-gaps-lbl">Gaps</span> ${c.gaps.map(g => `${esc(g.topic)} <span class="ca-gap-impr">${fmt(g.impressions)}</span>`).join(' · ')}</div>` : '';
    const fn = funnelLabel[c.funnel] ?? c.funnel;
    const links = c.linkSuggestions.length ? `<span class="ca-links">${c.linkSuggestions.length} internal-link suggestion${c.linkSuggestions.length === 1 ? '' : 's'}</span>` : '';
    const brief = askButton(askClaudePrompt.articleBrief(c.pillar.label, promptTarget(d.siteUrl)), 'Research a better article →');
    return `<div class="ca-cluster">`
      + `<div class="ca-chead"><span class="ca-pillar">${esc(c.pillar.label)}</span>`
      + (fn ? `<span class="ca-funnel">${esc(fn)}</span>` : '')
      + `<span class="ca-cov" style="color:${covColor}">${c.coverage}% covered</span>`
      + `<span class="ca-impr">${fmt(c.totalImpressions)} impressions</span></div>`
      + `<div class="ca-members">${members}</div>`
      + gaps
      + `<div class="ca-foot">${links}${brief}</div>`
      + `</div>`;
  }).join('');
  const list = $('topicClustersList');
  list.innerHTML = html;
  const SHOW = 10;
  const items = [...list.children] as HTMLElement[];
  if (items.length > SHOW) {
    items.slice(SHOW).forEach(el => { el.hidden = true; });
    const more = document.createElement('button');
    more.type = 'button'; more.className = 'btn ca-more';
    more.textContent = `Show all ${items.length} clusters`;
    more.onclick = (): void => { items.forEach(el => { el.hidden = false; }); more.remove(); };
    list.appendChild(more);
  }
  const capped = tc.clusters.length < tc.totalClusters;
  const countTxt = capped ? `Showing the top ${tc.clusters.length} of ${fmt(tc.totalClusters)} topic clusters, by demand.` : `${tc.clusters.length} topic clusters.`;
  $('topicClustersCount').textContent = countTxt;
  $('topicClustersSummary').textContent = `${countTxt} Coverage, gaps and funnel per cluster.`;
}

type FindingRow = NonNullable<DashboardData['findings']>['top'][number];
/** The findings table. Rows open to the evidence and the fix (wireFindingRows). `issue` false leaves out the issue's name, for a list of one issue. */
function findingsTableHtml(list: FindingRow[], maxPrio: number, issue = true): string {
  if (!list.length) return '';
  const body = list.map((f, i) => {
    const rec = safeJson(f.recommendation), traf = safeJson(f.traffic_at_risk), ev = safeJson(f.evidence);
    const pct = Math.max(3, Math.round((f.priority / maxPrio) * 100));
    const sz = (f.size ?? '').toString();
    const query = ev.query ? `“${esc(String(ev.query))}”` : '';
    const chev = `<span class="fi-chev" aria-hidden="true">${icons.chevron}</span>`;
    const url = f.url_key ? esc(shortPath(f.url_key)) : '<span class="cell-null">site-wide</span>';
    const lead = issue
      ? `<td data-sort="${SEV_ORDER.length - SEV_ORDER.indexOf(f.severity as typeof SEV_ORDER[number])}">${sevBadge(f.severity)}</td><td class="fi-issue">${chev}${esc(rec.title || f.check_id)}${query ? ` <span class="fi-q">${query}</span>` : ''}${rec.text ? `<div class="fi-fixline" title="${esc(rec.text)}">${esc(rec.text)}</div>` : ''}</td><td class="url" title="${esc(f.url_key || '')}">${url}</td>`
      : `<td class="url" title="${esc(f.url_key || '')}">${chev}${url}</td><td class="cx-t" title="${esc(evidenceSummary(ev))}">${esc(evidenceSummary(ev))}</td>`;
    return `<tr class="fi-row" data-fi="${i}" tabindex="0" role="button" aria-expanded="false">${lead}<td class="num">${fmt(traf.clicks || 0)}</td><td class="num">${fmt(traf.impressions || 0)}</td>` +
      `<td class="num prio" data-sort="${f.priority}"><span class="n">${f.impact ?? pct}</span></td></tr>` +
      `<tr class="fi-detail-row" hidden><td colspan="${issue ? 6 : 5}">${findingDetailHtml(f)}</td></tr>`;
  }).join('');
  return `<table class="grid-virtual"><thead><tr>${issue ? '<th>Severity</th><th>Issue</th><th>URL</th>' : '<th>URL</th><th data-nosort>What was found</th>'}<th class="num">Clicks</th><th class="num">Impressions</th><th class="num" title="Value for the effort. The top finding is 100.">Value, of 100</th></tr></thead><tbody>${body}</tbody></table>`;
}
function wireFindingRows(el: HTMLElement): void {
  wireFindingActions(el);
  el.querySelectorAll<HTMLElement>('.fi-row').forEach(row => {
    const toggle = (): void => {
      const det = row.nextElementSibling as HTMLElement | null;
      if (!det?.classList.contains('fi-detail-row')) return;
      const open = det.hasAttribute('hidden');
      det.toggleAttribute('hidden', !open);
      row.classList.toggle('open', open);
      row.setAttribute('aria-expanded', String(open));
    };
    row.addEventListener('click', toggle);
    row.addEventListener('keydown', e => { const k = (e as KeyboardEvent).key; if (k === 'Enter' || k === ' ') { e.preventDefault(); toggle(); } });
  });
}

/** The findings table's columns, as list_findings names them. */
const FINDING_SORTS = ['severity', 'issue', 'url', 'clicks', 'impressions', 'impact'];
const FINDING_CSV_HEAD = ([['Issue', 'text'], ['Severity', 'text'], ['URL', 'url'], ['What was found', 'text'], ['Clicks', 'num'], ['Impressions', 'num'], ['Average position', 'position'], ['Priority', 'num'], ['Fix', 'text']] as const).map(([label, kind]) => ({ label, kind }));
const findingCsvRow = (f: FindingRow): unknown[] => {
  const rec = safeJson(f.recommendation), t = safeJson(f.traffic_at_risk);
  return [rec.title ?? f.check_id, SEV_LABEL[f.severity] ?? f.severity, f.url_key ?? '', evidenceSummary(safeJson(f.evidence) as Record<string, unknown>), t.clicks ?? null, t.impressions ?? null, t.position ? Number(t.position.toFixed(1)) : null, Number(f.priority.toFixed(3)), rec.text ?? ''];
};

/** Opens one check in the jobs view (the Summary's "Do this first"). */
let openCheck: ((checkId: string) => void) | null = null;
/** Issues by job, and a note when the site was crawled after the audit ran. */
function renderIssueJobs(data: DashboardData): void {
  const el = $('jobs'), fc = data.findings;
  const crawled = data.freshness?.shownCrawl?.at, audited = fc?.finishedAt;
  const at = (s: string): number => Date.parse(/[TZ]/.test(s) ? s : `${s.replace(' ', 'T')}Z`);
  $('issuesStale').innerHTML = crawled && audited && at(crawled) > at(audited)
    ? `<div class="sum-banner">${clickCta('audit', `The site was crawled ${fmtDate(crawled)}, after this audit (${fmtDate(audited)}). Audit again to bring these up to date, free.`)}</div>` : '';
  openCheck = null;
  if (!fc?.byCheck.length) { el.innerHTML = `<p class="muted">${fc ? 'The latest audit found nothing to fix.' : clickCta('audit', 'No audit yet.')}</p>`; return; }
  const maxPrio = Math.max(...fc.top.map(f => f.priority), 0.0001), live = !(window as any).__DASH_FIXTURE__ && !__isExport;
  const draw = (shown: typeof fc, section?: string): void => { openCheck = renderJobs(el, shown, {
    siteUrl: data.siteUrl, live, section, speed: data.speedCauses, call: callServer, downloadCsv,
    table: rows => findingsTableHtml(rows, maxPrio, false), wireTable: wireFindingRows, csvHead: FINDING_CSV_HEAD, csvRow: findingCsvRow,
  }); };
  draw(fc);
  if (live) void issueSections(data.siteUrl, fc, draw, el);
}
/** The issues of one section of the site. Drawn once the server has named the sections. */
async function issueSections(siteUrl: string, fc: NonNullable<DashboardData['findings']>, draw: (f: NonNullable<DashboardData['findings']>, section?: string) => void, el: HTMLElement): Promise<void> {
  const box = $('issuesSection'), ask = async (section: string): Promise<SectionIssues> => (await callServer('section_issues', { siteUrl, section })).structuredContent as SectionIssues;
  box.innerHTML = '';
  let names: string[]; try { names = (await ask('')).sections; } catch { return; } // an older server has no sections
  if (!names.length || currentData?.siteUrl !== siteUrl) return;
  box.innerHTML = sectionPicker(names, siteUrl);
  const pick = box.querySelector('select')!;
  const show = async (name: string): Promise<void> => {
    if (!name) { draw(fc); return; }
    try {
      const mine = new Map((await ask(name)).checks.map(c => [c.check_id, c]));
      if (pick.value !== name) return;
      const byCheck = fc.byCheck.flatMap(c => { const m = mine.get(c.check_id); return m ? [{ ...c, ...m, clicksAtRisk: null, coveragePct: null }] : []; });
      draw({ ...fc, byCheck, recommendations: fc.recommendations.map(r => ({ ...r, checks: r.checks.map(c => ({ ...c, examples: [] })) })) }, name);
      if (!byCheck.length) el.innerHTML = '<p class="muted">The latest audit found nothing to fix in this section.</p>';
    } catch (e) { toast(`Couldn't narrow the list: ${e instanceof Error ? e.message : String(e)}`, 'warn'); }
  };
  pick.onchange = (): void => { rememberSection(siteUrl, pick.value); void show(pick.value); };
  if (pick.value) await show(pick.value);
}
/** Opens a check from the Summary. When the chosen section has none of it, the whole site is shown again. */
function openIssue(id: string): void {
  const pick = document.querySelector<HTMLSelectElement>('#issuesSection select');
  if (pick?.value && !document.querySelector(`#jobs details[data-check="${CSS.escape(id)}"]`)) { pick.value = ''; pick.dispatchEvent(new Event('change')); }
  openCheck?.(id);
}
/** Show the jobs or the flat list. */
function showIssuesView(view: 'grouped' | 'list'): void {
  $('issuesListView').style.display = view === 'list' ? 'block' : 'none';
  $('issuesGroupedView').style.display = view === 'grouped' ? 'block' : 'none';
  document.querySelectorAll<HTMLElement>('#issuesToggle .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.view === view));
}

// Findings: severity count-chips (click to filter) + a prioritised table with a
// priority mini-bar and single-line fix text. Replaces the old non-actionable treemap.
/** A theme change redraws the charts only: open jobs, filters and lists stay as the reader left them. */
let recolouring = false;
function recolour(): void {
  if (!currentData) return;
  recolouring = true;
  try { render(currentData); } finally { recolouring = false; }
}

/** Set by renderFindings: scope the Issues list to an area and/or one check (used by the Summary). */
let issuesFilter: ((f: { area?: string; check?: string }) => void) | null = null;
function renderFindings(fc: DashboardData['findings'], _col: ReturnType<typeof palette>): void {
  const chipsEl = $('sevChips'), tableEl = $('findingsTable');
  if (!fc || !fc.byCheck.length) {
    chipsEl.innerHTML = `<span class="muted">${fc ? 'The latest audit found nothing to fix.' : clickCta('audit', 'No audit yet.')}</span>`;
    tableEl.innerHTML = '';
    $('findingsSummary').textContent = fc ? 'The latest audit found nothing to fix.' : 'No audit findings yet.';
    return;
  }
  const sevCounts: Record<string, number> = {};
  for (const c of fc.byCheck) sevCounts[c.severity] = (sevCounts[c.severity] ?? 0) + c.count;
  const maxPrio = Math.max(...fc.top.map(f => f.priority), 0.0001);
  let active = 'all';
  let area = 'all';
  let check: string | null = null; // set from the Summary's "Do this first"; cleared from the chip

  // Severity health bar - proportion of all findings by severity, at a glance
  const HB_CLASS: Record<string, string> = { crit: 'hb-crit', high: 'hb-high', med: 'hb-med', low: 'hb-low', info: 'hb-low' };
  const hbTotal = SEV_ORDER.reduce((s, x) => s + (sevCounts[x] ?? 0), 0) || 1;
  const healthBar = `<div class="health-bar" role="img" aria-label="Findings by severity">` +
    SEV_ORDER.filter(s => sevCounts[s]).map(s =>
      `<span class="${HB_CLASS[s]}" style="width:${((sevCounts[s] / hbTotal) * 100).toFixed(1)}%" title="${SEV_LABEL[s]}: ${sevCounts[s]}"></span>`).join('') +
    `</div>`;

  // The payload holds the top 50 findings. A filter, or "Show more", asks the server for every
  // matching finding a page at a time (list_findings), so a chip that counts 386 lists 386. With no
  // server (a fixture or an exported report) it filters what it has and says so.
  type Row = typeof fc.top[number];
  const canQuery = !(window as any).__DASH_FIXTURE__ && !!currentData?.siteUrl;
  const PAGE = 100;
  let rows: Row[] = fc.top;
  let rowsTotal = fc.total;
  let loadingRows = false;
  let token = 0;
  let sort: { key: string; column: number; dir: SortChange['dir'] } | null = null;
  const filtered = (): boolean => active !== 'all' || area !== 'all' || !!check;
  const fetchRows = async (offset: number): Promise<void> => {
    const my = ++token;
    loadingRows = true; drawTable();
    try {
      const res = await callServer('list_findings', {
        siteUrl: currentData!.siteUrl, offset, limit: PAGE,
        ...(active !== 'all' ? { severity: active } : {}), ...(area !== 'all' ? { category: area } : {}), ...(check ? { checkId: check } : {}),
        ...(sort ? { sort: sort.key, desc: sort.dir === 'descending' } : {}),
      });
      if (my !== token) return; // a newer filter won
      const page = (res?.structuredContent ?? res) as { total: number; rows: Row[] };
      rows = offset ? rows.concat(page.rows) : page.rows;
      rowsTotal = page.total;
    } catch (e) {
      if (my !== token) return;
      toast(`Couldn’t load the findings (${e instanceof Error ? e.message : String(e)}); showing the top ${fc.top.length} instead`, 'warn');
      rows = fc.top.filter(f => (active === 'all' || f.severity === active) && (area === 'all' || f.category === area) && (!check || f.check_id === check));
      rowsTotal = -1; // unknown: we only have the top 50
    } finally {
      if (my === token) { loadingRows = false; drawTable(); }
    }
  };
  /** Re-read the list for the current filter: from the payload when unfiltered, else the server. */
  const refilter = (): void => {
    if (!filtered() && !(sort && canQuery)) { token++; rows = fc.top; rowsTotal = fc.total; loadingRows = false; drawTable(); return; }
    if (canQuery) { rows = []; void fetchRows(0); return; }
    rows = fc.top.filter(f => (active === 'all' || f.severity === active) && (area === 'all' || f.category === area) && (!check || f.check_id === check));
    rowsTotal = -1; drawTable();
  };

  const drawTable = (): void => {
    // The .grid-virtual class (content-visibility:auto) keeps long lists cheap to render.
    const list = rows;
    const focus = document.getElementById('issuesFocus');
    if (focus) {
      const title = check ? (safeJson((list.find(f => f.check_id === check) ?? fc.top.find(f => f.check_id === check))?.recommendation ?? '').title || check) : '';
      focus.innerHTML = check ? `<span class="focus-chip">Showing one check: ${esc(title)} <button type="button" aria-label="Show all checks">×</button></span>` : '';
      const btn = focus.querySelector('button');
      if (btn) btn.onclick = (): void => { check = null; refilter(); };
    }
    const shown = list.length;
    const more = rowsTotal > shown && canQuery && !loadingRows;
    const countLine = loadingRows && !shown ? '<p class="muted">Loading findings...</p>'
      : rowsTotal < 0 ? `<p class="muted fi-count">Showing ${fmt(shown)} from the 50 highest-priority findings. Open the live dashboard for every finding.</p>`
        : `<p class="muted fi-count">Showing ${fmt(shown)} of ${fmt(rowsTotal)} finding${rowsTotal === 1 ? '' : 's'}${filtered() ? ' matching the filter' : ''}${sort ? '' : ', highest impact first'}.${more ? ` <button type="button" class="link-btn" data-more>Show ${fmt(Math.min(PAGE, rowsTotal - shown))} more (${fmt(rowsTotal - shown)} remaining)</button>` : ''}${loadingRows && shown ? ' Loading...' : ''}</p>`;
    tableEl.innerHTML = shown
      ? healthBar + findingsTableHtml(list, maxPrio) + countLine
      : healthBar + (loadingRows ? countLine : `<p class="muted">No findings match this filter.</p>`);
    tableEl.querySelector<HTMLButtonElement>('[data-more]')?.addEventListener('click', () => { void fetchRows(shown); });
    wireFindingRows(tableEl);
    const table = tableEl.querySelector('table');
    if (!table) return;
    // Until every finding is here, the server sorts the whole list.
    table.toggleAttribute('data-paged', canQuery && (rowsTotal > shown || loadingRows));
    if (sort) showSort(table, sort.column, sort.dir);
    table.addEventListener('sortchange', e => {
      const { column, dir } = (e as CustomEvent<SortChange>).detail;
      sort = { key: FINDING_SORTS[column], column, dir };
      void fetchRows(0);
    });
  };
  // By-area rail: findings per category (whole run), click to scope the table; click again to clear.
  const areaEl = document.getElementById('byArea');
  if (areaEl) {
    const byCat: Record<string, number> = {};
    const bySev: Record<string, Record<string, number>> = {}; // category -> severity -> findings
    for (const c of fc.byCheck) {
      byCat[c.category] = (byCat[c.category] ?? 0) + c.count;
      (bySev[c.category] ??= {})[c.severity] = (bySev[c.category][c.severity] ?? 0) + c.count;
    }
    const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
    const maxC = Math.max(...cats.map(c => c[1]), 1);
    const HBC: Record<string, string> = { crit: 'hb-crit', high: 'hb-high', med: 'hb-med', low: 'hb-low', info: 'hb-low' };
    // Each area's bar is split by severity (the same colours as the health bar), so an area with a
    // few critical issues isn't read as smaller than one with many low ones.
    const stack = (k: string, n: number): string => SEV_ORDER.filter(s => bySev[k]?.[s]).map(s =>
      `<span class="${HBC[s]}" style="width:${((bySev[k][s] / maxC) * 100).toFixed(2)}%" title="${esc(SEV_LABEL[s])}: ${fmt(bySev[k][s])}"></span>`).join('') || `<span style="width:${Math.max(2, (n / maxC) * 100).toFixed(1)}%"></span>`;
    const drawArea = (): void => {
      areaEl.innerHTML = `<h3>By area</h3><div class="hint" style="font-size:13px">Whole run, split by severity; click to scope the list.</div>` + cats.map(([k, n]) =>
        `<button type="button" class="area-row${area === k ? ' active' : ''}" data-area="${esc(k)}" aria-pressed="${area === k}"><div class="ar-top"><span>${esc(categoryLabel(k))}</span><b>${fmt(n)}</b></div>` +
        `<div class="stat-track sev-stack">${stack(k, n)}</div></button>`).join('');
      areaEl.querySelectorAll<HTMLButtonElement>('[data-area]').forEach(b => {
        b.onclick = (): void => { area = area === b.dataset.area ? 'all' : b.dataset.area!; drawArea(); refilter(); };
      });
    };
    drawArea();
    issuesFilter = (f): void => { area = f.area ?? 'all'; check = f.check ?? null; active = 'all'; severityChips.select('all'); drawArea(); refilter(); };
  }
  const severityChips = filterGroup(
    chipsEl,
    [
      { key: 'all', label: 'All', count: fc.total },
      ...SEV_ORDER.filter(s => sevCounts[s]).map(s => ({ key: s, label: SEV_LABEL[s], count: sevCounts[s], variant: s })),
    ],
    key => { active = key; refilter(); },
    'all',
  );
  drawTable();
  $('findingsSummary').textContent = `${fc.total} findings across ${fc.byCheck.length} checks, ranked by impact ÷ effort.`;
}

// KPI tiles come from the display library (lib/kpi.ts: statBlock + kpiGrid).

/** Counts in the menu, so it says what needs attention: open critical issues, else high.
 * Nothing is shown for a source that hasn't run. */
function paintNavBadges(data: DashboardData): void {
  const set = (panel: string, text: string | null, cls: string, title: string): void => {
    const btn = document.querySelector<HTMLButtonElement>(`.tab-btn[data-panel="${panel}"]`);
    if (!btn) return;
    btn.querySelector('.nav-badge')?.remove();
    if (!text) return;
    const b = document.createElement('span');
    b.className = `nav-badge ${cls}`; b.textContent = text; b.title = title;
    btn.appendChild(b);
  };
  const sev: Record<string, number> = {};
  for (const c of data.findings?.byCheck ?? []) sev[c.severity] = (sev[c.severity] ?? 0) + c.count;
  if (sev.crit) set('issues', fmt(sev.crit), 'nb-crit', `${sev.crit} critical issue${sev.crit === 1 ? '' : 's'} in the latest audit`);
  else if (sev.high) set('issues', fmt(sev.high), 'nb-high', `${sev.high} high-severity issue${sev.high === 1 ? '' : 's'} in the latest audit`);
  else set('issues', null, '', '');
}

/** What depends on where the page runs (browser with Actions, in chat, exported file), not on the data. */
function applyMode(data: DashboardData): void {
  const mode = getCtaMode();
  document.querySelectorAll<HTMLElement>('[data-actions-only]').forEach(el => { el.hidden = mode !== 'actions'; });
  $('empty').textContent = mode === 'actions' ? 'No data yet. Crawl the site and sync its search data to begin.'
    : mode === 'ask' ? `No data yet. Ask Claude: Refresh ${promptTarget(data.siteUrl)} (sync Search Console and crawl the site).`
      : 'No data in this report.';
  // The free AI signals are in the payload, so the AI visibility tab has them in every mode.
  const sig = document.getElementById('aiSignals');
  if (sig) sig.innerHTML = aiSignalsHtml(data);
  renderAiSearch(data);
  // In chat, a click on a keyword bar runs paid lookups: say so where the click is offered.
  const cost = document.getElementById('kwCostHint');
  if (cost) cost.textContent = __embedded && data.apiKeys?.dataforseo ? ' (paid DataForSEO lookups, about $0.09)' : '';
  // An exported report can't fetch: the Market tab (the DataForSEO overview) and Content research
  // (live lookups) would be empty pages, so they are left out of the menu.
  if (__isExport) for (const p of ['market', 'research']) {
    const b = document.querySelector<HTMLElement>(`.tab-btn[data-panel="${p}"]`);
    if (b) b.hidden = true;
  }
}

function render(data: DashboardData): void {
  $('loading').style.display = 'none';
  applyMode(data);
  paintNavBadges(data);
  renderSideFreshness(data); // the sidebar lives outside #content: show job status even with no GSC data
  if (data.empty || !data.summary) {
    // No Search Console yet. With a crawl or an audit the Summary still has plenty to say (health,
    // issues, changes, AI readiness, coverage) and Issues & fixes works; the GSC-driven tabs are
    // disabled with the reason, instead of rendering zeros.
    const crawlSide = !!(data as any).coverage?.crawlPages || !!data.findings;
    if (!crawlSide) { if (__sacWeb) { noData(data.siteUrl); return; } $('empty').style.display = 'flex'; return; }
    renderCrawlOnly(data);
    return;
  }
  document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach(b => { b.disabled = false; b.removeAttribute('title'); });
  $('content').style.display = 'block';
  $('site').textContent = data.siteUrl;
  $('site').title = data.siteUrl;
  const dr = data.dateRange;
  $('range').textContent = dr?.maxDate ? `to ${fmtDate(dr.maxDate)}` : '';
  applyWindowLabels();
  // Trailing unfinalised GSC days are excluded upstream (gscFreshness); the range already
  // states the end date - no visible caveat (hover-only explanation for the curious).
  if (dr && dr.trimmedDays && dr.trimmedDays > 0 && dr.rawMaxDate) {
    $('range').title = `Data to ${fmtDate(dr.maxDate)}; the last ${dr.trimmedDays} day${dr.trimmedDays > 1 ? 's' : ''} of Search Console data aren’t final yet and are excluded.`;
  }

  const c = data.summary.current, p = data.summary.prior;
  // The window's daily series for the KPI sparklines (tail of the 90-day rankTrend).
  const spark = (data.rankTrend ?? []).slice(-Math.min(winDays, 90));
  const sClicks = spark.map(d => d.clicks);
  const sImpr = spark.map(d => d.impressions);
  const sCtr = spark.map(d => d.impressions ? d.clicks / d.impressions : 0);
  const sPos = spark.map(d => d.position).filter(v => v > 0);
  $('metrics').outerHTML = kpiGrid([
    // p is null when the prior window isn't held: each tile then says "no prior", never a change from 0.
    { label: 'Clicks', value: fmtCompact(c.clicks), changeHtml: countDelta(c.clicks, p?.clicks ?? null), spark: sClicks },
    { label: 'Impressions', value: fmtCompact(c.impressions), changeHtml: countDelta(c.impressions, p?.impressions ?? null, 'impression'), spark: sImpr },
    p ? { label: 'Click rate (CTR)', value: `${(c.ctr * 100).toFixed(1)}%`, change: pctChg(c.ctr, p.ctr), spark: sCtr } : { label: 'Click rate (CTR)', value: `${(c.ctr * 100).toFixed(1)}%`, changeHtml: NO_PRIOR_HTML, spark: sCtr },
    // A rank's change is shown in positions, never as a % of the rank (#68 real-data fix).
    { label: 'Average position', value: c.position.toFixed(1), changeHtml: rankDelta(c.position, p?.position ?? null), lowerIsBetter: true, spark: sPos },
  ]).replace('<div class="metrics">', '<div class="metrics" id="metrics">');

  const col = palette();
  // Axis discipline (brief #4): whisper dashed gridlines; numeric axes get M/k labels.
  const axis = axisDefaults(col);
  const axisNum = axisDefaults(col, { numeric: true });

  // The Summary (landing view), the crawl-health header + status mix, and the Search performance
  // trend + top tables (the last two moved from the retired Overview).
  const octx: OverviewCtx = { wrap, col, shortPath, safeJson };
  renderSummary(data, summaryCtx(col));
  renderSearchTop(data, octx);
  renderHealthTop(data, octx);
  renderFieldCwv(data, { wrap, col });
  startCrawlExplorer(data.siteUrl);

  renderBrandedSplit(data);
  // Audit findings - severity filter chips + prioritised table, then the categorised report
  if (!recolouring) { renderFindings(data.findings, col); renderIssueJobs(data); }
  renderTopicClusters(data);
  buildExportBar(data);

  // 0) Equity vs reality - template mismatch (bars) + per-URL scatter (the architecture flagship)
  const crawled = (data.crawlHealth?.totalPages ?? 0) > 0;
  const mm = data.templateMismatch ?? [];
  if (mm.length) {
    const labels = mm.map(m => m.template).reverse();
    wrap('mismatchChart').setOption({
        grid: { left: labelW(120) + 14, right: 24, top: 32, bottom: 30 },
      legend: { top: 0, type: 'scroll', textStyle: { color: col.text, fontSize: 13 } },
      tooltip: { ...tooltipDefaults(col), axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => v + '%' },
      xAxis: { type: 'value', name: '% share', max: 100, ...axis },
      yAxis: { type: 'category', data: labels, ...catAxis(axis, 120) },
      series: [
        { name: 'Internal equity', type: 'bar', data: mm.map(m => m.iprPct).reverse(), itemStyle: { color: col.teal } },
        { name: 'Organic traffic', type: 'bar', data: mm.map(m => m.trafficPct).reverse(), itemStyle: { color: col.main } },
      ],
    });
    const sink = mm.find(m => m.iprPct >= 10 && m.trafficPct < m.iprPct * 0.3);
    $('mismatchSummary').textContent = sink
      ? `/${sink.template}/ absorbs ${sink.iprPct}% of internal equity but drives ${sink.trafficPct}% of traffic - equity flowing into a dead end.`
      : 'Internal equity share vs organic traffic share, by template.';
  } else {
    wrap('mismatchChart').setEmpty(crawled ? 'No indexable 200 page in the crawl to group by template' : 'Not crawled yet.', col, crawled ? '' : ctaButton('crawl'));
    $('mismatchSummary').textContent = actionTo('crawl', 'to see equity flow by template.');
  }

  // 0b) Internal link explorer - folder-to-folder iPR flow as a bipartite Sankey.
  // Left nodes are sources ("x →"), right nodes targets ("→ x"): bipartite by construction,
  // so mutual flows (blog→products AND products→blog) can never form the cycles ECharts rejects.
  const lf = data.linkFlows;
  const lfCard = document.getElementById('linkFlowsCard');
  if (lfCard) lfCard.style.display = lf?.flows?.length ? '' : 'none';
  if (lf?.flows?.length) {
    const nodes = [
      ...lf.sources.map(s => ({ name: `${s} →`, itemStyle: { color: col.main } })),
      ...lf.targets.map(t => ({ name: `→ ${t}`, itemStyle: { color: col.teal } })),
    ];
    wrap('linkFlowsChart').setOption({
        tooltip: { ...tooltipDefaults(col), trigger: 'item', valueFormatter: (v: number) => `${v}% of the site's link value` },
      series: [{
        type: 'sankey',
        left: 12, right: 110, top: 16, bottom: 16,
        nodeGap: 14,
        emphasis: { focus: 'adjacency' },
        lineStyle: { color: 'gradient', opacity: 0.35 },
        label: { color: col.text, fontSize: 13 },
        data: nodes,
        links: lf.flows.map(f => ({ source: `${f.source} →`, target: `→ ${f.target}`, value: f.value })),
      }],
    });
    const top = lf.flows[0];
    $('linkFlowsSummary').textContent = `${lf.flows.length} folder-to-folder equity flows; largest: ${top.source} into ${top.target} (${top.value}% of the site's link value).`;
  }

  const sc = data.equityScatter ?? [];
  const bucketColor: Record<string, string> = { content: col.main, category: col.teal, homepage: col.categorical[2], other: col.muted };
  const scGroups: Record<string, { value: number[]; id: string }[]> = {};
  for (const pt of sc) (scGroups[pt.t] ??= []).push({ value: [pt.x, Math.max(1, pt.y)], id: pt.u }); // max(1) keeps the log axis valid
  if (sc.length) {
    wrap('scatterChart').setOption({
        grid: { left: 60, right: 24, top: 52, bottom: 48 },
      legend: { top: 0, right: 0, textStyle: { color: col.text, fontSize: 13 } },
      tooltip: { ...tooltipDefaults(col, 'item'), formatter: (p: any) => `${esc(shortPath(p.data.id, 44))}<br/>iPR ${p.value[0]} · ${fmt(p.value[1])} impressions` },
      xAxis: { type: 'value', name: 'internal PageRank', min: 0, max: 100, ...axis },
      yAxis: { type: 'log', name: 'impressions', ...axisNum },
      dataZoom: [{ type: 'inside', xAxisIndex: 0, filterMode: 'none' }, { type: 'inside', yAxisIndex: 0, filterMode: 'none' }],
      series: Object.entries(scGroups).map(([t, pts]) => ({ name: t, type: 'scatter', symbolSize: t === 'category' ? 9 : 7, itemStyle: { color: bucketColor[t] ?? col.muted, opacity: 0.6 }, emphasis: { itemStyle: { opacity: 1, borderColor: col.text, borderWidth: 1.5 } }, data: pts })),
    });
    // Click a point to open that page in a new tab (consistent with the structure map).
    wrap('scatterChart').on('click', (p: any) => { if (p?.data?.id) openExternal(linkHost, p.data.id); });
    $('scatterSummary').textContent = `${sc.length} URLs by internal PageRank and impressions; bottom-right = high-authority pages earning no traffic. Scroll to zoom, click a point to open the page.`;
  } else {
    wrap('scatterChart').setEmpty(crawled ? `No page has iPR 15+ or 5+ impressions in the last ${winDays} days to plot` : 'Not crawled yet.', col, crawled ? '' : ctaButton('crawl'));
    $('scatterSummary').textContent = actionTo('crawl', 'to see the equity map.');
  }

  // 0c) Crawl network (the signature visual): the internal link skeleton of the highest-equity
  // pages as a force graph. Node size = iPR; colour = health. Shared with the Overview preview.
  const sg = data.structureGraph;
  const sgCard = document.getElementById('structureCard');
  if (sgCard) sgCard.style.display = sg?.nodes?.length ? '' : 'none';
  const drawFullNetwork = (): void => {
    if (!drawNetwork(data, octx, 'structureChart', { compact: false })) return;
    wrap('structureChart').on('click', (p: any) => {
      if (p?.dataType !== 'edge' && p?.data?.id) openExternal(linkHost, p.data.id);
    });
  };
  if (sg?.nodes?.length) {
    const broken = sg.nodes.filter((n: any) => n.status == null || n.status >= 300).length;
    const iso: any[] = (sg as any).isolated ?? [];
    $('structureNote').innerHTML = iso.length
      ? `<div class="net-iso"><h3>Pages with no in-content links to or from the pages above (${iso.length})</h3><ul>${iso.map(n =>
        `<li><span title="${esc(n.id)}">${esc(shortPath(n.id, 44))}</span><span>${n.inlinks ? `${fmt(n.inlinks)} internal link${n.inlinks === 1 ? '' : 's'} in, ${n.bodyInlinks ? `${fmt(n.bodyInlinks)} in content` : 'menus and footer only'}` : 'no internal links in'}</span></li>`).join('')}</ul></div>`
      : '';
    $('structureSummary').textContent = `Internal link skeleton of the top ${sg.nodes.length} pages by internal PageRank (of ${fmt(sg.totalPages)} crawled); node size = iPR, ${broken} broken or redirected. Scroll to zoom, drag to pan, click a node to open the page.`;
    const networkVisible = !!document.querySelector('.tab-panel.active[data-panel="architecture"]');
    if (networkVisible) { pendingNetworkDraw = null; drawFullNetwork(); } else pendingNetworkDraw = drawFullNetwork;
  } else {
    pendingNetworkDraw = null;
    $('structureNote').innerHTML = '';
    $('structureSummary').textContent = actionTo('crawl', 'to map your internal link structure.');
  }

  // 0d) Security / HTTPS coverage (V2) - header coverage bars, status-coloured (grey the context,
  // red/amber the gaps). Site-wide headers read as 100% / 0%; partials show the real share.
  const sec = data.securityCoverage;
  const secCard = document.getElementById('securityCard');
  if (secCard) secCard.style.display = sec && sec.total ? '' : 'none';
  if (sec && sec.total) {
    const hs = sec.headers.slice().reverse();
    const pct = hs.map(h => Math.round((h.present / sec.total) * 100));
    const barColor = (p: number) => p >= 95 ? col.success : p >= 50 ? col.warning : col.danger;
    wrap('securityChart').setOption({
        grid: { left: labelW(220) + 12, right: 48, top: 8, bottom: 30 },
      tooltip: { ...tooltipDefaults(col), axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => `${v}% of pages` },
      xAxis: { type: 'value', max: 100, name: '% of pages', ...axis },
      yAxis: { type: 'category', data: hs.map(h => h.label), ...catAxis(axis, 220) },
      series: [{ type: 'bar', barWidth: 15, data: pct.map(p => ({ value: p, itemStyle: { color: barColor(p) } })), label: { show: true, position: 'right', formatter: (p: any) => sharePct(hs[p.dataIndex].present, sec.total), color: col.muted, fontSize: 13 } }],
    });
    const missing = sec.headers.filter(h => h.present / sec.total < 0.95).map(h => h.label.replace(/ \(.*\)/, ''));
    $('securitySummary').textContent = (missing.length ? `Missing or partial: ${missing.join(', ')}.` : 'All key security headers present across crawled pages.') + (sec.mixedContent ? ` ${sec.mixedContent} pages load mixed content.` : '');
  }

  // 0e) Structured-data coverage (V2) - the JSON-LD @type footprint across crawled pages.
  const sch = data.schemaCoverage;
  const schCard = document.getElementById('schemaCard');
  if (schCard) schCard.style.display = sch && sch.types.length ? '' : 'none';
  if (sch && sch.types.length) {
    const t = sch.types.slice().reverse();
    wrap('schemaChart').setOption({
        grid: { left: labelW(160) + 12, right: 56, top: 8, bottom: 30 },
      tooltip: { ...tooltipDefaults(col), axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => `${fmt(v)} pages` },
      xAxis: { type: 'value', name: 'pages', ...axisNum },
      yAxis: { type: 'category', data: t.map(x => x.type), ...catAxis(axis, 160) },
      series: [{ type: 'bar', barWidth: 14, itemStyle: { color: col.main }, data: t.map(x => x.pages), label: { show: true, position: 'right', formatter: (p: any) => fmt(p.value), color: col.muted, fontSize: 13 } }],
    });
    $('schemaSummary').textContent = `${fmt(sch.pagesWithSchema)} of ${fmt(sch.totalPages)} crawled pages carry structured data, across ${sch.types.length}${sch.types.length >= 12 ? '+' : ''} rich-result types.`;
  }

  // 0f) GSC index coverage (V2) - coverage-state distribution from URL Inspection.
  const ic = data.indexCoverage;
  const icCard = document.getElementById('indexCoverageCard');
  if (icCard) icCard.style.display = ic && ic.states.length ? '' : 'none';
  if (ic && ic.states.length) {
    const s = ic.states.slice().reverse();
    $('indexCoverageChart').style.height = `${Math.max(120, s.length * 34 + 56)}px`;
    const stateColor = (st: string) => (/indexed/i.test(st) && !/not indexed/i.test(st)) ? col.success
      : /redirect|error|not found|excluded|noindex|not indexed|blocked|soft 404/i.test(st) ? col.danger : col.warning;
    wrap('indexCoverageChart').setOption({
        grid: { left: labelW(290) + 12, right: 56, top: 8, bottom: 30 },
      tooltip: { ...tooltipDefaults(col), axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => `${fmt(v)} URLs` },
      xAxis: { type: 'value', name: 'URLs', ...axisNum },
      yAxis: { type: 'category', data: s.map(x => x.state), ...catAxis(axis, 290) },
      series: [{ type: 'bar', barWidth: 15, data: s.map(x => ({ value: x.count, itemStyle: { color: stateColor(x.state) } })), label: { show: true, position: 'right', formatter: (p: any) => fmt(p.value), color: col.muted, fontSize: 13 } }],
    });
    $('indexCoverageSummary').textContent = `${fmt(ic.indexed)} of ${fmt(ic.total)} inspected URLs indexed${ic.canonicalMismatch ? `; ${ic.canonicalMismatch} with a Google-vs-declared canonical mismatch` : ''}.`;
  }

  // 0g) Redirect chains (V2) - multi-hop redirects captured during the crawl.
  const rc = data.redirectChains;
  const rcCard = document.getElementById('redirectsCard');
  if (rcCard) rcCard.style.display = rc && rc.chains.length ? '' : 'none';
  if (rc && rc.chains.length) {
    const hostOf = (u: string): string => { try { return new URL(u).host; } catch { return ''; } };
    const dest = (from: string, to: string): string => (hostOf(to) && hostOf(to) !== hostOf(from) ? to.replace(/^https?:\/\//, '') : shortPath(to, 46));
    const rows = rc.chains.map(c => `<tr><td class="url" title="${esc(c.from)}">${esc(shortPath(c.from, 46))}</td><td class="url" title="${esc(c.to)}">${esc(dest(c.from, c.to))}</td><td class="num">${c.status}</td><td class="num">${c.hops}</td></tr>`);
    $('redirectsTable').innerHTML = tableHtml(['From', 'To', 'Status', 'Hops'], rows);
    $('redirectsSummary').textContent = `${fmt(rc.total)} redirecting URL${rc.total === 1 ? '' : 's'} captured during the crawl.`;
  }

  // 0h) Core Web Vitals (V2) - lab CWV, worst pages first.
  const cwv = data.cwvCoverage;
  const cwvCard = document.getElementById('cwvCard');
  if (cwvCard) cwvCard.style.display = cwv && cwv.worst.length ? '' : 'none';
  if (cwv && cwv.worst.length) {
    const rows = cwv.worst.map(w => `<tr><td class="url" title="${esc(w.url)}">${esc(shortPath(w.url, 42))}</td><td class="num">${w.perf}</td><td class="num">${(w.lcpMs / 1000).toFixed(1)} s</td><td class="num">${w.cls.toFixed(3)}</td><td class="num">${fmt(w.tbtMs)} ms</td></tr>`);
    $('cwvTable').innerHTML = tableHtml(['Page', 'Perf', 'LCP', 'CLS', 'TBT'], rows);
    $('cwvSummary').textContent = `${fmt(cwv.pages)} pages measured. Passing: LCP ${sharePct(cwv.passLcp, cwv.pages)}, CLS ${sharePct(cwv.passCls, cwv.pages)}, TBT ${sharePct(cwv.passTbt, cwv.pages)}.`;
  }

  // 0i) Hreflang / international (V2) - declared languages by page count.
  const hl = data.hreflangCoverage;
  const hlCard = document.getElementById('hreflangCard');
  if (hlCard) hlCard.style.display = hl && hl.langs.length ? '' : 'none';
  if (hl && hl.langs.length) {
    const l = hl.langs.slice().reverse();
    wrap('hreflangChart').setOption({
        grid: { left: labelW(90) + 12, right: 56, top: 8, bottom: 30 },
      tooltip: { ...tooltipDefaults(col), axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => `${fmt(v)} pages` },
      xAxis: { type: 'value', name: 'pages', ...axisNum },
      yAxis: { type: 'category', data: l.map(x => x.lang), ...catAxis(axis, 90) },
      series: [{ type: 'bar', barWidth: 14, itemStyle: { color: col.categorical[7] }, data: l.map(x => x.pages), label: { show: true, position: 'right', formatter: (p: any) => fmt(p.value), color: col.muted, fontSize: 13 } }],
    });
    $('hreflangSummary').textContent = `${fmt(hl.pagesWithHreflang)} of ${fmt(hl.totalPages)} pages declare hreflang, across ${hl.langs.length} languages.`;
  }

  // 0j) AI answerability (V2) - weakest extractable-answer pages first.
  const ans = data.answerability;
  const ansCard = document.getElementById('answerabilityCard');
  if (ansCard) ansCard.style.display = ans && ans.pages.length ? '' : 'none';
  if (ans && ans.pages.length) {
    const rows = ans.pages.map(p => `<tr><td class="url" title="${esc(p.url)}">${esc(shortPath(p.url, 38))}</td><td>${esc(p.query ?? '-')}</td><td class="num" style="color:${p.score < 3 ? 'var(--intent-danger)' : 'var(--intent-success)'}">${p.score.toFixed(2)}</td><td class="num">${fmt(p.impr)}</td></tr>`);
    $('answerabilityTable').innerHTML = tableHtml(['Page', 'Top query', 'Passage score', 'Impressions'], rows);
    $('answerabilitySummary').textContent = `${fmt(ans.scored)} pages scored; ${fmt(ans.weak)} weak (score under 3: no passage answers the query plainly).`;
  }

  // 0k) Entity & topic graph (V2) - Wikidata entities + subclass/part-of edges (force graph).
  const eg = data.entityGraph;
  const egCard = document.getElementById('entitiesCard');
  if (egCard) egCard.style.display = eg && eg.nodes.length ? '' : 'none';
  if (eg && eg.nodes.length) {
    const maxP = Math.max(...eg.nodes.map(n => n.pages), 1);
    const gnodes = eg.nodes.map(n => ({ id: n.qid, name: n.label, symbolSize: 8 + Math.round((n.pages / maxP) * 24), value: n.pages,
      label: n.pages >= Math.max(2, maxP * 0.5) ? { show: true, formatter: n.label, color: col.muted, fontSize: 13 } : { show: false } }));
    wrap('entitiesChart').setOption({
        tooltip: { ...tooltipDefaults(col, 'item'), formatter: (p: any) => p.dataType === 'edge' ? '' : `${esc(p.data.name)}<br/>${fmt(p.data.value)} pages` },
      series: [{
        type: 'graph', layout: 'force', roam: true,
        force: { repulsion: 120, edgeLength: [40, 140], gravity: 0.06 },
        data: gnodes,
        links: eg.edges.map(e => ({ source: e.source, target: e.target })),
        itemStyle: { color: col.main, borderColor: col.surface, borderWidth: 1 },
        lineStyle: { color: col.border, width: 0.8, opacity: 0.6, curveness: 0.1 },
        emphasis: { focus: 'adjacency', lineStyle: { color: col.main, width: 1.3, opacity: 0.95 }, label: { show: true } },
        label: { position: 'right' },
      }],
    });
    $('entitiesSummary').textContent = `${fmt(eg.total)} entities resolved across your pages, ${fmt(eg.edges.length)} relationships.`;
  }

  // 0a) Agent readiness panel (populated by check_agent_readiness; live probe, persisted)
  const ar = data.agentReadiness;
  // Never checked: the card above already says so.
  const agentCard = document.getElementById('agentCard');
  if (agentCard) agentCard.hidden = !ar;
  if (ar) {
    const items = ar.checks.map(c => `<div class="ar-check">
      <span class="${c.present ? 'ar-ok' : 'ar-no'}" style="min-width:14px;font-weight:600">${c.present ? icons.check : icons.x}</span>
      <span style="flex:1">${esc(c.label)}${c.present && c.detail ? ` <span style="color:var(--text-muted)">- ${esc(c.detail)}</span>` : ''}</span>
      ${c.present ? '' : `<span class="ar-fix" style="max-width:48%;text-align:right">${esc(c.fix)}</span>`}</div>`).join('');
    $('agentPanel').innerHTML = `<div class="ar-checks">${items}</div>`;
  } else {
    $('agentPanel').innerHTML = `<p class="muted">${clickCta('readiness', 'Not checked yet.')}</p>`;
  }

  // 0b) Cannibalisation braids - per contested query, competing URLs' weekly position over time
  const cann = data.cannibalisation ?? [];
  const cannSel = $('cannSelect') as HTMLSelectElement;
  if (cann.length) {
    cannSel.innerHTML = cann.map((q, i) => `<option value="${i}">${esc(q.query)} (${q.urls.length} URLs)</option>`).join('');
    // Categorical spectrum for the colliding lines (concrete hex for the canvas).
    const brand = col.categorical.slice(0, 3);
    const drawBraid = (qi: number): void => {
      const q = cann[qi];
      const top = q.urls.slice(0, 3); // only the real contenders - not a spaghetti of every URL
      const weeks = [...new Set(top.flatMap(u => u.points.map(p => p.week)))].sort();
      const maps = top.map(u => new Map(u.points.map(p => [p.week, p.position])));
      // Crossover dots: the week the leader changed (one URL overtook another) - the whole point.
      const crossovers: [string, number][] = [];
      for (let a = 0; a < maps.length; a++) {
        for (let b = a + 1; b < maps.length; b++) {
          let prevSign = 0;
          for (const w of weeks) {
            const pa = maps[a].get(w), pb = maps[b].get(w);
            if (pa == null || pb == null) continue;
            const sign = Math.sign(pa - pb);
            if (sign !== 0 && prevSign !== 0 && sign !== prevSign) crossovers.push([w, (pa + pb) / 2]);
            if (sign !== 0) prevSign = sign;
          }
        }
      }
      const lines = top.map((u, ui) => ({
        // Lines break on missing weeks (null-vs-zero discipline) - a gap is "not seen", not rank 0.
        name: shortPath(u.url), type: 'line', smooth: true, connectNulls: false, showSymbol: false,
        lineStyle: { width: 2.5, color: brand[ui % brand.length] }, itemStyle: { color: brand[ui % brand.length] },
        data: weeks.map(w => maps[ui].get(w) ?? null),
      }));
      wrap('cannChart').setOption({
            grid: { left: 48, right: 16, top: 60, bottom: 30 },
        legend: { top: 0, type: 'scroll', textStyle: { color: col.text, fontSize: 13 } },
        tooltip: tooltipDefaults(col),
        xAxis: { type: 'category', data: weeks, boundaryGap: false, ...axis, axisLabel: { ...axis.axisLabel, formatter: (v: string) => fmtWeek(v), hideOverlap: true } },
        yAxis: { type: 'value', name: 'rank (1 = top)', nameLocation: 'start', inverse: true, min: (v: any) => Math.max(1, Math.floor(v.min) - 1), max: (v: any) => Math.ceil(v.max) + 1, ...axis },
        series: [
          ...lines,
          { name: 'Google switched winner', type: 'scatter', data: crossovers, symbolSize: 11,
            itemStyle: { color: col.text, borderColor: col.surface, borderWidth: 2 }, z: 6,
            tooltip: { trigger: 'item', formatter: (p: any): string => `Leader changed (week ${p.value[0]})` } },
        ],
      });
    };
    drawBraid(0);
    cannSel.onchange = (): void => drawBraid(Number(cannSel.value));
    $('cannSummary').textContent = `${cann.length} contested queries; each line is a competing URL's weekly rank (top = winning). A dot marks the week Google switched which URL it favours.`;
  } else {
    cannSel.innerHTML = '';
    wrap('cannChart').setEmpty('No cannibalisation detected', col);
    $('cannSummary').textContent = 'No contested queries found.';
  }

  // 0d) Top internally-linked pages with their current status code (a non-200 high up = equity leak)
  const tlp = data.topLinkedPages ?? [];
  $('topLinkedTable').innerHTML = tlp.length
    ? tableHtml(['URL', 'Internal links in', 'Status', 'Indexable'], tlp.map(p =>
      `<tr><td class="url" title="${esc(p.url)}">${esc(shortPath(p.url))}</td><td class="num">${fmt(p.inlinks)}</td><td>${statusBadge(p.status)}</td><td>${p.indexable ? icons.check : `${icons.x} ${esc(p.reason || '')}`}</td></tr>`))
    : (crawled ? '<p class="muted">No internal page in the crawl has an internal link in.</p>' : `<div class="empty-state">${clickCta('crawl', 'Not crawled yet.')}</div>`);
  // status null = not fetched (rate limited, #54) or robots-blocked: unknown, not a broken page.
  const tlpBroken = tlp.filter(p => p.status != null && p.status !== 200).length;
  $('topLinkedSummary').textContent = `Top ${tlp.length} internally-linked pages by inlink count; ${tlpBroken} return a non-200 status.`;

  // 0e) Site health - stat bars as EChartWrapper configs (brief: no DOM/SVG chart
  // primitives - even stat bars go through the wrapper).
  {
    const ch = data.crawlHealth;
    // Tone (bar colour) rides on each data row - assigned in dashboardData where the bucket's
    // meaning is known, never inferred from label text here.
    const toneColor: Record<string, string> = { ok: col.green, warn: col.amber, bad: col.red, muted: col.grey };
    const sfBars = (id: string, rows: { label: string; count: number; tone?: string }[] | undefined, base: number, none = 'None in this crawl.'): void => {
      const el = $(id);
      if (!rows?.length || base <= 0) {
        chartsReg.get(id)?.dispose(); chartsReg.delete(id);
        el.style.height = '';
        el.innerHTML = `<div class="sf-empty">${base > 0 ? none : clickCta('crawl', 'Nothing to show yet.')}</div>`;
        return;
      }
      if (el.querySelector('.sf-empty')) el.innerHTML = '';
      const rev = rows.slice().reverse(); // horizontal bars read top-down
      el.classList.add('sf-chart');
      // Long labels wrap onto two lines (the row grows to fit) instead of being cut off.
      const lw = labelW(190);
      const wraps = (l: string): boolean => l.length * 6.6 > lw;
      el.style.height = `${rev.reduce((h, r) => h + (wraps(r.label) ? 38 : 26), 0) + 32}px`;
      const pctOf = (n: number): string => shareText(n, base);
      wrap(id).setOption({
            grid: { left: 8, right: 96, top: 6, bottom: 6, containLabel: true },
        tooltip: { ...tooltipDefaults(col, 'item'), formatter: (p: any) => `${esc(String(rev[p.dataIndex].label))}: ${fmt(p.value)} (${pctOf(p.value)}%)` },
        xAxis: { type: 'value', max: base, show: false },
        yAxis: {
          type: 'category', data: rev.map(r => r.label),
          axisLine: { show: false }, axisTick: { show: false },
          axisLabel: { color: col.text, fontSize: 13, width: lw, overflow: 'break', lineHeight: 14, interval: 0 },
        },
        series: [{
          type: 'bar', barWidth: 8,
          showBackground: true, backgroundStyle: { color: col.grid, borderRadius: 4 },
          itemStyle: { borderRadius: 4, color: (p: any) => toneColor[rev[p.dataIndex].tone ?? ''] ?? col.main }, // a plain count has no tone
          label: {
            show: true, position: 'right', color: col.muted, fontSize: 13,
            formatter: (p: any) => `${fmt(p.value)} · ${pctOf(p.value)}%`,
          },
          data: rev.map(r => r.count),
        }],
      });
    };
    const total = ch?.totalPages ?? 0;
    sfBars('sfCodes', ch?.responseCodes, total);
    sfBars('sfIndexability', ch?.indexability, total);
    sfBars('sfSpeed', ch?.speed, total);
    sfBars('sfSize', ch?.htmlSize, total);
    sfBars('sfDepth', ch?.depth, total);
    sfBars('sfOnPage', ch?.onPage, total, 'No on-page issue on any indexable page.');
    sfBars('sfTitles', ch?.titles, total, 'No indexable page has a missing, duplicate, long or short title.');
    sfBars('sfMetas', ch?.metas, total, 'No indexable page has a missing, duplicate, long or short meta description.');
    // The same limits the audit checks use (core/onPageLimits.ts), named so the counts can be matched.
    $('sfTitlesRule').textContent = total ? `Indexable pages. "Over ${TITLE_MAX_CHARS}" is the audit's title-too-long check.` : '';
    $('sfMetasRule').textContent = total ? `Indexable pages. "Over ${META_DESC_MAX_CHARS}" is the audit's meta-description-length check.` : '';
    const card = (id: string, show: boolean): HTMLElement => { const c = $(id); c.style.display = show ? '' : 'none'; return c; };
    card('sfServerErrorsCard', !!ch?.serverErrors?.length);
    if (ch?.serverErrors?.length) $('sfServerErrors').innerHTML = tableHtml(['URL', 'Status'],
      ch.serverErrors.map(e => `<tr><td class="url" title="${esc(e.url)}">${esc(shortPath(e.url))}</td><td class="num">${e.status}</td></tr>`));
    card('sfSlowCard', !!ch?.slowPages?.length);
    if (ch?.slowPages?.length) $('sfSlow').innerHTML = tableHtml(['URL', 'Response time'],
      ch.slowPages.map(s => `<tr><td class="url" title="${esc(s.url)}">${esc(shortPath(s.url))}</td><td class="num">${fmt(s.ms)} ms</td></tr>`));
    card('sfImagesCard', !!ch?.imageStats);
    if (ch?.imageStats) {
      $('sfImagesHint').textContent = `Sampled ${fmt(ch.imageStats.sampled)} distinct images (header-only - the bytes are never downloaded): ${fmt(ch.imageStats.over100kb)} over 100 KB, ${fmt(ch.imageStats.over300kb)} over 300 KB. Heaviest first; "pages" is how many crawled pages load it.`;
      $('sfImages').innerHTML = ch.largeImages.length
        ? tableHtml(['Image', 'Size', 'Pages'], ch.largeImages.map(i =>
          `<tr><td class="url" title="${esc(i.url)}">${esc(shortPath(i.url))}</td><td class="num">${fmt(i.kb)} KB</td><td class="num">${i.usedOn}</td></tr>`))
        : '<p class="muted">No sampled image over 100 KB. Tidy.</p>';
    }
  }

  // 1) Ranking distribution over time (stacked area) - flagship #1
  const dist = data.rankingDistribution ?? [];
  const bc = bucketColors(col);
  const buckets = [
    { key: 'b1' as const, name: 'Pos 1–3', color: bc[0] },
    { key: 'b2' as const, name: 'Pos 4–10', color: bc[1] },
    { key: 'b3' as const, name: 'Pos 11–20', color: bc[2] },
    { key: 'b4' as const, name: 'Pos 21+', color: bc[3] },
  ];
  // 'ts' group: echarts.connect() unifies crosshair/tooltip across the daily
  // time-series stack (ranking distribution + rank & clicks share the x domain).
  wrap('distChart', 'ts').setOption({
    grid: { left: 52, right: 16, top: 36, bottom: 30 },
    legend: { top: 0, type: 'scroll', textStyle: { color: col.text, fontSize: 13 } },
    tooltip: tooltipDefaults(col),
    xAxis: { type: 'category', data: dist.map(d => d.date), ...axis, axisLabel: { ...axis.axisLabel, formatter: (v: string) => fmtDate(v, true), hideOverlap: true } },
    yAxis: { type: 'value', ...axisNum },
    series: buckets.map(b => ({
      name: b.name, type: 'line', stack: 'imp', showSymbol: false, lineStyle: { width: 0 },
      areaStyle: { opacity: 0.55 }, itemStyle: { color: b.color }, data: dist.map(d => d[b.key]),
    })),
  });
  const last = dist[dist.length - 1];
  const lastTot = last ? last.b1 + last.b2 + last.b3 + last.b4 : 0;
  $('distSummary').textContent = `Impressions by SERP position bucket across ${dist.length} days; latest day ${lastTot} impressions, ${sharePct(last?.b1 ?? 0, lastTot)} in positions 1–3.`;

  // 1b) DataForSEO search visibility over time (rank_history) - reconciled window
  const rh = data.rankHistory ?? [];
  if (rh.length) {
    const rbc = bucketColors(col);
    const rhBuckets = [
      { key: 'pos_1_3' as const, name: 'Pos 1–3', color: rbc[0] },
      { key: 'pos_4_10' as const, name: 'Pos 4–10', color: rbc[1] },
      { key: 'pos_11_20' as const, name: 'Pos 11–20', color: rbc[2] },
      { key: 'pos_21_100' as const, name: 'Pos 21–100', color: rbc[3] },
    ];
    wrap('rankHistChart').setOption({
        axisPointer: { link: [{ xAxisIndex: 'all' }] },
      grid: [{ left: 52, right: 16, top: 54, height: '46%' }, { left: 52, right: 16, top: '76%', bottom: 26 }],
      legend: { top: 0, type: 'scroll', textStyle: { color: col.text, fontSize: 13 } },
      tooltip: tooltipDefaults(col),
      xAxis: [
        { type: 'category', gridIndex: 0, data: rh.map(p => p.period), ...axis, axisLabel: { show: false } },
        { type: 'category', gridIndex: 1, data: rh.map(p => p.period), ...axis, axisLabel: { ...axis.axisLabel, formatter: (v: string) => fmtMonth(v), hideOverlap: true } },
      ],
      yAxis: [
        { type: 'value', gridIndex: 0, name: 'ranking keywords', ...axisNum },
        { type: 'value', gridIndex: 1, name: 'est. traffic volume', ...axisNum, splitNumber: 2 },
      ],
      series: [
        ...rhBuckets.map(b => ({
          name: b.name, type: 'line', stack: 'kw', showSymbol: false, lineStyle: { width: 0 },
          areaStyle: { opacity: 0.55 }, itemStyle: { color: b.color }, data: rh.map(p => p[b.key]),
        })),
        { name: 'ETV', type: 'line', xAxisIndex: 1, yAxisIndex: 1, smooth: true, showSymbol: false, data: rh.map(p => Math.round(p.etv)), lineStyle: { color: col.text, width: 1.75 }, itemStyle: { color: col.text } },
      ],
    });
    $('rankHistSummary').textContent = `DataForSEO ranking keywords by position bucket across ${rh.length} months, with estimated traffic volume.`;
  } else {
    wrap('rankHistChart').setEmpty('No rank history yet.', col, askButton(askClaudePrompt.ranks(promptTarget(data.siteUrl)), 'Copy the request for Claude'));
    $('rankHistSummary').innerHTML = askChip(askClaudePrompt.ranks(promptTarget(data.siteUrl)), 'No DataForSEO rank history yet.');
  }
  const al: any = data.dateAlignment;
  // Only the reconciliation note needs words here; the "no rank history" case is covered by the
  // copy-a-prompt chip in the summary above, so don't repeat the payload note as plain text.
  $('alignNote').textContent = al?.gsc && al?.dataforseo
    ? (al.overlap
      ? `Search Console holds ${fmtDate(al.gsc.start)} to ${fmtDate(al.gsc.end)} (daily) and DataForSEO ${fmtMonth(al.dataforseo.start)} to ${fmtMonth(al.dataforseo.end)} (monthly); they overlap from ${fmtMonth(al.overlap.start)} to ${fmtMonth(al.overlap.end)}.`
      : `No overlap: Search Console ends ${fmtDate(al.gsc.end)}, DataForSEO covers ${fmtMonth(al.dataforseo.start)} to ${fmtMonth(al.dataforseo.end)}.`)
    : '';

  // 2) Rank + clicks over time - two small multiples on one shared x (dataviz: never dual-axis).
  const trend = data.rankTrend ?? [];
  wrap('rankChart', 'ts').setOption({
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    tooltip: tooltipDefaults(col),
    grid: [{ left: 52, right: 16, top: 26, height: '34%' }, { left: 52, right: 16, top: '62%', bottom: 30 }],
    xAxis: [
      { type: 'category', gridIndex: 0, data: trend.map(t => t.date), ...axis, axisLabel: { show: false } },
      { type: 'category', gridIndex: 1, data: trend.map(t => t.date), ...axis, axisLabel: { ...axis.axisLabel, formatter: (v: string) => fmtDate(v, true), hideOverlap: true } },
    ],
    yAxis: [
      { type: 'value', gridIndex: 0, name: 'daily clicks', ...axisNum, splitNumber: 3 },
      { type: 'value', gridIndex: 1, name: 'average position (1 = top)', nameLocation: 'start', inverse: true, scale: true, ...axis, splitNumber: 3 },
    ],
    series: [
      { name: 'clicks', type: 'bar', xAxisIndex: 0, yAxisIndex: 0, data: trend.map(t => t.clicks), itemStyle: { color: col.main, borderRadius: [2, 2, 0, 0] }, barCategoryGap: '30%' },
      // Line breaks on days with no position data (null, never a dive to zero).
      { name: 'average position', type: 'line', xAxisIndex: 1, yAxisIndex: 1, smooth: true, showSymbol: false, connectNulls: false, data: trend.map(t => (t.position > 0 ? Math.round(t.position * 10) / 10 : null)), lineStyle: { color: col.categorical[1], width: 1.75 }, itemStyle: { color: col.categorical[1] } },
    ],
  });
  $('rankSummary').textContent = `Average Google position (higher is better) and daily clicks over ${trend.length} days.`;

  // (Striking-distance now lives in the Opportunities quick-wins matrix - no separate scatter.)

  // 3b) Quick-wins matrix - CTR vs position against the expected-CTR curve, coloured by opportunity
  const qw = data.quickWins ?? [];
  if (qw.length) {
    // The server's click rates by place. Where Google's AI splits them, the two ends are drawn as well.
    const rates = data.clickRates, line = (l: { position: number; rate: number }[] | undefined): [number, number][] => (l ?? []).map(p => [p.position === 11 ? 15 : p.position, Math.round(p.rate * 1000) / 10]);
    const curve = line(rates?.points), split = (rates?.byAi ?? []).filter(g => g.points[0].measured), ends = split.length > 1 ? [split[0], split[split.length - 1]] : [];
    const endName = (g: { group: number }): string => `Usual, ${g.group ? 'mostly' : 'rarely'} in AI`;
    const bub = (v: any) => Math.max(5, Math.min(26, 5 + Math.sqrt(v[2]) * 1.2));
    const SER_NAME: Record<string, string> = { striking: 'Striking distance', snippet: 'Under-clicked', serp: 'Verify (SERP/cannibalisation)', ok: 'On track' };
    const ser = (type: string, color: string, opacity: number) => ({
      name: SER_NAME[type], type: 'scatter', symbolSize: bub, itemStyle: { color, opacity },
      data: qw.filter(q => q.type === type).map(q => [q.position, q.ctr, q.impressions, q.expectedCtr, q.potential, q.query, q.type]),
    });
    wrap('quickWinsChart').setOption({
        grid: { left: 56, right: 24, top: 68, bottom: 52 },
      legend: { top: 0, type: 'scroll', textStyle: { color: col.text, fontSize: 13 }, data: [SER_NAME.striking, SER_NAME.snippet, SER_NAME.serp, SER_NAME.ok, 'Usual click rate', ...ends.map(endName)] },
      tooltip: { ...tooltipDefaults(col, 'item'), formatter: (p: any) => Array.isArray(p.value) ? `${esc(String(p.value[5]))}<br/>position ${p.value[0]} · ${p.value[1]}% click rate (usual ${p.value[3]}%)<br/>${fmt(p.value[2])} impressions${p.value[6] === 'serp' ? '<br/><em>near-zero CTR - likely a SERP feature or cannibalisation; verify before rewriting</em>' : ` · ~${fmt(p.value[4])} clicks recoverable`}` : '' },
      xAxis: { type: 'value', name: 'average position', nameLocation: 'middle', nameGap: 28, min: 0, max: 21, ...axis },
      // A little headroom below 0 so bubbles sitting at 0% CTR don't cover the x-axis labels.
      yAxis: { type: 'value', name: 'Click rate (CTR), %', min: (v: any) => -Math.ceil(v.max * 0.08), ...axis, axisLabel: { ...axis.axisLabel, formatter: (v: number) => (v < 0 ? '' : String(v)) } },
      series: [
        ser('ok', col.grey, 0.28),
        ser('serp', col.categorical[2], 0.6),
        ser('striking', col.main, 0.7),
        ser('snippet', col.teal, 0.7),
        { name: 'Usual click rate', type: 'line', data: curve, lineStyle: { color: col.text, type: 'dashed', width: 1.5, opacity: 0.5 }, symbol: 'none', tooltip: { show: false }, z: 1 },
        ...ends.map((g, i) => ({ name: endName(g), type: 'line' as const, data: line(g.points), lineStyle: { color: col.categorical[i ? 3 : 1], type: 'dotted' as const, width: 1.5 }, itemStyle: { color: col.categorical[i ? 3 : 1] }, symbol: 'none', tooltip: { show: false }, z: 1 })),
      ],
    });
  } else {
    wrap('quickWinsChart').setEmpty(quickWinsEmptyReason({ hasGsc: !!data.summary, plotted: 0, wins: 0 })!, col, data.summary ? '' : ctaButton('sync'));
  }

  // Biggest quick wins table - ranked by recoverable clicks
  const qwTop = qw.filter(q => q.type !== 'ok' && q.potential > 0).slice(0, 20);
  const QW: [string, string][] = [['striking', 'Just off page one: improve the page that ranks'], ['snippet', 'On page one, but few people click: rewrite the title and description']];
  const hasAi = qwTop.some(q => q.aiShare != null || q.aiSeen != null);
  const qwTable = (type: string, title: string): string => {
    const l = qwTop.filter(q => q.type === type);
    return l.length ? `<h3 class="tbl-title">${esc(title)} <span class="muted">${l.length}</span></h3><table class="qw-table"><thead><tr><th>Search</th><th class="num">Clicks to gain${explain('clicks to gain', gainText(winDays))}</th><th class="num">Position</th><th class="num">Impressions</th><th class="num">Click rate (CTR)</th>${hasAi ? `<th class="num">In Google's AI answers${explain('the AI share', AI_TEXT)}</th>` : ''}<th class="num">Usual click rate${explain('the usual click rate', usualRateText(data.clickRates))}</th></tr></thead><tbody>${l.map(q => `<tr><td>${esc(q.query)}</td><td class="num">${fmt(q.potential)}</td><td class="num" data-sort="${q.position}">${placeMoved(q.position, q.prevPosition)}</td><td class="num">${fmt(q.impressions)}</td><td class="num">${q.ctr.toFixed(1)}%</td>${hasAi ? `<td class="num" data-sort="${q.aiShare ?? ''}">${q.aiShare == null ? '-' : `${q.aiShare}%`}${q.aiSeen ? ' <span class="muted">seen</span>' : ''}</td>` : ''}<td class="num">${q.expectedCtr.toFixed(1)}%</td></tr>`).join('')}</tbody></table>` : '';
  };
  // With nothing plotted the matrix's empty state already gives the reason: don't repeat it here.
  $('quickWinsTableCard').style.display = qw.length ? '' : 'none';
  $('quickWinsTable').innerHTML = qwTop.length
    ? QW.map(([k, h]) => qwTable(k, h)).join('') + QW.reduce((l, [k]) => l.filter(q => q.type !== k), qwTop).map(q => q.type).filter((x, i, l) => l.indexOf(x) === i).map(x => qwTable(x, x)).join('')
    : `<p class="muted">${esc(quickWinsEmptyReason({ hasGsc: !!data.summary, plotted: qw.length, wins: 0 }) ?? '')}</p>`;

  // Wikipedia: how many people go there from a search engine for this site's subjects
  const wi = data.wikiInterest ?? [], wikiCard = document.getElementById('wikiCard');
  if (wikiCard) {
    const run = getCtaMode() === 'actions' ? `<a class="btn" href="/research?${new URLSearchParams({ siteUrl: data.siteUrl, view: 'wiki-clicks' })}">${wi.length ? 'Open the report' : 'Run the free report'}</a>` : '';
    wikiCard.hidden = !wi.length && !run;
    $('wikiTable').innerHTML = (wi.length ? tableHtml(['Subject', `Visits from search engines a month${explain('visits from search engines', WIKI_TEXT.visits)}`, `What they click next${explain('the next clicks', WIKI_TEXT.next)}`, 'Month'], wi.slice(0, 10).map(x =>
      `<tr><td>${esc(x.topic)}</td><td class="num" data-sort="${x.search}">${countMoved(x.search, x.was?.search, 'visit')}</td><td>${x.next.slice(0, 3).map(n => `${esc(n.name)} <span class="muted">${fmt(n.clicks)}</span>`).join(', ') || '-'}</td><td>${esc(x.month)}</td></tr>`)) : '<p class="muted">Not looked up yet. It reads Wikipedia\'s own published figures for the subjects you choose.</p>') + (run ? `<p>${run}</p>` : '');
  }

  // Content decay - pages to refresh, ranked by clicks lost
  const decay = data.contentDecay ?? [];
  const decayRows = decay.map(d => {
    const path = esc(shortPath(d.urlKey || ''));
    return `<tr><td class="url" title="${esc(d.urlKey || '')}">${path}</td>` +
      `<td class="num">${fmt(d.prevClicks)}</td><td class="num">${fmt(d.clicks)}</td>` +
      `<td class="num"><span class="impact ${d.dropPct >= 50 ? 'impact-xl' : 'impact-l'}">−${d.dropPct}%</span></td>` +
      `<td class="num">${fmt(d.lost)}</td><td class="num">${fmt(d.impressions)}</td><td class="num" data-sort="${d.position || ''}">${d.position ? placeMoved(d.position, d.prevPosition) : '–'}</td></tr>`;
  }).join('');
  $('contentDecayTable').innerHTML = decay.length
    ? `<table><thead><tr><th>Page</th><th class="num">Was</th><th class="num">Now</th><th class="num">Drop</th><th class="num">Clicks lost</th><th class="num">Impressions</th><th class="num">Position</th></tr></thead><tbody>${decayRows}</tbody></table>`
    : data.pageMovers?.priorHeld === false ? `<p class="muted">The ${winDays} days before are not fully held yet, so there is nothing to compare with.</p>` : `<p class="muted">No significant content decay - no page lost 20%+ of its clicks vs the prior ${winDays} days.</p>`;

  // Market Sizing and Prioritisation (market_sizing tool) - 100% stacked SoV per topic cluster.
  const ms = data.marketSizing;
  const msCard = document.getElementById('marketSizingCard');
  if (msCard) msCard.style.display = ms?.clusters?.length ? '' : 'none';
  if (ms?.clusters?.length) {
    const own = ms.domains[0];
    const clusters = [...ms.clusters].reverse(); // biggest topic at the top of the y axis
    const palette = [...col.categorical.slice(0, 4), col.grey]; // you, then rivals: none of them is good or bad
    wrap('marketSizingChart').setOption({
        grid: { left: labelW(190) + 12, right: 30, top: 30, bottom: 34 },
      legend: { top: 0, type: 'scroll', textStyle: { color: col.text, fontSize: 13 } },
      tooltip: { ...tooltipDefaults(col), valueFormatter: (v: number) => `${v}% share of voice` },
      xAxis: { type: 'value', max: 100, name: '% share of voice (ETV)', nameLocation: 'middle', nameGap: 24, ...axisNum },
      yAxis: { type: 'category', data: clusters.map(c => `${c.head} (${fmt(c.volume)}/mo)`), ...catAxis(axis, 190) },
      series: ms.domains.map((d, i) => ({
        name: d === own ? `${d} (you)` : d,
        type: 'bar', stack: 'sov',
        itemStyle: { color: palette[i % palette.length], opacity: d === own ? 1 : 0.55 },
        data: clusters.map(c => c.sov[d] ?? 0),
      })),
    });
    const lead = ms.clusters.filter(c => c.leader === own).length;
    $('marketSizingSummary').textContent =
      `${fmt(ms.universeKeywords)} keywords, ${fmt(ms.universeVolume)} searches/mo total demand. Overall share of voice: ` +
      ms.domains.map(d => `${d} ${ms.sovByDomain[d]}%`).join(', ') +
      `. You lead ${lead} of ${ms.clusters.length} topic clusters.`;
  }

  // SERP-feature footprint (serp_features tool) - volume-weighted exposure per feature,
  // split by the page-1 ownership proxy. Card hidden until the tool has run.
  const fp = data.serpFootprint;
  const fpCard = document.getElementById('serpFeaturesCard');
  if (fpCard) fpCard.style.display = fp?.features?.length ? '' : 'none';
  if (fp?.features?.length) {
    const feats = [...fp.features].slice(0, 10).reverse(); // reverse: biggest ends up top of the y axis
    const r1 = (n: number): number => Math.round(n * 10) / 10;
    const owned = feats.map(f => r1(f.volumeSharePct * f.page1SharePct / 100));
    const exposed = feats.map(f => r1(f.volumeSharePct * (100 - f.page1SharePct) / 100));
    wrap('serpFeaturesChart').setOption({
        grid: { left: labelW(150) + 12, right: 40, top: 30, bottom: 34 },
      legend: { top: 0, type: 'scroll', textStyle: { color: col.text, fontSize: 13 } },
      tooltip: { ...tooltipDefaults(col), valueFormatter: (v: number) => `${v}% of sampled volume` },
      xAxis: { type: 'value', name: '% of sampled search volume', nameLocation: 'middle', nameGap: 24, ...axisNum },
      yAxis: { type: 'category', data: feats.map(f => f.label), ...catAxis(axis, 150) },
      series: [
        { name: 'You rank page 1', type: 'bar', stack: 'fp', itemStyle: { color: col.green }, data: owned },
        { name: 'Not page 1', type: 'bar', stack: 'fp', itemStyle: { color: col.amber, opacity: 0.55 }, data: exposed },
      ],
    });
    const aio = fp.features.find(f => f.feature === 'ai_overview');
    $('serpFeaturesSummary').textContent =
      `Sample: top ${fmt(fp.sampleKeywords)} keywords by volume (${fmt(fp.sampleVolume)} searches/mo).` +
      (aio ? ` AI Overviews appear on ${aio.volumeSharePct}% of sampled volume; you rank page 1 for ${aio.page1SharePct}% of that.` : '');
  }

  // Cannibalisation - accordion per contested query, expand to the competing URLs
  const cannT = data.cannibalisationTable ?? [];
  $('cannTable').innerHTML = cannT.length
    ? cannT.map(q => {
        const verd = q.verdict === 'split'
          ? '<span class="impact impact-l">Split</span>'
          : '<span class="impact impact-s">Dominant</span>';
        // Cross-type (different page templates competing) is the most actionable - lead with it.
        const cross = q.crossType ? '<span class="impact impact-xl">Cross-type</span>' : '';
        const rows = q.urls.map(u => {
          const path = esc(shortPath(u.url || ''));
          return `<div class="rec-ex"><a class="rec-url" href="${safeHref(u.url)}" title="${esc(u.url || '')}" target="_blank" rel="noopener">${path}</a><span class="cann-type">${esc(u.template)}</span><span class="rec-ex-detail">position ${u.position}</span><span class="rec-ex-traf">${fmt(u.clicks)} clicks · ${fmt(u.impressions)} impressions</span></div>`;
        }).join('');
        return `<details class="rec-acc"><summary>` +
          `${cross}${verd}<span class="rec-title">“${esc(q.query)}”</span>` +
          `<span class="rec-count">${q.urlCount} URLs · ${fmt(q.totalClicks)} clicks · ${fmt(q.totalImpressions)} impressions</span><span class="rec-chev" aria-hidden="true">${icons.chevron}</span>` +
          `</summary><div class="rec-body"><div class="rec-examples"><div class="rec-label">Competing URLs</div>${rows}</div></div></details>`;
      }).join('')
    : '<p class="muted">No cannibalisation detected - no query has 2+ of your URLs competing with real impressions.</p>';

  // 4) Top keyword performance (green/red + signed label so colour isn't the only cue)
  const kw = (data.topKeywords ?? []).slice().reverse(); // horizontal bar reads top-down
  const kwWrap = wrap('kwChart');
  kwWrap.setOption({
    grid: { left: 16, right: 44, top: 10, bottom: 24, containLabel: true },
    tooltip: { ...tooltipDefaults(col, 'item'), formatter: (pa: any) => `${esc(String(pa.name))}<br/>Δ clicks: ${pa.value >= 0 ? '+' : ''}${pa.value} (now ${kw[pa.dataIndex].clicks})` },
    xAxis: { type: 'value', ...axisNum, splitNumber: 4, axisLabel: { ...axisNum.axisLabel, hideOverlap: true } },
    yAxis: { type: 'category', data: kw.map(k => k.query), axisLabel: { color: col.text, width: labelW(200), overflow: 'truncate' }, axisLine: { lineStyle: { color: col.border } } },
    series: [{
      type: 'bar',
      label: { show: true, position: 'right', color: col.muted, fontSize: 13, formatter: (p: any) => (p.value > 0 ? '+' : '') + p.value },
      data: kw.map(k => ({ value: k.clicksChange, itemStyle: { color: (k.clicksChange ?? 0) >= 0 ? col.green : col.red } })),
    }],
  });
  kwWrap.on('click', (pa: any) => { void loadRelated(kw[pa.dataIndex].query); });
  const up = kw.filter(k => (k.clicksChange ?? 0) > 0).length, down = kw.filter(k => (k.clicksChange ?? 0) < 0).length;
  $('kwSummary').textContent = kw.some(k => k.clicksChange == null)
    ? `${kw.length} top keywords. The prior period is not fully held in the synced history, so there is no click change to show.`
    : `${kw.length} top keywords; ${up} improved and ${down} declined versus the prior period (signed click change shown on each bar).`;

  // Report tables (agency-style)
  const pp = data.pagePerformance ?? [];
  const compared = pp.some(p => p.prevClicks != null); // no earlier period stored: no trend to show
  $('pagePerfTable').innerHTML = pp.length
    ? tableHtml([...(compared ? ['Trend'] : []), 'Page', 'Clicks', ...(compared ? ['Clicks change'] : []), 'Impressions', 'Position'], pp.map(p => `<tr>${compared ? `<td><span class="cat ${catClass(p.category)}">${p.category}</span></td>` : ''}<td class="url" title="${esc(p.urlKey)}">${esc(shortPath(p.urlKey))}</td><td class="num" data-sort="${p.clicks}">${fmt(p.clicks)}</td>${compared ? `<td class="num" data-sort="${p.clicks - (p.prevClicks ?? 0)}">${countDelta(p.clicks, p.prevClicks, 'click', false, p.category === 'stable')}</td>` : ''}<td class="num" data-sort="${p.impressions}">${fmt(p.impressions)}</td><td class="num" data-sort="${p.position}">${placeMoved(p.position, p.prevPosition)}</td></tr>`))
    : `<div class="hint">No page appears in Search Console in the last ${winDays} days.</div>`;
  $('pagePerfSummary').textContent = `${pp.length} pages categorised by ${winDays}-day trend.`;

  const mv = data.keywordMovement ?? [];
  $('movementTable').innerHTML = mv.length
    ? tableHtml(['Movement', 'Query', 'Position, first 28 days', 'Position, last 28 days', 'Change'], mv.map(m => `<tr><td><span class="cat ${catClass(m.category)}">${m.category}</span></td><td>${esc(m.query)}</td><td class="num">${Number(m.firstPos).toFixed(1)}</td><td class="num">${Number(m.lastPos).toFixed(1)}</td><td class="num" data-sort="${m.delta}">${rankDelta(m.lastPos, m.firstPos, { short: true })}</td></tr>`))
    : '<div class="hint">No search moved 3 or more positions, or into or out of the top 3, between the first and last 28 days of the 90. Only searches shown 25 times or more in both are compared.</div>';
  $('movementSummary').textContent = `${mv.length} queries with rank movement.`;

  const dv = data.deviceBreakdown ?? [];
  $('deviceTable').innerHTML = dv.length
    ? tableHtml(['Device', 'Clicks', 'Clicks before', 'Click rate (CTR)', 'Position'], dv.map(d => `<tr><td>${esc(d.device.charAt(0) + d.device.slice(1).toLowerCase())}</td><td class="num" data-sort="${d.clicks}">${fmt(d.clicks)}</td><td class="num" data-sort="${d.prevClicks ?? ''}">${d.prevClicks == null ? '-' : fmt(d.prevClicks)}</td><td class="num">${(d.ctr * 100).toFixed(1)}%</td><td class="num" data-sort="${d.position}">${placeMoved(d.position, d.prevPosition)}</td></tr>`))
    : '<div class="hint">-</div>';

  const ct = data.countryBreakdown ?? [];
  $('countryTable').innerHTML = ct.length
    ? tableHtml(['Country', 'Clicks', 'Clicks before', 'Impressions'], ct.map(c => `<tr><td>${esc(c.country.toUpperCase())}</td><td class="num" data-sort="${c.clicks}">${fmt(c.clicks)}</td><td class="num" data-sort="${c.prevClicks ?? ''}">${c.prevClicks == null ? '-' : fmt(c.prevClicks)}</td><td class="num" data-sort="${c.impressions}">${fmt(c.impressions)}</td></tr>`))
    : '<div class="hint">-</div>';
  // Hide breakdowns that carry only one value (e.g. a single-country property) - a one-row table is
  // noise, not insight. Show a block only with genuine variety (2+ rows); hide the card if neither has.
  // Empty because no segment rows fall in the window (0.16.2): show the card and say why, never hide it.
  const why = emptyBreakdowns({ devices: dv.length, countries: ct.length, segmentsLastDate: data.segmentsLastDate, windowStart: data.breakdownWindowStart });
  const showDev = dv.length >= 2, showCty = ct.length >= 2;
  const setVis = (id: string, on: boolean): void => { const e = document.getElementById(id); if (e) e.style.display = on ? '' : 'none'; };
  const emptyEl = document.getElementById('breakdownsEmpty');
  if (emptyEl) { emptyEl.innerHTML = why ? `${esc(why)} ${askChip(askClaudePrompt.segments(promptTarget(data.siteUrl)))}` : ''; emptyEl.style.display = why ? '' : 'none'; }
  // These rows come from their own sync and can end before the date in the header.
  const segLast = data.segmentsLastDate, late = !why && segLast && data.dateRange && segLast < data.dateRange.maxDate;
  $('breakdownsTo').textContent = late ? `Up to ${fmtDate(segLast)}, the last day synced by country and device. ` : '';
  $('breakdownsTo').textContent += why ? '' : 'Google hides rare searches here, so these add up to less than the clicks above.';
  setVis('deviceBlock', !why && showDev); setVis('countryBlock', !why && showCty); setVis('breakdownsCard', !!why || showDev || showCty);

  renderLinks(data);
  renderResearch(data);
  renderTrapped(data);
  setupTabs();
  alignTableHeads();
  openDeepLinkedTab();
}

/** Right-align each header whose column holds numbers (td.num), so headers sit over their figures. */
function alignTableHeads(): void {
  document.querySelectorAll<HTMLTableElement>('#content table').forEach(t => {
    const row = t.tBodies[0]?.rows[0];
    const heads = t.tHead?.rows[0]?.cells;
    if (!row || !heads) return;
    [...row.cells].forEach((td, i) => { if (td.classList.contains('num') && heads[i]) heads[i].classList.add('num'); });
  });
}

// Deep-link a tab (?tab=links) so a headless capture / shared link opens that panel on load.
// ?tab=overview (the retired landing tab) opens the Summary. Only the first render reads the address:
// a later one (theme change, new window, Refresh) stays on the open tab, clicking it again so what it
// draws on opening is redrawn.
let deepLinkRead = false;
function openDeepLinkedTab(): void {
  if (deepLinkRead) { document.querySelector<HTMLButtonElement>('.tab-btn.active:not([disabled])')?.click(); return; }
  deepLinkRead = true;
  const raw = new URLSearchParams(location.search).get('tab');
  const wantTab = raw === 'overview' ? 'summary' : raw;
  if (wantTab) (document.querySelector(`.tab-btn[data-panel="${wantTab}"]:not([disabled])`) as HTMLButtonElement | null)?.click();
}

function summaryCtx(col: ReturnType<typeof palette>): SummaryCtx {
  return {
    wrap, col, shortPath, safeJson, catLabel: CAT_LABEL,
    gotoIssues: (f): void => {
      (document.querySelector('.tab-btn[data-panel="issues"]') as HTMLButtonElement | null)?.click();
      if (f.check && openCheck) { showIssuesView('grouped'); openIssue(f.check); return; }
      showIssuesView('list');
      issuesFilter?.(f);
      document.getElementById('findingsCard')?.scrollIntoView({ block: 'start' });
    },
  };
}

/** No Search Console data, but a crawl / audit exists: the Summary and Issues, other tabs disabled. */
function renderCrawlOnly(data: DashboardData): void {
  $('empty').style.display = 'none';
  $('content').style.display = 'block';
  $('site').textContent = data.siteUrl;
  $('range').textContent = 'no Search Console data';
  const col = palette();
  renderSummary(data, summaryCtx(col));
  if (!recolouring) { renderFindings(data.findings, col); renderIssueJobs(data); }
  buildExportBar(data);
  // The explorer reads the crawl itself; the static crawl charts need the full payload.
  startCrawlExplorer(data.siteUrl);
  document.querySelectorAll<HTMLElement>('[data-panel="health"] > [data-cx="overview"]').forEach(el => { el.style.display = 'none'; });
  const usable = new Set(['summary', 'issues', 'market', 'ai', ...(__sacWeb ? ['health'] : [])]);
  document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach(b => {
    const on = usable.has(b.dataset.panel ?? '');
    b.disabled = !on;
    if (on) b.removeAttribute('title'); else b.title = `Needs Search Console data - ${actionPhrase('sync')}`;
  });
  setupTabs();
  openDeepLinkedTab();
}

// Tabbed nav: switch panels, and resize the ECharts in the newly-shown panel - charts created in a
// display:none panel lay out at 0×0, so they must be resized once their container is visible.
/** Every window-dependent label reads the current window; the Summary keeps its fixed 28 days. */
function applyWindowLabels(): void {
  document.querySelectorAll<HTMLElement>('[data-win]').forEach(el => { el.textContent = String(winDays); });
  markWindow();
  syncRangeControl();
}

/** Highlight the active window button. */
function markWindow(): void {
  document.querySelectorAll<HTMLButtonElement>('#rangeCtl [data-days]').forEach(b => {
    const on = Number(b.dataset.days) === winDays;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
}

/** Tabs whose data is monthly DataForSEO history, not a Search Console window. */
const MONTHLY_TABS = new Set(['market']);
/** Tabs whose click figures are always the 28 days the audit used. */
const FIXED_TABS = new Set(['summary', 'issues', 'health']);
/** Tabs that use no Search Console window at all. */
const NO_WINDOW_TABS = new Set(['links', 'research']);

/** The window control shows on the tabs it drives; on the Summary a fixed label says what it uses;
 * the Market and AI visibility tabs (monthly DataForSEO data) show neither. */
function syncRangeControl(): void {
  const ctl = document.getElementById('rangeCtl');
  const tab = document.querySelector('.tab-btn.active')?.getAttribute('data-panel') ?? 'summary';
  const fixed = FIXED_TABS.has(tab), monthly = MONTHLY_TABS.has(tab), none = NO_WINDOW_TABS.has(tab);
  const hasGsc = !!currentData?.summary;
  if (ctl) ctl.hidden = !__sacWeb || !hasGsc || fixed || monthly || none;
  const r = document.getElementById('range');
  const dr = currentData?.dateRange;
  if (!r) return;
  // One group: the window buttons and the end date read as a single control. The Summary says
  // its fixed window; the monthly tabs say what their data is instead of a date range.
  r.classList.toggle('range-joined', !!ctl && !ctl.hidden);
  r.hidden = none;
  if (none) r.textContent = '';
  else if (monthly) r.textContent = 'Monthly DataForSEO data';
  else if (dr?.maxDate) r.textContent = fixed ? `${tab === 'summary' ? 'Summary' : 'Clicks'}: 28 days to ${fmtDate(dr.maxDate)}` : !__sacWeb ? `last ${winDays} days to ${fmtDate(dr.maxDate)}` : `to ${fmtDate(dr.maxDate)}`;
}

/** Change the window: refetch the payload for it and re-render, keeping the open tab. */
function setupRangeControl(): void {
  const ctl = document.getElementById('rangeCtl');
  if (!ctl) return;
  markWindow();
  ctl.addEventListener('click', ev => {
    const b = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-days]');
    if (!b || ctl.classList.contains('busy')) return;
    const d = Number(b.dataset.days);
    if (!WINDOWS.includes(d) || d === winDays) return;
    winDays = d;
    markWindow();
    const u = new URL(location.href);
    if (d === 28) u.searchParams.delete('days'); else u.searchParams.set('days', String(d));
    history.replaceState(null, '', u);
    ctl.classList.add('busy');
    ctl.setAttribute('aria-busy', 'true');
    dataLoaded = false;
    void loadDashboard(loadedSite).finally(() => {
      ctl.classList.remove('busy'); ctl.removeAttribute('aria-busy');
      // The load failed and the old window's data is still on screen: put the control and URL back.
      if (currentData && loadedWinDays !== winDays) {
        winDays = loadedWinDays;
        markWindow();
        const back = new URL(location.href);
        if (winDays === 28) back.searchParams.delete('days'); else back.searchParams.set('days', String(winDays));
        history.replaceState(null, '', back);
      }
    });
  });
}

// Copy an "Ask Claude" prompt chip, and jump an "in Actions" CTA to its real button. One
// document-level listener, attached once, so it survives every panel re-render.
let askClaudeWired = false;
function wireAskClaude(): void {
  if (askClaudeWired) return;
  askClaudeWired = true;
  document.addEventListener('click', ev => {
    const el = ev.target as HTMLElement;
    const copy = el.closest<HTMLElement>('[data-ask-copy]');
    if (copy) {
      void copyText(copy.getAttribute('data-ask-copy') || '').then(ok =>
        toast(ok ? copy.dataset.said || 'Copied - paste into Claude' : 'Copy failed - select the text instead', ok ? 'ok' : 'warn'));
      return;
    }
    const cta = el.closest<HTMLElement>('[data-cta-act]');
    if (cta) {
      document.dispatchEvent(new CustomEvent('sac:open-actions')); // folded away on a phone
      const target = document.querySelector<HTMLButtonElement>(`[data-act="${cta.getAttribute('data-cta-act')}"]`);
      if (!target || target.disabled) toast(target?.title || 'This can\'t be started from here.', 'warn');
      else { target.dataset.asked = '1'; target.click(); }
    }
  });
}

/** "More" sections stay as the reader left them, and their charts take their size when opened. */
let moreWired = false;
let backWired = false;
/** Back and Forward move between the tabs and crawl lists the reader opened. */
function wireBack(): void {
  if (backWired || !__sacWeb) return;
  backWired = true;
  window.addEventListener('popstate', () => {
    const u = new URL(location.href), days = String(winDays);
    // The period is not a step: keep the one on screen.
    if ((u.searchParams.get('days') ?? '28') !== days) {
      if (winDays === 28) u.searchParams.delete('days'); else u.searchParams.set('days', days);
      history.replaceState(null, '', u);
    }
    document.querySelector<HTMLButtonElement>(`.tab-btn[data-panel="${CSS.escape(u.searchParams.get('tab') ?? 'summary')}"]`)?.click();
    openCrawlFromAddress();
  });
}
function setupMoreSections(resize: () => void): void {
  if (moreWired) return;
  moreWired = true;
  const key = (d: HTMLElement): string => `sac-more-${d.id}`;
  document.querySelectorAll<HTMLDetailsElement>('details.more-sections[id]').forEach(d => {
    try { d.open = localStorage.getItem(key(d)) === '1'; } catch { /* storage blocked: closed */ }
  });
  document.addEventListener('toggle', ev => { // toggle doesn't bubble; capture sees it
    const d = ev.target as HTMLElement;
    if (!d.matches?.('details.more-sections')) return;
    resize();
    if (d.id) try { localStorage.setItem(key(d), (d as HTMLDetailsElement).open ? '1' : '0'); } catch { /* not remembered */ }
  }, true);
}

/** The Crawl tab's explorer needs a server to read rows from: the browser dashboard only. */
function startCrawlExplorer(siteUrl: string): void {
  if (!__sacWeb || recolouring) return;
  void setupCrawl({ siteUrl, call: callServer, downloadCsv, shortPath, resizeCharts: () => { for (const w of chartsReg.values()) w.resizeIfVisible(); } });
}

function setupTabs(): void {
  const resizeVisible = (): void => { for (const w of chartsReg.values()) w.resizeIfVisible(); };
  document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach(btn => {
    btn.onclick = (ev: MouseEvent): void => {
      const panel = btn.dataset.panel;
      document.querySelectorAll('.tab-btn').forEach(b => { b.classList.toggle('active', b === btn); if (b === btn) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
      // On a phone the tabs are one sideways strip: bring the open one into it (without moving the page).
      showInMenu(btn);
      document.querySelectorAll<HTMLElement>('.tab-panel').forEach(p => p.classList.toggle('active', p.dataset.panel === panel));
      const title = document.getElementById('pageTitle');
      // The label span only: the button also holds the menu count badge.
      if (title) title.textContent = btn.querySelector('span:not(.nav-badge)')?.textContent?.trim() || btn.textContent?.trim() || 'Summary';
      syncRangeControl();
      // Browser only: keep the address on the open tab, so a reload or a shared link comes back to it.
      if (__sacWeb && panel) {
        const u = new URL(location.href);
        if (panel === 'summary') u.searchParams.delete('tab'); else u.searchParams.set('tab', panel);
        // A click on the menu is a step the Back button undoes; a restore is not.
        if (u.href !== location.href) { if (ev.isTrusted) history.pushState(null, '', u); else history.replaceState(null, '', u); }
      }
      // Scroll to the top only for a real click: programmatic .click() (deep-link restore on every
      // re-render, [data-goto] cross-links) must not lose the reader's place.
      if (ev.isTrusted) window.scrollTo({ top: 0 });
      if (panel === 'architecture' && pendingNetworkDraw) { const draw = pendingNetworkDraw; pendingNetworkDraw = null; draw(); }
      resizeVisible();
    };
  });

  // Cross-links ("Open network →", "All findings →"): any [data-goto] jumps to that panel.
  // One whose panel is unavailable (no Search Console data) is hidden: it would do nothing.
  document.querySelectorAll<HTMLElement>('[data-goto]').forEach(el => {
    const target = document.querySelector<HTMLButtonElement>(`.tab-btn[data-panel="${el.dataset.goto}"]`);
    el.hidden = !target || target.disabled;
    el.onclick = (): void => target?.click();
  });

  document.querySelectorAll<HTMLButtonElement>('#issuesToggle .seg-btn').forEach(btn => {
    btn.onclick = (): void => showIssuesView(btn.dataset.view === 'list' ? 'list' : 'grouped');
  });
  setupMoreSections(resizeVisible);
  wireBack();
}

function buildExportBar(data: DashboardData): void {
  // The browser has the Download menu, which holds everything these do and more.
  $('exportCard').hidden = !!__sacWeb;
  const bar = $('exportbar');
  bar.innerHTML = '';
  const mk = (label: string, fn: () => void): void => {
    const b = document.createElement('button');
    b.className = 'btn';
    b.innerHTML = `${icons.download} ${esc(label)}`;
    b.onclick = fn;
    bar.appendChild(b);
  };
  if (data.findings?.top?.length) {
    // The payload holds the highest-priority findings only: the label says how many rows that is.
    const nTop = data.findings.top.length, nAll = data.findings.total;
    mk(nAll > nTop ? `Findings CSV (top ${fmt(nTop)} of ${fmt(nAll)})` : 'Findings CSV', () => downloadCsv('seo-findings.csv', [
      FINDING_CSV_HEAD.map(c => c.label), ...data.findings!.top.map(findingCsvRow),
    ]));
  }
  if (data.topKeywords?.length) {
    mk('Keywords CSV', () => downloadCsv('keywords.csv', [
      ['query', 'clicks', 'prevClicks', 'clicksChange', 'avgPosition', 'prevPosition'],
      ...data.topKeywords!.map(k => [k.query, k.clicks, k.prevClicks, k.clicksChange, k.position, k.prevPosition]),
    ]));
  }
  if (data.strikingDistance?.length) {
    mk('Striking-distance CSV', () => downloadCsv('striking-distance.csv', [
      ['query', 'position', 'impressions', 'clicks'],
      ...data.strikingDistance!.map(s => [s.query, s.position, s.impressions, s.clicks]),
    ]));
  }
  if (data.pagePerformance?.length) {
    mk('Pages CSV', () => downloadCsv('page-performance.csv', [
      ['category', 'url', 'clicks', 'prevClicks', 'clicksChangePct', 'impressions', 'position'],
      ...data.pagePerformance!.map(p => [p.category, p.urlKey, p.clicks, p.prevClicks, p.clicksChangePct, p.impressions, p.position]),
    ]));
  }
  if (data.keywordMovement?.length) {
    mk('Movement CSV', () => downloadCsv('keyword-movement.csv', [
      ['category', 'query', 'firstPos', 'lastPos', 'delta', 'firstDate', 'lastDate'],
      ...data.keywordMovement!.map(m => [m.category, m.query, m.firstPos, m.lastPos, m.delta, m.firstDate, m.lastDate]),
    ]));
  }
}

// ── Phase 2: the Overview report hub + the two key-gated tabs (Links, Content research) ──
// Affiliate links for the upsell states.
const AFFILIATE: Record<string, string> = {
  dataforseo: 'https://app.dataforseo.com/?aff=5a26ffe8-1cee-437e-ac44-b612ed76e955',
  majestic: 'https://majestic.com/plans-pricing',
};
function upsellCard(o: { title: string; lead: string; provider: keyof typeof AFFILIATE; cta: string }): string {
  return `<div class="chart-card upsell">
    <div class="upsell-badge">API key needed</div>
    <h2>${esc(o.title)}</h2>
    <div class="hint">${esc(o.lead)}</div>
    <a class="btn btn-primary" href="${AFFILIATE[o.provider]}" target="_blank" rel="noopener noreferrer">${esc(o.cta)} →</a>
  </div>`;
}

/** A figure with a line saying what it means. */
const noteTile = (label: string, value: string, note: string): string =>
  `<div class="note-tile"><div class="nt-k">${esc(label)}</div><div class="nt-v">${esc(value)}</div><div class="nt-n">${esc(note)}</div></div>`;

/** AI visibility, first card: Google's own count of AI Overview / AI Mode, Lens and Discover traffic. */
function renderAiSearch(data: DashboardData): void {
  const tiles = document.getElementById('aiSearchTiles'), hint = document.getElementById('aiSearchHint'), pagesEl = document.getElementById('aiSearchPages'), chart = document.getElementById('aiSearchChart');
  if (!tiles || !hint || !pagesEl || !chart) return;
  const a = data.aiSearch;
  if (!a) {
    hint.textContent = 'How often Google shows this site in AI Overviews and AI Mode, and the clicks that follow. Free, from your own Search Console.';
    tiles.innerHTML = `<div class="empty-state">${clickCta('sync', 'Not synced yet.')}</div>`; pagesEl.innerHTML = ''; chart.hidden = true;
    return;
  }
  const pc = (n: number, d: number, dp = 0): string => (d > 0 ? `${(n / d * 100).toFixed(dp)}%` : '–');
  const chg = (now: number, prev: number | null): string => { if (prev == null || prev < 10) return ''; const n = Math.round((now - prev) / prev * 100); return n ? `${Math.abs(n)}% ${n > 0 ? 'up' : 'down'} on the ${a.days} days before` : `The same as the ${a.days} days before`; };
  const w = a.surfaces.ai_web, web = a.web;
  hint.textContent = `${fmtDate(a.from)} to ${fmtDate(a.to)}. AI Overviews and AI Mode are already counted inside your web search totals, not on top of them. Google gives no searches and no position for them.`;
  const tile = noteTile;
  const join = (...x: string[]): string => x.filter(Boolean).join('. ');
  // A surface Google was never asked about, or did not answer for, is not measured: its zero is no zero.
  const side = (label: string, ...l: (typeof w)[]): string => (l.some(x => !x.known) ? tile(label, '–', 'Not measured yet')
    : tile(label, fmt(l.reduce((n, x) => n + x.clicks, 0)), join(`${fmt(l.reduce((n, x) => n + x.impressions, 0))} impressions`, l.length === 1 ? chg(l[0].clicks, l[0].prevClicks) : '')));
  tiles.innerHTML = `<div class="metrics link-quality">` +
    tile('Clicks from AI features', fmt(w.clicks), join(web ? `${pc(w.clicks, web.clicks)} of all web clicks` : '', chg(w.clicks, w.prevClicks))) +
    tile('Impressions in AI features', fmt(w.impressions), join(web ? `${pc(w.impressions, web.impressions)} of all web impressions` : '', chg(w.impressions, w.prevImpressions))) +
    tile('Click rate (CTR) in AI', pc(w.clicks, w.impressions, 1), web ? `${pc(web.clicks - w.clicks, web.impressions - w.impressions, 1)} in the rest of web search` : 'Clicks divided by impressions') +
    side('Discover clicks', a.surfaces.discover) + side('Lens and image-search clicks', a.surfaces.visual) + side('Clicks from AI answers inside Discover and Lens', a.surfaces.ai_discover, a.surfaces.ai_visual) + `</div>`;
  chart.hidden = !a.daily.length;
  if (a.daily.length) {
    const col = palette(), axis = axisDefaults(col);
    wrap('aiSearchChart').setOption({
        grid: { left: 48, right: 16, top: 56, bottom: 28 },
      legend: { top: 0, left: 0, itemWidth: 14, itemHeight: 10, textStyle: { color: col.text, fontSize: 13 } },
      tooltip: { ...tooltipDefaults(col), axisPointer: { type: 'shadow' } },
      xAxis: { type: 'category', data: a.daily.map(d => fmtDate(d.date, true)), ...axis },
      yAxis: { type: 'value', ...axis },
      series: [
        { name: 'Clicks a day from AI features', type: 'bar', stack: 'c', data: a.daily.map(d => d.ai), itemStyle: { color: col.main } },
        ...(a.daily.some(d => d.other != null) ? [{ name: 'Rest of web search', type: 'bar' as const, stack: 'c', data: a.daily.map(d => d.other), itemStyle: { color: col.muted, opacity: 0.45 } }] : []),
      ],
    });
  }
  const p = promptTarget(data.siteUrl);
  pagesEl.innerHTML = a.pages.length ? `<h3>Pages Google's AI features show most</h3><div class="findings-table"><table><thead><tr><th>Page</th><th class="num">AI impressions</th><th class="num">Change</th><th class="num" title="Share of the page's web impressions that were in AI features">Share of all impressions</th><th class="num">AI clicks</th><th class="num" title="Clicks divided by impressions, in AI features">Click rate (CTR)</th><th class="num" title="Click rate in the rest of web search">Click rate outside AI</th><th><span class="sr-only">Action</span></th></tr></thead><tbody>${
    a.pages.slice(0, 25).map(x => {
      const share = x.webImpressions ? pc(Math.min(x.aiImpressions, x.webImpressions), x.webImpressions) : '–';
      const out = x.webImpressions != null && x.webClicks != null && x.webImpressions > x.aiImpressions ? pc(Math.max(0, x.webClicks - x.aiClicks), x.webImpressions - x.aiImpressions, 1) : '–';
      const ch = x.prevAiImpressions != null && x.prevAiImpressions >= 50 ? countDelta(x.aiImpressions, x.prevAiImpressions, 'time') : '–';
      let path = x.url; try { path = new URL(x.url).pathname; } catch { /* keep the URL */ }
      return `<tr><td class="url" title="${esc(x.url)}"><a href="${safeHref(x.url)}" target="_blank" rel="noopener">${esc(path)}</a></td><td class="num">${fmt(x.aiImpressions)}</td><td class="num">${ch}</td><td class="num">${share}</td><td class="num">${fmt(x.aiClicks)}</td><td class="num">${pc(x.aiClicks, x.aiImpressions, 1)}</td><td class="num">${out}</td><td>${askButton(aiPagePrompt(p, { url: x.url, aiImpressions: x.aiImpressions, aiClicks: x.aiClicks, aiShare: share, ctrOutside: out, days: a.days }), 'Ask Claude')}</td></tr>`;
    }).join('')}</tbody></table></div>` : '<p class="muted">Google showed no pages from this site in its AI features in this window.</p>';
}

// Links tab, top half (#47): OUR backlink profile from pull_backlinks. Every number is a stored
// row; a section whose table was never filled says "not collected" rather than showing zero.
function renderBacklinkProfile(data: DashboardData): void {
  const top = document.getElementById('backlinkProfilePanel');
  const trendCard = document.getElementById('backlinkTrendCard');
  const detail = document.getElementById('backlinkDetailPanel');
  if (!top || !trendCard || !detail) return;
  const bp = data.backlinkProfile;
  const noKey = data.apiKeys && !data.apiKeys.dataforseo;
  if (!bp) {
    const lead = 'Not collected yet. Pull your backlink profile - it stores the summary, the backlinked pages with their live status, the referring domains, the anchor mix and twelve months of new/lost history.';
    top.innerHTML = `<div class="chart-card"><h2>Backlink profile</h2>${noKey ? '<div class="hint">Not collected - DataForSEO isn’t connected, so your own backlink profile hasn’t been pulled.</div>' : askChip(askClaudePrompt.backlinks(promptTarget(data.siteUrl)), lead)}</div>`;
    trendCard.hidden = true; detail.innerHTML = '';
    return;
  }
  const s = bp.summary;
  const when = (iso: string | null | undefined): string => iso ? esc(String(iso).slice(0, 10)) : 'unknown date';
  const nc = (what: string): string => `<div class="empty-state">${what} not collected: this profile was pulled before the dashboard stored it. Re-pull your backlink profile to add it.</div>`;
  const kpis = s ? kpiGrid([
    { label: 'Backlinks', value: fmtNum(s.backlinks) },
    { label: 'Referring domains', value: fmtNum(s.referringDomains) },
    { label: 'Domain Rank', value: s.domainRank == null ? '–' : String(s.domainRank) },
    { label: 'Broken backlinks', value: fmtNum(s.brokenBacklinks) },
    { label: 'Nofollow-only domains', value: bp.referringDomains ? sharePct(bp.referringDomains.quality.nofollowOnly, bp.referringDomains.live) : '–' },
  ]).replace('<div class="metrics">', '<div class="metrics metrics-5">') : nc('Summary');
  top.innerHTML = `<div class="chart-card"><h2>Backlink profile - your own links</h2>
    <div class="hint">Your backlink profile${s ? `, summary pulled ${when(s.fetchedAt)}` : ''}: ${fmtNum(bp.pagesTotal)} backlinked pages stored${bp.pagesUnchecked ? `, ${fmtNum(bp.pagesUnchecked)} without a live status check` : ''}. Domain Rank is DataForSEO’s 0–1000 authority score.</div>
    ${kpis}</div>`;

  // Trend: new vs lost referring domains per month (DataForSEO monthly history).
  const months = bp.history?.months ?? [];
  if (months.length) {
    trendCard.hidden = false;
    const col = palette(), axis = axisDefaults(col);
    (document.getElementById('backlinkTrendHint') as HTMLElement).textContent = `${months.length} months of history (pulled ${bp.history?.fetchedAt ? String(bp.history.fetchedAt).slice(0, 10) : 'unknown date'}); a partial first or last month covers only the days DataForSEO reported.`;
    wrap('backlinkTrendChart').setOption({
        grid: { left: 48, right: 16, top: 56, bottom: 28 },
      legend: { top: 0, left: 0, itemWidth: 14, itemHeight: 10, textStyle: { color: col.text, fontSize: 13 } },
      tooltip: { ...tooltipDefaults(col), axisPointer: { type: 'shadow' } },
      xAxis: { type: 'category', data: months.map(m => m.month), ...axis },
      yAxis: { type: 'value', ...axis },
      series: [
        { name: 'New referring domains', type: 'bar', data: months.map(m => m.newDomains), itemStyle: { color: col.green } },
        { name: 'Lost referring domains', type: 'bar', data: months.map(m => -m.lostDomains), itemStyle: { color: col.red } },
      ],
    });
  } else {
    trendCard.hidden = true;
  }

  const tbl = (head: string, body: string): string => `<div class="findings-table"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
  /** A long list opens at its first 25 rows; sorting covers them all. */
  const longTbl = (n: number, head: string, body: string): string => (n <= 25 ? tbl(head, body)
    : tbl(head, body).replace('<table>', '<table class="first-25">') + `<button type="button" class="link-btn" data-show-all>Show all ${fmtNum(n)}</button>`);
  const upTo = (n: number, all: number): string => (n < all ? `strongest ${fmtNum(n)} of ${fmtNum(all)}` : fmtNum(all));
  const rd = bp.referringDomains;
  type LinkRow = NonNullable<typeof rd>['gained'][number];
  const linkList = (title: string, rows: LinkRow[], dateLabel: string, date: (d: LinkRow) => string | null, none: string): string =>
    `<h3>${esc(title)}</h3>` + (rows.length
      ? longTbl(rows.length, `<tr><th>Domain</th><th class="num">Rank</th><th class="num">Backlinks</th><th>Link</th><th class="num">Spam</th><th>${esc(dateLabel)}</th></tr>`,
        rows.map(d => `<tr><td>${esc(d.domain)}</td><td class="num">${d.rank ?? '–'}</td><td class="num">${fmtNum(d.backlinks)}</td><td>${d.follow ? 'follow' : 'nofollow'}</td><td class="num">${d.spamScore ?? '–'}</td><td>${esc(date(d) ?? '–')}</td></tr>`).join(''))
      : `<p class="muted">${esc(none)}</p>`);
  const rdHtml = rd
    ? `<div class="hint">${fmtNum(rd.live)} live referring domains in the latest pull (${when(rd.snapshotAt)}), ${fmtNum(rd.lost)} lost.</div>` +
      `<div class="metrics link-quality">` + [
        ['Worth having', rd.quality.good, 'Ranked, follow, spam score under 30'],
        ['Nofollow only', rd.quality.nofollowOnly, 'Every link from the domain is nofollow'],
        ['High spam score', rd.quality.highSpam, 'DataForSEO spam score 30 or more'],
      ].map(([k, n, why]) => noteTile(String(k), fmtNum(Number(n)), `${sharePct(Number(n), rd.live)} of live domains. ${why}.`)).join('') + `</div>` +
      `<h3>Strongest referring domains (${rd.top.length < rd.live ? `top ${fmtNum(rd.top.length)} of ${fmtNum(rd.live)}` : fmtNum(rd.live)})</h3>` +
      longTbl(rd.top.length, '<tr><th>Domain</th><th class="num">Rank</th><th class="num">Backlinks</th><th class="num">Pages</th><th>Link</th><th class="num">Spam</th><th>First seen</th></tr>',
        rd.top.map(d => `<tr><td>${esc(d.domain)}</td><td class="num">${d.rank ?? '–'}</td><td class="num">${fmtNum(d.backlinks)}</td><td class="num">${fmtNum(d.referringPages)}</td><td>${d.referringPages > 0 && d.nofollowPages >= d.referringPages ? 'nofollow' : 'follow'}</td><td class="num">${d.spamScore ?? '–'}</td><td>${d.firstSeen ? esc(d.firstSeen) : '–'}</td></tr>`).join('')) +
      linkList(`Gained in the 90 days before the pull (${upTo(rd.gained.length, rd.gainedCount)})`, rd.gained, 'First seen', d => d.firstSeen, 'No new referring domains in that window.') +
      linkList(`Lost (${upTo(rd.lostList.length, rd.lost)})`, rd.lostList, 'Lost', d => d.lostDate, 'No lost referring domains recorded.') +
      (rd.lostList.length ? `<div class="ask-row">${askButton(lostLinksPrompt(promptTarget(data.siteUrl), rd.lostList), 'Ask Claude to review the lost links')}</div>` : '')
    : nc('Referring domains');
  const an = bp.anchors;
  const anTotal = an ? an.mix.reduce((a, m) => a + m.backlinks, 0) : 0;
  const KIND_LABEL: Record<string, string> = { branded: 'Branded', keyword: 'Keyword / exact', url: 'URL', generic: 'Generic', empty: 'Empty / image' };
  const anHtml = an
    ? `<div class="hint">Live anchors in the latest pull (${when(an.snapshotAt)}), classified by text: branded (contains your name), URL, generic (“click here”), empty (image or no text), everything else keyword. Share is by backlinks.</div>` +
      tbl('<tr><th>Anchor type</th><th class="num">Anchors</th><th class="num">Backlinks</th><th class="num">Share</th><th class="num">Referring domains</th></tr>',
        an.mix.map(m => `<tr><td>${esc(KIND_LABEL[m.kind] ?? m.kind)}</td><td class="num">${fmtNum(m.anchors)}</td><td class="num">${fmtNum(m.backlinks)}</td><td class="num">${sharePct(m.backlinks, anTotal)}</td><td class="num">${fmtNum(m.referringDomains)}</td></tr>`).join('')) +
      `<details><summary class="hint">Top ${an.top.length} anchors</summary>` +
      tbl('<tr><th>Anchor</th><th>Type</th><th class="num">Backlinks</th><th class="num">Referring domains</th></tr>',
        an.top.map(t => `<tr><td>${t.anchor ? esc(t.anchor) : '<i>(empty)</i>'}</td><td>${esc(KIND_LABEL[t.kind] ?? t.kind)}</td><td class="num">${fmtNum(t.backlinks)}</td><td class="num">${fmtNum(t.referringDomains)}</td></tr>`).join('')) + '</details>'
    : nc('Anchor mix');
  const pagesHtml = bp.topPages.length
    ? tbl('<tr><th>Page</th><th class="num">Referring domains</th><th class="num">Backlinks</th><th class="num">Follow</th><th class="num">Live status</th>' + (bp.topPages.some(p => p.trustFlow != null) ? '<th class="num">Trust Flow</th>' : '') + '</tr>',
        bp.topPages.map(p => `<tr><td class="url" title="${esc(p.url)}">${esc(p.url)}</td><td class="num">${fmtNum(p.referringDomains)}</td><td class="num">${fmtNum(p.backlinks)}</td><td class="num">${fmtNum(p.dofollow)}</td><td class="num">${p.status == null ? 'unchecked' : statusBadge(p.status)}</td>${bp.topPages.some(q => q.trustFlow != null) ? `<td class="num">${p.trustFlow ?? '–'}</td>` : ''}</tr>`).join(''))
    : nc('Backlinked pages');
  const brokenHtml = bp.brokenPages.length
    ? `<div class="hint">${bp.brokenPages.length} backlinked page${bp.brokenPages.length === 1 ? '' : 's'} answer${bp.brokenPages.length === 1 ? 's' : ''} 4xx/5xx - equity arriving at a dead end. Ask Claude to map the 301 redirects; the audit flags these as broken backlinks.</div>` +
      tbl('<tr><th>Page</th><th class="num">Status</th><th class="num">Referring domains</th><th class="num">Backlinks</th></tr>',
        bp.brokenPages.map(p => `<tr><td class="url" title="${esc(p.url)}">${esc(p.url)}</td><td class="num">${statusBadge(p.status)}</td><td class="num">${fmtNum(p.referringDomains)}</td><td class="num">${fmtNum(p.backlinks)}</td></tr>`).join(''))
    : `<div class="hint">${bp.pagesTotal ? `No backlinked page answers 4xx/5xx${bp.pagesUnchecked ? ` (${fmtNum(bp.pagesUnchecked)} unchecked)` : ''}.` : 'Not collected.'}</div>`;
  detail.innerHTML = `<div class="chart-card"><h2>Referring domains</h2>${rdHtml}</div>
    <div class="chart-card"><h2>Broken backlinked pages</h2>${brokenHtml}</div>
    <details class="more-sections" id="moreLinks"><summary>More: anchor text, most-linked pages</summary>
    <div class="chart-card"><h2>Anchor mix</h2>${anHtml}</div>
    <div class="chart-card"><h2>Most-linked pages</h2><div class="hint">Your pages by referring domains, with the live HTTP status the backlink pull resolved.</div>${pagesHtml}</div></details>`;
  detail.querySelectorAll<HTMLButtonElement>('[data-show-all]').forEach(b => { b.onclick = (): void => { b.previousElementSibling!.querySelector('table')!.classList.remove('first-25'); b.remove(); }; });
}

// Links tab: render the stored link_prospects, or the DataForSEO upsell / a run-it prompt.
function renderLinks(data: DashboardData): void {
  renderBacklinkProfile(data);
  const el = document.getElementById('linksPanel');
  if (!el) return;
  // Stored prospects show whatever the key state: the key gates new pulls, not data already held.
  if (data.apiKeys && !data.apiKeys.dataforseo && !(data.linkProspects ?? []).length) {
    el.innerHTML = upsellCard({ title: 'Link intersect - the links your competitors have that you don’t', lead: 'Find the domains linking to your competitors but not to you, ranked by authority - a ready-made outreach list. Needs a DataForSEO account (with the Backlinks subscription). An optional Majestic key re-sorts by Trust Flow.', provider: 'dataforseo', cta: 'Get DataForSEO' });
    return;
  }
  const rows = data.linkProspects ?? [];
  if (!rows.length) {
    el.innerHTML = `<div class="chart-card"><h2>Link intersect</h2>${askChip(askClaudePrompt.linkIntersect(promptTarget(data.siteUrl)), 'No prospects captured yet. Finds domains linking to your rivals but not you, sorted followed-first then by domain trust (or Majestic Trust Flow when a key is set):')}</div>`;
    return;
  }
  const enriched = rows.some(r => r.trustFlow != null);
  const trustHead = enriched ? 'Trust Flow' : 'Domain trust';
  const trs = rows.map(r => `<tr><td>${esc(r.domain)}</td><td class="num">${r.intersections}</td><td class="num">${enriched ? (r.trustFlow ?? '–') : (r.domainTrust ?? '–')}</td><td>${r.dofollow ? 'follow' : 'nofollow'}</td><td class="num">${r.spamScore ?? '–'}</td>${enriched ? `<td>${esc(r.topTopic ?? '–')}</td>` : ''}</tr>`).join('');
  const comps = rows[0]?.competitors ?? [];
  el.innerHTML = `<div class="chart-card"><h2>Link intersect - competitors’ links you don’t have</h2>
    <div class="hint">Domains linking to ${comps.length ? esc(comps.join(', ')) : 'your competitor set'} but not to you. ${enriched ? 'Sorted by Majestic Trust Flow (kills directory noise).' : 'Sorted by DataForSEO domain trust - set a Majestic key to re-sort by Trust Flow.'} ${rows.length} prospects${rows[0]?.fetchedAt ? `, captured ${esc(fmtDate(String(rows[0].fetchedAt)))}` : ''}.</div>
    <div class="findings-table"><table><thead><tr><th>Prospect domain</th><th class="num">Links to</th><th class="num">${trustHead}</th><th>Link</th><th class="num">Spam</th>${enriched ? '<th>Top topic</th>' : ''}</tr></thead><tbody>${trs}</tbody></table></div></div>`;
}

// Content research tab: interactive News / Videos / Trends (on-demand), or the DataForSEO upsell.
function renderResearch(data: DashboardData): void {
  const el = document.getElementById('researchPanel');
  if (!el) return;
  // In the browser only the free lookup runs (Google News). The DataForSEO ones spend money, so
  // they start from chat, where asking for paid work runs it; the server doesn't offer them here.
  if (__sacWeb) {
    el.innerHTML = `<div class="chart-card"><h2>Content research</h2>
      <div class="hint">News search runs right here, free (Google News). Videos and Google Trends are paid DataForSEO lookups, so ask Claude to run those for a topic.</div>
      <div class="research-bar"><input id="researchKw" type="text" placeholder="Enter a topic or keyword…" aria-label="Research keyword" /><button class="btn" data-research="news">News</button></div>
      <div id="researchOut" class="research-out"></div></div>`;
    const out = document.getElementById('researchOut') as HTMLElement;
    const kw = document.getElementById('researchKw') as HTMLInputElement;
    el.querySelectorAll<HTMLButtonElement>('[data-research]').forEach(b => { b.onclick = (): void => { void runResearch('news', kw.value.trim(), out); }; });
    kw.addEventListener('keydown', e => { if (e.key === 'Enter') void runResearch('news', kw.value.trim(), out); });
    return;
  }
  if (__isExport) { el.innerHTML = ''; return; } // no server to ask: the tab is left out (applyMode)
  // News is the free Google News lookup, so it is offered with or without a DataForSEO key; Videos
  // and Trend are paid DataForSEO lookups and need the key.
  const paid = !(data.apiKeys && !data.apiKeys.dataforseo);
  el.innerHTML = `<div class="chart-card"><h2>Content research</h2>
    <div class="hint">News search is free (Google News). ${paid ? 'Videos and Trend are paid DataForSEO lookups, about a cent each.' : 'Videos and Google Trends need a DataForSEO account.'}</div>
    <div class="research-bar"><input id="researchKw" type="text" placeholder="Enter a topic or keyword…" aria-label="Research keyword" /><button class="btn" data-research="news">News</button>${paid ? '<button class="btn" data-research="youtube">Videos</button><button class="btn" data-research="topic_trend">Trend</button>' : ''}</div>
    <div id="researchOut" class="research-out"></div></div>` +
    (paid ? '' : upsellCard({ title: 'Content research - Videos & Trends', lead: 'The YouTube videos and Google-Trends interest behind any topic - the freshness and query-fan-out signals that feed AI answers. Needs a DataForSEO account.', provider: 'dataforseo', cta: 'Get DataForSEO' }));
  const out = document.getElementById('researchOut') as HTMLElement;
  const kw = document.getElementById('researchKw') as HTMLInputElement;
  el.querySelectorAll<HTMLButtonElement>('[data-research]').forEach(b => { b.onclick = (): void => { void runResearch(b.dataset.research!, kw.value.trim(), out); }; });
  kw.addEventListener('keydown', e => { if (e.key === 'Enter') void runResearch('news', kw.value.trim(), out); });
}

/**
 * Look something up that may cost money, and say what it cost. When it would go over the monthly budget the price
 * is shown in `out`, and only the button there buys it. Null when the user leaves it.
 */
async function lookUp(calls: [name: string, args: Record<string, unknown>][], out: HTMLElement): Promise<any[] | null> {
  const got = await Promise.all(calls.map(([name, args]) => callServer(name, args))), waits = (r: any): boolean => r?.structuredContent?.confirmed === false;
  const cost = (rs: any[]): void => { const spent = rs.reduce((s, r) => s + (Number(r?.structuredContent?.spentUsd) || 0), 0); if (spent > 0) toast(`That cost $${spent.toFixed(4)}.`); };
  if (!got.some(waits)) { cost(got); return got; }
  const usd = got.filter(waits).reduce((s, r) => s + Number(r.structuredContent.quote?.usd), 0), over = got.some(r => r?.structuredContent?.overBudget === true);
  if (!Number.isFinite(usd)) throw new Error('No price could be worked out, so nothing was bought.');
  out.innerHTML = `<div class="r-price"><div><b>This costs up to $${usd.toFixed(4)}.</b> DataForSEO charges it to your account there. The answer is kept for 20 days, so asking again is free.${over ? ' <b>It would go over your monthly budget.</b>' : ''}</div></div>
    <div class="r-go"><button type="button" class="btn-primary" data-buy>${over ? 'Go over the budget' : 'Look it up'}</button><button type="button" class="btn" data-leave>Cancel</button></div>`;
  const yes = await new Promise<boolean>(done => { out.querySelector<HTMLElement>('[data-buy]')!.onclick = (): void => done(true); out.querySelector<HTMLElement>('[data-leave]')!.onclick = (): void => done(false); });
  if (!yes) { out.innerHTML = ''; return null; }
  out.innerHTML = '<div class="empty-state">Looking it up...</div>';
  const bought = await Promise.all(calls.map(([name, args], i) => (waits(got[i]) ? callServer(name, { ...args, confirm: true, ...(over ? { overBudget: true } : {}) }) : got[i])));
  if (bought.some(waits)) throw new Error('That would go over your monthly budget, so it was not bought.');
  cost(bought);
  return bought;
}

async function runResearch(kind: string, keyword: string, out: HTMLElement): Promise<void> {
  if (!keyword) { out.innerHTML = `<div class="empty-state">Enter a topic first.</div>`; return; }
  out.innerHTML = `<div class="empty-state">Looking up “${esc(keyword)}”…</div>`;
  const tbl = (head: string, body: string): string => `<div class="findings-table"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
  try {
    if (kind === 'youtube') {
      const r = await lookUp([['youtube_discovery', { keyword }]], out); if (!r) return;
      const vids: any[] = r[0]?.structuredContent?.videos ?? [];
      out.innerHTML = vids.length ? tbl('<tr><th>Video</th><th>Channel</th><th class="num">Views</th><th>Published</th></tr>', vids.slice(0, 20).map(v => `<tr><td><a class="rec-url" href="${safeHref(v.url)}" target="_blank" rel="noopener">${esc(v.title ?? '(untitled)')}</a></td><td>${esc(v.channel ?? '–')}</td><td class="num">${v.views != null ? Number(v.views).toLocaleString() : '–'}</td><td>${esc(v.published ?? '–')}</td></tr>`).join('')) : `<div class="empty-state">No videos for “${esc(keyword)}”.</div>`;
    } else if (kind === 'topic_trend') {
      const r = await lookUp([['topic_trend', { keywords: [keyword] }]], out); if (!r) return;
      const series: any[] = r[0]?.structuredContent?.series ?? [];
      const vals = series.map(s => s.values?.[keyword]).filter((v: any): v is number => typeof v === 'number');
      if (!vals.length) { out.innerHTML = `<div class="empty-state">No trend data for “${esc(keyword)}”.</div>`; return; }
      const w = Math.max(1, Math.floor(vals.length / 4)), avg = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
      const first = avg(vals.slice(0, w)), last = avg(vals.slice(-w));
      const dir = last > first * 1.1 ? 'rising' : last < first * 0.9 ? 'falling' : 'flat';
      out.innerHTML = `<div class="metric-card" style="max-width:340px"><div class="label">Google Trends - “${esc(keyword)}”</div><div class="value">${dir}</div><div class="hint">${series.length} points · ${Math.round(first)}→${Math.round(last)}, peak ${Math.max(...vals)}</div></div>`;
    } else {
      // source 'google' = the free Google News feed only. Without it the chat tool also runs the paid
      // DataForSEO news search when asked for it (the browser's handler is free whatever is sent).
      const news = ((await callServer('news_discovery', { keyword, source: 'google', ...(__sacWeb ? { siteUrl: currentData?.siteUrl } : {}) })) as any)?.structuredContent;
      const arts: any[] = news?.articles ?? [], from: string | null = news?.staleFrom ?? null;
      if (!arts.length && news?.googleError) throw new Error(news.googleError);
      out.innerHTML = (from ? `<p class="hint">Google News is not answering, so these are from ${esc(String(from).slice(0, 16).replace('T', ' '))} UTC.</p>` : '') + (arts.length ? tbl('<tr><th>Article</th><th>Source</th><th>When</th></tr>', arts.slice(0, 20).map(a => `<tr><td><a class="rec-url" href="${safeHref(a.url)}" target="_blank" rel="noopener">${esc(a.title ?? '(untitled)')}</a></td><td>${esc(a.source ?? '–')}</td><td>${esc(a.timestamp ?? '–')}</td></tr>`).join('')) : `<div class="empty-state">No news for “${esc(keyword)}”.</div>`);
    }
  } catch (e) {
    out.innerHTML = `<div class="empty-state">Lookup failed: ${esc(e instanceof Error ? e.message : String(e))}</div>`;
  }
}

// Trapped authority (Architecture tab): external authority (referring domains) buried deep
// internally — the fix is to link to these pages from higher up. Needs pull_backlinks.
function renderTrapped(data: DashboardData): void {
  const el = document.getElementById('trappedTable');
  if (!el) return;
  const rows = data.trappedAuthority ?? [];
  if (!rows.length) {
    // From the STORED backlink rows (the Links tab and the Summary coverage read the same), not the key.
    const stored = Math.max(data.backlinkProfile?.pagesTotal ?? 0, (data as any).coverage?.backlinkPages ?? 0);
    el.innerHTML = `<div class="empty-state">${esc(trappedEmptyReason({ backlinkPages: stored, hasKey: data.apiKeys ? data.apiKeys.dataforseo : null }))}</div>`;
    return;
  }
  // Majestic-enriched view shows Trust Flow + the page's top topic; otherwise the DataForSEO view.
  const enriched = rows.some(r => r.trustFlow != null);
  const head = `<tr><th>Page</th><th class="num">Ref domains</th>${enriched ? '<th class="num">Trust Flow</th><th>Top topic</th>' : '<th class="num">Backlinks</th>'}<th class="num">Click depth</th><th class="num">iPR</th></tr>`;
  const body = rows.map(r => `<tr><td class="url" title="${esc(r.url)}">${esc(shortPath(r.url))}</td><td class="num">${fmt(r.referringDomains)}</td>${enriched ? `<td class="num">${r.trustFlow ?? '–'}</td><td>${esc(r.topTopic ?? '–')}</td>` : `<td class="num">${fmt(r.backlinks)}</td>`}<td class="num" title="${r.clickDepth == null ? 'Not reachable through in-content links from the homepage' : ''}">${r.clickDepth == null ? 'unreachable' : r.clickDepth}</td><td class="num">${r.ipr}</td></tr>`).join('');
  el.innerHTML = `<table><thead>${head}</thead><tbody>${body}</tbody></table>`;
}

// On-demand only: fetch DataForSEO data for the ONE clicked keyword (never bulk -
// a site can have a million keywords; we enrich what's on screen / clicked).
async function loadRelated(keyword: string): Promise<void> {
  const el = $('related');
  // Related terms and search volume are paid DataForSEO lookups: not offered in the browser.
  if (__sacWeb) {
    el.innerHTML = `<div class="group-label">“${esc(keyword)}”</div>${askChip(askClaudePrompt.relatedTerms(keyword), 'Related searches and search volume are paid DataForSEO lookups:')}`;
    return;
  }
  el.innerHTML = `<div class="group-label">Looking up “${esc(keyword)}”…</div>`;
  try {
    const got = await lookUp([['related_terms', { keyword }], ['keyword_volume', { keywords: [keyword] }]], el); if (!got) return;
    const [relRes, volRes] = got;
    const sc = relRes?.structuredContent ?? {};
    const paa: string[] = sc.peopleAlsoAsk ?? [];
    const rel: string[] = sc.relatedSearches ?? [];
    const vol = volRes?.structuredContent?.keywords?.[0];
    const tags = (xs: string[]): string => xs.map(x => `<span class="tag">${esc(String(x))}</span>`).join('');
    el.innerHTML =
      (vol ? `<div class="group-label">“${esc(keyword)}” - search volume</div><span class="tag">${esc(String(vol.searchVolume ?? 'n/a'))}/mo</span><span class="tag">CPC ${esc(String(vol.cpc ?? 'n/a'))}</span>` : '') +
      (paa.length ? `<div class="group-label">People also ask</div>${tags(paa)}` : '') +
      (rel.length ? `<div class="group-label">Related searches</div>${tags(rel)}` : '') +
      (!paa.length && !rel.length && !vol ? `<div class="group-label">No DataForSEO data for “${esc(keyword)}”.</div>` : '');
  } catch (e) {
    el.innerHTML = `<div class="group-label">Lookup failed: ${esc(e instanceof Error ? e.message : String(e))}</div>`;
  }
}

/** In chat there is no page to reload: Refresh re-reads the (free) payload and repaints. */
let overviewTabs: { reset: () => void } | null = null;
function setupRefreshButton(): void {
  const btn = document.getElementById('refreshBtn') as HTMLButtonElement | null;
  if (!btn) return;
  btn.onclick = (): void => {
    if (!loadedSite || btn.disabled) return;
    btn.disabled = true; btn.textContent = 'Refreshing...';
    dataLoaded = false;
    void loadDashboard(loadedSite).then(() => { overviewTabs?.reset(); })
      .finally(() => { btn.disabled = false; btn.textContent = 'Refresh'; });
  };
}

// Light/dark toggle (pricemonitor ◐). Reuses the existing theme path: applyHostContext
// stamps data-theme + the .dark class, then render(currentData) re-tints the ECharts
// (they read CSS custom properties at build time). Persisted per-origin in localStorage.
const THEME_KEY = 'sac-theme';
const ICON_SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
const ICON_MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
const themeName = (): 'light' | 'dark' => document.documentElement.classList.contains('dark') ? 'dark' : 'light';
const savedTheme = (): 'light' | 'dark' | null => {
  try { const t = localStorage.getItem(THEME_KEY); return t === 'dark' || t === 'light' ? t : null; } catch { return null; }
};
function paintThemeToggle(): void {
  const btn = document.getElementById('themeToggle');
  if (!btn) return;
  const dark = themeName() === 'dark';
  btn.innerHTML = dark ? ICON_SUN : ICON_MOON; // shows the mode you'll switch TO
  btn.setAttribute('aria-pressed', String(dark));
}
/** Download menu: the workbook, the CSV files or the PDF, each for the property on screen only. Browser dashboard only. */
function setupDownloads(): void {
  const menu = document.getElementById('dlMenu') as HTMLDetailsElement | null;
  if (!menu || !__sacWeb?.siteUrl) return;
  const site = encodeURIComponent(__sacWeb.siteUrl);
  const label = menu.querySelector('summary')!;
  menu.hidden = false;
  document.addEventListener('click', ev => { if (!menu.contains(ev.target as Node)) menu.open = false; });
  menu.addEventListener('keydown', ev => { if (ev.key === 'Escape') { menu.open = false; label.focus(); } });
  menu.querySelectorAll<HTMLButtonElement>('[data-dl]').forEach(b => {
    b.onclick = async (): Promise<void> => {
      const kind = b.dataset.dl!;
      menu.open = false; menu.classList.add('busy'); label.textContent = 'Preparing...';
      try {
        const r = await fetch(kind === 'pdf' ? `/report?siteUrl=${site}` : `/export?siteUrl=${site}&format=${kind}&days=${winDays}`);
        toast(`Downloaded ${await saveReply(r, `seo-data.${kind}`)}`, 'ok');
      } catch (e) { toast(`Nothing downloaded: ${e instanceof Error ? e.message : String(e)}`, 'warn'); }
      finally { menu.classList.remove('busy'); label.textContent = 'Download'; }
    };
  });
}
function setupThemeToggle(): void {
  setupDownloads();
  const btn = document.getElementById('themeToggle');
  if (!btn) return;
  paintThemeToggle();
  btn.onclick = (): void => {
    const next = themeName() === 'dark' ? 'light' : 'dark';
    applyHostContext({ theme: next });
    try { localStorage.setItem(THEME_KEY, next); } catch { /* private mode */ }
    paintThemeToggle();
    recolour();
    repaintDomainViews();
  };
}

// Boot: connect to the host. Production-inert preview hook - a screenshot harness can
// set window.__DASH_FIXTURE__ to render real data with no host. Placed last so every
// definition (incl. SEV_ORDER/renderFindings) is initialised before render() runs.
const __fixture = (window as any).__DASH_FIXTURE__;
wireExplain();
wireAskClaude(); // every page has Copy buttons, Settings and Research too
// The first chart waits for the typeface: a canvas keeps the font it was drawn in.
void chartFonts().then(() => {
if (__fixture) {
  applyHostContext({ theme: (window as any).__DASH_THEME__ ?? 'light' });
  // The web server serves the page with no fixture; a fixture without it is an exported report,
  // where nothing can be run: no Actions button to point at, no Claude to ask.
  if (__isExport) setCtaContext('none', (__fixture as DashboardData).siteUrl);
  currentData = __fixture; render(__fixture);
} else if (__sacWeb) {
  // Web mode: a ?theme= deep-link wins (headless capture / shared link), else a saved choice, else light.
  const urlTheme = new URLSearchParams(location.search).get('theme');
  const bootTheme: 'light' | 'dark' = (urlTheme === 'dark' || urlTheme === 'light')
    ? urlTheme
    : (savedTheme() ?? 'light');
  applyHostContext({ theme: bootTheme });
  // One dashboard for every domain: the dropdown moves between All domains, a property and a
  // watched domain; a property also gets the sidebar actions (free jobs).
  void buildDomainPicker(__sacWeb, callServer);
  setupAppNav(__sacWeb);
  if (__sacWeb.view === 'domains') showDomainsView(__sacWeb, callServer);
  else if (__sacWeb.view === 'settings') showSettingsView(__sacWeb, callServer);
  else if (__sacWeb.view === 'research') showResearchView(__sacWeb, callServer, downloadCsv);
  else if (__sacWeb.domain) void showWatchedDomain(__sacWeb.domain, callServer, __sacWeb.locationCode);
  else {
    // A read-only dashboard has no Actions panel: its "do this next" prompts ask Claude instead.
    setupActions(__sacWeb.siteUrl, callServer, enabled => {
      const mode = enabled ? 'actions' : 'ask';
      if (mode === getCtaMode()) return;
      setCtaContext(mode, __sacWeb.siteUrl);
      if (currentData) render(currentData);
    });
    setupRangeControl();
    loadDashboard(__sacWeb.siteUrl);
  }
} else {
  setCtaContext('ask');
  setupRefreshButton();
  routeLinksThroughHost(app);
  app.connect().then(() => applyHostContext(app.getHostContext() as any));
}
});

// The brand links to the web server's "All domains" page: only that server has it.
if (!__sacWeb) document.getElementById('brandHome')?.removeAttribute('href');

// "3h ago" and "checked 2d ago" are worked out when a panel is painted: repaint those panels each
// minute so a page left open doesn't keep saying "just now". (The data itself is not re-read.)
setInterval(() => {
  if (!currentData || document.hidden) return;
  renderSideFreshness(currentData);
  repaintAges(currentData);
  const sig = document.getElementById('aiSignals');
  if (sig?.innerHTML) sig.innerHTML = aiSignalsHtml(currentData);
}, 60_000);

document.getElementById('licenceLine')!.innerHTML = licenceHtml();
// Wire the light/dark toggle in every mode (the button is static in dashboard.html).
setupThemeToggle();
sortableTables();

