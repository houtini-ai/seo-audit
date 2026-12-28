/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// The browser dashboard's shell: one app for every domain. The domain dropdown moves between
// "All domains" (the domains table), a property's dashboard, and a watched domain's overview; the
// sidebar actions start free jobs (crawl, Search Console sync, URL inspection, audit, agent
// readiness) and show their progress. Paid DataForSEO work starts in one place only, Research, after
// its price is shown; everything else paid runs from chat, where it is quoted first.
import { esc, showInMenu } from './lib/h.js';
import { domainPickerOptions, pickerHref, type DomainPickerLists } from '../core/domainPicker.js';
import { mountPortfolio, refreshPortfolioView } from './portfolio-view.js';
import { renderDomainOverview } from './portfolio-domain.js';
import { toast } from './lib/host-io.js';
import { showSettings } from './settings.js';
import { showResearch } from './research.js';

export type CallServer = (name: string, args: Record<string, unknown>) => Promise<any>;
export interface WebBoot { siteUrl: string; properties?: string[]; others?: string[]; view?: 'domains' | 'settings' | 'research'; domain?: string; locationCode?: number; /** The property Settings or Research opens on. */ forSite?: string }

const sc = (res: any): any => res?.structuredContent ?? res;
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The registrable domain of a property: sc-domain:x.com, https://www.x.com/ and x.com all give x.com. */
export function domainOfProperty(siteUrl: string): string {
  return siteUrl.trim().toLowerCase().replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, '');
}

// ---------- Domain dropdown ----------

let markSite: (() => void) | null = null;
/** Research and Settings can change the property they are for: the sidebar and the links follow. */
export function pageSite(boot: WebBoot, siteUrl: string): void {
  if (!siteUrl) return;
  boot.forSite = siteUrl; markSite?.(); setupAppNav(boot); siteMenu(boot);
}

/**
 * Build the domain dropdown in the sidebar: All domains, then your Search Console properties, the
 * domains you watch, and any database held for a site that isn't yours (a backlinks pull).
 */
export async function buildDomainPicker(boot: WebBoot, callServer: CallServer): Promise<void> {
  const holder = document.getElementById('sideProperty');
  if (!holder) return;
  let list: DomainPickerLists = { properties: boot.properties ?? [], others: boot.others ?? [], watched: [] };
  try { list = sc(await callServer('list_domains', {})); } catch { /* the boot list is enough */ }

  holder.querySelector('.property-switcher')?.remove();
  const sel = document.createElement('select');
  sel.className = 'property-switcher';
  sel.setAttribute('aria-label', 'Choose a domain');
  // Options and selection come from the pure model (core/domainPicker), so a property opened by URL
  // that is not in the lists (a hidden one) is still shown and selected, not "All domains".
  const groups = new Map<string | null, HTMLElement>([[null, sel]]);
  const groupEl = (label: string | null): HTMLElement => {
    if (label === null) return sel;
    let g = groups.get(label);
    if (!g) { const og = document.createElement('optgroup'); og.label = label; sel.appendChild(og); groups.set(label, og); g = og; }
    return g;
  };
  for (const o of domainPickerOptions(boot, list)) {
    const el = document.createElement('option');
    el.value = o.value; el.textContent = o.label.replace(/^sc-domain:/, ''); el.selected = o.selected;
    groupEl(o.group).appendChild(el);
  }
  // With the keyboard each arrow press is a change: wait for Enter (or leaving the box) to open the domain.
  let from = sel.value;
  let typing = false;
  const stays = boot.view === 'research' || boot.view === 'settings' ? boot.view : null;
  const go = (): void => {
    if (sel.value === from) return;
    const q = new URLSearchParams(location.search);
    location.href = pickerHref(sel.value, q.get('tab'), stays ? { view: stays, screen: q.get('view') } : undefined);
  };
  markSite = () => { sel.querySelector('option[value="__none"]')?.remove(); const v = `p:${boot.forSite}`; if (![...sel.options].some(o => o.value === v)) sel.add(new Option(boot.forSite!.replace(/^sc-domain:/, ''), v)); sel.value = v; from = v; };
  sel.addEventListener('pointerdown', () => { typing = false; });
  sel.addEventListener('keydown', ev => { if (ev.key === 'Enter') go(); else if (ev.key !== 'Tab') typing = true; });
  sel.addEventListener('change', () => { if (!typing) go(); });
  sel.addEventListener('blur', go);
  holder.appendChild(sel);
  document.getElementById('site')?.setAttribute('hidden', ''); // the dropdown names the domain
}

