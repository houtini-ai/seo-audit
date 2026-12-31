/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// What each tool does to the user's data, for apps that ask before running one (MCP tool annotations).
// One table, so a new tool can't be added without deciding: withToolHints throws on a missing name.
import { z } from 'zod';

/** Free, and changes nothing. A tool that can spend money is never here: an app may run these unasked. */
const READS = [
  'seo_audit_help', 'composition_cookbook', 'list_checks', 'list_templates', 'query_audit', 'query_data',
  'detect_changes', 'fix_finding', 'normalize_url', 'list_properties', 'check_sync_status', 'check_crawl_status', 'triage_404s',
  'trend_categories', 'suggest_pages', 'content_opportunities', 'keyword_list', 'get_portfolio', 'get_portfolio_data',
  'get_domain_overview', 'get_dashboard', 'get_dashboard_data', 'list_findings',
];
/** Can delete or replace something stored or agreed: a crawl replaces the last one, `remove` and `prune` delete, a new schedule or data folder takes over from the old. */
const REPLACES = [
  'data_storage', 'data_location', 'start_crawl', 'refresh_property', 'sync_gsc', 'portfolio', 'track_keywords', 'ai_prompt_panel',
  'schedule_portfolio_refresh',
];
/** Adds or refreshes stored figures, writes or downloads a file, starts a server, or can cost money. */
const ADDS = [
  'draft_content', 'run_audit', 'score_passages', 'render_pages', 'find_duplicates', 'check_agent_readiness', 'inspect_urls',
  'probe_urls', 'keyword_volume', 'related_terms', 'youtube_discovery', 'news_discovery', 'topic_trend', 'recon_targets',
  'save_recon_todo', 'recon_todos', 'search_intent', 'page_lighthouse', 'competitors_domain', 'page_intersection',
  'domain_visibility', 'top_pages', 'ranked_keywords', 'serp_features', 'market_sizing', 'topic_gaps', 'refresh_portfolio',
  'export_report', 'serve_dashboard', 'open_dashboard', 'pull_backlinks', 'link_intersect',
  'resolve_entities', 'track_ranks', 'sync_crux', 'research',
];

/** Tools that can spend. A misspelt input on one of these is refused by name: dropped in silence, `confrim:false` would buy. */
export const CAN_SPEND: ReadonlySet<string> = new Set([
  'keyword_volume', 'related_terms', 'youtube_discovery', 'news_discovery', 'topic_trend', 'recon_targets', 'recon_todos', 'search_intent',
  'page_lighthouse', 'competitors_domain', 'page_intersection', 'domain_visibility', 'top_pages', 'ranked_keywords', 'serp_features',
  'market_sizing', 'topic_gaps', 'link_intersect', 'pull_backlinks', 'track_ranks', 'refresh_property', 'refresh_portfolio', 'portfolio',
  'track_keywords', 'ai_prompt_panel', 'schedule_portfolio_refresh', 'research',
]);
const onlyKnown = (name: string, shape: z.ZodRawShape): z.ZodType => z.strictObject(shape, {
  error: i => (i.code === 'unrecognized_keys' ? `${name} has no input called ${i.keys.map(k => `"${k}"`).join(', ')}, so nothing was run. It takes: ${Object.keys(shape).join(', ')}` : undefined),
});

export type ToolHint = { readOnlyHint: true } | { destructiveHint: boolean };
export const TOOL_HINTS: ReadonlyMap<string, ToolHint> = new Map<string, ToolHint>([
  ...READS.map(n => [n, { readOnlyHint: true }] as const),
  ...REPLACES.map(n => [n, { destructiveHint: true }] as const),
  ...ADDS.map(n => [n, { destructiveHint: false }] as const),
]);

type Handler = (...a: unknown[]) => Promise<unknown>;
/** Every tool registered on this server from now on carries its hint. `around` wraps each tool's work. */
export function withToolHints<S extends { registerTool: (...a: never[]) => unknown }>(server: S, around: (name: string, run: Handler) => Handler = (_n, run) => run): S {
  const register = server.registerTool.bind(server) as unknown as (name: string, config: object, run: unknown) => unknown;
  (server as { registerTool: unknown }).registerTool = (name: string, config: { inputSchema?: unknown }, run: Handler): unknown => {
    const annotations = TOOL_HINTS.get(name);
    if (!annotations) throw new Error(`Tool ${name} has no hint: add it to src/core/toolHints.ts.`);
    const inputSchema = CAN_SPEND.has(name) ? onlyKnown(name, config.inputSchema as z.ZodRawShape) : config.inputSchema;
    return register(name, { ...config, inputSchema, annotations }, around(name, run));
  };
  return server;
}
