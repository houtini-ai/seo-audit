# Composition: asking your own questions

The audit runs 196 set checks. Because Search Console, a crawl, URL Inspection and DataForSEO sit in **one database**, you can also ask your own questions across all four.

You don't write SQL for this (though you can - every table lives in one SQLite file per property, path via `data_location`). You describe the question in plain language, and Claude plans the join. The `composition_cookbook` tool gives Claude the map below; this page is the same map for you, with the recipes as prompts you can copy. The dashboard's Research page already answers many of these questions, so look there first (or ask Claude for its [Research reports](tools.md#research-free-or-paid-after-a-quote)). Most of the tables can be read without SQL through `query_data` (the list is under [Aggregate first](#aggregate-first)); the rest are read by the tools that write them, or by direct SQL.

> Which of my pages rank for keywords that now show an AI Overview, and are their clicks falling while their positions hold?

That's a composition question: no single report answers it, and one prompt does.

## The three join keys

Everything joins on one of three keys. Once you know them, you can predict which questions are answerable.

- **`url_key`** - one normalised URL form: forced https, www and apex unified, tracking params stripped, params sorted, no fragments. Joins the crawl (`pages.url_key`, and `links` at both ends through `source_key` / `target_key`) to GSC (`search_analytics.page_key`, `gsc_page_totals.page_key`) to `url_inspection`, `sitemap_urls`, `findings`, `page_backlinks`, `redirect_sources`, `page_resources.page_key`, `page_images.page_key`, `external_link_status` (keyed on `links.target_key`), `page_cwv` and `page_entity`. `normalize_url` shows you the key for any URL.
- **`query`** - the literal search term. Joins GSC history to the DataForSEO keyword tools (`keyword_volume`, `search_intent`, `ranked_keywords` rows) and the persisted `keyword_intent` table (its column is `keyword`).
- **`domain`** - a bare host, no scheme, no www. Joins the Labs tools (`ranked_keywords`, `domain_visibility`, `top_pages`, `competitors_domain`, `topic_gaps`), the backlinks summary, and the `link_prospects` table that `link_intersect` writes.

## The grain of each source

Grain means what one row stands for. Get it wrong and your totals are wrong.

| Source | One row is | Notes |
|---|---|---|
| `search_analytics` (GSC) | date × query × page, all-country totals; the device and country rows are in `search_analytics_segments` | Clicks and impressions add up; **weight position by impressions** when you combine it. Search Console leaves rare searches out of these rows, so use them for questions about queries and not for totals. |
| `gsc_page_totals` (GSC) | date × page | Every click, including those from searches Google doesn't name. Use it for any page total. |
| `gsc_site_totals` (GSC) | date | The whole site as Google counts it: the numbers at the top of Search Console. Pages added up come to more, because one results page can show several of them |
| `gsc_query_totals` (GSC) | date × query | Each search as Google counts it: once, at your best position, however many of your pages it showed. Use it for a search's own impressions and position. |
| `gsc_surface_totals` (GSC) | surface × date × page | Clicks and impressions from Google's AI features (`ai_web`), Lens, Discover, Google News and the Images, Videos and News tabs. The `ai_web` rows are part of the web totals, so never add them on. |
| `pages` (crawl) | one `url_key`, the **latest crawl only** | Carries title, H1, meta, canonical, schema, body text by section, internal PageRank (`ipr`), click depth, in-degree (`inlink_count`). |
| `page_snapshots` | one `url_key` per crawl | Status, indexability, title, meta, H1, canonical, robots, word count, schema types and how well the page was linked. `detect_changes` compares the two newest crawls. |
| `links` (crawl) | one link from a source page to a target URL, latest crawl | Anchor text, internal or external, placement (body / navigation / footer), rel, and how the href was written. |
| `redirect_sources` | one crawled URL that redirected | Every hop of its chain and where it finally lands. |
| `external_link_status` | one outbound link target | Live status, redirect chain and a verdict (ok / redirected / broken / unverifiable), cached 7 days. |
| `page_resources` / `resource_assets` | one subresource on one page / one CSS, JS or font file | What each page loads (type, first or third party, head or body, async/defer/preload); the header-only pass (`headResources:true`) adds status, size and caching per file. |
| `page_images` | one image on one page, up to 300 a page | Alt text (null means no attribute, empty means marked decorative), width, height, loading, and whether it sits in the content. Joins to `image_assets` on `url`. |
| `image_assets` | one image | Size and status from the response headers, and how many pages use it. |
| `probes` | one URL fetched by `probe_urls` with `persist:true`, or by the crawl's own site probes (`source = 'site-probe'`, the latest crawl's only) | Status, redirect chain, canonical, robots, content hash and cache headers. Site probes also carry `crawl_id`, `variant_type` (`soft404-root`, `soft404-section`, `host-home-scheme`, `host-home-host`, `host-deep`, `form-slash`, `form-case`, `form-seen`) and a `verdict`. |
| `url_inspection` | one inspected URL | Google's own view: coverage state, Google's canonical versus yours, last crawl time, rich results. Sampled from your top pages by clicks. |
| `sitemap_urls` | one sitemap URL | With its declared lastmod, captured at crawl time. |
| `rank_history` | one month, for the property's own domain | DataForSEO rank distribution plus estimated traffic volume (from `track_ranks`). |
| `page_backlinks` | one backlinked URL | Counts plus a live HTTP status. |
| `referring_domains` | one referring domain per pull (`snapshot_at`) | Rank, backlinks, pages, nofollow pages, spam score, first seen, lost date. |
| `backlink_anchors` | one anchor text per pull (`snapshot_at`) | `kind` (branded / keyword / url / generic / empty), backlinks, referring domains. |
| `backlink_history` | one month | Backlinks and referring domains, new and lost that month. |
| `link_prospects` | one prospect domain (links to your rivals, not to you) | Intersections, DataForSEO domain trust, worst spam score, followed flag, link-type mix, plus **Trust Flow**, Citation Flow and **Topical Trust Flow** for the prospects Majestic enriched when `MAJESTIC_API_KEY` is set (the top `enrichLimit`, 100 by default). Each `link_intersect` run replaces the last, and `fetched_at` says when. |
| `crux_metrics` / `crux_fractions` / `crux_targets` (CrUX) | target (origin or `url_key`) × form factor × metric × 28-day window / the same × bucket / target × form factor | From `sync_crux`. p75 and good / needs-improvement / poor shares per window; the windows overlap a week apart, so never sum them. `crux_targets.status = 'insufficient_data'` means too little Chrome traffic, not zero. Read with `query_audit` on the `crux-*` checks or the dashboard; `query_data` doesn't expose these tables. |
| `_portfolio.db` (the portfolio, one file for ALL domains) | (domain, location) × month / capture | From `refresh_portfolio`. `domain_month` (DataForSEO history: Labs, backlinks, LLM mentions per platform), `domain_snapshot` (the weekly tier), `domain_country`, `domain_top_page`, `domain_cited_source`, keyword positions (`keyword_position`), AI prompt answers (`ai_prompt_answer`) and the spend ledger `portfolio_run`. `query_data` doesn't read this file. Use `portfolio`, `track_keywords`, `ai_prompt_panel` or `get_portfolio`, or direct SQL. |
| `_research.db` (Research, one file for ALL domains) | one saved report, results page or keyword list | From the Research page and the `research` tool. Read with `research` `action:result`. |
| `keyword_intent` / `page_cwv` | one keyword / one URL | Saved when you pass `siteUrl` to `search_intent` / `page_lighthouse`. |
| `page_entity` / `entity_edge` | one page / one relation between two entities | From `resolve_entities`: the Wikidata entity a page is about, and which entities are a kind of or part of another. |
| `result_history` | one earlier reading (`kind`, `key`, `at`) | Several tables above hold only the newest reading. Earlier ones of AI readiness, speed tests, links to a page, link prospects, similar pages, rendered pages and recon are kept here as JSON. They are in the Excel download, under Earlier results. |
| Labs tools | keyword × target, or month × target | Cached 20 days; each live call costs money, so plan the fewest calls that answer the question. |
| `findings` | one finding per check × URL | With priority and evidence JSON, per audit run. |

## Aggregate first

Questions such as "how do my status codes break down?", "which pages get the most clicks?" and "how many URLs sit at each click depth?" need a count, not a list of rows. `query_data` counts **in the database** and returns group counts, percentages and sum/avg/min/max figures as one small table, with a line giving the total. It reads `pages`, `links`, `search_analytics`, `gsc_page_totals`, `gsc_query_totals`, `gsc_surface_totals`, `url_inspection`, `sitemap_urls`, `findings`, `image_assets`, `page_images`, `page_backlinks`, `referring_domains`, `backlink_anchors`, `backlink_history`, `redirect_sources`, `probes`, `page_resources`, `resource_assets` and `external_link_status`. Filters are `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `like`, `in` and `match` - the last is full-text search (words, "phrases", prefix\*, AND/OR/NOT, NEAR) over GSC queries, page titles, H1s and body text, and anchor text, and it's far faster than `like` on a big table. When you need to see individual URLs, ask for `mode:rows`: it returns a page at a time (*showing X-Y of TOTAL; next offset N*) with cells cut at 120 characters.

A worked example - status codes by template folder:

> Using query_data on mysite.com, group pages by status_code where url is like https://mysite.com/blog/%, then do the same for /product/ - which template is carrying the dead URLs?

Each call is one count: `table:pages`, `groupBy:["status_code"]`, `filters:[{column:"url", op:"like", value:"https://mysite.com/blog/%"}]`. You get two small tables back, and the percentages give the comparison. For real templates rather than folders, get the shapes from `list_templates` first and filter on each example's path.

## Three archetype chains

Most composition questions are one of three shapes:

1. **From demand to the page.** Take a GSC query with impressions but a weak rank, open the ranking page's crawl fields, and see whether the page says what the query asks. Then fix the page or draft the missing content.
2. **From authority to waste.** Find internal PageRank or backlinks flowing into broken, redirected or orphaned URLs, and recover it with 301s or internal links (`fix_finding` writes both).
3. **From a competitor to a gap.** Take the keywords competitors rank for, remove those your GSC data and pages already cover, and tie each topic left to your nearest existing page.

## The fourteen recipes

Each of these is a question across several sources, with the join spelled out and a prompt to copy. The last five are combinations I've not seen any other tool surface.

### 1. AI Overview exposure and lost clicks

`ranked_keywords` with `aioOnly:true` lists the keywords you rank for where the SERP shows an AI Overview - exposure, not citation, because the Labs data doesn't say who the Overview quotes. Join each keyword's ranking page to its per-day clicks and position in `search_analytics`: a page whose position held while its clicks fell is losing them to the answer above it. Then check citation on the short list with `recon_targets` (pass the pages as `urls`), which reads the live SERP and tells you whether the AI Overview cites you. Cited and losing clicks means you're feeding the answer without earning the visit.

> Which of mysite.com's keywords show an AI Overview, and are clicks to those pages falling while their positions hold? Then check whether the Overviews cite us.

### 2. Striking distance without body coverage

The `striking-distance` check gives you queries at rank 11-20. For each, check the ranking page's body sections for the query's terms. A page on page 2 that never answers the query in one passage is worth rewriting first. `body-missing-top-query` and `rag-answer-gap` check for the words, and `score_passages` for the answer.

> Show me my striking-distance queries where the ranking page never covers the query in its body copy

### 3. Not indexed, and no equity to deserve it

`url_inspection` coverage joined to the crawl's internal PageRank and in-degree. Low-iPR unindexed pages need internal links, not resubmission; a **high**-iPR unindexed page is the one to investigate.

> Which of my pages aren't indexed, and how much internal link equity does each one get? Separate the underlinked from the true anomalies.

### 4. Cannibalisation with semantic overlap

The cannibalisation finding lists the competing URLs per query. Compare those pages' body sections: heavy overlap means consolidate (301 the loser); light overlap means differentiate the titles and H1s and interlink with distinct anchors.

> For my worst cannibalisation finding, compare the competing pages' content and tell me whether to consolidate or differentiate

### 5. Stable rank, falling CTR: the SERP feature shift

Find queries in `search_analytics` where position is flat but CTR declines, then pull the SERP features for those keywords to see what now sits above you - an AI Overview, a featured snippet, a shopping pack. `ranked_keywords` (scoped to the page with `scope:url`) carries the SERP features per keyword; `serp_features` gives the volume-weighted picture across your whole keyword universe. `ctr-below-expected` is the deterministic starting list.

> Which of my queries have stable rankings but falling CTR, and what SERP features appeared above me?

### 6. Schema versus rich-result reality

The crawl knows what schema you declare (`pages.json_ld`); URL Inspection knows what Google detected and what issues it found. The `rich-result-issues` check does the per-URL diff; the composition question is per **template** (`list_templates`): which template's schema never earns its rich result?

> By template, where does my declared schema not produce rich results according to Google?

### 7. Migration signal transfer

The crawl records every redirecting URL with every hop in `redirect_sources`; URL Inspection records whether Google's canonical follows the move; GSC records clicks by page before and after the migration date. Equity that didn't transfer shows up as a redirect target with no canonical adoption and no click recovery.

> We migrated /old-section/ to /new-section/ in March. Did the equity follow? Show me redirects where Google's canonical hasn't moved and clicks haven't recovered.

### 8. 404s with backlinks

`pages.status_code = 404` joined to `page_backlinks` (run `pull_backlinks` first). The audit surfaces it as `backlinks-to-404`, and `triage_404s` writes the redirect map: it weighs each dead URL's backlinks and referring domains alongside its search traffic, suggests the closest live page, checks live that it isn't already redirected, and returns paste-ready 301s.

> Pull my backlinks, then triage the 404s on mysite.com and give me the redirects for the ones with external links

### 9. Competitor topic gap

`topic_gaps` does the whole chain in one bounded, cached call: competitor keyword footprints, minus your GSC queries and page titles/H1s, clustered and ranked. Or do it manually with `ranked_keywords` per competitor when you want the raw rows. Full workflow: [competitive.md](competitive.md).

> What topics should mysite.com cover? Compare against rival.com and bigrival.com

### 10. Crawl budget versus equity

`url_inspection.last_crawl_time` × the crawl's internal PageRank. Your highest-equity pages should be recrawled often, so a high-iPR page Google hasn't visited for months has a freshness or priority problem. In the other direction, junk with a recent crawl date is wasted budget. Each inspected page has its last crawl only, not a count.

> Compare how recently Google crawled my pages against their internal PageRank - where's the mismatch?

### 11. AI Overview sources versus your content

`recon_targets` with `scrapeCompetitors:true` fetches the pages the AI Overview cites as text, after the organic results above you (raise `competitorLimit` if the cited pages land in the skipped list); compare them against your page's body sections: is the answer Google lifts from them on your page at all, and is it in one clear passage? (Recon reads the Overview's citations, not its wording, so the comparison is against the sources it quotes.)

> Run content recon on my "best standing desk" page with the competitors fetched, and tell me whether my page holds the answer the AI Overview's sources give, in one passage

### 12. Crawl-to-first-impression latency

`url_inspection.last_crawl_time` versus the first date a page appears in `search_analytics` - how fast Google turns a crawl into impressions, per template. The date is the last crawl, so this works for pages inspected soon after they were published. A slow template points to an indexing problem.

> How long does it take Google to start showing my new pages, broken down by template?

### 13. Crawled-as versus response times

`url_inspection.crawled_as` (which agent Google uses on you, mobile or desktop) × the crawl's response times - slow responses specifically on the agent Google measures you with.

> Is my site slower for the crawler agent Google uses on me?

### 14. Link prospects that match the pages you're trying to move

`link_intersect` returns (and stores in `link_prospects`) the domains linking to your rivals and not to you; with `MAJESTIC_API_KEY` set, the enriched ones carry **Trust Flow** and a ranked **Topical Trust Flow**, shown as the Top topic column. Match each prospect's leading topic to the pages you need links into, such as your striking-distance pages from the audit. A Trust Flow 45 domain in your topic is worth more to you than a Trust Flow 60 domain in someone else's. Check the set's age with `data_storage` first: after three months, run it again.

> Run link intersect for mysite.com vs rival1.com and rival2.com, then show the prospects whose top topic matches the topics of my striking-distance pages, sorted by Trust Flow

## Site architecture and content strategy

The cookbook also gives Claude ten methods for planning a site: topic maps, missing attributes, one page or several, merging and splitting pages, reader journeys, internal links by meaning, which filters deserve a page, a seasonal calendar, entity checks and recovering lost pages. On the dashboard, open Research and use the reports in the Site plan group for a list to work through. In chat, ask for one method at a time.

> Two of my pages cover standing desk height. Use the cookbook's method to decide whether they should be one page or two.

## Planning your own

State the question, name the join key (`url_key`, `query` or `domain`), state the grain of each side so the totals are right, then run the fewest paid calls that answer it. Everything free (GSC, crawl, inspection) is already in the database; only the DataForSEO side costs money, which DataForSEO charges to your account, and answers are kept for 20 days. If you're unsure whether a question is answerable, ask - Claude reads the same cookbook and will tell you which side of the join is missing.
