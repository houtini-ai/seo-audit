/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { clickRates } from './clickRates.js';
import { AuditDatabase } from './AuditDatabase.js';
import { dbPathFor } from './paths.js';
import { requireStoredProperty } from './auditGuard.js';
import { priceOf } from './spendGuard.js';
import { urlKey, hostFormForProperty } from './url-key.js';
import { gscFreshness } from './gscFreshness.js';
import { fetchCompetitorContent, routeFor } from './reconResearch.js';
import { fetchOwnPage } from './reconFetch.js';
import { languageAt } from './PortfolioStore.js';
import { parseSerpForRecon, reconVerdict } from './serpRecon.js';
import type { DataForSeoClient } from './DataForSeoClient.js';
import { theirWords } from './theirWords.js';
import { dashboardServerUrl } from './webServer.js';
import { selectReconTargets, targetFor, deterministicTodos, persistReconPage, insertTodos, pageState, crawlRealityOverride, clusterCannibalisation, opportunityBasis } from '../audit/recon.js';

/** recon_targets' arguments, as stored on a queued job (#56). */
export interface ReconJobArgs {
  siteUrl: string;
  limit?: number;
  minImpressions?: number;
  location?: string | number;
  urls?: string[];
  scrapeCompetitors?: boolean;
  competitorLimit?: number;
  crawlAs?: 'browser' | 'googlebot';
}

// The same dashboard pointer server.ts appends to tool output. In the MCP process it names the
// live dashboard server; in the job runner (no served port) it names get_dashboard and friends.
function browserLink(siteUrl?: string): string {
  const base = dashboardServerUrl();
  if (base) return `\n\n📊 Browser dashboard: ${base}/dashboard${siteUrl ? `?siteUrl=${encodeURIComponent(siteUrl)}` : ''}`;
  return `\n\n📊 See it in the dashboard — run get_dashboard${siteUrl ? ` for ${siteUrl}` : ''} (interactive, in chat), serve_dashboard (browser tab), or export_report (shareable HTML).`;
}

// Strip any scheme/sc-domain:/path down to a bare host (same rule as server.ts's dfsHost).
const dfsHost = (t: string): string =>
  t.trim().replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/^www\./, '').toLowerCase();

const SERP_DEPTH = 20;
/** The one Google page looked at for each of ours, and the most it costs. */
export const reconSerp = (client: DataForSeoClient, query: string, location?: string | number): ReturnType<DataForSeoClient['serpOrganic']> =>
  client.serpOrganic(query, location, languageAt(location), SERP_DEPTH, { loadAsyncAiOverview: true, resolvePoisonedResults: true, resolveGotoUrls: true });
export const RECON_PRICE = priceOf('/v3/serp/google/organic/live/advanced', [{ depth: SERP_DEPTH, resolve_poisoned_results: true, load_async_ai_overview: true }]);

function pickTargets(db: AuditDatabase, { siteUrl, urls, limit, minImpressions }: ReconJobArgs, maxDate: string): ReturnType<typeof selectReconTargets> {
  if (!urls?.length) return selectReconTargets(db.db, { ...(limit != null ? { limit } : {}), ...(minImpressions != null ? { minImpressions } : {}), maxDate });
  const hostForm = hostFormForProperty(siteUrl) ?? 'asis';
  return urls.map(u => targetFor(db.db, urlKey(u, { hostForm }), maxDate)).filter(t => !!t);
}
/** The searches a run would look up, to learn whether they are stored already. */
export function reconQueries(dataDir: string, args: ReconJobArgs): string[] {
  const db = new AuditDatabase(requireStoredProperty(dataDir, args.siteUrl));
  try { const max = gscFreshness(db.db).effectiveMax; return max ? pickTargets(db, args, max).map(t => t.query) : []; } finally { db.close(); }
}

/**
 * The recon_targets job body: per target page, our live page + the live SERP → a verdict, to-dos
 * and (optionally) the fetched competitors. Lifted out of server.ts unchanged so the job can run
 * from its stored arguments, in the MCP process or in the job runner (#56).
 */