// ---------- Views without a property ----------

/** Research and Settings keep the site's own menu: each item opens that report. */
function siteMenu(boot: WebBoot): void {
  const nav = document.getElementById('tabs'), site = boot.forSite ?? (boot.properties?.length === 1 ? boot.properties[0] : '');
  if (!nav || !boot.view || !site) return;
  nav.hidden = false;
  nav.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach(b => {
    b.classList.remove('active'); b.removeAttribute('aria-current');
    b.onclick = (): void => { location.href = `/dashboard?${new URLSearchParams({ siteUrl: site, ...(b.dataset.panel === 'summary' ? {} : { tab: b.dataset.panel! }) })}`; };
  });
}

/** Hide the property tabs and show a full-width view in their place. */
function propertyChrome(show: boolean): HTMLElement {
  const nav = document.getElementById('tabs');
  if (nav) nav.hidden = !show;
  const loading = document.getElementById('loading');
  if (loading) loading.style.display = show ? '' : 'none';
  const range = document.getElementById('range');
  if (range) range.textContent = '';
  const view = document.getElementById('domainsView')!;
  view.hidden = show;
  return view;
}

const setTitle = (t: string): void => {
  const el = document.getElementById('pageTitle');
  if (el) el.textContent = t;
  document.title = `${t} - SEO Audit Console`;
};

let repaintMarket: (() => void) | null = null;

/** Re-tint the overview charts after a theme change. */
export function repaintDomainViews(): void {
  repaintMarket?.();
  repaintAi?.();
  refreshPortfolioView();
}

/** "All domains": the domains table, with add and remove for watched domains. */
export function showDomainsView(boot: WebBoot, callServer: CallServer): void {
  const view = propertyChrome(false);
  setTitle('All domains');
  view.innerHTML = '<div id="pfMount"></div><div class="hidden-props" id="hiddenProps"></div>';
  const root = document.getElementById('pfMount')!;
  mountPortfolio({ root, callServer, web: true, onChanged: () => { void buildDomainPicker(boot, callServer); } });
  void paintHidden(boot, callServer);
}

/** The pages that belong to no domain, linked from the sidebar on every page. */
export function setupAppNav(boot: WebBoot): void {
  const nav = document.getElementById('appNav');
  if (!nav) return;
  nav.hidden = false;
  // Both open on the property the reader came from.
  const site = boot.siteUrl || boot.forSite;
  if (site) nav.querySelectorAll<HTMLAnchorElement>('[data-view]').forEach(a => { a.href = `/${a.dataset.view}?siteUrl=${encodeURIComponent(site)}`; });
  const here = boot.view ? nav.querySelector<HTMLElement>(`[data-view="${boot.view}"]`) : null;
  here?.classList.add('active');
  here?.setAttribute('aria-current', 'page');
  if (here) requestAnimationFrame(() => showInMenu(here));
}

export function showSettingsView(boot: WebBoot, callServer: CallServer): void {
  const view = propertyChrome(false);
  setTitle('Settings'); siteMenu(boot);
  void showSettings(view, callServer, boot.properties ?? [], boot.forSite, s => pageSite(boot, s));
}

export function showResearchView(boot: WebBoot, callServer: CallServer, downloadCsv: (name: string, rows: unknown[][]) => Promise<void>): void {
  const root = propertyChrome(false); siteMenu(boot);
  void showResearch({ root, call: callServer, downloadCsv, setTitle, forSite: boot.forSite, onSite: s => pageSite(boot, s) });
}

