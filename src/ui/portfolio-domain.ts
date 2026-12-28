/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// SEO Console - the domain overview for one portfolio domain. Honesty rules:
// estimated vs measured are always labelled; the partial month is hollow "to date"; unknown is never
// "no"; no AI visibility score.
import { esc, fmtNum, fmtCompact, fmtDate, fmtMonth } from './lib/h.js';
import { EChartWrapper, chartPalette, axisDefaults, tooltipDefaults, monoFont } from './lib/echart.js';
import { askButton, askChip, askClaudePrompt } from './askClaude.js';

type Change = { from: string; to: string; mode: 'pct' | 'abs'; value: number; diff: number };
type Metric = { value: number | null; source: 'snapshot' | 'history' | null; asOf: string | null; month: Change | null; year: Change | null; spark: (number | null)[]; partial: number | null; empty?: string };
type CrawlState = { status: number | null; indexable: boolean | null; label: string };
type DomainSeries = {
  month: string; partial: boolean; organicEtv: number | null; paidEtv: number | null; organicCount: number | null;
  buckets: { pos_1_3: number | null; pos_4_10: number | null; pos_11_20: number | null; pos_21_50: number | null; pos_51_100: number | null };
  referringMainDomains: number | null; rank: number | null; newReferringMainDomains: number | null; lostReferringMainDomains: number | null;
  aiGoogle: { mentions: number | null; volume: number | null }; aiChatgpt: { mentions: number | null; volume: number | null };
  gscClicks: number | null;
};
type DomainOverview = {
  version: string;
  row: {
    domain: string; locationCode: number; country: string; countryName: string; kind: 'owned' | 'watched'; group: string | null; siteUrls: string[];
    clicks28: { value: number; prior: number; change: Change; window: { start: string; end: string } } | null;
    audit: { score: number; prior: number | null; at: string } | null;
    organicKeywords: Metric; organicTraffic: Metric; paidKeywords: Metric; paidTraffic: Metric; referringDomains: Metric; domainRank: Metric;
    aiMentions: Metric & { platforms: { google: number | null; chat_gpt: number | null }; chatgptUsOnly: boolean };
    attention: string[];
  };
  months: { lastComplete: string; previous: string; yearAgo: string; current: string };
  series: DomainSeries[];
  serpMix: { organic: number | null; paid: number | null; aiOverviewReference: number | null; featuredSnippet: number | null; localPack: number | null; capturedAt: string } | null;
  trafficShare: { basis: string; domains: { domain: string; etv: number; share: number }[] } | null;
  countries: { code: number; iso: string; name: string; etv: number; count: number; share: number }[];
  topPages: {
    traffic: { url: string; etv: number | null; keywords: number | null; crawl: CrawlState | null; clicks28: number | null }[];
    links: { url: string; referringDomains: number | null; backlinks: number | null; brokenBacklinks: number | null; crawl: CrawlState | null; clicks28: number | null }[];
    cited: { url: string; mentions: number | null; volume: number | null; crawl: CrawlState | null; clicks28: number | null }[];
  };
  citedSources: { domain: string; mentions: number | null; volume: number | null }[];
  rankCitation: { keyword: string; url: string; aioPresent: boolean | null; aioCitesUs: boolean | null; organicRank: number | null; gscPosition: number | null; impressions: number | null; researchedAt: string | null }[];
  gsc: { clicks28: number; impressions28: number; pagesWithClicks: number; window: { start: string; end: string } } | null;
  trackedKeywords?: {
    total: number; unchecked: number;
    rows: { keyword: string; position: number | null; serpDepth: number | null; previous: number | null; change: number | null; status: string; url: string | null; shownAs: string | null; checkedAt: string | null; unattributed: number | null }[];
  };
  aiPanel?: {
    prompts: number;
    engines: { engine: string; label: string; model: string | null; month: string | null; months: string[]; promptsRun: number; mentioned: number; cited: number; citeUnknown?: number; phraseOnly: number; noAnswer: number; lastError: { status: string; error: string | null; at: string } | null }[];
    rows: { prompt: string; locationCode: number; cells: { engine: string; state: string; month: string | null; model: string | null; citedUrls: string[] }[] }[];
  };
  capturedAt: { weekly: string | null; monthly: string | null };
  notes: string[];
};

/** Charts per mounted overview: the dashboard shows the market part and the AI part in two tabs at
 * once, so one render must never dispose the other's charts. */
const chartState = new WeakMap<HTMLElement, { charts: EChartWrapper[]; ai: EChartWrapper[] }>();