export async function runReconJob(
  dataDir: string,
  client: DataForSeoClient,
  args: ReconJobArgs,
  update: (p: Record<string, unknown>) => void,
  signal: AbortSignal,
): Promise<unknown> {
  const { siteUrl, minImpressions, location, scrapeCompetitors, competitorLimit, crawlAs } = args;
  const db = new AuditDatabase(dbPathFor(dataDir, siteUrl));
  try {
    const fresh = gscFreshness(db.db);
    if (!fresh.effectiveMax) return { siteUrl, empty: true, note: 'No synced GSC data — run refresh_property first.' };
    const today = new Date().toISOString().slice(0, 10);
    const ownDomain = dfsHost(siteUrl);
    const hostForm = hostFormForProperty(siteUrl) ?? 'asis';
    // Every GSC number below is this window and only this window. Undeclared, a 28-day figure
    // read against an all-time baseline looks exactly like a decline.
    const windowStart = db.db.prepare(`SELECT date(?, '-27 days') d`).get(fresh.effectiveMax) as { d: string };
    const gscWindow = { start: windowStart.d, end: fresh.effectiveMax, days: 28, metric: 'Search Console, last 28 days of synced data (not all-time)' };

    const targets = pickTargets(db, args, fresh.effectiveMax);
    if (!targets.length) return { siteUrl, targets: [], note: `No recon targets (declining/striking pages, position 3-15, ${minImpressions ?? 300}+ impressions). Lower minImpressions or pass urls.` };

    const rates = clickRates(db.db, siteUrl);
    const results: any[] = [];
    const failed: { urlKey: string; query: string; error: string }[] = [];
    let cost = 0;
    for (let i = 0; i < targets.length; i++) {
      if (signal.aborted) break;
      const t = targets[i];
      update({ phase: 'recon', done: i, total: targets.length, current: t.urlKey });
      let own = null;
      try { own = await fetchOwnPage(t.urlKey, hostForm === 'asis' ? 'asis' : hostForm); } catch { /* page unreachable — classify on SERP alone */ }
      let serpResp;
      try {
        serpResp = await reconSerp(client, t.query, location);
      } catch (e) {
        // One SERP failing (a timeout, an API error) must not throw away the targets already done.
        failed.push({ urlKey: t.urlKey, query: t.query, error: `SERP fetch failed: ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}` });
        continue;
      }
      cost += serpResp.cost;
      const serp = parseSerpForRecon(serpResp, ownDomain, SERP_DEPTH);
      // The crawl row overrides the SERP/GSC read: GSC keeps reporting impressions for URLs
      // that have since been canonicalised away or set noindex.
      const state = pageState(db.db, t.urlKey);
      const serpVerdict = reconVerdict(serp);
      const verdict = crawlRealityOverride(serpVerdict, state) ?? serpVerdict;
      const cluster = clusterCannibalisation(db.db, t.query, fresh.effectiveMax);
      const basis = opportunityBasis(t.impressions, serp.ourOrganicRank, t.position, verdict.verdict, rates, rates.groupOf(t.urlKey, serp.aioPresent));
      const baseline = { organicRank: serp.ourOrganicRank, serpDepth: SERP_DEPTH, aioCitesUs: serp.aioCitesUs, restoredFromWeb: serp.restoredFromWeb, location: location ?? null, gscPosition: t.position, gscImpressions: t.impressions, window: gscWindow, at: today };
      persistReconPage(db.db, {
        urlKey: t.urlKey, query: t.query, verdict: verdict.verdict, verdictNote: verdict.note,
        organicRank: serp.ourOrganicRank, gscPosition: t.position, gscImpressions: t.impressions,
        aioPresent: serp.aioPresent, aioCitesUs: serp.aioCitesUs, videoPresent: serp.videoPresent,
        hasProductSchema: own?.hasProductOrReview ?? false, schemaTypes: own?.jsonLdTypes ?? [],
        competitors: { organicAbove: serp.organicAbove, aioReferences: serp.aioReferences, videoItems: serp.videoItems },
      });
      const todos = own ? deterministicTodos(t, own, serp, verdict, today, { state, cluster, rates }) : [];
      const inserted = todos.length ? insertTodos(db.db, t.urlKey, t.query, todos, baseline, 'auto') : 0;

      let competitorContent: any = undefined;
      let competitorFetch: any = undefined;
      // No API keys are needed: every route is a free fetch. (It used to be gated on a
      // paid-fetcher key, so without one scrapeCompetitors:true silently did nothing -
      // including the keyless Reddit and plain-HTTP paths it advertised.)
      if (scrapeCompetitors) {
        // Build a routed candidate set: organic-above + AI-Overview references + the ranking
        // videos, deduped, our own domain removed. Each URL routes by HOST (Reddit→.json,
        // video→listed not fetched, else→browser-profile fetch). What we don't fetch is
        // REPORTED, not silently dropped — an undeclared cap of 3 is what made this look like
        // it returned nothing.
        const seen = new Set<string>();
        const candidates: { url: string; from: string; route: string }[] = [];
        // Google's own links (Shopping product cards in an AI Overview, search refinements) are not a
        // competitor's page: fetching them means fetching Google search. Listed, never fetched.
        const googleOwn: { url: string; from: string }[] = [];
        const add = (url: string | undefined, from: string) => {
          if (!url || seen.has(url) || dfsHost(url) === ownDomain) return;
          seen.add(url);
          if (/^google\.[a-z.]+$/.test(dfsHost(url))) { googleOwn.push({ url, from }); return; }
          candidates.push({ url, from, route: routeFor(url) });
        };
        serp.organicAbove.forEach(o => add(o.url, `organic #${o.rank}`));
        serp.aioReferences.slice(0, 6).forEach(r => add(r.url, 'aio-reference'));
        // Google wraps some results in a google.com/goto redirect that DataForSEO could not resolve
        // in time: the site is known (breadcrumb) but not the page, so it can't be fetched. Named, not dropped.
        const redirectOnly = [
          ...serp.organicAbove.filter(o => !o.url).map(o => ({ from: `organic #${o.rank}`, site: o.domain || o.shownAs || null })),
          ...serp.aioReferences.slice(0, 6).filter(r => !r.url).map(r => ({ from: 'aio-reference', site: r.domain || r.shownAs || null })),
        ];
        serp.videoItems.slice(0, 2).forEach(v => add(v.url, 'video-pack'));

        const lim = competitorLimit ?? 5;
        // Video can't be read over HTTP (a player shell), so ranking videos don't spend a
        // fetch slot: they're listed for the research session to watch. Every slot goes to an
        // editorial page or thread, organic-above first - the pages actually worth diffing.
        const videos = candidates.filter(c => c.route === 'video');
        const readable = candidates.filter(c => c.route !== 'video');
        const chosen = readable.slice(0, lim);
        const skipped = readable.slice(lim);

        competitorContent = [];
        for (const c of chosen) {
          const read = await fetchCompetitorContent(c.url, { maxChars: 4000, ua: crawlAs });
          competitorContent.push(read.content ? { ...read, content: theirWords(read.url, read.content) } : read);
        }
        const notes = [
          skipped.length ? `${skipped.length} identified competitor page(s) not fetched (competitorLimit ${lim}) — raise competitorLimit or fetch them directly.` : '',
          videos.length ? `${videos.length} ranking video(s) listed, not fetched (no readable text over HTTP) — watch them; video often wins these SERPs.` : '',
          googleOwn.length ? `${googleOwn.length} link(s) in the results point to Google itself (Shopping cards, search links), not to a competitor's page, so they were not fetched.` : '',
          redirectOnly.length ? `${redirectOnly.length} competitor result(s) came back only as a Google redirect (google.com/goto) that DataForSEO could not resolve, so the page is unknown and was not fetched: open the SERP to find them.` : '',
        ].filter(Boolean);
        competitorFetch = {
          limit: lim,
          identified: candidates.length,
          attempted: chosen.length,
          fetched: competitorContent.filter((c: any) => !c.error && c.content).length,
          failed: competitorContent.filter((c: any) => c.error).length,
          empty: competitorContent.filter((c: any) => !c.error && !c.content).length,
          routes: chosen.map(c => ({ url: c.url, from: c.from, route: c.route })),
          skipped: skipped.map(c => ({ url: c.url, from: c.from, route: c.route })),
          videos: videos.map(c => ({ url: c.url, from: c.from })),
          redirectOnly,
          googleOwn,
          note: notes.length ? notes.join(' ') : undefined,
        };
      }

      results.push({
        urlKey: t.urlKey, query: t.query, window: gscWindow,
        impressions: t.impressions, gscPosition: t.position, priorPosition: t.priorPosition, slipped: t.slipped,
        organicRank: serp.ourOrganicRank, serpDepth: SERP_DEPTH,
        organicRankNote: serp.ourOrganicRank == null ? `absent from the top ${SERP_DEPTH} organic results — position beyond ${SERP_DEPTH} was not measured${serp.unattributedOrganic ? `; ${serp.unattributedOrganic} result(s) came back as a Google redirect with no readable site, so one could be yours` : ''}` : undefined,
        aioPresent: serp.aioPresent, aioCitesUs: serp.aioCitesUs, aioResolved: serp.aioResolved, aioAsync: serp.aioAsync,
        aioNote: serp.aioCitesUs == null && serp.aioPresent
          ? (serp.restoredFromWeb ? 'AI Overview came with a poisoned results page and is not repaired — citation status UNKNOWN, not "not cited"'
            : serp.aioResolved && serp.aioUnattributed ? `you are not among the AI Overview sources that could be read, but ${serp.aioUnattributed} came back as a Google redirect naming only a publication — citation status UNKNOWN, not "not cited"`
            : 'AI Overview present but citations unresolved — citation status UNKNOWN, not "not cited"')
          : undefined,
        restoredFromWeb: serp.restoredFromWeb,
        videoPresent: serp.videoPresent,
        verdict: verdict.verdict, verdictNote: verdict.note,
        ...(verdict.verdict === 'page-cannot-rank' ? { serpVerdict: serpVerdict.verdict, serpVerdictNote: serpVerdict.note } : {}),
        pageState: state, priorityBasis: basis, cannibalisationCluster: cluster,
        ownHeadings: own?.headings.map(h => h.heading) ?? null, schemaTypes: own?.jsonLdTypes ?? null, hasProductSchema: own?.hasProductOrReview ?? null, dateModified: own?.dateModified ?? null,
        todos, todosInserted: inserted,
        competitors: { organicAbove: serp.organicAbove, aioReferences: serp.aioReferences, videoItems: serp.videoItems },
        ...(competitorContent ? { competitorContent, competitorFetch } : {}),
      });
    }
    update({ phase: 'done', done: results.length, total: targets.length });

    const md = `# Content recon — ${siteUrl}\n\n${results.length} page(s), ${results.reduce((s, r) => s + r.todosInserted, 0)} to-dos saved. DataForSEO SERP cost $${cost.toFixed(4)}.\n` +
      `All Search Console figures below are **${gscWindow.start} to ${gscWindow.end}** (28 days) — not all-time; SERP ranks are live at depth ${SERP_DEPTH} organic.\n\n` +
      results.map(r => {
        const aio = !r.aioPresent ? 'no AIO'
          : r.aioCitesUs == null ? 'AIO: citation UNKNOWN (unresolved)'
          : r.aioCitesUs ? 'AIO: cited' : `AIO: NOT cited (${r.competitors.aioReferences.length} refs checked)`;
        const flags = [aio, r.videoPresent ? 'video pack' : null].filter(Boolean).join(' · ');
        const rank = (r.organicRank != null ? `organic #${r.organicRank}` : `not in the top ${SERP_DEPTH} organic`) + (r.restoredFromWeb ? ' (Web-mode rank: poisoned page restored)' : '');
        const cann = r.cannibalisationCluster?.cannibalising ? `\nCluster overlap: ${r.cannibalisationCluster.urls.length} of your URLs across "${r.cannibalisationCluster.core.join(' ')}", colliding on ${r.cannibalisationCluster.collidingQueries} of ${r.cannibalisationCluster.clusterQueries} queries.` : '';
        const cf = r.competitorFetch
          ? `\nCompetitors: ${r.competitorFetch.fetched}/${r.competitorFetch.attempted} fetched of ${r.competitorFetch.identified} identified (limit ${r.competitorFetch.limit})${r.competitorFetch.skipped.length ? `; skipped ${r.competitorFetch.skipped.map((s: any) => s.url).join(', ')}` : ''}.` +
            (r.competitorFetch.videos?.length ? `\nRanking videos (watch these; not fetched): ${r.competitorFetch.videos.map((v: any) => v.url).join(', ')}` : '')
          : '';
        return `## ${r.urlKey}\n"${r.query}" — ${rank} (GSC avg ${r.gscPosition}${r.slipped ? `, slipped from ${r.priorPosition}` : ''}), ${r.impressions} impr. ${flags}\n` +
          `**${r.verdict}** — ${r.verdictNote}\nOpportunity: ~${r.priorityBasis.opportunityClicks} clicks/28d if it moved from ${r.priorityBasis.position} (${r.priorityBasis.positionSource}) to ${r.priorityBasis.targetPosition}.${cann}${cf}\n` +
          (r.todos.length ? '\nTo do:\n' + r.todos.map((t: any) => `- [${t.type}] ${t.action}`).join('\n') : '');
      }).join('\n\n') +
      (() => {
        const blocked = results.flatMap(r => (r.competitorContent ?? []).filter((c: any) => c.error) as any[]);
        if (!blocked.length) return '';
        return `\n\n${blocked.length} competitor(s) couldn't be fetched (bot-protection like Cloudflare, a block, or a fetch error): ${blocked.slice(0, 5).map(c => `${c.url} [${c.via}: ${c.error}]`).join('; ')}. If one matters, paste its copy here or drop a text file and I'll diff it in.`;
      })() +
      (failed.length ? `\n\n${failed.length} page(s) not analysed because the SERP fetch failed (no to-dos written for them): ${failed.map(f => `${f.urlKey} ("${f.query}": ${f.error})`).join('; ')}. Run recon_targets again for them.` : '') +
      `\n\nNext: research the competitors (transcribe the videos, read the reachable pages), write gaps back with save_recon_todo, and track with recon_todos.` + browserLink(siteUrl);
    // The poll (check_sync_status) injects this result into the model's context, which the
    // host caps (~25k tokens). The full per-page detail (heading lists, competitor URL arrays,
    // full to-do objects, cannibalisation clusters) is already persisted to the ledger and read
    // back via recon_todos, so the job result returns the readable `summary` plus a SLIM per-page
    // view — verdict, ranks, opportunity — and keeps only competitorContent (the scraped research
    // payload, which lives nowhere else). This keeps a 10-page poll well under the cap.
    const slimTargets = results.map(r => ({
      urlKey: r.urlKey, query: r.query, window: r.window,
      impressions: r.impressions, gscPosition: r.gscPosition, priorPosition: r.priorPosition, slipped: r.slipped,
      organicRank: r.organicRank, serpDepth: r.serpDepth, organicRankNote: r.organicRankNote,
      aioPresent: r.aioPresent, aioCitesUs: r.aioCitesUs, aioResolved: r.aioResolved, aioNote: r.aioNote, restoredFromWeb: r.restoredFromWeb, videoPresent: r.videoPresent,
      verdict: r.verdict, verdictNote: r.verdictNote,
      opportunityClicks: r.priorityBasis?.opportunityClicks, positionSource: r.priorityBasis?.positionSource, targetPosition: r.priorityBasis?.targetPosition,
      hasProductSchema: r.hasProductSchema, dateModified: r.dateModified, todosInserted: r.todosInserted,
      ...(r.competitorContent ? { competitorContent: r.competitorContent, competitorFetch: r.competitorFetch } : {}),
    }));
    return { siteUrl, cost, window: gscWindow, serpDepth: SERP_DEPTH, targets: slimTargets, ...(failed.length ? { failed } : {}), summary: md };
  } finally { db.close(); }
}