/** The properties the user hid, each with a way to show it again. */
async function paintHidden(boot: WebBoot, callServer: CallServer): Promise<void> {
  const el = document.getElementById('hiddenProps');
  if (!el) return;
  let hidden: string[] = [];
  try { hidden = (sc(await callServer('list_domains', {})).hidden ?? []) as string[]; } catch { /* nothing to show */ }
  el.innerHTML = hidden.length
    ? `<span>Hidden properties:</span> ${hidden.map(h => `<span class="hp-item"><a href="/dashboard?siteUrl=${encodeURIComponent(h)}">${esc(h)}</a> <button type="button" class="link-btn" data-unhide="${esc(h)}">Show</button></span>`).join('')}<span class="hp-error" role="alert"></span>`
    : '';
  el.querySelectorAll<HTMLButtonElement>('[data-unhide]').forEach(b => b.addEventListener('click', () => {
    b.disabled = true;
    void callServer('set_property_hidden', { siteUrl: b.dataset.unhide, hidden: false })
      .then(() => location.reload())
      .catch(e => {
        b.disabled = false;
        const out = el.querySelector('.hp-error');
        if (out) out.textContent = `Couldn’t show ${b.dataset.unhide}: ${errText(e)}`;
      });
  }));
}

/** A watched domain: its overview (DataForSEO data, estimated), with a way back to the table. */
export async function showWatchedDomain(domain: string, callServer: CallServer, locationCode?: number): Promise<void> {
  const root = propertyChrome(false);
  root.classList.add('pf-root');
  setTitle(domain);
  root.innerHTML = '<div class="state">Loading domain overview...</div>';
  try {
    const o = sc(await callServer('get_domain_overview', { domain, ...(locationCode ? { locationCode } : {}) }));
    if (!o || o.notFound) throw new Error(`${domain} is not in the portfolio`);
    const paint = (): void => renderDomainOverview(root, o, { onBack: () => { location.href = '/?all=1'; }, backLabel: 'All domains', named: true });
    paint();
    repaintMarket = paint;
  } catch (e) {
    root.innerHTML = `<div class="state error-state">${esc(errText(e))}</div>`;
  }
}

// ---------- Market and AI visibility tabs ----------

let repaintAi: (() => void) | null = null;

/**
 * The property dashboard's Market and AI visibility tabs. Both show part of the domain overview
 * (DataForSEO: estimated traffic, keywords and backlinks on Market; AI Overview and ChatGPT
 * mentions, cited pages and co-cited sources on AI visibility), fetched once on the first open of
 * either. The AI tab also shows the free signals from the dashboard payload (`signals`).
 */
export function setupOverviewTabs(siteUrl: string, callServer: CallServer, signals: () => string): { reset: () => void } {
  const domain = domainOfProperty(siteUrl);
  let overview: Promise<any> | null = null;
  const fetchOverview = (): Promise<any> => (overview ??= (async () => {
    const o = sc(await callServer('get_domain_overview', { domain }));
    // In chat the tool answers { notFound } instead of failing.
    if (!o || o.notFound) throw new Error(`${domain} is not in the portfolio yet`);
    return o;
  })().catch(e => { overview = null; throw e; }));
  const noData = (title: string, e: unknown, what: string): string =>
    `<div class="chart-card"><h2>${title}</h2><div class="hint">${esc(errText(e))}. ${what} arrive with a portfolio refresh. That costs money, so it starts from chat: ask Claude to "Refresh my SEO Console portfolio" and it quotes the cost first.</div></div>`;

  const resets: (() => void)[] = [];
  const wire = (panel: string, rootId: string, section: 'market' | 'ai', title: string, what: string, onPaint: (p: () => void) => void): void => {
    const btn = document.querySelector<HTMLButtonElement>(`.tab-btn[data-panel="${panel}"]`);
    const root = document.getElementById(rootId);
    if (!btn || !root) return;
    let started = false;
    // After a refresh: forget what was fetched, and fetch again now if this tab is the open one.
    resets.push(() => { started = false; root.innerHTML = ''; if (btn.classList.contains('active')) btn.click(); });
    btn.addEventListener('click', () => {
      if (panel === 'ai') { const s = document.getElementById('aiSignals'); if (s) s.innerHTML = signals(); }
      if (started) return;
      started = true;
      root.innerHTML = `<div class="loading">Loading ${section === 'ai' ? 'AI visibility' : 'market'} data...</div>`;
      void fetchOverview().then(o => {
        const paint = (): void => renderDomainOverview(root, o, { onBack: () => {}, embedded: true, section });
        paint();
        onPaint(paint);
      }).catch(e => { started = false; root.innerHTML = noData(title, e, what); });
    });
  };
  wire('market', 'marketView', 'market', 'Market', 'DataForSEO numbers (estimated traffic and keywords, backlinks, countries)', p => { repaintMarket = p; });
  wire('ai', 'aiView', 'ai', 'AI mentions', 'Mentions in Google AI Overviews and ChatGPT, AI search volume and the pages cited', p => { repaintAi = p; });
  return { reset: () => { overview = null; repaintMarket = null; repaintAi = null; resets.forEach(r => r()); } };
}