function ensureStyles(): void {
  if (document.getElementById('pf-domain-style')) return;
  const style = document.createElement('style');
  style.id = 'pf-domain-style';
  style.textContent = `
    .pf-domain{font-family:var(--font);color:var(--text-primary);min-height:100%;}
    .pf-domain *{box-sizing:border-box;}
    .pf-domain .pf-wrap{display:flex;flex-direction:column;gap:16px;padding-bottom:40px;}
    .pf-domain .pf-card{background:var(--bg-card);border:1px solid var(--border-standard);border-radius:var(--radius);padding:16px 18px;min-width:0;}
    .pf-domain .pf-card{overflow-x:auto;}
    .pf-domain .pf-search-grid>*,.pf-domain .pf-two-col>*,.pf-domain .pf-ai-grid-two>*,.pf-domain .pf-donut-wrap>*{min-width:0;}
    .pf-domain .pf-section-label{font-family:var(--font-display);font-size:17px;font-weight:600;line-height:24px;color:var(--text-primary);margin:0 0 10px;} .pf-domain .pf-card-head .pf-section-label{margin:0;} .pf-domain .pf-scroll{overflow-x:auto;}
    .pf-domain .pf-card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px;}
    .pf-domain .pf-topline{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:13px;}
    .pf-domain .pf-back{background:none;border:0;padding:0;color:var(--accent);cursor:pointer;font-size:13px;text-decoration:underline;text-underline-offset:2px;}
    .pf-domain .pf-breadcrumb{color:var(--text-muted);}
    .pf-domain .pf-title-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:8px;}
    .pf-domain .pf-title{font-family:var(--font-mono);font-size:22px;line-height:1.2;margin:0;color:var(--text-primary);word-break:break-word;}
    .pf-domain .pf-badge{display:inline-flex;align-items:center;border-radius:var(--radius-pill);padding:2px 8px;font-size:13px;font-weight:500;}
    .pf-domain .pf-badge-owned{color:var(--text-secondary);background:var(--bg-inset);}
    .pf-domain .pf-badge-watched{color:var(--text-secondary);background:var(--bg-inset);}
    .pf-domain .pf-country{font-family:var(--font-mono);font-size:13px;color:var(--text-secondary);background:var(--bg-inset);border-radius:var(--radius-sm);padding:2px 8px;}
    .pf-domain .pf-group{color:var(--text-muted);font-size:13px;}
    .pf-domain .pf-header-spacer{flex:1;}
    .pf-domain .pf-meta{display:flex;align-items:center;gap:12px;flex-wrap:wrap;color:var(--text-secondary);font-size:13px;}
    .pf-domain .pf-meta a{color:var(--accent);text-decoration:none;}
    .pf-domain .pf-meta a:hover{text-decoration:underline;}
    .pf-domain .pf-attention{background:color-mix(in srgb, var(--intent-danger) 8%, transparent);border:1px solid color-mix(in srgb, var(--intent-danger) 25%, transparent);border-radius:var(--radius-sm);padding:8px 12px;margin-top:12px;}
    .pf-domain .pf-attention ul{list-style:none;margin:0;padding:0;}
    .pf-domain .pf-attention li{display:flex;align-items:center;gap:8px;color:var(--text-secondary);font-size:13px;padding:2px 0;}
    .pf-domain .pf-attention li::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--intent-danger);flex:0 0 auto;}
    .pf-domain .pf-search-grid{display:grid;grid-template-columns:2fr 1fr;gap:16px;}
    .pf-domain .pf-kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:18px 24px;}
    .pf-domain .pf-kpis.pf-gsc{grid-template-columns:1fr;}
    .pf-domain .pf-kpi-tile{min-width:0;}
    .pf-domain .pf-kpi-label{font-size:13px;color:var(--text-secondary);margin-bottom:6px;}
    .pf-domain .pf-kpi-value{font-family:var(--font-display);font-weight:600;font-size:22px;line-height:28px;color:var(--text-primary);font-variant-numeric:tabular-nums;display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
    .pf-domain .pf-kpi-value *{font-family:inherit;} .pf-domain .pf-chip{font-size:13px;}
    .pf-domain .pf-kpi-caption{display:block;font-size:13px;color:var(--text-muted);margin-top:4px;}
    .pf-domain .pf-null{color:var(--text-muted);}
    .pf-domain .pf-chip{display:inline-flex;align-items:center;padding:1px 7px;border-radius:var(--radius-pill);font-family:var(--font-mono);font-size:13px;font-weight:500;white-space:nowrap;}
    .pf-domain .pf-up{color:var(--intent-success);background:color-mix(in srgb, var(--intent-success) 12%, transparent);}
    .pf-domain .pf-down{color:var(--intent-danger);background:color-mix(in srgb, var(--intent-danger) 12%, transparent);}
    .pf-domain .pf-neutral{color:var(--text-muted);background:var(--bg-inset);}
    .pf-domain .pf-muted{color:var(--text-muted);font-size:13px;padding:12px 0;}
    .pf-domain .pf-traffic-share{margin-top:16px;border-top:1px solid var(--border-subtle);padding-top:14px;}
    .pf-domain .pf-share-label{font-size:13px;color:var(--text-secondary);margin-bottom:8px;}
    .pf-domain .pf-share-track{display:flex;height:10px;border-radius:var(--radius-pill);overflow:hidden;background:var(--bg-inset);border:1px solid var(--border-subtle);}
    .pf-domain .pf-share-seg{height:100%;min-width:2px;}
    .pf-domain .pf-share-seg.pf-own{outline:2px solid var(--text-primary);outline-offset:-2px;}
    .pf-domain .pf-share-legend{display:flex;flex-wrap:wrap;gap:12px;margin-top:8px;font-size:13px;color:var(--text-secondary);}
    .pf-domain .pf-share-legend-item{display:inline-flex;align-items:center;gap:6px;}
    .pf-domain .pf-dot{width:8px;height:8px;border-radius:50%;display:inline-block;}
    .pf-domain .pf-segmented{display:inline-flex;background:var(--bg-inset);border:1px solid var(--border-subtle);border-radius:var(--radius-pill);padding:2px;gap:2px;}
    .pf-domain .pf-seg-btn{appearance:none;border:0;background:transparent;color:var(--text-secondary);padding:5px 10px;border-radius:var(--radius-pill);font-size:13px;cursor:pointer;white-space:nowrap;}
    .pf-domain .pf-seg-btn.is-active{background:var(--accent-bg);color:var(--accent);box-shadow:inset 0 -2px 0 var(--accent);}
    .pf-domain .pf-ai-kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:18px 24px;margin-bottom:16px;}
    .pf-domain .pf-chart{height:260px;width:100%;}
    .pf-domain .pf-chart-sm{height:280px;width:100%;}
    .pf-domain .pf-chart-tall{height:400px;width:100%;}
    .pf-domain .pf-chart-pie{height:260px;width:100%;}
    .pf-domain .pf-ai-note{color:var(--text-muted);font-size:13px;margin-top:10px;line-height:1.5;}
    .pf-domain .pf-two-col{display:grid;grid-template-columns:1fr 1fr;gap:16px;}
    .pf-domain .pf-ai-grid-two{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:18px;}
    .pf-domain .pf-donut-wrap{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(200px,1fr);gap:16px;align-items:center;}
    .pf-domain .pf-table{width:100%;border-collapse:collapse;border-spacing:0;font-variant-numeric:tabular-nums;}
    .pf-domain .pf-table th{font-size:13px;color:var(--text-muted);font-weight:500;text-align:left;white-space:nowrap;font-variant-numeric:normal;padding:7px 10px;border-bottom:1px solid var(--border-subtle);}
    .pf-domain .pf-table td{padding:7px 10px;font-size:13px;color:var(--text-primary);border-bottom:1px solid var(--border-subtle);vertical-align:top;}
    .pf-domain .pf-table tr:last-child td{border-bottom:0;}
    .pf-domain .pf-table td.n,.pf-domain .pf-table th.n{text-align:right;} .pf-domain .pf-table td.n{font-family:var(--font-mono);}
    .pf-domain .pf-pill{display:inline-flex;align-items:center;border-radius:var(--radius-pill);padding:1px 8px;font-size:13px;white-space:nowrap;}
    .pf-domain .pf-pill.pf-yes{color:var(--intent-success);background:color-mix(in srgb, var(--intent-success) 12%, transparent);}
    .pf-domain .pf-pill.pf-no{color:var(--text-secondary);background:var(--bg-inset);}
    .pf-domain .pf-pill.pf-unknown{color:var(--text-muted);background:transparent;border:1px dashed var(--border-standard);}
    .pf-domain .pf-pill.pf-warn{color:var(--intent-warning);background:color-mix(in srgb, var(--intent-warning) 12%, transparent);}
    .pf-domain .pf-pill.pf-danger{color:var(--intent-danger);background:color-mix(in srgb, var(--intent-danger) 12%, transparent);}
    .pf-domain .pf-row-error td{background:color-mix(in srgb, var(--intent-danger) 7%, transparent);}
    .pf-domain .pf-row-note{color:var(--intent-danger);font-size:13px;margin-top:3px;}
    .pf-domain .pf-url{display:inline-block;max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:middle;color:var(--accent);text-decoration:none;font-family:var(--font-mono);font-size:13px;}
    .pf-domain .pf-url:hover{text-decoration:underline;}
    .pf-domain .pf-inline-bar{height:6px;background:var(--bg-inset);border-radius:var(--radius-pill);overflow:hidden;min-width:70px;}
    .pf-domain .pf-inline-fill{height:100%;background:var(--chart-categorical-1);}
    .pf-domain .pf-sources{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px;}
    .pf-domain .pf-sources li{display:flex;flex-direction:column;gap:4px;padding:3px 0;}
    .pf-domain .pf-src-top{display:flex;justify-content:space-between;gap:10px;font-size:13px;}
    .pf-domain .pf-src-d{font-family:var(--font-mono);color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;}
    .pf-domain .pf-src-n{font-family:var(--font-mono);color:var(--text-secondary);white-space:nowrap;}
    .pf-domain .pf-caption{color:var(--text-muted);font-size:13px;margin-top:8px;}
    .pf-domain .pf-ai-panel,.pf-domain .pf-ai-part{margin-top:24px;}
    .pf-domain .pf-muted-inline{color:var(--text-secondary);font-size:13px;word-break:break-word;}
    .pf-domain .pf-tabs{display:flex;gap:6px;border-bottom:1px solid var(--border-subtle);width:100%;flex-wrap:wrap;margin-bottom:12px;}
    .pf-domain .pf-tab{appearance:none;background:transparent;border:0;color:var(--text-secondary);padding:8px 10px;border-bottom:2px solid transparent;cursor:pointer;font-size:13px;}
    .pf-domain .pf-tab.is-active{color:var(--accent);background:var(--accent-bg);border-color:var(--accent);}
    @media(max-width:1100px){
      .pf-domain .pf-search-grid,.pf-domain .pf-two-col,.pf-domain .pf-ai-grid-two,.pf-domain .pf-donut-wrap{grid-template-columns:1fr;}
      .pf-domain .pf-kpis,.pf-domain .pf-ai-kpis{grid-template-columns:repeat(2,1fr);}
    }
    @media(max-width:620px){ .pf-domain .pf-kpis,.pf-domain .pf-ai-kpis{grid-template-columns:1fr;} }
  `;
  document.head.appendChild(style);
}

