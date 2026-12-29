/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// What Claude is told to do next about a background job, at its start and on every check of it. A tool server
// cannot wake Claude once its reply has ended, so each answer has to say: stay with it, or set your own timer.
import { KEEP_GOING, nextStep, openStep } from './auditCommentary.js';
import type { Job } from './JobManager.js';

type FollowJob = Pick<Job, 'id' | 'type' | 'state'> & Partial<Job>;
const n = (v: number): string => v.toLocaleString('en-GB');

/** Seconds to leave before the next check: half of what a crawl has left, between 1 and 10 minutes; else 1 minute. */
export function waitSeconds(job: Pick<FollowJob, 'progress'>): number {
  const p = job.progress ?? {};
  if (p.stage !== 'fetching' || typeof p.etaSeconds !== 'number') return 60;
  return Math.min(600, Math.max(60, Math.round(p.etaSeconds / 2)));
}

/** Said when a job other than the full audit starts. */
export const KEEP_WATCHING = 'You are not finished: the job is running and nothing will tell you or the user when it ends. Call check_sync_status with this jobId in about a minute and do what its next field says, until the job ends. Then tell the user the result.';

const TIMER = 'If you can set something that wakes you (a background command that sleeps, or a scheduled wake-up), set it, tell the user you will report back, and check again when it wakes you. If you cannot, and cannot wait in this reply either, tell the user plainly that you will not be able to alert them, and that they can ask you for the result.';

function running(job: FollowJob): string {
  const s = waitSeconds(job);
  const wait = s >= 90 ? `about ${Math.round(s / 60)} minutes` : 'about a minute';
  return `The job is still running and you are not finished. Check it again in ${wait} (${s} seconds) with the same jobId, and keep on until it ends. Do not end your reply as if it were done. ${TIMER}`;
}

interface CrawlResult { crawled?: number; failed?: number; skipped?: number; rateLimited?: { unfetched?: number } }
/** What the crawl read and what it did not, so the report cannot leave out the second half. */
function crawlFacts(job: FollowJob): string {
  const r = job.result as (CrawlResult & { crawl?: CrawlResult }) | undefined, c = r?.crawl ?? r;
  if (typeof c?.crawled !== 'number') return '';
  const failed = c.failed ?? 0, refused = c.rateLimited?.unfetched ?? 0, cap = job.progress?.maxPages;
  const full = typeof cap === 'number' && c.crawled + failed + refused + (c.skipped ?? 0) >= cap;
  return `The crawl read ${n(c.crawled)} pages; ${n(failed)} failed; ${n(refused)} were refused by the site for asking too often and are kept as unknown, not broken.${full ? ` It reached its limit of ${n(cap as number)} pages, so the site may have more.` : ''} `;
}

function finished(job: FollowJob): string {
  const r = job.result as { dashboard?: unknown; auditError?: unknown } | undefined;
  const audit = job.type === 'crawl' || job.type === 'sync' ? ' This new data has not been audited, and any findings on the dashboard are from before it: offer to run the audit (run_audit, free).' : '';
  const failedAudit = r?.auditError ? ' The data is in but the audit did not run: say why.' : '';
  return `The job is finished. ${openStep(r?.dashboard, 'FIRST')}Tell the user now that it is done and what came of it, in plain words, including anything in notes. ${crawlFacts(job)}${audit}${failedAudit}`.replace(/ {2,}/g, ' ').trim();
}

const ENDED: Record<string, string> = {
  failed: 'The job failed. Tell the user now, with the reason in error in plain words, and what would fix it.',
  interrupted: 'The job stopped before it finished, because the program running it closed. Tell the user now, and that what it had stored so far may be incomplete.',
  cancelled: 'The job was cancelled. Tell the user, and that what it had stored so far may be incomplete.',
};

/** The next step for a job in any state. Paid jobs come through here too, so nothing says to start one again unasked. */
export function followUp(job: FollowJob): string {
  if (job.state === 'queued' && job.noRunner) return 'Nothing is running that can pick this job up, so waiting will not help. Tell the user now, with what note says to do.';
  if (job.state === 'queued' || job.state === 'running') return running(job);
  if (job.state === 'completed') return nextStep(job) ?? finished(job);
  return `${ENDED[job.state] ?? 'The job has ended. Tell the user.'} Do not start it again unless they say so.`;
}

/** The instruction that goes with "started". */
export const followStart = (type: string | undefined): string => (type === 'refresh' ? KEEP_GOING : KEEP_WATCHING);
