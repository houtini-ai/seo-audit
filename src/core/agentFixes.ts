/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// How to add each thing check_agent_readiness looks for. Kept apart from the check so that a result stored by an older
// version can be given today's advice.
import type Database from 'better-sqlite3';

export const AGENT_FIXES = {
  'robots-txt': 'Serve a /robots.txt: the base discovery file every crawler and agent checks first.',
  'sitemap': 'Publish /sitemap.xml and reference it with a `Sitemap:` line in robots.txt.',
  'link-headers': 'Emit Link: headers pointing agents to your API/docs/llms.txt (rel="describedby" etc.).',
  'llms-txt': 'Optional: /llms.txt is a plain-text reading list for AI services that choose to read it. Google Search ignores it, so it will not help or harm rankings or AI Overviews.',
  'agents-md': 'Add /agents.md describing how agents should use your site (allowed actions, endpoints, etiquette).',
  'markdown-negotiation': 'Honour `Accept: text/markdown` (or an index.md fallback) so agents read clean content without parsing HTML.',
  'ai-bot-rules': 'Add explicit allow/disallow rules for AI user-agents (GPTBot, ClaudeBot, Google-Extended, PerplexityBot, CCBot…).',
  'content-signals': 'Add Cloudflare Content-Signal directives (ai-train / ai-input / search) to robots.txt to state how your content may be used.',
  'web-bot-auth': 'Publish /.well-known/http-message-signatures-directory so well-behaved agents can authenticate.',
  'mcp-server-card': 'Expose /.well-known/mcp/server-card.json so agents can discover your MCP server + tools.',
  'agent-skills': 'Declare capabilities at /.well-known/agent-skills/index.json (agentskills.io).',
  'api-catalog': 'Publish /.well-known/api-catalog listing your machine-usable APIs.',
  'oauth-discovery': 'If agents need authenticated actions, expose OAuth metadata at /.well-known/oauth-protected-resource (RFC 9728).',
} as const;

/** Rewrite the advice in stored results: what was found stays, how to fix it is as written now. */
export function refreshAgentFixes(db: Database.Database): void {
  const rows = db.prepare(`SELECT origin, checks FROM agent_readiness WHERE checks LIKE '%\u2014%'`).all() as { origin: string; checks: string }[];
  for (const r of rows) {
    try {
      const list = (JSON.parse(r.checks) as { id: string; fix?: string }[]).map(c => ({ ...c, fix: AGENT_FIXES[c.id as keyof typeof AGENT_FIXES] ?? c.fix }));
      db.prepare('UPDATE agent_readiness SET checks = ? WHERE origin = ?').run(JSON.stringify(list).replace(/ ?\u2014 ?/g, ' - '), r.origin);
    } catch { /* unreadable: the next check replaces it */ }
  }
}