function pathFromUrl(url: string): string {
  try { const u = new URL(url); return u.pathname + u.search; } catch { return url; }
}

function deltaChip(c: Change | null): string {
  if (!c) return '';
  const cls = c.value > 0 ? 'pf-up' : c.value < 0 ? 'pf-down' : 'pf-neutral';
  const sign = c.value > 0 ? '+' : c.value < 0 ? '-' : '';
  const text = c.mode === 'pct' ? `${sign}${Math.abs(c.value).toFixed(1)}%` : `${sign}${fmtNum(Math.abs(Math.round(c.value)))}`;
  return `<span class="pf-chip ${cls}">${text}</span>`;
}

// Unknown is its own state: a citation we couldn't resolve is never reported as "no".
/** `good`: a yes here is a result to be glad of. Otherwise it is only a fact. */
function yesNoUnknownPill(value: boolean | null, good = false): string {
  if (value === true) return `<span class="pf-pill ${good ? 'pf-yes' : 'pf-no'}">yes</span>`;
  if (value === false) return '<span class="pf-pill pf-no">no</span>';
  return '<span class="pf-pill pf-unknown" title="Not resolved: the AI Overview or its citations did not load">unknown</span>';
}

function crawlPillHtml(crawl: CrawlState | null, isOwned: boolean): string {
  if (!isOwned) return '<span class="pf-pill pf-unknown" title="watched domain: no crawl">-</span>';
  if (!crawl || crawl.status === null) return '<span class="pf-pill pf-no">not crawled</span>';
  const s = crawl.status;
  const cls = s === 200 && crawl.indexable === false ? 'pf-warn' : s >= 300 ? 'pf-danger' : s >= 200 && s < 300 ? 'pf-yes' : 'pf-no';
  return `<span class="pf-pill ${cls}">${esc(crawl.label || String(s))}</span>`;
}

/** `embedded`: shown as a tab inside the domain's own property dashboard, so no back link and no
 * link to the dashboard it is already in. `backLabel` names where Back goes. */
