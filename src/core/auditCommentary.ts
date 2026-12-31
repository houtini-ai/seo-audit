/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type Database from 'better-sqlite3';
import type { DashboardData } from './dashboardData.js';
import { LATEST_COMPLETED_RUN_WHERE } from '../audit/history.js';
import { firstFindings } from '../audit/workstreams.js';
import { tokenize } from '../audit/lexical.js';
import { pagesFound } from './displayRules.js';
import { PLAIN_TITLES } from '../audit/plainTitles.js';

/**
 * The written half of an audit. The console gives Claude the figures (auditBrief); Claude writes the
 * commentary; it is kept with the audit it was written for, so the PDF and the dashboard's own download
 * carry it, and a later audit never shows an older one's words.
 */
export interface CommentaryPart { heading: string; text: string }
export interface Commentary { runId: string; writtenAt: string; parts: CommentaryPart[] }
const MOST_PARTS = 12, MOST_HEADING = 120, MOST_TEXT = 5000;

export function ensureCommentarySchema(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS audit_commentary (
    run_id TEXT PRIMARY KEY, written_at TEXT NOT NULL,
    body TEXT NOT NULL   -- JSON [{heading, text}]: written by Claude from this audit's figures
  )`);
}
/** Keep the commentary with the audit named. Refuses what would not fit the page, naming it. */
export function saveCommentary(db: Database.Database, runId: string, parts: CommentaryPart[]): Commentary {
  const l = parts.map(p => ({ heading: String(p.heading ?? '').replace(/\s+/g, ' ').trim(), text: String(p.text ?? '').replace(/\r\n/g, '\n').trim() })).filter(p => p.heading && p.text);
  if (!l.length) throw new Error('The commentary is empty: give each part a heading and text.');
  if (l.length > MOST_PARTS) throw new Error(`Up to ${MOST_PARTS} parts, please: this has ${l.length}.`);
  const long = l.find(p => p.heading.length > MOST_HEADING || p.text.length > MOST_TEXT);
  if (long) throw new Error(`"${long.heading.slice(0, 60)}" is too long: a heading may have ${MOST_HEADING} characters and its text ${MOST_TEXT}.`);
  ensureCommentarySchema(db);
  const writtenAt = new Date().toISOString();
  db.prepare('INSERT OR REPLACE INTO audit_commentary (run_id, written_at, body) VALUES (?, ?, ?)').run(runId, writtenAt, JSON.stringify(l));
  return { runId, writtenAt, parts: l };
}
/** The audit the dashboard and the reports show. */
export const latestRunId = (db: Database.Database): string | null => (db.prepare(`SELECT run_id FROM audit_runs WHERE ${LATEST_COMPLETED_RUN_WHERE} ORDER BY started_at DESC, rowid DESC LIMIT 1`).pluck().get() as string | undefined) ?? null;
export function readCommentary(db: Database.Database, runId: string | undefined): Commentary | null {
  if (!runId) return null;
  ensureCommentarySchema(db);
  const r = db.prepare('SELECT written_at, body FROM audit_commentary WHERE run_id = ?').get(runId) as { written_at: string; body: string } | undefined;
  return r ? { runId, writtenAt: r.written_at, parts: JSON.parse(r.body) } : null;
}

// ── What Claude writes from ──
const n = (x: number): string => Math.round(x).toLocaleString('en-GB');
const at = (u: string | null | undefined): string => { if (!u) return 'the whole site'; try { const x = new URL(u); return x.pathname + x.search; } catch { return u; } };
/** The parts of a site's content that need a decision, the same lists the dashboard and the PDF show. */
export function contentFacts(d: DashboardData) {
  // "mcp server seo" and "seo mcp server" are one subject, and a brand name showing several pages is no fault.
  const key = (q: string): string => [...new Set([...tokenize(q)].map(t => (t.length > 3 ? t.replace(/([^s])s$/, '$1') : t)))].sort().join(' '), brand = d.brandedSplit?.brand?.toLowerCase();
  const once = <T>(l: T[], q: (x: T) => string): T[] => { const seen = new Set<string>(); return l.filter(x => { const k = key(q(x)) || q(x); return !seen.has(k) && !!seen.add(k); }); };
  const gaps = (d.topicClusters?.clusters ?? []).flatMap(c => c.gaps.map(g => ({ ...g, pillar: c.pillar.label })));
  return {
    losing: (d.contentDecay ?? []).slice(0, 8),
    wins: (d.quickWins ?? []).filter(q => q.potential > 0 && q.type !== 'ok').slice(0, 8),
    competing: once((d.cannibalisationTable ?? []).filter(c => c.verdict === 'split' && !(brand && c.query.toLowerCase().includes(brand))), c => c.query).slice(0, 5),
    missing: once(gaps.sort((a, b) => b.impressions - a.impressions), g => g.topic).slice(0, 8),
  };
}
export function auditBrief(d: DashboardData): string {
  const out: string[] = [], c = contentFacts(d), s = d.summary, f = d.findings;
  const fixOf = new Map((f?.recommendations ?? []).flatMap(r => r.checks.map(x => [x.checkId, x] as const)));
  out.push('FACTS FOR THE SEO AUDIT');
  if (s?.prior) out.push(`- ${d.dateRange?.days ?? 28} days against the ${d.dateRange?.days ?? 28} before: clicks ${n(s.current.clicks)} (${n(s.prior.clicks)}), times shown ${n(s.current.impressions)} (${n(s.prior.impressions)}), average position ${s.current.position.toFixed(1)} (${s.prior.position.toFixed(1)}).`);
  else if (s) out.push(`- ${d.dateRange?.days ?? 28} days: clicks ${n(s.current.clicks)}, times shown ${n(s.current.impressions)}, average position ${s.current.position.toFixed(1)}. The days before are not fully held, so there is no comparison: do not say it rose or fell.`);
  const bs = d.brandedSplit;
  if (bs) out.push(`- Where Google names the search: ${n(bs.nonBranded.clicks)} clicks without the brand name${bs.priorNonBrandedClicks != null ? ` (${n(bs.priorNonBrandedClicks)} before)` : ''}, ${n(bs.branded.clicks)} with it. Google hides the search for the other clicks: they are not brand clicks.`);
  if (d.healthScore) out.push(`- Site health ${d.healthScore.score} of 100: ${n(d.healthScore.errorPages)} of ${n(d.healthScore.totalPages)} pages have a critical or high finding.`);
  for (const x of firstFindings(f?.top ?? [], 6)) {
    const r = fixOf.get(x.check_id), b = f!.byCheck.find(y => y.check_id === x.check_id), pages = b ? pagesFound(b) : 0, judged = /"N"/.test(x.labels ?? '');
    out.push(`- ${PLAIN_TITLES[x.check_id] ?? r?.title ?? x.check_id} (${x.check_id}, ${x.severity}${pages ? `, ${n(pages)} ${pages === 1 ? 'page' : 'pages'}` : ''}${judged ? ', a judgement' : ''}). Most affected: ${at(x.url_key)}.${r?.fix ? ` Fix: ${r.fix.split(/(?<=\.)\s/)[0].slice(0, 220)}` : ''}`);
  }
  if (d.speedCauses?.parts.length) out.push(`- What slows pages down (listed by the crawl, not timed part by part): ${d.speedCauses.parts.map(p => `${p.part}: ${p.found}${p.look.length ? ` Look at ${p.look.slice(0, 3).map(l => l.replace(/^https?:\/\/[^/]+(?=\/)/, '')).join('; ')}.` : ''}`).join(' ')}`);
  out.push('', 'FACTS FOR THE CONTENT AUDIT');
  const none = out.length;
  if (c.losing.length) out.push(`- Pages losing clicks: ${c.losing.slice(0, 5).map(p => `${at(p.urlKey)} ${n(p.prevClicks)} to ${n(p.clicks)}${p.prevPosition && p.position ? `, position ${p.prevPosition} to ${p.position}` : ''}`).join('; ')}.`);
  if (c.wins.length) out.push(`- Searches worth more clicks (estimates from this site's own click rates): ${c.wins.slice(0, 6).map(q => `"${q.query}" position ${q.position}, about ${n(q.potential)} to gain, ${q.type === 'striking' ? 'just off page one' : q.type === 'serp' ? 'shown but hardly clicked, look at the results page' : 'few click the title'}`).join('; ')}.`);
  if (c.competing.length) out.push(`- Searches split between own pages: ${c.competing.map(x => `"${x.query}" (${x.urls.slice(0, 3).map(u => at(u.url)).join(', ')})`).join('; ')}.`);
  if (c.missing.length) out.push(`- Subjects shown in Google with no page of the site in the top ten: ${c.missing.slice(0, 6).map(g => `"${g.topic}" (shown ${n(g.impressions)} times${g.nearestPage ? `, nearest ${at(g.nearestPage)}` : ''})`).join('; ')}.`);
  if (out.length === none) out.push('- Nothing stood out in the stored figures, or there is no search data to judge content by. Say so.');
  return out.join('\n');
}
/** Open the dashboard beside the chat; empty when there is no address to open. */
export const openStep = (url: unknown, label: string): string => (typeof url === 'string' ? `${label}, before you write anything: open the dashboard for the user. Call your browser tool with this address: ${url} (in the Claude desktop app that is preview_start in the built-in browser, or navigate in Claude in Chrome; if its tools are not loaded yet, search for them). They want it open beside the chat, so a link alone is not enough. Put the link in your reply as well, for when they are on another device. With no browser tool, after looking, the link is all you give. ` : '');
/**
 * What to do with a finished audit, for the job's data. Some clients (Claude Code) give the model a tool's
 * structured data and drop its text, so an instruction that is only in the text never arrives.
 */
export function nextStep(job: { state?: string; result?: unknown }): string | null {
  const r = job.result as { dashboard?: unknown; audit?: { brief?: string } } | null | undefined;
  if (job.state !== 'completed' || !r?.audit?.brief) return null;
  return `The audit is finished. Do these steps in order. ${openStep(r.dashboard, 'STEP 1')}THEN, from the facts in result.audit.brief and anything in notes: ${WRITE_UP}`;
}
/** Said when the audit starts: a client that drops the text would otherwise stop here, with the job still running. */
export const KEEP_GOING = 'The audit is running and you are not finished: call check_sync_status with this jobId about once a minute until its state is completed (usually 3 to 10 minutes; a large site takes longer). Its answer then has a next field: do what it says, in this same turn.';
/** What Claude does with the facts. The PDF is offered, never made unasked. */
export const WRITE_UP = `NOW WRITE IT UP. Give the user an SEO audit, then a content audit, from the facts above: what is happening, why it matters, what to do and in what order. On speed, name the files and hosts, never just "make it faster". Use only these figures, say when something is your own judgement, name no cause the figures don't show, and promise no rankings. Look deeper with query_audit or research where a point needs it. Then ask: "Would you like this as a PDF?" If they say yes, call export_report with format "a4" and commentary holding what you wrote, in parts with a heading each.`;
