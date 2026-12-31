/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { WebCallHandlers } from './webServer.js';
import { listLocalProperties } from './properties.js';
import { noDataYet, notAudited } from './firstRun.js';
import { getDashboardDataAsync } from './dashboardAsync.js';
import { listFindings, sectionIssues } from './findingsQuery.js';
import { crawlExplorer } from './crawlExplorer.js';
import { getPortfolioData, getDomainOverview } from './portfolioData.js';
import { PortfolioStore, resolveLocation, LOCATION_LABEL, LOCATION_ISO } from './PortfolioStore.js';
import { targetForProperty } from './portfolioTarget.js';
import { fetchGoogleNews } from './googleNews.js';
import { sourcesFor } from './sources/SourceClient.js';
import { checkKey, keyRows, type CheckDeps, type KeyId } from './keys.js';
import { configFiles } from './configFiles.js';
import { saveSiteProfile, siteProfileView } from './siteProfile.js';
import { SITE_TYPES, SITE_TYPE_LABEL } from './siteProfileStore.js';
import { AuditDatabase } from './AuditDatabase.js';
import { liveJobTypes, runnerAlive, type JobManager, type Job } from './JobManager.js';
import { submitJob, type JobDeps } from './jobKinds.js';
import { send, webhookArg } from './research/alerts.js';
import { deleteSchedule, saveSchedule, schedules, withSchedules } from './siteSchedule.js';
import { jobScopeFor, dbPathFor } from './paths.js';
import { liveCrawlKind } from './auditGuard.js';
import { runAuditAsync } from '../audit/runAuditAsync.js';
import { checkAndSaveAgentReadiness } from './agentReadinessStore.js';
import { setPropertyHidden } from './hiddenProperties.js';
import { probeUrls } from './probeUrls.js';
import type { DataForSeoClient } from './DataForSeoClient.js';
import { researchHandlers } from './research/service.js';
import { keepLookup } from './resultHistory.js';
import { modelInstall, modelInstalled } from './localModel.js';
import { scorePassages } from './reranker.js';
import { embed } from './embeddings.js';

/**
 * The web UI's server-side call handlers (POST /api/call allowlist), factored out so BOTH
 * surfaces share one definition: the in-MCP `serve_dashboard` / auto-serve (src/server.ts) and
 * the standalone dashboard sidecar (src/dashboard.ts) used in the Docker-aware mode, where the
 * MCP runs stdio-only behind the gateway and a separate published container serves the reports.
 */
export interface WebHandlerDeps {
  dataDir: () => string;
  apiKeys: () => { dataforseo: boolean; majestic: boolean };
  /** The DataForSEO client for Research, the one place the browser can start paid work: quoted first, then run with a one-use code. */
  dfs?: () => DataForSeoClient | null;
  /**
   * Dashboard actions (free work only: crawl, Search Console sync, URL inspection, audit, agent
   * readiness). `pick` chooses the manager for each job: the MCP passes its own; the sidecar
   * queues for the job runner when one is alive (it holds the credentials under the gateway) and
   * runs the job itself otherwise. Absent = the dashboard is read-only. `all`: every manager `pick`
   * can return, so a job started through one can still be cancelled after `pick` switches to another.
   */
  /** Stand-in services for tests of the key checks. */
  keyCheck?: CheckDeps;
  /** And of the text models. */
  model?: { score: typeof scorePassages; embed: typeof embed };
  jobs?: { pick: () => JobManager; all?: () => JobManager[]; deps: JobDeps; gsc: () => boolean;
    /** The sites the user's own Search Console key can read. Only these may have a first audit started from here. */ sites?: () => Promise<string[]> };
}

/** Job kinds the dashboard may start. All free: nothing here calls a paid API. */
const WEB_JOB_KINDS = ['crawl', 'sync', 'inspect'] as const;
type WebJobKind = typeof WEB_JOB_KINDS[number];
const isWebJobKind = (k: unknown): k is WebJobKind => typeof k === 'string' && (WEB_JOB_KINDS as readonly string[]).includes(k);

