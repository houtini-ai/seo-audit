import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { VIEWS } from '../../src/core/research/views.js';

const page = readFileSync('FEATURES.md', 'utf8');
describe('FEATURES.md', () => {
  it('lists every Research report, its question and whether it costs money', () => {
    // Facts to check is quoted, as it can use the reader's own Gemini key, but it buys nothing from DataForSEO.
    for (const v of Object.values(VIEWS)) expect(page, v.label).toContain(`| ${v.label} | ${v.question}${v.free || v.id === 'facts' ? '' : ' **Paid**'} |`);
    const facts = Object.values(VIEWS).find(v => v.id === 'facts')!;
    for (const pages of ['0', '3', '10']) expect((facts.plan({ pages } as never, {} as never) as { usd: number }[]).reduce((s, x) => s + x.usd, 0)).toBe(0);
  });
  // Tool by tool, the row that describes it. A new tool fails here until it has one, or is named as plumbing.
  const ROWS: Record<string, string> = {
    refresh_property: 'Audit my site', run_audit: 'Issues & fixes', query_audit: 'Checks explained', list_checks: 'Checks explained', query_data: 'Questions of your own', composition_cookbook: 'Questions of your own', fix_finding: 'Written fixes', detect_changes: 'Changed since the last crawl',
    sync_gsc: 'Audit my site', start_crawl: 'Crawl', inspect_urls: 'Audit my site', probe_urls: 'Live address check', render_pages: 'Before and after JavaScript', triage_404s: '404 triage', list_templates: 'Page templates', sync_crux: 'Real visitors\' speed', page_lighthouse: 'Lab speed test',
    suggest_pages: 'New page ideas', content_opportunities: 'Content opportunities', keyword_list: 'Keyword list by page', draft_content: 'Writing brief', find_duplicates: 'Similar pages', resolve_entities: 'Subjects and Wikidata', recon_targets: 'Why is this page losing?', save_recon_todo: 'Why is this page losing?', recon_todos: 'Why is this page losing?',
    score_passages: 'Clear answers', check_agent_readiness: 'Readiness and access', ai_prompt_panel: 'AI prompt panel', portfolio: 'Portfolio', get_portfolio: 'Portfolio', refresh_portfolio: 'Table schedules', schedule_portfolio_refresh: 'Table schedules', track_keywords: 'Keyword tracking',
    keyword_volume: 'Search volumes and related searches', related_terms: 'Search volumes and related searches', search_intent: 'What a search is for', topic_trend: 'Trends', trend_categories: 'Trends', youtube_discovery: 'Ranking videos', news_discovery: 'News on a subject',
    ranked_keywords: 'What any site ranks for', top_pages: 'What any site ranks for', serp_features: 'What any site ranks for', domain_visibility: 'What any site ranks for', page_intersection: 'Page against page', competitors_domain: 'Competitors', topic_gaps: 'Topic gaps', market_sizing: 'Market size', pull_backlinks: 'Your own backlinks', link_intersect: 'Links your competitors have', track_ranks: 'Your ranking history',
    export_report: 'PDF report', research: 'Keyword overview',
  };
  const PLUMBING = ['seo_audit_help', 'list_properties', 'data_location', 'data_storage', 'normalize_url', 'check_sync_status', 'check_crawl_status', 'get_dashboard', 'open_dashboard', 'serve_dashboard', 'get_dashboard_data', 'list_findings', 'get_portfolio_data', 'get_domain_overview'];
  it('has a row for what every tool does, marked paid when the tool is', () => {
    const src = readFileSync('src/server.ts', 'utf8') + readFileSync('src/core/triage404.ts', 'utf8');
    const tools = src.split(/register(?:App)?Tool\(\s*(?:server,\s*)?'/).slice(1).map(x => ({ name: /^[a-z0-9_]+/.exec(x)![0], paid: /\[Paid/i.test(x.slice(0, 1500)) }));
    expect(tools.length).toBeGreaterThan(60);
    for (const { name, paid } of tools) {
      if (PLUMBING.includes(name)) continue;
      const row = page.split('\n').find(l => l.startsWith(`| ${ROWS[name]} |`));
      expect(row, name).toBeTruthy();
      if (paid && name !== 'portfolio') expect(row, name).toContain('**Paid**');
    }
  });
  it('names no tools: it is for people', () => {
    expect(page).not.toMatch(/`[a-z]+_[a-z_]+`/);
  });
});