export function renderDomainOverview(root: HTMLElement, o: any, opts: { onBack: () => void; onRefresh?: () => void; embedded?: boolean; /** The page's own title names the domain. */ named?: boolean; backLabel?: string; section?: 'all' | 'market' | 'ai' }): void {
  const st = chartState.get(root) ?? { charts: [], ai: [] };
  chartState.set(root, st);
  st.charts.forEach(c => c.dispose()); st.charts = [];
  st.ai.forEach(c => c.dispose()); st.ai = [];
  const section = opts.section ?? 'all';
  const showMarket = section !== 'ai', showAi = section !== 'market';
  ensureStyles();

  const data = o as DomainOverview;
  const pal = chartPalette();
  const isOwned = data.row.kind === 'owned';
  const isWeb = !!(window as any).__SAC_WEB__;
  const capturedAt = data.capturedAt.weekly ?? data.capturedAt.monthly;
  const capturedStr = capturedAt ? fmtDate(capturedAt) : 'never';
  const chatLabel = data.row.locationCode === 2840 ? 'ChatGPT' : 'ChatGPT (US)';

  const addChart = (el: HTMLElement | null, list: EChartWrapper[]): EChartWrapper | null => {
    if (!el) return null;
    const c = new EChartWrapper(el); list.push(c); return c;
  };

  const metricTile = (label: string, m: Metric, valueFmt: (v: number) => string, captionExtra?: string): string => {
    const valHtml = m.value === null ? '<span class="pf-null">-</span>' : esc(valueFmt(m.value));
    let caption = '';
    if (m.value === null) caption = `<span class="pf-kpi-caption pf-empty">${esc(m.empty ?? 'no data')}</span>`;
    else if (m.month) caption = `<span class="pf-kpi-caption">${esc(`${fmtMonth(m.month.to)} vs ${fmtMonth(m.month.from)}`)}${captionExtra ? `. ${esc(captionExtra)}` : ''}</span>`;
    else if (captionExtra) caption = `<span class="pf-kpi-caption">${esc(captionExtra)}</span>`;
    return `<div class="pf-kpi-tile"><div class="pf-kpi-label">${esc(label)}</div><div class="pf-kpi-value">${valHtml} ${m.value === null ? '' : deltaChip(m.month)}</div>${caption}</div>`;
  };
  const simpleKpi = (label: string, value: number | null, chip: string, caption: string): string =>
    `<div class="pf-kpi-tile"><div class="pf-kpi-label">${esc(label)}</div><div class="pf-kpi-value">${value === null ? '<span class="pf-null">-</span>' : esc(fmtCompact(value))} ${chip}</div><div class="pf-kpi-caption">${esc(caption)}</div></div>`;

  const attentionHtml = data.row.attention.length
    ? `<div class="pf-attention"><ul>${data.row.attention.map(a => `<li>${esc(a)}</li>`).join('')}</ul></div>` : '';
  const dashLink = isOwned && isWeb && !opts.embedded && data.row.siteUrls.length
    ? `<a href="/dashboard?siteUrl=${encodeURIComponent(data.row.siteUrls[0])}">Open property dashboard</a>` : '';

  const searchKpis = [
    metricTile('Domain Rank', data.row.domainRank, v => `${Math.round(v)} / 100`, 'DataForSEO, not an Authority Score'),
    metricTile('Organic traffic (estimated)', data.row.organicTraffic, v => fmtCompact(Math.round(v))),
    metricTile('Organic keywords', data.row.organicKeywords, fmtCompact),
    metricTile('Referring domains', data.row.referringDomains, fmtCompact),
    metricTile('Paid traffic (estimated)', data.row.paidTraffic, v => fmtCompact(Math.round(v))),
    metricTile('Paid keywords', data.row.paidKeywords, fmtCompact),
  ].join('');

  let gscHtml: string;
  if (!isOwned) gscHtml = '<div class="pf-muted">Search Console data exists only for owned sites.</div>';
  else if (!data.gsc) gscHtml = '<div class="pf-muted">No Search Console data yet for this site.</div>';
  else {
    const g = data.gsc;
    const cap = `${fmtDate(g.window.start)} to ${fmtDate(g.window.end)}`;
    gscHtml = `<div class="pf-kpis pf-gsc">
      ${simpleKpi('Clicks, 28 days', g.clicks28, deltaChip(data.row.clicks28?.change ?? null), cap)}
      ${simpleKpi('Impressions, 28 days', g.impressions28, '', cap)}
      ${simpleKpi('Pages with clicks', g.pagesWithClicks, '', cap)}
    </div><div class="pf-caption">Measured by Google, all countries</div>`;
  }

  let shareHtml = '';
  if (data.trafficShare) {
    const src = data.trafficShare;
    const own = src.domains.find(x => x.domain === data.row.domain) ?? null;
    const ordered = own ? [own, ...src.domains.filter(x => x.domain !== data.row.domain)] : src.domains;
    const colour = (i: number) => pal.categorical[i % pal.categorical.length];
    shareHtml = `<div class="pf-traffic-share">
      <div class="pf-share-label">Traffic share ${esc(src.basis)}: <strong>${own ? `${own.share.toFixed(1)}%` : 'not listed'}</strong></div>
      <div class="pf-share-track">${ordered.map((x, i) => `<div class="pf-share-seg ${x.domain === data.row.domain ? 'pf-own' : ''}" title="${esc(x.domain)} ${x.share.toFixed(1)}%" style="width:${Math.max(0, x.share)}%;background:${colour(i)}"></div>`).join('')}</div>
      <div class="pf-share-legend">${ordered.map((x, i) => `<span class="pf-share-legend-item"><span class="pf-dot" style="background:${colour(i)}"></span>${esc(x.domain)} ${x.share.toFixed(1)}%</span>`).join('')}</div>
    </div>`;
  }

  root.innerHTML = `
    <div class="pf-domain"><div class="pf-wrap">
      ${opts.embedded ? `${section === 'ai' ? '' : attentionHtml}<p class="pf-caption">${esc(data.row.countryName)}. ${capturedStr === 'never' ? 'No DataForSEO data captured yet.' : `DataForSEO data captured ${esc(capturedStr)}.`}</p>` : `<header class="pf-card">
        ${opts.embedded ? '' : `<div class="pf-topline"><button class="pf-back" type="button" id="pf-back">${esc(opts.backLabel ?? 'Back to domains')}</button><span class="pf-breadcrumb">Domains / ${esc(data.row.domain)}</span>${opts.onRefresh ? '<span class="pf-header-spacer"></span><button class="pf-back" type="button" id="pf-refresh" title="Re-read the stored data (free)">Refresh</button>' : ''}</div>`}
        <div class="pf-title-row">
          ${opts.embedded || opts.named ? '' : `<h1 class="pf-title">${esc(data.row.domain)}</h1>`}
          <span class="pf-country" title="${esc(data.row.countryName)}">${esc(data.row.country)}</span>
          ${isOwned ? '<span class="pf-badge pf-badge-owned">Yours</span>' : '<span class="pf-badge pf-badge-watched">Watched</span>'}
          ${data.row.group ? `<span class="pf-group">${esc(data.row.group)}</span>` : ''}
          <span class="pf-header-spacer"></span>
          <div class="pf-meta"><span>${capturedStr === 'never' ? 'No data captured yet' : `Data captured ${esc(capturedStr)}`}</span>${dashLink}</div>
        </div>
        ${attentionHtml}
      </header>`}
      ${showMarket ? `<section class="pf-card">
        <div class="pf-search-grid">
          <div><h2 class="pf-section-label">Search (estimated, ${esc(data.row.countryName)})</h2><div class="pf-kpis">${searchKpis}</div></div>
          <div><h2 class="pf-section-label">Search Console (measured)</h2>${gscHtml}</div>
        </div>
        ${shareHtml}
      </section>` : ''}
      ${showAi ? `<section class="pf-card">
        <div class="pf-card-head">
          <h2 class="pf-section-label">AI search</h2>
          <div class="pf-segmented" id="pf-seg-ai" role="group" aria-label="AI platform">
            <button class="pf-seg-btn is-active" type="button" data-ai="google">AI Overviews</button>
            <button class="pf-seg-btn" type="button" data-ai="chatgpt">${esc(chatLabel)}</button>
          </div>
        </div>
        <div id="pf-ai-body"></div>
      </section>` : ''}
      ${showMarket ? `<section class="pf-card"><h2 class="pf-section-label">Traffic trend</h2><div id="pf-traffic-trend" class="pf-chart-tall"></div></section>
      <section class="pf-card"><div class="pf-two-col">
        <div><h2 class="pf-section-label">Keyword positions (estimated)</h2><div id="pf-positions-chart" class="pf-chart"></div></div>
        <div><h2 class="pf-section-label">Search results mix</h2>
          <div class="pf-donut-wrap"><div id="pf-serpmix-chart" class="pf-chart-pie"></div><div id="pf-serpmix-legend"></div></div>
          <div class="pf-caption">${data.serpMix ? `Keywords by result type, captured ${esc(fmtDate(data.serpMix.capturedAt))}` : ''}</div>
        </div>
      </div></section>
      <section class="pf-card"><h2 class="pf-section-label">Countries</h2><div id="pf-countries-body"></div></section>
      <section class="pf-card"><h2 class="pf-section-label">Backlinks</h2><div id="pf-backlinks-chart" class="pf-chart"></div><div class="pf-caption">Monthly, from DataForSEO backlinks history</div></section>
      <section class="pf-card">
        <div class="pf-tabs" id="pf-top-tabs" role="tablist">
          <button class="pf-tab is-active" type="button" data-tab="traffic">By traffic (estimated)</button>
          <button class="pf-tab" type="button" data-tab="links">By links</button>
          ${showAi ? '<button class="pf-tab" type="button" data-tab="cited">Cited in AI Overviews</button>' : ''}
        </div>
        <div id="pf-top-pages-body"></div>
      </section>
      <section class="pf-card"><h2 class="pf-section-label">Tracked keywords (live Google results, ${esc(data.row.countryName)})</h2><div id="pf-tracked-body"></div></section>` : ''}
    </div></div>`;

  const rootEl = root.querySelector<HTMLElement>('.pf-domain');
  if (!rootEl) return;

  // Sections with nothing collected are named in one card, with what they give, not drawn empty.
  const full = data.series.filter(s => !s.partial);
  const missing = !showMarket ? [] : [
    { sel: '#pf-positions-chart', on: full.some(s => s.buckets.pos_1_3 !== null), what: 'keyword positions by month' },
    { sel: '#pf-serpmix-chart', on: !!data.serpMix, what: 'the kinds of result it appears in' },
    { sel: '#pf-countries-body', on: data.countries.length > 0, what: 'traffic by country' },
    { sel: '#pf-backlinks-chart', on: full.some(s => s.newReferringMainDomains !== null || s.lostReferringMainDomains !== null || s.referringMainDomains !== null), what: 'linking sites won and lost by month' },
    { sel: '#pf-top-pages-body', on: data.topPages.traffic.length + data.topPages.links.length > 0, what: 'the pages earning most traffic and links' },
  ].filter(m => !m.on);
  for (const m of missing) {
    const el = rootEl.querySelector<HTMLElement>(m.sel);
    const half = el?.closest<HTMLElement>('.pf-two-col > div');
    if (half) half.parentElement!.style.gridTemplateColumns = '1fr';
    (half ?? el?.closest<HTMLElement>('.pf-card'))?.setAttribute('hidden', '');
    if (half && !half.parentElement!.querySelector(':scope > div:not([hidden])')) half.closest('.pf-card')?.setAttribute('hidden', '');
  }
  if (missing.length) rootEl.querySelector('.pf-wrap')!.insertAdjacentHTML('beforeend', `<section class="pf-card"><h2 class="pf-section-label">Not collected yet</h2>
    <p class="pf-muted">${esc(missing.map(m => m.what).join(', ').replace(/^./, c => c.toUpperCase()))}. These come from DataForSEO, which charges per request. Claude quotes the price before anything is spent.</p>${askChip(askClaudePrompt.portfolioRefresh())}</section>`);

  /** Measures with different scales, one chart under another on the same months. */
  function stacked(x: string[], parts: { title: string; series: any[] }[]): object {
    const each = 100 / parts.length, at = (i: number, extra: number): string => `${(i * each + extra).toFixed(1)}%`, many = parts.flatMap(p => (p.series.length > 1 ? p.series.map(s => s.name as string) : [])), li = parts.findIndex(p => p.series.length > 1);
    return {
      tooltip: tooltipDefaults(pal, 'axis'), axisPointer: { link: [{ xAxisIndex: 'all' }] },
      title: parts.map((p, i) => ({ text: p.title, left: 0, top: at(i, 0), textStyle: { color: pal.text, fontSize: 13, fontWeight: 600 } })),
      ...(many.length ? { legend: { data: many, right: 0, top: at(li, 0), textStyle: { color: pal.text, fontSize: 13 } } } : {}),
      grid: parts.map((_, i) => ({ left: 56, right: 24, top: at(i, each * 0.18), height: `${(each * 0.62).toFixed(1)}%` })),
      xAxis: parts.map((_, i) => ({ type: 'category', gridIndex: i, data: x, ...(axisDefaults(pal) as any) })),
      yAxis: parts.map((_, i) => ({ type: 'value', gridIndex: i, splitNumber: 3, ...(axisDefaults(pal, { numeric: true }) as any) })),
      series: parts.flatMap((p, i) => p.series.map(s => ({ ...s, xAxisIndex: i, yAxisIndex: i }))),
    };
  }

  const clicksCell = (clicks: number | null): string =>
    !isOwned ? '<td class="n" title="watched domain: no Search Console">-</td>' : `<td class="n">${clicks === null ? '-' : fmtNum(clicks)}</td>`;
  const pageCell = (url: string): string => `<a class="pf-url" href="${esc(url)}" target="_blank" rel="noopener" title="${esc(url)}">${esc(pathFromUrl(url))}</a>`;
  const n = (v: number | null): string => (v === null ? '-' : fmtNum(v));

  const renderCountries = (): void => {
    const body = rootEl.querySelector<HTMLElement>('#pf-countries-body');
    if (!body) return;
    if (!data.countries.length) { body.innerHTML = '<div class="pf-muted">No country breakdown yet.</div>'; return; }
    body.innerHTML = `<table class="pf-table"><thead><tr><th>Country</th><th class="n">Organic traffic (estimated)</th><th class="n">Keywords</th><th>Share</th></tr></thead>
      <tbody>${data.countries.slice(0, 8).map(c => `<tr><td>${esc(c.name)}</td><td class="n">${fmtCompact(Math.round(c.etv))}</td><td class="n">${fmtNum(c.count)}</td>
        <td><div style="display:flex;align-items:center;gap:8px;"><div class="pf-inline-bar" style="flex:1"><div class="pf-inline-fill" style="width:${Math.max(0, Math.min(100, c.share))}%"></div></div><span style="font-family:var(--font-mono);font-size:13px">${c.share.toFixed(1)}%</span></div></td></tr>`).join('')}</tbody></table>`;
  };

  const renderTopPages = (tab: string): void => {
    const body = rootEl.querySelector<HTMLElement>('#pf-top-pages-body');
    if (!body) return;
    if (tab === 'traffic') {
      const rows = data.topPages.traffic;
      body.innerHTML = !rows.length ? '<div class="pf-muted">No top pages by traffic yet.</div>' : `<table class="pf-table">
        <thead><tr><th>Page</th><th class="n">Organic traffic (estimated)</th><th class="n">Keywords</th><th>Our crawl status</th><th class="n">Clicks, 28 days</th></tr></thead>
        <tbody>${rows.map(r => `<tr><td>${pageCell(r.url)}</td><td class="n">${r.etv === null ? '-' : fmtCompact(Math.round(r.etv))}</td><td class="n">${n(r.keywords)}</td><td>${crawlPillHtml(r.crawl, isOwned)}</td>${clicksCell(r.clicks28)}</tr>`).join('')}</tbody></table>`;
      return;
    }
    if (tab === 'links') {
      const rows = data.topPages.links;
      body.innerHTML = !rows.length ? '<div class="pf-muted">No top pages by links yet.</div>' : `<table class="pf-table">
        <thead><tr><th>Page</th><th class="n">Referring domains</th><th class="n">Backlinks</th><th class="n">Broken backlinks</th><th>Our crawl status</th><th class="n">Clicks, 28 days</th></tr></thead>
        <tbody>${rows.map(r => {
          const bad = isOwned && r.crawl?.status != null && r.crawl.status >= 400;
          return `<tr class="${bad ? 'pf-row-error' : ''}"><td>${pageCell(r.url)}${bad ? `<div class="pf-row-note">Linked page returns ${r.crawl!.status} in our crawl</div>` : ''}</td>
            <td class="n">${n(r.referringDomains)}</td><td class="n">${n(r.backlinks)}</td><td class="n">${n(r.brokenBacklinks)}</td><td>${crawlPillHtml(r.crawl, isOwned)}</td>${clicksCell(r.clicks28)}</tr>`;
        }).join('')}</tbody></table>`;
      return;
    }
    const rows = data.topPages.cited;
    body.innerHTML = !rows.length ? '<div class="pf-muted">No pages cited in AI Overviews yet.</div>' : `<table class="pf-table">
      <thead><tr><th>Page</th><th class="n">Mentions</th><th>Our crawl status</th><th class="n">Clicks, 28 days</th></tr></thead>
      <tbody>${rows.map(r => `<tr><td>${pageCell(r.url)}</td><td class="n">${n(r.mentions)}</td><td>${crawlPillHtml(r.crawl, isOwned)}</td>${clicksCell(r.clicks28)}</tr>`).join('')}</tbody></table>`;
  };

  // The AI prompt panel (ai_prompt_panel): answers the user paid for, read for this domain. Counts are
  // out of the prompts that got an answer, never a score; a spaced spelling of the name is shown apart.
  const promptPanelHtml = (): string => {
    const ap = data.aiPanel;
    if (!ap || !ap.prompts) {
      return `<div class="pf-muted">No AI prompt panel yet. Google AI Mode, Gemini, Perplexity and Claude are measured only through one: a short list of your own prompts, asked of each engine on request (paid, quoted first).</div>${askChip(`Set up an AI prompt panel for ${data.row.domain}: suggest 10 prompts a customer would ask, add them, then quote the cost of a run.`)}`;
    }
    const monthLabel = (e: NonNullable<DomainOverview['aiPanel']>['engines'][number]): string =>
      !e.months.length ? 'not run' : e.months.length > 1 ? `${fmtMonth(e.months[0])} to ${fmtMonth(e.months[e.months.length - 1])}` : fmtMonth(e.months[0]);
    const engineRows = ap.engines.map(e => `<tr><td>${esc(e.label)}</td><td class="pf-muted-inline">${esc(e.model ?? '-')}</td><td>${esc(monthLabel(e))}</td>
      <td class="n">${e.promptsRun || '<span class="pf-null">-</span>'}</td><td class="n">${e.promptsRun ? e.mentioned : '<span class="pf-null">-</span>'}</td><td class="n">${e.promptsRun ? `${e.cited}${e.citeUnknown ? ` <span class="pf-null" title="These answers cite a source whose site could not be read, so whether they cite this domain is unknown">(+${e.citeUnknown} unknown)</span>` : ''}` : '<span class="pf-null">-</span>'}</td>
      <td class="n">${e.promptsRun ? e.phraseOnly : '<span class="pf-null">-</span>'}</td><td>${e.lastError ? `<span class="pf-null" title="${esc(e.lastError.error ?? '')}">last run: ${esc(e.lastError.status)}</span>` : ''}</td></tr>`).join('');
    const chip = (state: string, urls: string[]): string => {
      const t = urls.length ? ` title="${esc(urls.join('\n'))}"` : '';
      switch (state) {
        case 'cited-and-mentioned': return `<span class="pf-chip pf-up"${t}>cited and mentioned</span>`;
        case 'cited': return `<span class="pf-chip pf-up"${t}>cited</span>`;
        case 'mentioned': return '<span class="pf-chip pf-neutral">mentioned</span>';
        case 'phrase-only': return '<span class="pf-null" title="Only a spaced spelling of the name appeared, which may be the topic rather than the brand">name phrase only</span>';
        case 'neither': return '<span class="pf-null">neither</span>';
        case 'no-answer': return '<span class="pf-null">no answer</span>';
        default: return '<span class="pf-null">not run</span>';
      }
    };
    const labels = ap.engines.map(e => e.label);
    const promptRows = ap.rows.map(r => `<tr><td>${esc(r.prompt)}</td>${ap.engines.map(e => { const c = r.cells.find(x => x.engine === e.engine); return `<td>${chip(c?.state ?? 'not-run', c?.citedUrls ?? [])}</td>`; }).join('')}</tr>`).join('');
    return `<table class="pf-table">
      <thead><tr><th>Engine</th><th>Model that answered</th><th>Run month</th><th class="n">Prompts with an answer</th><th class="n">Mentioned in</th><th class="n">Cited in</th><th class="n">Name phrase only</th><th>Errors</th></tr></thead>
      <tbody>${engineRows}</tbody></table>
      <table class="pf-table" style="margin-top:12px">
      <thead><tr><th>Prompt</th>${labels.map(l => `<th>${esc(l)}</th>`).join('')}</tr></thead>
      <tbody>${promptRows}</tbody></table>
      <div class="pf-caption">${ap.prompts} prompt${ap.prompts === 1 ? '' : 's'}, one answer per prompt per engine from the API model named (a sample, not what every user sees). Mentioned: the domain, or its name (one word in any case, or separate words each capitalised like a name), appears in the answer text; citation links do not count. Cited: a source the answer cites is this domain or a subdomain of it. Name phrase only: just a lower-case spaced spelling of the name, which may be the topic rather than the brand, so it is not counted as a mention.</div>`;
  };

  const renderAiSection = (platform: 'google' | 'chatgpt'): void => {
    const body = rootEl.querySelector<HTMLElement>('#pf-ai-body');
    if (!body) return;
    st.ai.forEach(c => c.dispose()); st.ai = [];
    const isGoogle = platform === 'google';
    const getM = (s: DomainSeries): number | null => (isGoogle ? s.aiGoogle.mentions : s.aiChatgpt.mentions);
    const getV = (s: DomainSeries): number | null => (isGoogle ? s.aiGoogle.volume : s.aiChatgpt.volume);
    const latest = (get: (s: DomainSeries) => number | null): { cur: DomainSeries; prev: DomainSeries | null } | null => {
      const complete = data.series.filter(s => !s.partial && get(s) !== null);
      if (!complete.length) return null;
      return { cur: complete[complete.length - 1], prev: complete.length > 1 ? complete[complete.length - 2] : null };
    };
    const chipFor = (cur: number, prev: number): string => (prev < 10
      ? deltaChip({ from: '', to: '', mode: 'abs', value: cur - prev, diff: cur - prev })
      : deltaChip({ from: '', to: '', mode: 'pct', value: ((cur - prev) / prev) * 100, diff: cur - prev }));
    const tile = (label: string, get: (s: DomainSeries) => number | null): string => {
      const l = latest(get);
      if (!l) return simpleKpi(label, null, '', 'No history yet');
      const cur = get(l.cur) as number;
      return simpleKpi(label, cur, l.prev ? chipFor(cur, get(l.prev) as number) : '', l.prev ? `${fmtMonth(l.cur.month)} vs ${fmtMonth(l.prev.month)}` : fmtMonth(l.cur.month));
    };

    const rc = data.rankCitation;
    const rankHtml = !isOwned || !rc.length
      ? '<div class="pf-muted">Content recon data appears for owned sites once Claude runs content recon.</div>'
      : `<table class="pf-table"><thead><tr><th>Keyword</th><th>AI Overview shown</th><th>Our page cited</th><th class="n">Organic rank</th><th class="n">Impressions, 28 days</th></tr></thead>
        <tbody>${rc.slice(0, 12).map(r => `<tr><td>${esc(r.keyword)}</td><td>${yesNoUnknownPill(r.aioPresent)}</td><td>${yesNoUnknownPill(r.aioCitesUs, true)}</td>
          <td class="n">${r.organicRank === null ? '<span class="pf-null">not in top results</span>' : fmtNum(r.organicRank)}</td><td class="n">${n(r.impressions)}</td></tr>`).join('')}</tbody></table>`;
    const maxSrc = Math.max(...data.citedSources.map(s => s.mentions ?? 0), 1);
    const sourcesHtml = !data.citedSources.length ? '<div class="pf-muted">No co-cited sources yet.</div>'
      : `<ul class="pf-sources">${data.citedSources.slice(0, 10).map(s => `<li>
          <div class="pf-src-top"><span class="pf-src-d">${esc(s.domain)}</span><span class="pf-src-n">${n(s.mentions)} mentions</span></div>
          <div class="pf-inline-bar"><div class="pf-inline-fill" style="width:${Math.max(0, Math.min(100, ((s.mentions ?? 0) / maxSrc) * 100))}%"></div></div></li>`).join('')}</ul>`;
    const citedHtml = !data.topPages.cited.length ? '<div class="pf-muted">No pages cited in AI Overviews yet.</div>'
      : `<table class="pf-table"><thead><tr><th>Page</th><th class="n">Mentions</th><th class="n">Clicks, 28 days</th><th>Our crawl status</th></tr></thead>
        <tbody>${data.topPages.cited.slice(0, 10).map(r => `<tr><td>${pageCell(r.url)}</td><td class="n">${n(r.mentions)}</td>${clicksCell(r.clicks28)}<td>${crawlPillHtml(r.crawl, isOwned)}</td></tr>`).join('')}</tbody></table>`;

    body.innerHTML = `
      <div class="pf-ai-kpis">
        ${tile('Mentions', getM)}
        ${tile('AI search volume', getV)}
        ${simpleKpi('Cited pages', data.topPages.cited.length, '', 'AI Overviews, own pages')}
      </div>
      <div id="pf-ai-combo" class="pf-chart-tall"></div>
      <div class="pf-ai-note">${data.notes.map(x => esc(x)).join(' ')}</div>
      <div class="pf-ai-part"><h2 class="pf-section-label">Rank and citation, by search</h2><div class="pf-scroll">${rankHtml}</div></div>
      <div class="pf-ai-part"><h2 class="pf-section-label">Ranked against cited</h2><div id="pf-ai-scatter" class="pf-chart-sm"></div></div>
      <div class="pf-ai-grid-two">
        <div><h2 class="pf-section-label">Top cited pages</h2><div class="pf-scroll">${citedHtml}</div></div>
        <div><h2 class="pf-section-label">Sources cited alongside</h2>${sourcesHtml}<div class="pf-caption">Sources, not competitors.</div></div>
      </div>
      <div class="pf-ai-panel"><h2 class="pf-section-label">AI prompt panel: ChatGPT, Claude, Gemini, Perplexity and Google AI Mode</h2>${promptPanelHtml()}</div>`;

    const combo = addChart(body.querySelector<HTMLElement>('#pf-ai-combo'), st.ai);
    if (combo) {
      if (!data.series.some(s => getM(s) !== null || getV(s) !== null)) {
        combo.setEmpty('No AI mention history yet.', pal, askButton(askClaudePrompt.portfolioRefresh(), 'Copy the request for Claude'));
      } else {
        const months = data.series.map(s => (s.partial ? `${fmtMonth(s.month)} (to date)` : fmtMonth(s.month)));
        combo.setOption(stacked(months, [
          { title: 'Mentions', series: [{ name: 'Mentions', type: 'bar', barMaxWidth: 22, itemStyle: { color: pal.main }, data: data.series.map(s => { const v = getM(s); return v !== null && s.partial ? { value: v, itemStyle: { color: 'transparent', borderColor: pal.main, borderType: 'dashed', borderWidth: 1 } } : v; }) }] },
          { title: 'Searches a month behind those answers', series: [{ name: 'AI search volume', type: 'line', connectNulls: false, lineStyle: { color: pal.categorical[1], width: 2 }, itemStyle: { color: pal.categorical[1] }, data: data.series.map(s => { const v = getV(s); return v !== null && s.partial ? { value: v, symbol: 'emptyCircle', symbolSize: 7 } : v; }) }] },
        ]) as any);
      }
    }

    const scatter = addChart(body.querySelector<HTMLElement>('#pf-ai-scatter'), st.ai);
    if (scatter) {
      const rows = rc.filter(r => r.organicRank !== null && r.organicRank >= 1 && r.organicRank <= 100);
      if (!isOwned || !rows.length) {
        scatter.setEmpty(isOwned ? 'No rank and citation data yet.' : 'Rank and citation data exists for owned sites.', pal);
      } else {
        scatter.setOption({
          tooltip: { ...(tooltipDefaults(pal, 'item') as any), formatter: (p: any) => `${esc(p.data.keyword)}<br/>Rank ${p.data.rank}<br/>Cited: ${esc(p.data.cited)}<br/>Impressions: ${fmtNum(p.data.impressions)}` },
          grid: { left: 60, right: 20, top: 30, bottom: 36 },
          xAxis: { type: 'value', min: 1, max: 100, inverse: true, name: 'organic rank', nameLocation: 'middle', nameGap: 24, ...(axisDefaults(pal, { numeric: true }) as any) },
          yAxis: { type: 'value', min: -0.2, max: 1.2, interval: 0.5, ...(axisDefaults(pal) as any),
            axisLabel: { color: pal.axisText, fontFamily: monoFont(), fontSize: 13, formatter: (v: number) => (v === 0 ? 'not cited' : v === 0.5 ? 'unknown' : v === 1 ? 'cited' : '') } },
          series: [{
            type: 'scatter', itemStyle: { color: pal.main, opacity: 0.75 },
            data: rows.map((r, i) => {
              const base = r.aioCitesUs === true ? 1 : r.aioCitesUs === false ? 0 : 0.5;
              return {
                value: [r.organicRank as number, base + ((i % 5) - 2) * 0.04],
                keyword: r.keyword, rank: r.organicRank, impressions: r.impressions ?? 0,
                cited: r.aioCitesUs === true ? 'yes' : r.aioCitesUs === false ? 'no' : 'unknown',
                symbolSize: Math.min(28, Math.max(6, 6 + Math.sqrt(r.impressions ?? 0) * 0.6)),
              };
            }),
          }],
          graphic: [
            { type: 'text', left: 70, top: 6, style: { text: 'Cited, not ranking', fill: pal.muted, fontFamily: monoFont(), fontSize: 13 } },
            { type: 'text', right: 26, top: 6, style: { text: 'Ranks and cited', fill: pal.muted, fontFamily: monoFont(), fontSize: 13 } },
            { type: 'text', left: 70, bottom: 64, style: { text: 'Neither', fill: pal.muted, fontFamily: monoFont(), fontSize: 13 } },
            { type: 'text', right: 26, bottom: 64, style: { text: 'Ranks, not cited', fill: pal.muted, fontFamily: monoFont(), fontSize: 13 } },
          ],
        } as any);
      }
    }
  };

  const trafficTrend = (): void => {
    const two = data.series.some(s => s.gscClicks !== null) && data.series.some(s => s.organicEtv !== null || s.paidEtv !== null), box = rootEl.querySelector<HTMLElement>('#pf-traffic-trend');
    if (box) box.style.height = two ? '420px' : '250px';
    const chart = addChart(box, st.charts);
    if (!chart) return;
    const rows = data.series;
    if (!rows.some(s => s.organicEtv !== null || s.paidEtv !== null || s.gscClicks !== null)) { chart.setEmpty('No traffic history yet.', pal, askButton(askClaudePrompt.portfolioRefresh(), 'Copy the request for Claude')); return; }
    const pts = (get: (s: DomainSeries) => number | null) => rows.map(s => { const v = get(s); return v === null ? null : s.partial ? { value: v, symbol: 'emptyCircle', symbolSize: 7 } : v; });
    const line = (name: string, get: (s: DomainSeries) => number | null, color: string): any => ({ name, type: 'line', showSymbol: false, data: pts(get), lineStyle: { color, width: 2 }, itemStyle: { color } });
    chart.setOption(stacked(rows.map(s => (s.partial ? `${fmtMonth(s.month)} (to date)` : fmtMonth(s.month))), [
      ...(rows.some(s => s.gscClicks !== null) ? [{ title: 'Search Console clicks, measured', series: [line('Search Console clicks', s => s.gscClicks, pal.main)] }] : []),
      ...(rows.some(s => s.organicEtv !== null || s.paidEtv !== null) ? [{ title: 'Visits from search, estimated', series: [line('Organic, estimated', s => s.organicEtv, pal.categorical[1]), ...(rows.some(s => s.paidEtv) ? [line('Paid, estimated', s => s.paidEtv, pal.categorical[2])] : [])] }] : []),
    ]) as any);
  };

  const positions = (): void => {
    const chart = addChart(rootEl.querySelector<HTMLElement>('#pf-positions-chart'), st.charts);
    if (!chart) return;
    const rows = data.series.filter(s => !s.partial && s.buckets.pos_1_3 !== null);
    if (!rows.length) { chart.setEmpty('No keyword position history yet.', pal); return; }
    const bands = [
      { name: 'Positions 1-3', key: 'pos_1_3' }, { name: 'Positions 4-10', key: 'pos_4_10' }, { name: 'Positions 11-20', key: 'pos_11_20' },
      { name: 'Positions 21-50', key: 'pos_21_50' }, { name: 'Positions 51-100', key: 'pos_51_100' },
    ] as const;
    chart.setOption({
      tooltip: tooltipDefaults(pal, 'axis'),
      // One row (scrolls when narrow): a wrapped second row landed on the y-axis name.
      legend: { type: 'scroll', top: 0, left: 0, itemGap: 14, textStyle: { color: pal.text, fontSize: 13 } },
      grid: { left: 52, right: 20, top: 62, bottom: 28 },
      xAxis: { type: 'category', data: rows.map(r => fmtMonth(r.month)), ...(axisDefaults(pal) as any) },
      yAxis: { type: 'value', name: 'keywords', ...(axisDefaults(pal, { numeric: true }) as any) },
      series: bands.map((b, i) => ({
        name: b.name, type: 'line', stack: 'positions', symbol: 'none',
        areaStyle: { color: pal.categorical[i], opacity: 0.6 }, lineStyle: { color: pal.categorical[i], width: 1 }, itemStyle: { color: pal.categorical[i] },
        data: rows.map(r => r.buckets[b.key]),
      })),
    } as any);
  };

  const serpMix = (): void => {
    const chart = addChart(rootEl.querySelector<HTMLElement>('#pf-serpmix-chart'), st.charts);
    if (!chart) return;
    const mix = data.serpMix;
    if (!mix) { chart.setEmpty('No search results mix yet.', pal); return; }
    const entries = [
      { name: 'Organic', value: mix.organic }, { name: 'AI Overview references', value: mix.aiOverviewReference },
      { name: 'Featured snippets', value: mix.featuredSnippet }, { name: 'Local pack', value: mix.localPack }, { name: 'Paid', value: mix.paid },
    ];
    const total = entries.reduce((s, e) => s + (e.value ?? 0), 0);
    const legendEl = rootEl.querySelector<HTMLElement>('#pf-serpmix-legend');
    if (legendEl) {
      legendEl.innerHTML = `<table class="pf-table"><thead><tr><th>Result type</th><th class="n">Keywords</th><th class="n">Share</th></tr></thead>
        <tbody>${entries.map(e => `<tr><td>${esc(e.name)}</td><td class="n">${e.value === null ? '<span class="pf-null" title="not reported">-</span>' : fmtNum(e.value)}</td><td class="n">${e.value === null || !total ? '-' : `${((e.value / total) * 100).toFixed(1)}%`}</td></tr>`).join('')}</tbody></table>`;
    }
    const ring = entries.filter(e => e.value !== null && e.value > 0);
    if (!ring.length) { chart.setEmpty('No search results mix yet.', pal); return; }
    chart.setOption({
      tooltip: tooltipDefaults(pal, 'item'),
      series: [{
        type: 'pie', radius: ['50%', '72%'], center: ['50%', '50%'], avoidLabelOverlap: true,
        itemStyle: { borderColor: pal.surface, borderWidth: 2 }, label: { show: false },
        data: ring.map((e, i) => ({ name: e.name, value: e.value as number, itemStyle: { color: pal.categorical[i] } })),
      }],
    } as any);
  };

  const backlinks = (): void => {
    const chart = addChart(rootEl.querySelector<HTMLElement>('#pf-backlinks-chart'), st.charts);
    if (!chart) return;
    const rows = data.series.filter(s => !s.partial && (s.newReferringMainDomains !== null || s.lostReferringMainDomains !== null || s.referringMainDomains !== null));
    if (!rows.length) { chart.setEmpty('No backlinks history yet.', pal); return; }
    chart.setOption({
      tooltip: { ...(tooltipDefaults(pal, 'axis') as any), valueFormatter: (v: number) => (v == null ? '-' : fmtNum(Math.abs(v))) },
      legend: { type: 'scroll', top: 0, left: 0, itemGap: 14, textStyle: { color: pal.text, fontSize: 13 } },
      grid: { left: 52, right: 64, top: 62, bottom: 28 },
      xAxis: { type: 'category', data: rows.map(s => fmtMonth(s.month)), ...(axisDefaults(pal) as any) },
      yAxis: [
        { type: 'value', name: 'new and lost', ...(axisDefaults(pal, { numeric: true }) as any) },
        { type: 'value', name: 'total', ...(axisDefaults(pal, { numeric: true }) as any), splitLine: { show: false } },
      ],
      series: [
        { name: 'New referring domains', type: 'bar', stack: 'nl', barMaxWidth: 18, data: rows.map(s => s.newReferringMainDomains), itemStyle: { color: pal.success } },
        { name: 'Lost referring domains', type: 'bar', stack: 'nl', barMaxWidth: 18, data: rows.map(s => (s.lostReferringMainDomains === null ? null : -s.lostReferringMainDomains)), itemStyle: { color: pal.danger } },
        { name: 'Referring domains (total)', type: 'line', yAxisIndex: 1, showSymbol: false, data: rows.map(s => s.referringMainDomains), lineStyle: { color: pal.main, width: 2 }, itemStyle: { color: pal.main } },
      ],
    } as any);
  };

  // Tracked keywords: positions read from live SERPs the user paid for (track_keywords). Not in the
  // top N is its own state, never a 0 or a made-up rank.
  const renderTracked = (): void => {
    const body = rootEl.querySelector<HTMLElement>('#pf-tracked-body');
    if (!body) return;
    const tk = data.trackedKeywords;
    if (!tk || !tk.total) {
      body.innerHTML = `<div class="pf-muted">No keywords tracked in ${esc(data.row.countryName)} yet.</div>${askChip(`Track keyword positions for ${data.row.domain} in ${data.row.countryName}: add my list of keywords, then quote the cost of a check.`)}`;
      return;
    }
    const posCell = (r: NonNullable<DomainOverview['trackedKeywords']>['rows'][number]): string =>
      r.status === 'not-checked' ? '<span class="pf-null">not checked yet</span>'
        : r.position !== null ? esc(`#${r.position}`) : `<span class="pf-null">not in top ${r.serpDepth}</span>`;
    const changeCell = (r: NonNullable<DomainOverview['trackedKeywords']>['rows'][number]): string => {
      switch (r.status) {
        case 'up': return `<span class="pf-chip pf-up">up ${r.change}</span>`;
        case 'down': return `<span class="pf-chip pf-down">down ${Math.abs(r.change ?? 0)}</span>`;
        case 'same': return '<span class="pf-chip pf-neutral">no change</span>';
        case 'entered': return `<span class="pf-chip pf-up">new in top ${r.serpDepth}</span>`;
        case 'dropped-out': return `<span class="pf-chip pf-down">was #${r.previous}</span>`;
        case 'still-absent': return '<span class="pf-null">-</span>';
        case 'depth-changed': return '<span class="pf-null" title="The check depth changed between the two checks">not comparable</span>';
        case 'first-check': return '<span class="pf-null">first check</span>';
        default: return '<span class="pf-null">-</span>';
      }
    };
    const pageCellTk = (r: NonNullable<DomainOverview['trackedKeywords']>['rows'][number]): string =>
      r.url ? pageCell(r.url) : r.shownAs && r.position !== null ? `<span class="pf-muted-inline" title="Google showed a redirect link; this is the address it displayed">${esc(r.shownAs)}</span>` : '<span class="pf-null">-</span>';
    const unattr = tk.rows.reduce((m, r) => Math.max(m, r.unattributed ?? 0), 0);
    body.innerHTML = `<table class="pf-table">
      <thead><tr><th>Keyword</th><th class="n">Position</th><th>Change vs previous check</th><th>Ranking page</th><th>Checked</th></tr></thead>
      <tbody>${tk.rows.map(r => `<tr><td>${esc(r.keyword)}</td><td class="n">${posCell(r)}</td><td>${changeCell(r)}</td><td>${pageCellTk(r)}</td><td>${r.checkedAt ? esc(fmtDate(r.checkedAt)) : '-'}</td></tr>`).join('')}</tbody></table>
      <div class="pf-caption">${tk.total} keyword${tk.total === 1 ? '' : 's'} tracked${tk.unchecked ? `, ${tk.unchecked} not checked yet` : ''}. Organic positions from one live Google results page per keyword, checked on request (paid, quoted first). "Not in top N" means absent from the top N organic results; nothing is known below that.${unattr ? ` Up to ${unattr} result${unattr === 1 ? '' : 's'} per page had no readable address and could not be attributed to a domain.` : ''}</div>`;
  };

  renderCountries();
  renderTopPages('traffic');
  renderTracked();
  renderAiSection('google');
  trafficTrend();
  positions();
  serpMix();
  backlinks();

  rootEl.querySelector<HTMLButtonElement>('#pf-back')?.addEventListener('click', () => opts.onBack());
  rootEl.querySelector<HTMLButtonElement>('#pf-refresh')?.addEventListener('click', () => opts.onRefresh?.());
  const seg = rootEl.querySelector<HTMLElement>('#pf-seg-ai');
  seg?.addEventListener('click', ev => {
    const t = (ev.target as HTMLElement).closest<HTMLElement>('[data-ai]');
    if (!t) return;
    seg.querySelectorAll('.pf-seg-btn').forEach(b => b.classList.toggle('is-active', b === t));
    renderAiSection(t.dataset.ai as 'google' | 'chatgpt');
  });
  const tabs = rootEl.querySelector<HTMLElement>('#pf-top-tabs');
  tabs?.addEventListener('click', ev => {
    const t = (ev.target as HTMLElement).closest<HTMLElement>('[data-tab]');
    if (!t) return;
    tabs.querySelectorAll('.pf-tab').forEach(b => b.classList.toggle('is-active', b === t));
    renderTopPages(t.dataset.tab || 'traffic');
  });
}