/** A job as the dashboard shows it: no result blob, a one-line progress summary. */
function jobView(j: Job, cancellable: boolean): Record<string, unknown> {
  const p = j.progress ?? {};
  const bits: string[] = [];
  if (typeof p.stage === 'string') bits.push(p.stage.replace(/-/g, ' '));
  // "of max" only while fetching: the post-crawl stages count extra fetches past the cap.
  if (typeof p.crawled === 'number') bits.push(`${p.crawled}${p.stage === 'fetching' && typeof p.maxPages === 'number' ? ` of ${p.maxPages}` : ''} pages`);
  // The slow stages after fetching count their own work.
  if (typeof p.checked === 'number' && typeof p.total === 'number') bits.push(`${p.checked} of ${p.total} checked`);
  if (typeof p.rowsFetched === 'number') bits.push(`${p.rowsFetched} rows`);
  if (typeof p.inspected === 'number') bits.push(`${p.inspected} inspected`);
  // A share for the progress bar, only where it's a true fraction: crawl pages while fetching.
  const pct = p.stage === 'fetching' && typeof p.crawled === 'number' && typeof p.maxPages === 'number' && p.maxPages > 0
    ? Math.min(100, Math.round((p.crawled / p.maxPages) * 100)) : null;
  return {
    id: j.id, type: j.type, state: j.noRunner ? 'queued-no-runner' : j.state, pct,
    startedAt: j.startedAt, updatedAt: j.updatedAt, progress: bits.join(', '),
    error: j.error ?? null, note: j.note ?? null, cancellable,
  };
}

