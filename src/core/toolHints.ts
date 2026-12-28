/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// What each tool does to the user's data, for apps that ask before running one (MCP tool annotations).
// One table, so a new tool can't be added without deciding: withToolHints throws on a missing name.

/** Free, and changes nothing. A tool that can spend money is never here: an app may run these unasked. */
const READS = [
  'seo_audit_help', 'composition_cookbook', 'list_checks', 'list_templates', 'query_audit', 'query_data', 'draft_content',
  'detect_changes', 'fix_finding', 'normalize_url', 'list_properties', 'check_sync_status', 'check_crawl_status', 'triage_404s',
  'trend_categories', 'suggest_pages', 'content_opportunities', 'keyword_list', 'get_portfolio', 'get_portfolio_data',
  'get_domain_overview', 'get_dashboard', 'get_dashboard_data', 'list_findings',
];
/** Can delete or replace something stored: a crawl replaces the last one, `remove` and `prune` delete. */
const REPLACES = [
  'data_storage', 'start_crawl', 'refresh_property', 'sync_gsc', 'portfolio', 'track_keywords', 'ai_prompt_panel',
];
/** Adds or refreshes stored figures, writes a file, starts a server, or can cost money. */
const ADDS = [
  'data_location', 'run_audit', 'score_passages', 'render_pages', 'find_duplicates', 'check_agent_readiness', 'inspect_urls',
  'probe_urls', 'keyword_volume', 'related_terms', 'youtube_discovery', 'news_discovery', 'topic_trend', 'recon_targets',
  'save_recon_todo', 'recon_todos', 'search_intent', 'page_lighthouse', 'competitors_domain', 'page_intersection',
  'domain_visibility', 'top_pages', 'ranked_keywords', 'serp_features', 'market_sizing', 'topic_gaps', 'refresh_portfolio',
  'schedule_portfolio_refresh', 'export_report', 'serve_dashboard', 'open_dashboard', 'pull_backlinks', 'link_intersect',
  'resolve_entities', 'track_ranks', 'sync_crux', 'research',
];

export type ToolHint = { readOnlyHint: true } | { destructiveHint: boolean };
export const TOOL_HINTS: ReadonlyMap<string, ToolHint> = new Map<string, ToolHint>([
  ...READS.map(n => [n, { readOnlyHint: true }] as const),
  ...REPLACES.map(n => [n, { destructiveHint: true }] as const),
  ...ADDS.map(n => [n, { destructiveHint: false }] as const),
]);

/** Every tool registered on this server from now on carries its hint. */
export function withToolHints<S extends { registerTool: (...a: never[]) => unknown }>(server: S): S {
  const register = server.registerTool.bind(server) as unknown as (name: string, config: object, ...rest: unknown[]) => unknown;
  (server as { registerTool: unknown }).registerTool = (name: string, config: object, ...rest: unknown[]): unknown => {
    const annotations = TOOL_HINTS.get(name);
    if (!annotations) throw new Error(`Tool ${name} has no hint: add it to src/core/toolHints.ts.`);
    return register(name, { ...config, annotations }, ...rest);
  };
  return server;
}
