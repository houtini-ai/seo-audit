/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { existsSync } from 'node:fs';
import { AuditDatabase } from './AuditDatabase.js';
import { dbPathFor } from './paths.js';
import { siteSections, useSection } from './siteSections.js';
import { LATEST_COMPLETED_RUN_WHERE } from '../audit/history.js';

/** One page of the latest audit's findings, for the dashboard's Issues list. */
export interface FindingsPage {
  runId: string | null;
  /** Findings matching the filter (all pages). */
  total: number;
  offset: number;
  rows: {
    check_id: string; category: string; severity: string; labels: string | null; url_key: string | null; evidence: string;
    traffic_at_risk: string; effort: string; priority: number; recommendation: string; impact: number; size: string;
  }[];
}

/** The columns a findings list sorts by. The user's choice picks one of these; it never reaches the SQL. */
const SORTS: Record<string, string> = {
  severity: `CASE severity WHEN 'crit' THEN 4 WHEN 'high' THEN 3 WHEN 'med' THEN 2 WHEN 'low' THEN 1 ELSE 0 END`,
  issue: `json_extract(recommendation, '$.title') COLLATE NOCASE`,
  url: 'url_key COLLATE NOCASE',
  clicks: `COALESCE(json_extract(traffic_at_risk, '$.clicks'), 0)`,
  impressions: `COALESCE(json_extract(traffic_at_risk, '$.impressions'), 0)`,
  impact: 'priority',
};

/**
 * The latest audit's findings filtered by severity, category and/or check, highest priority first.
 * The dashboard payload carries only the top 50 findings (it would otherwise be megabytes on a big
 * run), so a filter applied to that list said "nothing at this severity" while the chip counted
 * hundreds. Filters now run here, over every finding. The run is chosen as the payload chooses it
 * (latest completed), and impact is normalised to the run's top priority, the payload's scale.
 */
export function listFindings(dataDir: string, siteUrl: string, f: { severity?: string; category?: string; checkId?: string; section?: string; offset?: number; limit?: number; sort?: string; desc?: boolean }): FindingsPage {
  const dbFile = dbPathFor(dataDir, siteUrl);
  if (!existsSync(dbFile)) return { runId: null, total: 0, offset: 0, rows: [] }; // opening it would create it
  const db = new AuditDatabase(dbFile);
  try {
    const offset = Math.max(0, Math.floor(Number(f.offset) || 0));
    const run = db.db.prepare(`SELECT run_id FROM audit_runs WHERE ${LATEST_COMPLETED_RUN_WHERE} ORDER BY started_at DESC, rowid DESC LIMIT 1`).get() as { run_id: string } | undefined;
    if (!run) return { runId: null, total: 0, offset, rows: [] };
    const where = ['run_id = ?'];
    const args: (string | number)[] = [run.run_id];
    if (f.severity) { where.push('severity = ?'); args.push(f.severity); }
    if (f.category) { where.push('category = ?'); args.push(f.category); }
    if (f.checkId) { where.push('check_id = ?'); args.push(f.checkId); }
    if (useSection(db.db, f.section)) where.push('in_section(url_key)');
    const w = where.join(' AND ');
    const limit = Math.min(500, Math.max(1, Math.floor(Number(f.limit) || 100)));
    const sort = f.sort && Object.hasOwn(SORTS, f.sort) ? SORTS[f.sort] : null;
    const total = (db.db.prepare(`SELECT COUNT(*) c FROM findings WHERE ${w}`).get(...args) as { c: number }).c;
    const maxPrio = Math.max(1, (db.db.prepare('SELECT MAX(priority) m FROM findings WHERE run_id = ?').get(run.run_id) as { m: number | null }).m ?? 0);
    const raw = db.db.prepare(`SELECT check_id, category, severity, labels, url_key, evidence, traffic_at_risk, effort, priority, recommendation
      FROM findings WHERE ${w} ORDER BY ${sort ? `(${sort}) IS NULL, ${sort} ${f.desc ? 'DESC' : 'ASC'}, ` : ''}priority DESC, rowid LIMIT ? OFFSET ?`).all(...args, limit, offset) as Omit<FindingsPage['rows'][number], 'impact' | 'size'>[];
    const rows = raw.map(r => {
      const impact = Math.round(((r.priority || 0) / maxPrio) * 100);
      return { ...r, impact, size: impact >= 50 ? 'XL' : impact >= 20 ? 'L' : impact >= 5 ? 'M' : 'S' };
    });
    return { runId: run.run_id, total, offset, rows };
  } finally {
    db.close();
  }
}

export interface SectionIssues { sections: string[]; checks: { check_id: string; count: number; urls: number; priority: number; best: number }[] }
/** The sections to choose from, and with one chosen, how much of each issue is in it. Issues about the whole site belong to none. */
export function sectionIssues(dataDir: string, siteUrl: string, section: string | null): SectionIssues {
  const db = new AuditDatabase(dbPathFor(dataDir, siteUrl));
  try {
    const sections = siteSections(db.db).sections.map(s => s.name), run = db.db.prepare(`SELECT run_id FROM audit_runs WHERE ${LATEST_COMPLETED_RUN_WHERE} ORDER BY started_at DESC, rowid DESC LIMIT 1`).pluck().get();
    if (!run || !useSection(db.db, section)) return { sections, checks: [] };
    return { sections, checks: db.db.prepare(`SELECT check_id, COUNT(*) count, COUNT(DISTINCT url_key) urls, AVG(priority) priority, SUM(CASE WHEN n <= 10 THEN priority END) best
      FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY check_id ORDER BY priority DESC) n FROM findings WHERE run_id = ? AND in_section(url_key)) GROUP BY check_id`).all(run) as SectionIssues['checks'] };
  } finally { db.close(); }
}