export function buildWebCallHandlers(deps: WebHandlerDeps): WebCallHandlers {
  const { dataDir } = deps;
  const requireJobs = (): NonNullable<WebHandlerDeps['jobs']> => {
    if (!deps.jobs) throw new Error('This dashboard is read-only: start jobs from chat.');
    return deps.jobs;
  };
  const managers = (): JobManager[] => (deps.jobs ? [...new Set([deps.jobs.pick(), ...(deps.jobs.all?.() ?? [])])] : []);
  // Only act on properties that exist locally: the job and audit code would otherwise CREATE an
  // empty database for any siteUrl posted at the API.
  const requireProperty = (a: Record<string, unknown>): string => {
    const want = String(a.siteUrl ?? '');
    if (!listLocalProperties(dataDir()).some(p => p.siteUrl === want)) throw new Error(noDataYet(want));
    return want;
  };
  // Asked at most every five minutes: the list changes when somebody is added to a property.
  let listed: { at: number; sites: string[] } | null = null;
  const searchConsoleSites = async (fresh = false): Promise<string[]> => {
    if (!deps.jobs?.sites) return [];
    if (fresh || !listed || Date.now() - listed.at > 300_000) listed = { at: Date.now(), sites: await deps.jobs.sites() };
    return listed.sites;
  };
  /** Keeps a dashboard lookup that has no table of its own. */
  const keep = (siteUrl: string, kind: Parameters<typeof keepLookup>[1], key: string, data: unknown): void => {
    const adb = new AuditDatabase(dbPathFor(dataDir(), siteUrl));
    try { keepLookup(adb.db, kind, key, data); } finally { adb.close(); }
  };
  const withStore = <T>(fn: (s: PortfolioStore) => T): T => {
    const store = new PortfolioStore(dataDir());
    try { return fn(store); } finally { store.close(); }
  };
  const locationArg = (a: Record<string, unknown>): number | undefined => (typeof a.locationCode === 'number' ? a.locationCode : undefined);
  return {
    // Portfolio: free reads, and add/remove/group of WATCHED domains, which cost nothing (no API
    // call). Paid portfolio refreshes are deliberately NOT here: they start from chat, after a quote.
    get_portfolio_data: async () => getPortfolioData(dataDir()) as unknown as Record<string, unknown>,
    // The domain dropdown: cheap (no per-property work), so every page can call it on load.
    list_domains: async () => {
      const props = listLocalProperties(dataDir());
      const watched = withStore(store => store.list().filter(d => d.kind === 'watched')
        .map(d => ({ domain: d.domain, group: d.groupLabel, locationCode: d.locationCode, country: LOCATION_ISO[d.locationCode] ?? String(d.locationCode) })));
      const shown = props.filter(p => !p.hidden);
      return { properties: shown.filter(p => p.gsc).map(p => p.siteUrl), others: shown.filter(p => !p.gsc).map(p => p.siteUrl), hidden: props.filter(p => p.hidden).map(p => p.siteUrl), watched };
    },
    get_domain_overview: async (a) => {
      // A property dashboard asks by siteUrl; the domains view asks by domain.
      const domain = a.siteUrl ? targetForProperty(String(a.siteUrl)) : String(a.domain ?? '');
      const o = getDomainOverview(dataDir(), domain, locationArg(a));
      if (!o) throw new Error(`${domain} is not in the portfolio`);
      return o as unknown as Record<string, unknown>;
    },
    portfolio_add_domain: async (a) => withStore(store => {
      const loc = a.location != null && a.location !== '' ? resolveLocation(a.location as string | number) : null;
      const group = typeof a.group === 'string' && a.group.trim() ? a.group.trim() : null;
      const d = store.addWatched(String(a.domain ?? ''), { locationCode: loc?.code, group });
      return { added: d, note: loc?.note ?? null } as unknown as Record<string, unknown>;
    }),
    portfolio_remove_domain: async (a) => withStore(store => ({ removed: store.removeWatched(String(a.domain ?? ''), locationArg(a)) })),
    // Change a watched domain's country (#79): free, no API call. Data for the new country arrives
    // with the next portfolio refresh; the old country's history is kept.
    portfolio_move_domain: async (a) => withStore(store => {
      const from = locationArg(a);
      if (from == null || a.to == null || a.to === '') throw new Error('portfolio_move_domain needs locationCode (current) and to (the new location).');
      // Resolved exactly as the add form's location is: an unknown name is refused, never coerced to a code.
      const loc = resolveLocation(a.to as string | number);
      if (loc.note || !LOCATION_LABEL[loc.code]) throw new Error(`"${String(a.to)}" is not one of the portfolio's countries.`);
      return { moved: store.moveWatched(String(a.domain ?? ''), from, loc.code) } as unknown as Record<string, unknown>;
    }),
    portfolio_group_domain: async (a) => withStore(store => {
      const group = typeof a.group === 'string' && a.group.trim() ? a.group.trim() : null;
      return { updated: store.setGroup(String(a.domain ?? ''), group, locationArg(a)) };
    }),
    get_dashboard_data: async (a) => {
      const want = requireProperty(a);
      // Built on a worker thread: a cold build must not stall the rest of the server.
      const data = await getDashboardDataAsync(dataDir(), want, { days: typeof a.days === 'number' ? a.days : undefined });
      return { ...data, apiKeys: deps.apiKeys() } as unknown as Record<string, unknown>;
    },
    // The Issues list's filters run over every finding of the latest audit, not the payload's top 50.
    list_findings: async (a) => {
      const want = requireProperty(a);
      const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
      return listFindings(dataDir(), want, { severity: str(a.severity), category: str(a.category), checkId: str(a.checkId), section: str(a.section), offset: Number(a.offset) || 0, limit: Number(a.limit) || 100, sort: str(a.sort), desc: a.desc === true }) as unknown as Record<string, unknown>;
    },

    // The same issues, counted inside one section of the site.
    section_issues: async (a) => sectionIssues(dataDir(), requireProperty(a), typeof a.section === 'string' ? a.section : null) as unknown as Record<string, unknown>,

    // The Crawl tab: every group's counts, or a page of one count's rows.
    crawl_explorer: async (a) => crawlExplorer(dataDir(), requireProperty(a), {
      view: typeof a.view === 'string' && a.view ? a.view : undefined, offset: Number(a.offset) || 0, limit: Number(a.limit) || 100,
      ...(typeof a.sort === 'string' && a.sort ? { sort: { column: a.sort, desc: a.desc === true } } : {}),
      section: typeof a.section === 'string' ? a.section : null,
    }) as unknown as Record<string, unknown>,

    // Hide or unhide a property: out of the dropdown and the portfolio; the database is untouched.
    set_property_hidden: async (a) => {
      const siteUrl = requireProperty(a);
      return { hidden: setPropertyHidden(dataDir(), siteUrl, a.hidden !== false) };
    },

    // Dashboard actions. Free work only; one job of a kind per property at a time.
    action_status: async (a) => {
      const jobs = deps.jobs;
      const scope = a.siteUrl ? jobScopeFor(dataDir(), String(a.siteUrl)) : null;
      const recent = jobs ? jobs.pick().list().filter(j => !scope || j.scope === scope).slice(0, 8)
        .map(j => jobView(j, managers().some(m => m.canCancel(j.id)))) : [];
      return { enabled: !!jobs, gsc: jobs?.gsc() ?? false, runner: runnerAlive(dataDir()), jobs: recent };
    },
    start_job: async (a) => {
      const j = requireJobs();
      const siteUrl = requireProperty(a);
      const kind = a.kind;
      if (!isWebJobKind(kind)) throw new Error(`the dashboard can start ${WEB_JOB_KINDS.join(', ')} jobs, not "${String(kind)}"`);
      const manager = j.pick();
      if ((kind === 'sync' || kind === 'inspect') && !manager.external && !j.gsc()) {
        throw new Error('Search Console credentials are not set where this dashboard runs, and no job runner is running to take the job.');
      }
      const scope = jobScopeFor(dataDir(), siteUrl);
      const live = liveJobTypes(dataDir(), scope);
      // A queued job with no runner alive yet (queuedNoRunner) is still waiting to run: a second one
      // would run straight after it.
      if (live && (live.has(kind) || live.queued?.has(kind) || live.queuedNoRunner?.has(kind))) throw new Error(`A ${kind} job is already running or queued for ${siteUrl}.`);
      // A refresh crawls, syncs and inspects, so nothing else that writes those tables may start beside it.
      const busy = liveCrawlKind(dataDir(), siteUrl);
      if (busy) throw new Error(`A ${busy} is running for ${siteUrl}: wait for it to finish.`);
      let jobId: string;
      if (kind === 'crawl') {
        const maxPages = Number(a.maxPages);
        jobId = submitJob(manager, 'crawl', { siteUrl, ...(maxPages > 0 ? { maxPages: Math.min(50000, Math.round(maxPages)) } : {}) }, j.deps, scope);
      } else if (kind === 'sync') {
        // The sync_gsc defaults: a 90-day window, resumed incrementally from the latest stored day.
        const day = (n: number): string => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
        jobId = submitJob(manager, 'sync', { siteUrl, options: { startDate: day(90), endDate: day(0) } }, j.deps, scope);
      } else {
        const limit = Number(a.limit);
        jobId = submitJob(manager, 'inspect', { siteUrl, ...(limit > 0 ? { limit: Math.min(2000, Math.round(limit)) } : {}) }, j.deps, scope);
      }
      return { jobId, kind, queued: manager.external };
    },
    // Sites in Search Console with nothing stored here, for the page a new user lands on.
    sites_to_audit: async () => {
      if (!deps.jobs?.sites) return { sites: [], connected: false };
      try { return { sites: notAudited(dataDir(), await searchConsoleSites()), connected: true }; }
      catch (e) { return { sites: [], connected: true, error: e instanceof Error ? e.message.slice(0, 200) : String(e) }; }
    },
    /**
     * The whole first audit of a site not held yet: sync, crawl, inspect, audit. Free. The one job that may make a
     * database, so the site must be one the user's own Search Console key reads: a page elsewhere, or a mistyped
     * address, can't make this crawl somebody's site.
     */
    first_audit: async (a) => {
      const j = requireJobs(), siteUrl = String(a.siteUrl ?? '');
      if (!(await searchConsoleSites()).includes(siteUrl) && !(await searchConsoleSites(true)).includes(siteUrl)) throw new Error('That site is not in your Search Console, so it can\'t be audited from here.');
      const live = liveJobTypes(dataDir(), jobScopeFor(dataDir(), siteUrl));
      if (live && ['refresh', 'crawl', 'sync'].some(k => live.has(k) || live.queued?.has(k) || live.queuedNoRunner?.has(k))) return { siteUrl, already: true };
      const manager = j.pick();
      return { siteUrl, jobId: submitJob(manager, 'refresh', { siteUrl, ranks: false }, j.deps, jobScopeFor(dataDir(), siteUrl)), queued: manager.external };
    },
    cancel_job: async (a) => {
      requireJobs();
      const id = String(a.id ?? '');
      return { cancelled: managers().some(m => m.cancel(id)) };
    },
    run_audit: async (a) => {
      requireJobs();
      const siteUrl = requireProperty(a);
      // runAudit itself refuses while a crawl or refresh is replacing the pages (auditGuard.ts).
      const r = await runAuditAsync(dataDir(), siteUrl, { includeJudgement: a.includeJudgement === true, topLimit: 1 });
      void getDashboardDataAsync(dataDir(), siteUrl).catch(() => { /* warm the next load */ });
      return { runId: r.runId, total: r.total, bySeverity: r.bySeverity };
    },
    // "Verify live URL" on a finding: one live fetch of a URL on the property's own host (the probe
    // refuses any other host, at every redirect hop). Free: it's your own server.
    verify_url: async (a) => {
      const siteUrl = requireProperty(a);
      const seed = siteUrl.startsWith('sc-domain:') ? `https://${siteUrl.slice('sc-domain:'.length)}/` : siteUrl;
      const [r] = await probeUrls([{ url: String(a.url ?? '') }], new URL(seed).hostname, { budgetMs: 20000 });
      const seen = { url: r.url, status: r.status, finalUrl: r.finalUrl, finalStatus: r.finalStatus, redirects: r.redirectChain.length,
        canonical: r.canonical, metaRobots: r.metaRobots, xRobotsTag: r.xRobotsTag, title: r.title, ms: r.ms, fetchedAs: r.fetchedAs,
        error: r.error ?? null, rateLimited: !!r.rateLimited };
      keep(siteUrl, 'Live address check', r.url, seen);
      return seen as unknown as Record<string, unknown>;
    },
    check_agent_readiness: async (a) => {
      requireJobs();
      const siteUrl = requireProperty(a);
      const r = await checkAndSaveAgentReadiness(dataDir(), siteUrl);
      void getDashboardDataAsync(dataDir(), siteUrl).catch(() => { /* warm the next load */ });
      return { score: r.score, level: r.level };
    },

    // Settings: which services are connected. Keys are reported as set or not, never shown.
    // A site refreshed by itself: only when the user sets it up, and only the free steps.
    schedule_save: async (a) => { requireJobs(); const siteUrl = requireProperty(a); return { schedules: withSchedules(dataDir(), s => { saveSchedule(s, { siteUrl, every: a.every, day: a.day, webhook: a.webhook }); return schedules(s); }) }; },
    schedule_delete: async (a) => ({ schedules: withSchedules(dataDir(), s => { deleteSchedule(s, String(a.siteUrl ?? '')); return schedules(s); }) }),
    schedule_test: async (a) => { await send(webhookArg(a.webhook), 'A test from SEO Audit Console. Summaries of your site will arrive here.'); return { sent: true }; },
    settings: async () => ({
      schedules: deps.jobs ? withSchedules(dataDir(), schedules) : null,
      sources: sourcesFor(dataDir()).list(),
      keys: keyRows(dataDir()),
      config: configFiles(),
      model: { installed: modelInstalled(), command: modelInstall() },
    }) as unknown as Record<string, unknown>,
    /** Reads one sentence with each text model, on this computer. The first time, it fetches them (about 175 MB). */
    model_test: async () => {
      const t = Date.now();
      try {
        const [near, far] = await (deps.model?.score ?? scorePassages)('how do I clean walking boots', ['Brush the mud off your walking boots, then wash them with warm water.', 'The museum opens at nine and closes at five.']);
        const [v] = await (deps.model?.embed ?? embed)(['walking boots']);
        if (!(near > far) || !v?.length) throw new Error('It ran, but its answer made no sense. Install it again.');
        return { installed: true, works: true, ms: Date.now() - t };
      } catch (e) { return { installed: modelInstalled(), works: false, error: e instanceof Error ? e.message : String(e) }; }
    },
    /** One free call to one service, only when its button is pressed. */
    key_check: async (a) => ({ keys: await checkKey(dataDir(), String(a.id ?? '') as KeyId, deps.keyCheck) }) as unknown as Record<string, unknown>,
    site_profile: async (a) => ({
      ...siteProfileView(dataDir(), requireProperty(a)),
      types: SITE_TYPES.map(id => ({ id, label: SITE_TYPE_LABEL[id] })),
      countries: Object.entries(LOCATION_LABEL).map(([code, label]) => ({ code: Number(code), label })),
    }) as unknown as Record<string, unknown>,
    save_site_profile: async (a) => {
      const siteUrl = requireProperty(a);
      const adb = new AuditDatabase(dbPathFor(dataDir(), siteUrl));
      try { return { profile: saveSiteProfile(adb, siteUrl, (a.profile ?? {}) as object) }; } finally { adb.close(); }
    },
    set_source_enabled: async (a) => {
      const c = sourcesFor(dataDir());
      c.setEnabled(String(a.id ?? ''), a.enabled === true);
      return { sources: c.list() } as unknown as Record<string, unknown>;
    },

    // Research: paid lookups on any keyword or site. Every one is priced first and runs only with the
    // one-use code that came with the price, from this dashboard's own page (webServer.ts checks).
    ...researchHandlers({ dataDir, dfs: deps.dfs }),

    // Content research on a property: the free source only (Google News RSS). A direct paid call must
    // never be added here: any page that could POST to the dashboard could spend the user's credit.
    news_discovery: async (a) => {
      const kw = String(a.keyword ?? '');
      const g = await fetchGoogleNews(sourcesFor(dataDir()), kw, { limit: 20 });
      if (a.siteUrl && g.articles.length) keep(requireProperty(a), 'News lookup', kw.trim().toLowerCase(), g.articles);
      return { articles: g.articles.map(x => ({ ...x, via: 'google-news' })), staleFrom: g.staleFrom } as unknown as Record<string, unknown>;
    },
  };
}
