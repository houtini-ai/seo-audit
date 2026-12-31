/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { existsSync } from 'node:fs';
import { AuditDatabase } from './AuditDatabase.js';
import { dbPathFor } from './paths.js';
import { checkAgentReadiness, type AgentReadiness } from './agentReadiness.js';

/**
 * Probe a site for agent readiness and persist the result, so the dashboard and export can show it
 * (a live probe, not crawl-derived). Shared by the check_agent_readiness tool and the dashboard's
 * action button. Persistence is best-effort: the probe result is returned either way.
 */
export async function checkAndSaveAgentReadiness(dataDir: string, siteUrl: string): Promise<AgentReadiness> {
  const r = await checkAgentReadiness(siteUrl);
  const file = dbPathFor(dataDir, siteUrl);
  if (!existsSync(file)) return r; // a site with nothing stored: opening its database would make one
  try {
    const adb = new AuditDatabase(file);
    try {
      adb.db.prepare(`INSERT INTO agent_readiness (origin,score,level,checks,by_category,bots,checked_at) VALUES (?,?,?,?,?,?,datetime('now'))
        ON CONFLICT(origin) DO UPDATE SET score=excluded.score, level=excluded.level, checks=excluded.checks, by_category=excluded.by_category, bots=excluded.bots, checked_at=excluded.checked_at`)
        .run(r.origin, r.score, r.level, JSON.stringify(r.checks), JSON.stringify(r.byCategory), r.bots ? JSON.stringify(r.bots) : null);
    } finally { adb.close(); }
  } catch { /* persistence is best-effort */ }
  return r;
}