// ---------- Sidebar actions ----------

interface JobRow { id: string; type: string; state: string; startedAt: string; progress: string; pct: number | null; error: string | null; note: string | null; cancellable?: boolean }
interface ActionStatus { enabled: boolean; gsc: boolean; runner: boolean; jobs: JobRow[] }

const JOB_LABEL: Record<string, string> = {
  crawl: 'Crawl', sync: 'Search Console sync', inspect: 'URL inspection', refresh: 'Refresh', rank_history: 'Rank history',
  backlinks: 'Backlinks', crux: 'Core Web Vitals', portfolio: 'Portfolio refresh', recon: 'Content recon',
  render: 'Render', duplicates: 'Duplicates', entities: 'Entities', 'fts-index': 'Query index', integrity: 'Integrity check', repair: 'Repair',
};
const STATE_LABEL: Record<string, string> = {
  running: 'running', queued: 'queued', 'queued-no-runner': 'queued, but no job runner is running', completed: 'done',
  failed: 'failed', cancelled: 'cancelled', interrupted: 'interrupted',
};
const LIVE = new Set(['running', 'queued']);
const ago = (iso: string): string => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return !Number.isFinite(m) ? '' : m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

/**
 * The sidebar's Actions block for a property. Hidden when the server is read-only. Polls the job
 * list every few seconds while a job is live, and offers a reload once one finishes.
 */
