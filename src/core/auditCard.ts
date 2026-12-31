/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { DashboardData } from './dashboardData.js';
import { CHECKS } from '../audit/checks.js';
import { firstFindings } from '../audit/workstreams.js';
import { allFound, findingsOpen, pagesFound } from './displayRules.js';
import { PLAIN_TITLES } from '../audit/plainTitles.js';

/** What an audit found, small enough for one card in a chat: three figures and the first three jobs. */
export interface AuditCard {
  siteUrl: string;
  /** Out of 100; null when it could not be scored. */
  health: number | null;
  /** Google clicks in the last 28 days and the 28 before; null without Search Console data, `was` null when that period isn't held. */
  clicks: { now: number; was: number | null } | null;
  findings: { serious: number; all: number };
  /** Against the audit before; null for a first audit, or when the two can't be compared. */
  since: { opened: number; resolved: number } | null;
  first: { check: string; title: string; severity: string; pages: number | null }[];
}
const SERIOUS = ['crit', 'high'];
export function auditCard(d: DashboardData): AuditCard | null {
  const f = d.findings; if (!f) return null;
  const last = (d.auditDeltas ?? []).filter(a => a.runId === f.runId).pop(), cw = d.clickWindows;
  const by = new Map(f.byCheck.map(c => [c.check_id, c]));
  return {
    siteUrl: d.siteUrl, health: d.healthScore?.score ?? null,
    clicks: cw ? { now: cw.current, was: cw.prior ?? null } : null,
    findings: { serious: SERIOUS.reduce((s, v) => s + findingsOpen(f, v), 0), all: allFound(f) },
    since: last && !last.skipped ? { opened: last.opened ?? 0, resolved: last.resolved ?? 0 } : null,
    first: firstFindings(f.top, 3).map(c => ({ check: c.check_id, title: PLAIN_TITLES[c.check_id] ?? CHECKS.find(x => x.id === c.check_id)?.title ?? c.check_id, severity: c.severity, pages: by.has(c.check_id) ? pagesFound(by.get(c.check_id)!) || null : null })),
  };
}
/** The same in words, for a client that draws no card. */
export function auditCardText(c: AuditCard): string {
  const n = (x: number): string => x.toLocaleString('en-GB');
  return [
    c.health != null && `Site health: ${n(c.health)} out of 100.`,
    c.clicks && `Google clicks, last 28 days: ${n(c.clicks.now)}${c.clicks.was != null ? ` (${n(c.clicks.was)} in the 28 before)` : ''}.`,
    `Findings: ${n(c.findings.all)}, of which ${n(c.findings.serious)} critical or high.${c.since ? ` Since the last audit: ${n(c.since.opened)} new, ${n(c.since.resolved)} gone.` : ''}`,
    c.first.length > 0 && `Worth fixing first:\n${c.first.map((x, i) => `${i + 1}. ${x.title}${x.pages ? ` (${n(x.pages)} ${x.pages === 1 ? 'page' : 'pages'})` : ''}, check ${x.check}`).join('\n')}`,
  ].filter(Boolean).join('\n');
}