export function setupActions(siteUrl: string, callServer: CallServer, onAvailability?: (enabled: boolean) => void): void {
  const box = document.getElementById('sideActions');
  if (!box) return;
  let status: ActionStatus | null = null;
  let msg: { text: string; err?: boolean; reload?: boolean } | null = null;
  let busy: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let open = false; // phones and tablets fold the box away; the wide layout always shows it
  const watching = new Set<string>(); // jobs started or seen live on this page

  const paint = (): void => {
    if (!status?.enabled) { box.hidden = true; return; }
    box.hidden = false;
    const live = new Set(status.jobs.filter(j => LIVE.has(j.state)).map(j => j.type));
    // A refresh crawls, syncs and inspects: nothing else that uses that data can start beside it.
    const crawling = live.has('crawl') || live.has('refresh');
    const wait = live.has('refresh') ? 'Wait for the refresh to finish' : 'Wait for the crawl to finish';
    const noGsc = !status.gsc && !status.runner;
    // One primary action (the audit, which turns data into findings) and a row of compact
    // secondary ones that fetch data. Live jobs get a card with a progress bar; finished ones are a
    // quiet one-line history.
    const button = (id: string, label: string, title: string, disabled: boolean, cls = 'sa-btn'): string =>
      `<button class="${cls}" type="button" data-act="${id}" title="${esc(title)}" ${disabled || busy ? 'disabled' : ''}>${busy === id ? 'Working...' : esc(label)}</button>`;
    const liveJobs = status.jobs.filter(j => LIVE.has(j.state));
    // The latest finished run of each kind: three identical "Crawl done" lines say nothing.
    const pastJobs = status.jobs.filter(j => !LIVE.has(j.state)).filter((j, i, all) => all.findIndex(x => x.type === j.type) === i).slice(0, 3);
    const cancelBtn = (j: JobRow): string => (j.cancellable === false ? '' : `<button class="sa-cancel" type="button" data-cancel="${esc(j.id)}">Cancel</button>`);
    const jobCard = (j: JobRow): string => `<div class="sa-card ${esc(j.state)}">
        <div class="sa-card-top"><span class="sa-dot" aria-hidden="true"></span><b>${esc(JOB_LABEL[j.type] ?? j.type)}</b>: ${esc(STATE_LABEL[j.state] ?? j.state)}
          ${cancelBtn(j)}</div>
        ${j.cancellable === false ? '<div class="sa-card-sub">Started in another app (e.g. Claude): cancel it there.</div>' : ''}
        ${j.progress ? `<div class="sa-card-sub">${esc(j.progress)}${j.pct != null ? ` <span class="sa-pct">${j.pct}%</span>` : ''}</div>` : ''}
        <div class="sa-bar${j.pct == null ? ' indeterminate' : ''}" role="progressbar" ${j.pct != null ? `aria-valuenow="${j.pct}" aria-valuemin="0" aria-valuemax="100"` : ''} aria-label="${esc(JOB_LABEL[j.type] ?? j.type)} progress"><span style="width:${j.pct ?? 30}%"></span></div>
      </div>`;
    const pastLine = (j: JobRow): string => `<div class="sa-job ${esc(j.state)}" title="${esc(j.error ?? j.note ?? '')}"><span class="sa-dot" aria-hidden="true"></span><span>${esc(JOB_LABEL[j.type] ?? j.type)} ${esc(STATE_LABEL[j.state] ?? j.state)} <span class="sa-when">${esc(ago(j.startedAt))}</span></span>${j.state === 'queued-no-runner' ? cancelBtn(j) : ''}</div>`;
    const gscTitle = 'Search Console credentials are not available where this dashboard runs';
    box.classList.toggle('open', open);
    const now = liveJobs[0];
    const state = now ? `${JOB_LABEL[now.type] ?? now.type} ${STATE_LABEL[now.state] ?? now.state}${now.pct != null ? ` ${now.pct}%` : ''}` : msg?.text ?? 'Audit, crawl, sync';
    box.innerHTML = `<div class="sa-title">Actions</div>
      <button class="sa-toggle${now ? ' live' : ''}" type="button" data-toggle aria-expanded="${open}" aria-controls="saBody" title="${esc(state)}"><b>Actions</b><span class="sa-state">${esc(state)}</span></button>
      <div class="sa-body" id="saBody">
      ${button('audit', 'Run audit', crawling ? wait : 'Run the checks against the stored data (free)', crawling, 'sa-primary')}
      <div class="sa-row">
        ${button('crawl', 'Crawl', crawling ? wait : 'Crawl the site into the local database (free)', crawling)}
        ${button('readiness', 'Check AI access', 'Agent readiness: probe the site for AI-agent signals (free)', false)}
        ${button('sync', 'Sync search data', noGsc ? gscTitle : 'Pull the latest Search Console data (free)', live.has('sync') || crawling || noGsc)}
        ${button('inspect', 'Check indexing', noGsc ? gscTitle : 'URL Inspection: index coverage and canonicals (free, Google quota applies)', live.has('inspect') || crawling || noGsc)}
        ${noGsc ? '<div class="sa-msg">These two need Search Console. <a href="/settings">Set it up</a></div>' : crawling ? `<div class="sa-msg">${esc(wait)}.</div>` : ''}
      </div>
      ${liveJobs.map(jobCard).join('')}
      ${msg ? `<div class="sa-msg ${msg.err ? 'err' : ''}">${esc(msg.text)}${msg.reload ? ' <button class="link-btn" type="button" data-reload>Reload</button>' : ''}</div>` : ''}
      ${pastJobs.length ? `<div class="sa-jobs">${pastJobs.map(pastLine).join('')}</div>` : ''}
      <button type="button" class="sa-hide" data-hide title="Leave this property out of the domain list and the portfolio. Its data is kept, and All domains can show it again.">Hide this property</button>
      </div>`;
  };

  const poll = async (): Promise<void> => {
    if (timer) clearTimeout(timer);
    try {
      const next = sc(await callServer('action_status', { siteUrl })) as ActionStatus;
      // A job we watched has finished: say so once, and offer the reload that shows its data.
      for (const j of next.jobs) {
        if (LIVE.has(j.state)) { watching.add(j.id); continue; }
        if (!watching.delete(j.id)) continue;
        const label = JOB_LABEL[j.type] ?? j.type;
        msg = j.state === 'completed'
          ? { text: `${label} finished.${j.type === 'crawl' ? ' Run the audit to update the findings.' : ''}`, reload: true }
          : { text: `${label} ${STATE_LABEL[j.state] ?? j.state}${j.error ? `: ${j.error}` : ''}`, err: true };
      }
      status = next;
      onAvailability?.(!!next.enabled);
    } catch { /* keep the last status */ }
    paint();
    const anyLive = !!status?.jobs.some(j => LIVE.has(j.state));
    if (status?.enabled) timer = setTimeout(() => { void poll(); }, anyLive ? 4000 : 30000);
  };

  const act = async (id: string): Promise<void> => {
    let args: Record<string, unknown> = { siteUrl };
    if (id === 'crawl') {
      const answer = window.prompt(`Crawl ${siteUrl}: how many pages at most?`, '4000');
      if (answer === null) return;
      const n = Number(answer.replace(/[, ]/g, ''));
      if (!(n > 0)) { msg = { text: 'Enter a number of pages.', err: true }; paint(); return; }
      args = { ...args, kind: 'crawl', maxPages: n };
    } else if (id === 'sync' || id === 'inspect') {
      args = { ...args, kind: id };
    }
    busy = id; msg = null; paint();
    try {
      if (id === 'audit') {
        msg = { text: 'Running the audit...' }; paint();
        const r = sc(await callServer('run_audit', { siteUrl }));
        msg = { text: `Audit done: ${r.total} findings.`, reload: true };
      } else if (id === 'readiness') {
        const r = sc(await callServer('check_agent_readiness', { siteUrl }));
        msg = { text: `Agent readiness ${r.score} / 100 (${r.level}).`, reload: true };
      } else {
        const r = sc(await callServer('start_job', args));
        watching.add(r.jobId);
        msg = { text: r.queued ? 'Queued for the job runner.' : 'Started.' };
      }
    } catch (e) {
      msg = { text: errText(e), err: true };
    } finally {
      busy = null;
      if (msg && document.querySelector('[data-asked]')) { document.querySelector('[data-asked]')!.removeAttribute('data-asked'); toast(msg.text, msg.err ? 'warn' : 'ok'); } // started from an empty card, away from this box
      void poll();
    }
  };

  const cancel = async (id: string): Promise<void> => {
    const job = status?.jobs.find(j => j.id === id);
    // The crawler drops the previous pages on its first write, so a cancelled crawl leaves a partial set.
    if (job?.state === 'running' && (job.type === 'crawl' || job.type === 'refresh')
      && !window.confirm(`Cancel the ${job.type}? Once it starts fetching pages the previous crawl is gone, so only the pages fetched so far will remain until you crawl again.`)) return;
    try {
      const r = sc(await callServer('cancel_job', { id }));
      msg = r?.cancelled ? { text: 'Cancelling...' } : { text: 'That job can’t be cancelled from here: it has finished, or another app is running it.', err: true };
    } catch (e) { msg = { text: errText(e), err: true }; }
    void poll();
  };

  document.addEventListener('sac:open-actions', () => { if (!open) { open = true; paint(); } });
  box.addEventListener('click', ev => {
    const t = ev.target as HTMLElement;
    if (t.closest('[data-toggle]')) { open = !open; paint(); box.querySelector<HTMLElement>('[data-toggle]')?.focus(); return; }
    const a = t.closest<HTMLButtonElement>('[data-act]');
    if (a && !a.disabled) { void act(a.dataset.act!); return; }
    const c = t.closest<HTMLElement>('[data-cancel]');
    if (c) { void cancel(c.dataset.cancel!); return; }
    if (t.closest('[data-reload]')) location.reload();
    if (t.closest('[data-hide]')) {
      if (!window.confirm(`Hide ${siteUrl} from the domain list and the portfolio? Its data is kept, and All domains can show it again.`)) return;
      void callServer('set_property_hidden', { siteUrl, hidden: true })
        .then(() => { location.href = '/?all=1'; })
        .catch(e => { msg = { text: errText(e), err: true }; paint(); });
    }
  });
  void poll();
}
