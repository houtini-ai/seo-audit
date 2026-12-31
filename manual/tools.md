# Tool reference

Every tool the server exposes, grouped by job. Each entry says what the tool does, the inputs you can set, what one row of its data means and what it joins to, and gives a prompt you can copy. You don't need the names: ask *"audit my site, mysite.com"* and Claude picks the tool.

Most DataForSEO tools also take `location` (a market name or code; US unless the tool or the property says otherwise), `languageCode` and a `limit`. The entries below leave these out unless they change the answer. A property's saved market, set by `track_ranks` or `portfolio`, is used by `track_ranks`, `refresh_property`, `topic_gaps`, `serp_features`, `market_sizing` and `link_intersect`.

Tools marked **[paid]** buy data from DataForSEO, which charges your account there. Asking for one runs it, and the reply says what it cost, or for a longer job, about what it will. Ask what it would cost (`confirm:false`) and you get the price only. Most calls cost from under a cent to a few cents, and the dearer ones give their price below. An answer is kept for 20 days, so asking again in that time is free. An input a paid tool doesn't have, or a blank keyword or site, is refused by name and buys nothing. Setup and costs: [dataforseo.md](dataforseo.md) and [competitive.md](competitive.md). `link_intersect` and `pull_backlinks` can also use **Majestic**, a second paid service with its own units, when `MAJESTIC_API_KEY` is set.

## The data pipeline

These fill the local database. Long work runs as a background job: the tool returns a job id at once, and Claude checks on it with `check_sync_status`.

### `list_properties`
Lists the Search Console properties the service account can see. Your connectivity check. An empty list means the key works but the service account isn't a user on any property yet; the reply names its email to add.
> List my Search Console properties

### `refresh_property`
"Audit my site" in one job: Search Console sync, crawl, URL inspection, rank history, CrUX field data (when `CRUX_API_KEY` is set), then the audit and the dashboard. A plain domain is enough: it finds the matching Search Console property. In a chat that draws apps, a card follows each step and then shows site health, Google clicks, serious findings and the first three things to fix. Claude then gets the facts, writes an SEO audit and a content audit from them, and asks if you want the PDF.

This is free. `ranks:true` adds your rank history from DataForSEO, the one paid part: about $0.21, asked for first, and kept for 20 days. Turn off any other step with `false` (`gsc`, `crawl`, `inspect`, `crux`). The audit runs whenever the sync or the crawl did. A step that fails or has no key is named in the result, and the others still run.

The Search Console sync is **incremental**: the first run pulls the last 90 days (`startDate` goes deeper, `endDate` stops early), and later runs fetch only the new days. `segments:true` also pulls device and country breakdowns, which is much heavier on a large site, and `full:true` pulls the whole window again. `maxPages` caps the crawl, `inspectLimit` the URLs inspected, and `location` sets the market for rank history. Dates are written YYYY-MM-DD.

`cancel:true` starts nothing and stops the jobs running for that site. A job started by another program, such as the dashboard, is stopped there. Portfolio jobs are not tied to one site, so this doesn't stop them.
> Audit my site, mysite.com
> Refresh sc-domain:mysite.com and add the paid rank history
> Refresh mysite.com but skip the crawl

### `sync_gsc`
Just the Search Console history. Grain: date × query × page (plus device and country with `segments:true`). It joins to everything else on `page_key` (the normalised URL) and `query`. It is incremental, as above: `startDate` and `endDate` set the window, and `full:true` pulls all of it again. Once a property has device and country rows, later syncs keep them current. `dimensions` names the dimensions outright and overrides `segments`; a sync without `date`, `query` and `page` is refused. Async job - poll `check_sync_status`.

Every sync also fetches clicks by date and page (`gsc_page_totals`), because Search Console leaves rare searches out of the query rows and a page total made from those comes out short. It fetches Google's totals for each search too (`gsc_query_totals`): a search that shows three of your pages counts once, at the best position, as it does in Search Console. A web sync then adds clicks from Google's AI features, Lens, Discover, Google News and the Images, Videos and News tabs (`gsc_surface_totals`).

`searchType` is `web` (default), `image` or `video`. A property holds one of these at a time. Syncing another type would delete the stored history, so it is refused unless you agree and `replaceHistory:true` is passed. Google keeps only 16 months, so anything older can't be fetched again.

A sync stores all or nothing: if it fails or you cancel it, the stored history stays as it was.

**Where the rows go.** All-country totals are in `search_analytics`, and device and country rows in `search_analytics_segments`, so a total is never counted twice. A database made with 0.15 or earlier that holds both in one table is moved over by its first sync, after a backup: see [Upgrading to 0.16.0](../README.md#upgrading-to-0160).
> Sync Search Console data for mysite.com back to 2025-10-01

### `start_crawl`
Just the crawl. Fetches the site into the local database: status, titles, H1s, metas, canonicals, robots, structured data, hreflang, redirect chains, body text by section, then computes internal PageRank, click depth and in-degree. Discovery is links + sitemaps + every URL Google already knows about from GSC. Respects robots.txt per RFC 9309: the group that names the crawler replaces `*`, rules match the path and query with `*` and `$` wildcards, and the longest rule wins. A robots.txt that answers 404 means no rules; one that answers 5xx or 429 or doesn't answer stops the crawl before anything is written (that's what Google does too), and the job says why. A redirect is checked before it's followed: one to another host, or into a path robots.txt disallows, is recorded and never requested. Pages are read up to 5 MB each (a bigger page is recorded as truncated), and a sitemap over the 50 MB limit is reported rather than read. Assets are checked without downloading their bytes; search/cart/login junk is skipped. `excludePatterns` adds your own skip regexes, `maxPages` caps it, and `maxDepth` (default 10, up to 20), `maxConcurrency` (default 8, up to 16) and `delayMs` (default 250) tune how deep and how hard it goes. Async job - poll `check_crawl_status`.

Each page's subresources (stylesheets, scripts, fonts, images: first or third party, head or body, async/defer/preload) are recorded without being downloaded; `headResources:true` adds a header-only size-and-caching pass over the CSS, JS and fonts. After the crawl every distinct outbound link is checked - politely, one request at a time per host, cached for a week - so the audit can report broken and permanently redirected external links; bot walls and links that point at a private or local network address count as unverifiable, never broken. `checkExternal:false` skips that, and `externalCacheDays` (default 7, `0` re-checks everything) sets how long a result is reused.

**Site probes.** Every crawl ends with at most twelve requests it would never make on its own, one at a time with the crawl's user agent and delay: two random URLs that can't exist (one at the root, one under the busiest section); the http/https and www/apex twins of the homepage and of the most-linked deep page; that deep page with its trailing slash added or removed, and in upper case; and up to five addresses in the other slash form that Google showed in the last 90 days or your own links use. They're stored in `probes` with `source = 'site-probe'` and feed `soft-404-handling`, `host-variant-split` and `url-form-not-redirected`. A probe that was rate limited, timed out or didn't resolve is recorded as unknown, with the reason. `siteProbes:false` skips them.

**Bot protection.** The crawler gives its own name (`seo-audit-console/0.1`). When a site answers that with a bot block - a 403, LinkedIn's 999, or a Cloudflare / Akamai / DataDome challenge - the request is retried once as desktop Chrome; once at least three pages have only got through as Chrome, and they're at least half the pages tried under the crawler's own user agent, the rest of the crawl runs as Chrome. Each page records which one fetched it (`pages.fetched_as`), and the finished crawl reports how much blocking it met. Protection that stops this crawler may also stop AI crawlers or tools you rely on. The outbound-link checker and `probe_urls` retry the same way. Setting your own `userAgent` turns the fallback off, as does `chromeFallback:false`. Robots.txt is respected either way. Grain: one row per `url_key`, latest crawl only (history lives in snapshots, see `detect_changes`).
> Crawl mysite.com, 500 pages max
> Crawl mysite.com but exclude /author/ and /tag/

**Large crawls (10,000 pages).** `maxPages` goes up to 50,000 (default 4,000). The cost is in the links: at 150-300 a page, 10,000 pages make 1.5-3 million link rows, and the stages after the crawl have to read them all. Set `maxPages: 10000`, keep the default `maxConcurrency` (8) and `delayMs` (250) unless the server is yours and idle, use `excludePatterns` for filter and pagination URLs you don't need, and check progress every minute or two. Expect 20-40 minutes for the fetch stage at a few pages per second; the status line gives the live rate and ETA. A crawl that stops short of the cap ran out of URLs it could reach.

**Rate limits (429s).** `maxConcurrency` is a ceiling, not a fixed rate. When the host answers 429 (or 503 with `Retry-After`), the crawl halves its concurrency, pauses the pool for the `Retry-After` it was given (capped at 30 s) and puts the URL at the back of the queue for up to two more tries; every 20 clean responses add one worker back, up to `maxConcurrency`. A URL that is still rate limited after that is stored with `fetch_state = 'rate_limited'` and no status code: the audit treats it as unknown, never as a broken page, and `check_crawl_status` says so ("rate limited by the host: concurrency reduced to 2; 37 URLs retried, 3 not fetched"). Shopify stores are recognised from their response headers and start at concurrency 3 unless you set `maxConcurrency` yourself. If a crawl reports URLs not fetched, re-crawl with `maxConcurrency: 2` to fill them in.
> Crawl mysite.com with maxPages 10000, excluding /collections/ filter URLs, and check progress every two minutes

### `inspect_urls`
Just the GSC URL Inspection data: Google's own view of coverage, indexing, its chosen canonical versus yours, and the last crawl time. Quota-limited, so it samples your top pages by clicks (`limit`, default 50, max 500). Async job. Grain: one row per inspected URL.
> Inspect the top 100 URLs on mysite.com

### `track_ranks` [paid]
Stores DataForSEO's monthly count of your rankings by position, with estimated traffic, in `rank_history`. The dashboard's search visibility chart reads it. One call pulls the full history back to October 2020 for about $0.21, kept for 20 days. It runs as a background job. Pass `location` once ("United Kingdom", "Australia", or a code) - it's saved per property.
> Track ranks for mysite.com in the UK

### `sync_crux`
Real-user Core Web Vitals from the Chrome UX Report API: p75 and the good / needs-improvement / poor shares for **LCP, INP and CLS**, plus FCP, TTFB, round-trip time, the four LCP sub-parts (TTFB, resource load delay, load duration, render delay), the LCP resource type and the navigation-type mix (back/forward-cache share). It collects the origin and your top 50 URLs by GSC clicks over the last 28 days (`limit`, 0-500, changes that, and `0` means the origin only; `urls`, up to 500, replaces the list), each on phone and desktop. A target's first pull backfills about 25 weekly 28-day windows of history; after that each run adds the newest window, at most once a week per target (`force:true` overrides). A URL without enough Chrome traffic answers "not found"; that's recorded as `insufficient_data`, not an error, and re-asked after 28 days. Free, but needs `CRUX_API_KEY` (see [getting-started.md](getting-started.md#crux-key-optional)); calls are throttled under the API's 150 a minute, so a first full pull takes a minute or two. `refresh_property` runs it too once the key is set. Feeds the checks `crux-field-lcp` / `-inp` / `-cls` and `crux-regression`, and the Core Web Vitals section of the Crawl tab. Grain: target × form factor × metric × 28-day window in `crux_metrics` (plus `crux_fractions`, and `crux_targets` for which targets have data). The windows overlap, a week apart, so read them as a trend and never add them up. Joins: `target` is the `url_key` for URL rows.
> Pull CrUX field data for mysite.com
> Get Core Web Vitals field data for these three URLs

### `check_sync_status` / `check_crawl_status`
Poll any job by id, or list recent jobs - the two names are the same tool. A job is `queued`, `running`, `completed`, `failed`, `cancelled` or `interrupted`. A failed job's reason is in the reply text, with a repair pointer when it's database corruption. Every job-starting tool also returns its `jobId` as JSON in the text, so clients that only read text can poll it. A running crawl reports its **stage** (`fetching`, then `writing-links`, `image-weights`, `resource-headers`, `link-graph`, `revalidation-probe`, `snapshot`, `site-probes`, `external-links`), pages crawled against `maxPages`, the queue, pages/sec and an ETA for the fetch stage, so you can see that a long crawl is still moving. The ETA covers fetching only; the later stages are named, not timed. When the host rate limits the crawl, or it is a Shopify store, the line says so and gives the current concurrency, the URLs retried and any not fetched. Poll every 60-120 s. A finished `refresh_property` adds the figures Claude writes the audit from.

Every answer about one job has a `next` field that tells Claude what to do: keep checking (with a wait of 1 to 10 minutes, from the time left), or report the result. `notes` holds what a finished job could not do, such as pages the site refused. The server can't wake Claude after its reply has ended. In an app where Claude can't set a timer, ask "has the crawl finished?"

Jobs are also recorded in `_jobs.db` in the data directory, so a finished job's result can still be read after the server restarts. A job whose server process exited before it finished reads as `interrupted` rather than vanishing; under the Docker MCP gateway that usually means the container was removed between calls (see [Docker and the Docker MCP gateway](../README.md#docker-and-the-docker-mcp-gateway)). A completed sync, crawl, inspection, CrUX pull or refresh starts the local dashboard server and gives you the link to the updated dashboard (when the job ran in the server's own process; see the next paragraph).

**With the external job runner** (`SAC_JOB_RUNNER=external`, for the Docker MCP gateway) the server doesn't run the job. It writes it to `_jobs.db` as `queued` (its kind and arguments), and the separate `seo-audit-runner` process claims it, runs it and writes the result, so a gateway worker can be replaced mid-crawl without losing the crawl. Until a runner claims it, the status reads `queued: waiting for the job runner`; if it has waited over a minute with no runner checking in, the status says no runner seems to be running, when the last one stopped (or last checked in, if it died), and gives the `docker run` line to start one. The runner does one job at a time (`SAC_RUNNER_CONCURRENCY` on the runner raises that) and never two for the same property. A runner that's stopped marks its running jobs `interrupted` with the reason; start them again. The async tools that run as runner jobs: `sync_gsc`, `start_crawl`, `inspect_urls`, `refresh_property`, `track_ranks`, `pull_backlinks`, `resolve_entities`, `render_pages`, `find_duplicates`, `score_passages`, `sync_crux`, `recon_targets`, the paid runs of `refresh_portfolio`, `track_keywords` and `ai_prompt_panel`, `data_storage` integrity checks and repairs, and the full-text index build behind `query_data` `match`. `run_audit` and the `research` reports always run in the server. A runner job doesn't start the dashboard: use `open_dashboard`. Setup: [Running under the Docker MCP gateway](getting-started.md#running-under-the-docker-mcp-gateway).
> Check the crawl status

### `probe_urls`
Fetch any URLs on your own host, including ones you make up to test a hypothesis, and see the status, the full redirect chain, canonical, robots directives, title, a content fingerprint (same hash, same page) and cache headers. `variantsOf` (up to 6 URLs) generates upper-case, title-case, slash, `index.php`, tracking-parameter, `http` and www/apex variants of each URL and says for each whether the site normalises it with one redirect, contains it with a canonical (safe for indexing, but every variant is crawled and usually skips the page cache), or serves a duplicate. Up to 50 URLs a call, 4 at a time, inside a 45-second budget (anything unfinished is marked, not dropped). `siteUrl` must be one of your properties with local data (sync or crawl it first). Every URL must be on its host (apex or www): an off-host URL is refused, and a redirect that leaves the host is recorded (target and status, `redirectsOffProperty`) but not followed; `followRedirects:false` reports only the first response; `persist:true` keeps the results in a `probes` table for `query_data`. A bot-blocked URL is retried once as desktop Chrome, as in the crawl (`chromeFallback:false` turns that off). Free - it only calls your own server.
> Does mysite.com serve the same page at different capitalisations?
> Probe these five old URLs and show me where they redirect

### `triage_404s`
Turns the crawl's 404 and 410 list into a short redirect map. Each dead URL gets where it was found (internal link, sitemap, GSC, backlink), its clicks, impressions and last-seen date, its backlinks, and the closest live URL by slug similarity. Then it's bucketed: **redirect** (real value and a confident match), **ignore** (mangled or stray URLs with no value) or **review** (everything else, such as 404s you still link to internally). Before bucketing, the redirect and review candidates are checked live: a URL that already redirects to a live page is listed as **already redirected** with its real destination, and one that answers 200 today as **live now**, so a stale crawl never produces a wrong 301. Slug matching weights rare tokens (a brand, a model) over ones the whole site shares (buyers-guide, review), and archive targets like `/tag/` are discounted and flagged. The reply says whether that live check ran and how many URLs it covered (up to 50, inside 30 seconds), and warns plainly when it couldn't, because the buckets are then unverified; `verify:false` skips it. It ends with a paste-ready from/to 301 map. Tuning: `minImpressions` (what counts as real value, default 50), `minScore` (slug similarity needed for a confident target, default 0.6), `limit` (404s triaged, default 500). Check a target with `probe_urls` before shipping it.
> Triage the 404s on mysite.com

## The audit

### `run_audit`
Runs the full check registry over the joined data and returns scored findings ranked by expected clicks per developer-hour: priority = (traffic at stake × yield × certainty) / effort. Clicks a page could gain are worked out from your own site's click rates over the last 90 days, or from a published curve when the site has too little data. `refresh_property` runs the audit for you; use this tool to run it again on stored data. `categories` filters (crawlability, indexation, onpage, content, schema, security, performance, accessibility, merged); `includeJudgement:true` adds the heuristic (N) checks, which are off by default. Checks written for one type of site, such as a shop or a publisher, are left out only when Settings says yours is another type. The site health score counts every page a critical or high check found, including those past the 500 findings a check stores. A check whose source data was never collected (the asset checks before a `headResources:true` crawl, say) is listed under *Not collected* with how to collect it, rather than reading as passed. It refuses to run while a crawl or refresh of that property is still writing.

The reply is a short summary: the counts (`byCheck`, `bySeverity`, `byCategory`, `notCollected`), and the `top` findings by priority as plain objects - 10 by default, `topLimit` up to 50. Each has its finding `id` (for `fix_finding`), check, URL, priority, traffic, effort and a trimmed copy of its evidence (lists cut to 3 items, long text at 200 characters). Each check's title and fix appear once, in `checks`, rather than on every finding. For every finding of one check with its full evidence, use `query_audit`.
> Run an SEO audit on mysite.com
> Run an SEO audit on mysite.com, indexation and schema only, with judgement findings

### `query_audit`
One named check, with every affected URL and its full evidence. `limit` defaults to 100 (max 1,000). For big result sets: `columns` narrows the evidence to just the keys you name, long values are truncated at 120 characters (ending in an ellipsis), and `offset` + `limit` page through the rest. The reply always states *showing X-Y of TOTAL*. A page too large for the chat is cut to fit and says so.
> Show me striking-distance for mysite.com
> Run the keyword-cannibalisation check on mysite.com with evidence

### `list_checks`
The whole check catalogue - all 196, with categories and labels; `category` narrows it to one. The same list, annotated, is [checks.md](checks.md).
> What does the audit check for?

### `list_templates`
Clusters crawled pages into templates by URL shape and schema type, each with a page count and a representative example. Most technical issues live at the template level - one fix corrects every page in the cluster - so this is the map for working on anything bigger than a few hundred URLs. `minMembers` (default 4) hides smaller clusters.
> List the page templates on mysite.com

## Raw data

### `query_data`
Direct, read-only access to the property database. It **counts and adds up in the database and returns the answer, not the rows**. The default mode groups by the columns you name and returns counts, percentages and sum/avg/min/max metrics - "status codes by folder", "clicks by page", "coverage states by verdict" - each as one small table with a line giving the total. Tables: `pages`, `links`, `search_analytics`, `gsc_page_totals` (use it for page and site totals), `gsc_query_totals` (use it for a search's own impressions and position), `gsc_surface_totals`, `url_inspection`, `sitemap_urls`, `findings`, `image_assets`, `page_images`, `page_backlinks`, `referring_domains`, `backlink_anchors`, `backlink_history`, `redirect_sources`, `probes`, `page_resources`, `resource_assets`, `external_link_status`. The arguments: `table`, `groupBy` (up to 4 columns), `metrics` (up to 6, each `sum`/`avg`/`min`/`max` of a column), `filters` (up to 8: `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `like`, `in`, `match`), `orderBy` / `orderDir`, `limit` (default 25 groups or 50 rows, max 500), `offset`, and `columns` for row mode. Filters (equals, ranges, like, in, match) are always parameterised; `match` is full-text search (words, "phrases", prefix\*, AND/OR/NOT, NEAR) over GSC queries, page titles/H1s/body text and anchor text, and is far faster than `like` on big tables. The first `match` on a large property builds its text index in a background job, so run the query again when that is done. Column names are checked against the database, and SQL can't be passed in. `mode:rows` returns raw rows, with a curated default column set, 120-character cells and a *showing X-Y of TOTAL; next offset N* footer.
> How do status codes break down on mysite.com?
> Top 10 pages by total clicks from the raw GSC data
> Show me the 404 rows with their inlink counts
> Total clicks for every query that mentions "running" near "shoes"
> Which third-party scripts load on the most pages?

## Fixes

### `fix_finding`
Give it a finding id from `run_audit` (`findingId`, or `check` + `url`) and it returns a fix to paste, built from your own data. It is one of these:

- **A JSON-LD block** for a page with no structured data, with the values it can't know marked TODO. When the page has markup with something missing or wrong, it names the fields to add and writes no second block.
- **The links to edit**, for internal links that go through a redirect: each page and the address to use. The redirect already works, so there is no rule to add.
- **An exact-match 301 rule** (`redirectFormat`: `htaccess`, the default, `nginx` or `nextjs`). A redirect chain goes straight to the destination the crawler recorded. For a page that has gone (404 or 410) the destination is a guess, the live page with the most similar address, so that rule comes commented out: check it, then remove the comment mark. There is no rule for an address with a query, for the home page, for a rule that would loop, or for a page that errors or asks for a sign-in. The reply says why.
- **Internal-link suggestions**: from the 80 indexable pages with the most internal PageRank, the five closest to the receiver by URL tokens, PageRank breaking ties.

It only returns text: it never writes to your site.
> Generate the fix for finding 12
> Write the redirect rule for /old-page in nginx format

Checks without a generator return their deterministic fix guidance instead, so the tool always answers. The same guidance comes back with a `handOff` reason when the data is there but no safe fix exists (a redirect that ends on a 404 or a noindex page: you choose the replacement), and with a `stale` reason when the finding's data has gone from the latest crawl (re-crawl and re-audit). `ipr-bleed-by-status` findings get the same reply as a broken internal link, and a `redirect-to-non-indexable` finding gets a direct 301 only when the final page is canonicalised to a live, indexable page.

## Growth and content

### `suggest_pages`
Proposes new pages from demand Google has already shown you: queries where you get impressions at rank 11+ with no winning page, after subtracting everything you already cover. Survivors are clustered into one proposed page per intent, scored by impressions × intent, each with the nearest existing page to link the new one from so none starts out as an orphan. `minImpressions` (default 50) sets how much demand counts and `maxProposals` (default 50, max 200) how many come back. It uses your synced data only, with no paid calls. (Run `search_intent` with your `siteUrl` first if you want the intent weighting.) While a crawl is running it proposes nothing and says so: the page list is being refilled, so it can't yet tell which pages already exist.
> Suggest new pages for mysite.com

### `resolve_entities`
Maps each top page's primary topic (from its H1, falling back to the title) to a Wikidata entity, and stores the relationships between them. The next audit can then report entity-internal-link-gap: pages whose topics are related but which never link to each other. Free (public Wikidata API), cached about 45 days, and run as a background job (poll `check_sync_status`). `limit` sets how many pages (default 100, max 500) and `language` the Wikidata language. Matching a heading to an entity is a best guess, so its findings are labelled as judgement and appear only with `includeJudgement`.
> Resolve entities for mysite.com

## AI-search readiness

### `score_passages`
Does any one passage on a ranking page answer the search it ranks for? A small model on your computer (about 90 MB, downloaded once, no Python) reads each page's sections against its top query and scores the best one. It only scores; it writes nothing. Pages with no clear answer become `weak-passage-answer` findings in the next audit, when you ask for judgement findings. It takes about 0.6 seconds a page, so it runs as a background job (poll `check_sync_status`), and the finished job lists the scores. `limit` (default 500, max 2,000) caps the pages, `minImpressions` (default 50) sets the floor, and `urls` narrows the list that comes back. Re-run after a re-crawl. It needs the [add-on that runs small text models on your computer](getting-started.md#the-text-model-add-on).
> Score the passages on mysite.com

### `draft_content`
Builds a writing brief for a weak page: what the search asks and the page doesn't answer, the page's own paragraphs as examples of its voice, and its most relevant passages as the only facts allowed. Claude then drafts the missing answer in *your site's* voice, told to invent nothing. Pass the page as `urlKey` (any URL form); omit it and it targets the weakest-scoring page. It needs the [add-on that runs small text models on your computer](getting-started.md#the-text-model-add-on).
> Draft the missing content for /best-running-shoes

### `find_duplicates`
Finds pages that say the same thing in different words. A small model on your computer (all-MiniLM-L6-v2, ~90 MB one-time download, no Python, no API cost) maps each indexable page's title+body to a vector, and cosine similarity flags pairs that say the same thing above a threshold (default 0.9). `limit` caps the pages compared (default 500, max 2,000, highest word count first) and `threshold` (0.5 to 1) sets the bar. Pairs persist to `near_duplicates`; the next audit reports `near-duplicate-content` (judgement - ask for the judgement findings). Async job - poll `check_crawl_status`. The model reads ~the first 200 words, so verify a pair before consolidating. Re-run after a re-crawl. It needs the [add-on that runs small text models on your computer](getting-started.md#the-text-model-add-on).
> Find near-duplicate pages on mysite.com

### `render_pages`
The *Response vs Render* check: render a bounded, sampled set of pages in headless Chromium and diff the rendered DOM against the raw HTML the crawler fetched, surfacing content and internal links that exist **only** after JavaScript (what a first-pass crawl, and Google before it renders, can miss) as `content-only-in-rendered-dom`, and what JavaScript changes: the canonical (`canonical-changed-by-js`), the title (`title-changed-by-js`), noindex in either direction (`noindex-changed-by-js`), and main content it removes (`hydration-content-loss` and `schema-only-rendered`). Each row records both canonicals, both robots meta values, the X-Robots-Tag header, main-content words on both sides and the raw status. Opt-in: it needs the optional browser (`npm i playwright && npx playwright install chromium`), and runs as its own job, never as part of the crawl (poll `check_crawl_status`). Without the browser, the job says how to install it. `limit` caps pages (default 10, up to 200, likeliest JS-dependent first) and `urls` names them instead (up to 200; only URLs on the property's own host; any other is listed as skipped, never fetched).
> Render the top pages on mysite.com and show what only appears after JavaScript

### `check_agent_readiness`
Is your site ready for AI agents? Live HTTP probes of your origin scoring four categories - discoverability (robots rules, sitemap, Link headers), content (`llms.txt`, `agents.md`, Markdown negotiation), bot access control (AI-bot rules, Content Signals, Web Bot Auth) and capabilities (MCP server card, Agent Skills, API catalogue, OAuth discovery). Returns 0-100, a level, and copy-paste fixes for everything missing. It needs no crawl or GSC data, and a site that answers 200 to every address doesn't score for files it hasn't got.
> Check agent readiness for mysite.com

## The portfolio

Every domain you look after on one page: owned properties automatically, plus watched domains. The full picture is in [portfolio.md](portfolio.md).

### `portfolio`
List and edit the portfolio. Free, except `action: "suggest"`.
- The list shows Search Console clicks (measured) beside DataForSEO estimates: organic keywords and traffic, referring domains, Domain Rank (DataForSEO's own score), AI mentions (AI Overviews + ChatGPT) and audit health.
- Each row carries its "needs attention" reasons. Changes compare the last complete month.
- `action`: `list` (the default), `add` (with `location`, United States by default, and `group`; `domains: [...]` adds up to 50 at once, in the group "competitors" unless you name one), `remove` (watched domains only), `group`, `location` or `suggest`.
- **`suggest` [paid, about $0.015]:** competitors for an owned property, from one DataForSEO Labs `competitors_domain` call in its saved location (cached 20 days). Ranked by shared keywords, with the evidence: shared keywords, their average position on them, their estimated traffic from those keywords, and their whole-domain size against yours. The property itself, its www twin and its subdomains are excluded; domains already in the portfolio are listed as already watched. `limit` (default 20, max 50); the reply says how many DataForSEO holds beyond that. `overBudget: true` allows it past the monthly budget. Nothing is added: you pick, then `add` with `domains`.
> Add rival.com to my portfolio as a competitor in the UK

> Suggest competitors for mysite.com, then add the three closest

### `refresh_portfolio` [paid]
Fetch the portfolio data.
- **Runs as a job** and records actual spend. `confirm: false` gives the price only: calls and cost per endpoint family, nothing spent.
- **`tier`:** `weekly` (bulk: estimates, Domain Rank, links, search-results mix; cents for the portfolio), `monthly` (per domain: history, countries, top pages, AI mentions and citations; about $0.68 each) or `all` (the default). `domains` limits it to the ones you name.
- **Budget:** a manual run counts toward the monthly budget, if you set one, and is refused over the cap unless `overBudget: true`.
> Refresh my SEO Console portfolio

### `schedule_portfolio_refresh` [paid]
Weekly and monthly refreshes under a monthly budget cap, set up in two steps: a preview, then `confirm: true`.
- `budgetUsd` is required. `weeklyDow` picks the weekday (0 is Sunday; default 1, Monday) and `monthlyDom` the day of the month (1-28, default 3).
- Runs in the MCP process, or in the job runner under the Docker gateway. Two processes never run it twice.
- A run whose cost grew more than 25% since you agreed is skipped until you re-confirm.
- **The budget covers every paid lookup**, in chat and on the dashboard, not only these refreshes.
- `enabled: false` with `confirm: true` turns scheduling off and keeps the budget. Add `budgetUsd` to set a budget without a schedule, or `removeBudget: true` to have no limit.
> Schedule a weekly portfolio refresh with a $10 a month budget

### `track_keywords` [paid check]
Keyword positions across the portfolio. Keep a list of keywords per country (up to 200 in total); a check reads one live Google results page per keyword and gives the position of every portfolio domain in that country at once.
- **`action`:** `list` (free, default: latest position per keyword and domain, and the change since the previous check), `add` / `remove` (free; `keywords`, `location`, and `language` for the results page's language, that of the country unless given), `check` (paid).
- **`check` is paid:** keywords x about $0.0175, charged by DataForSEO. That buys the top 100 organic results, with a repair for the pages of made-up rankings that Google sometimes serves to machines. It runs as a background job (poll `check_sync_status`), and `confirm: false` gives the price only. A keyword checked in the last 24 hours is read from the cache for free. `depth` (10 to 100) trades cost for how far down it looks.
- **Positions:** a domain not found is "not in top 100", never 0, and nothing is known below that. Results Google showed without a readable address are counted and reported.
- Never scheduled. Spend goes in the portfolio ledger and respects the portfolio budget. Positions show on each domain's overview.
> Track "standing desk" and "office chair" for my portfolio in the US, then run a check

### `ai_prompt_panel` [paid run]
The AI platforms the mentions data doesn't cover. You write the prompts (up to 25, per country, 500 characters each); a run asks each one of ChatGPT, Claude, Gemini and Perplexity (DataForSEO LLM Responses, web search on) and Google AI Mode (DataForSEO SERP API), once, and reads every answer for every portfolio domain.
- **`action`:** `list` (free, default: per domain and engine, prompts that mention / cite it out of the prompts with an answer, and the run month; with `domain`, one row per prompt), `add` / `remove` (free; `prompts`, `location`, and `language`, that of the country unless given), `run` (paid).
- **`run` is paid**, by engine: prompts x engines at the observed prices (ChatGPT about $0.033, Gemini $0.033, Claude $0.013, Perplexity $0.007, AI Mode $0.004; about $0.09 a prompt for all five). The LLM engines bill a small task fee plus the model's own token cost, so a long answer costs more; the run records what it really spent. It runs as a background job (poll `check_sync_status`), and `confirm: false` gives the price only. `engines` and `prompts` narrow it.
- **Monthly:** each run belongs to a calendar month (UTC). A prompt and engine already answered this month is left out of the quote and named; `rerun: true` asks again.
- **Mentioned:** the domain (or a subdomain) appears in the answer text, or its name does: as one word in any case ("OakDesks") or as separate words each capitalised like a name ("Oak Desks"). Citation links are not counted as text. A lower-case spaced spelling ("oak desks") is shown as "name phrase only" and not counted, because it may just be the topic. **Cited:** a source the answer cites is the domain or a subdomain of it (so `desks.example` doesn't match `oakdesks.example`).
- **Limits:** one answer per prompt per engine, from the API model named in the output (ChatGPT `gpt-5.4-mini`, Claude `claude-haiku-5-5`, Gemini `gemini-3.6-flash`, Perplexity `sonar`), so it's a sample, not what every user sees, and not the consumer apps. Gemini takes no location; ChatGPT, Claude and Perplexity take the country for web search; AI Mode uses the full Google location. The answer text is kept, so a domain you add later is matched against past answers.
- An engine that fails (for example not enabled on your account) fails on its own with the reason, and the others carry on. Never scheduled. Spend goes in the portfolio ledger and respects the portfolio budget. Results show in each domain's overview, in the AI search section.
> Set up an AI prompt panel for my portfolio with these 10 prompts, then run it

### `get_portfolio`
The portfolio dashboard in chat. Give it a `domain` to open that domain's overview. Free: stored data only.
> Show me the portfolio overview for example.com.au

## Research reports

### `research` [free or paid]
The dashboard's Research reports, in chat: 52 of them, from keyword ideas to a site plan. [FEATURES.md](../FEATURES.md#research-reports) lists the question each one answers.
- **`action`:** `list` names them all, and with a `report` says what that one needs. `run` answers a free report. `status` with a `runId` follows a long run. `result` with an `id` reads a saved one, and `table`, `offset` and `limit` (15 rows, up to 200) page through it.
- **Inputs:** the report's own fields go in `input`, with `siteUrl` for one of your sites and `country` for a location code (United States by default).
- **Paid reports run when asked for**, and say what they cost, which DataForSEO charges to your account. `confirm:false` gives the price only, with a `quoteId` that runs it within 15 minutes. Spending counts toward the portfolio budget, and `overBudget:true` allows it past that.
- **Results are saved** and appear under Recent research on the dashboard. Asking the same thing again shows the saved answer for free; `fresh:true` asks anew.
- **Dashboard only:** the three reports that read a file from your computer (What crawlers read, Google's list of links, Bing and Copilot), and the buttons that tell Google or Bing something.

## Competitive and keyword data (DataForSEO)

All **[paid]** except `trend_categories` and the free Google News source in `news_discovery`. Asking for one runs it, and the reply gives the cost. Answers are kept for 20 days, and one you already have comes straight back, free. Full workflows in [competitive.md](competitive.md).

### `keyword_volume`
True monthly search volume, CPC and competition for up to 700 keywords.
> What's the search volume for "standing desk" and "sit stand desk"?

### `related_terms`
People Also Ask questions and related searches for a keyword, from a live SERP call.
> Related terms for "ergonomic chair"

### `search_intent`
Classifies keywords as informational / navigational / commercial / transactional, with probabilities, up to 1,000 at a time. Pass your `siteUrl` to save the intents - that's what the intent-vs-pagetype-mismatch check needs (a product page ranking for a how-to query, and the reverse).
> Classify the intent of my top 50 queries and save them for mysite.com

### `youtube_discovery`
The YouTube videos ranking for a keyword, from a live DataForSEO YouTube SERP: title, channel, views, publish date, duration and shorts/live flags, in rank order. `blockDepth` sets how many (default 20, max 200). Watch the top few to see what they cover.
> Which YouTube videos rank for "how to set up a standing desk"?

### `news_discovery`
Recent news articles for a keyword: title, source, publish time and URL. Two sources: Google News (the free, keyless RSS search feed) and the paid DataForSEO Google News SERP. The default, `source:"both"`, merges and de-duplicates them (without DataForSEO credentials it's Google News alone); `source:"google"` is free and needs no key, `source:"dataforseo"` uses the paid SERP only. `depth` sets how many results (default 20, max 200). Use it before updating a page, to see what has been published since.
> What news is there on "standing desks" this month?

### `topic_trend`
Google Trends relative interest (0-100) over time, with a rising / falling / flat read. Give up to five keywords, a `categoryCode` (find it with `trend_categories`), or both: keywords alone search every category; keywords plus a category narrow a term to one industry (for example "jaguar" inside Autos); a category on its own returns interest across the whole market, no keyword needed. Set `related: true` (at most one keyword) to add the top and rising related topics and queries - with a category alone, that shows what is breaking out across a market. Use it to decide whether a page is worth updating now, and when to publish. `timeRange` runs from `past_7_days` to `2004_present` (default `past_12_months`); `type` can be web, news, youtube, images or froogle.
> Is interest in "standing desks" rising or falling over the last 5 years?
> Is the Software category rising in the UK, and what's breaking out in it?

### `trend_categories`
Free (a no-charge DataForSEO endpoint), but it needs DataForSEO credentials. Search the Google Trends category tree (~1,400 categories) by name and get the codes `topic_trend` takes, each with its parent so you can pick the right level. Omit the query to list the top-level categories.
> What's the Google Trends category code for software?

### `page_lighthouse`
A live Lighthouse run for one URL: lab Core Web Vitals, category scores and the top time-saving opportunities. It takes 20-120 seconds and runs as a phone unless you pass `forMobile:false`. Pass `siteUrl` to save the result, which the high-yield-cwv-fail check needs.
> Run Lighthouse on https://mysite.com/slow-page and save it for mysite.com

### `competitors_domain`
Who you measurably compete with - domains ranked by keyword overlap with yours, not by who you assume. The seed list for gap analysis.
> Find competitors for mysite.com in the UK

### `page_intersection`
The page-level content gap: keywords competitor pages rank for that yours doesn't. `competitorUrls` takes up to 20 and allows wildcards (`https://rival.com/blog/*`); `excludePages` takes up to 10 of your own.
> Content gap between rival.com/guide and my /guide page

### `domain_visibility`
Monthly ranking-keyword distribution and estimated traffic volume for **any** domain or subdomain - no Search Console access needed. The organic overview, with a trend verdict. `months` sets the history (default 12, up to 24). DataForSEO charges by the month returned: about $0.13 for the default 12. It takes `languageName` (e.g. "English") rather than `languageCode`. Grain: month × domain.
> Show visibility over time for competitor.com

### `top_pages`
Any domain's top organic pages by estimated traffic, with keyword counts and top-3/top-10 splits. Works on competitors.
> Top pages on competitor.com

### `ranked_keywords`
Every keyword a target ranks for - scoped to a whole domain, a subdomain, one URL (`scope:url`), or a subfolder (`scope:folder`, `folder:"/blog/"`). Rows carry position, volume, ETV, the ranking URL, keyword difficulty, intent and SERP features. `aioOnly:true` narrows it to keywords where the target ranks **and the SERP shows a Google AI Overview** - your AI Overview exposure list. It's exposure, not citation: the Labs data doesn't say whether the target is quoted in the Overview. Checking that is a SERP call per keyword (the SERP recipe in [composition.md](composition.md), or `recon_targets`). `orderBy` is `etv` (the default), `volume` or `position`, and `limit` goes up to 200 (default 50). Joins to your GSC data on the keyword.
> What does competitor.com/blog/ rank for?
> Which of mysite.com's keywords show an AI Overview?

### `topic_gaps`
What should this site cover to be seen as expert in its space? It pulls competitor keyword footprints (at most 4 bounded, cached Labs calls), subtracts every query you already appear for and every topic your pages already cover, clusters what survives, and ranks the topics by volume × competitor coverage - each with the owning competitor, an example of their winning page, and your nearest page to build from. Name competitors yourself (max 3) or let it derive the top two from ranking overlap. Needs synced GSC data.
> What topics should mysite.com cover? Compare against rival.com

### `pull_backlinks`
Your backlink profile - summary metrics plus per-page backlink and referring-domain counts - with a live HTTP status check on each linked page, so backlinks pointing at 404s get caught (`backlinks-to-404` in the next audit). It also fills the dashboard's Links tab: the referring domains (live and lost, with DataForSEO rank, spam score and first-seen date) go to `referring_domains`, every anchor text goes to `backlink_anchors` classified as branded, keyword, URL, generic or empty, and twelve months of monthly new/lost history go to `backlink_history`. Those are three more Backlinks calls, and one that fails is reported without stopping the others. `profile:false` skips them, and `domainLimit` (default 1,000), `anchorLimit` (500) and `historyMonths` (12, up to 36) size them. `limit` sets how many linked pages are stored (default 1,000) and `statusLimit` how many of those the crawl didn't see get a live check (default 150). Each pull is dated, so pulling again builds a trend. Backlinks is a **separate DataForSEO subscription** from SERP, Keywords and Labs; if yours isn't active the tool says so. With `MAJESTIC_API_KEY` set, the most-backlinked URLs (up to 500) also get Majestic Trust Flow, Citation Flow and Topical Trust Flow, which the dashboard's Trapped authority report uses. Runs as a background job (poll `check_sync_status`).
> Pull the backlinks for mysite.com

### `link_intersect`
The links your competitors have that you don't - the classic outreach prospect list. One DataForSEO `domain_intersection` call over the competitor set (excluding your domain) returns every domain linking to your rivals but not to you, aggregated per prospect: how many of them it links to, its domain trust, worst spam score, whether the link is followed, the link types. The list is sorted **followed links first, then domain trust**, with spam filtered out. The call costs up to about $0.035. Pass a single company (`competitors:["companyx.example"]`) to answer "what links does company X have that we don't?". Needs the separate Backlinks subscription. Pass competitors explicitly (max 20) or let it take the top five by ranking overlap, which adds one Labs call. Tuning: `poolLimit` (rows pulled, default 300), `minIntersections`, `maxSpamScore` (default 30), `dofollowOnly`, `topN` (returned and persisted, default 100), `sort:"intersections"` to lead with the broadest overlap instead. Results persist to `link_prospects`; `data_storage` flags when the set is going stale (rivals keep earning links).
> Link intersect for mysite.com vs rival1.com, rival2.com
> What links does rival.com have that we don't?

**With Majestic (optional).** DataForSEO's domain rank measures link *volume*, which puts directories and syndicated press at the top of the list. Set `MAJESTIC_API_KEY` and the prospects also get [Majestic](https://majestic.com) **Trust Flow** (0-100, how trusted the sites linking to it are) and **Topical Trust Flow** (the subjects that trust is in), and the list is **sorted by Trust Flow**. The `Domain trust` column becomes `Trust Flow`, and a `Top topic` column appears. `enrichLimit` (default 100, max 500) caps how many go to Majestic, at roughly one unit each, and the reply says if more qualified. Answers are kept for `MAJESTIC_CACHE_DAYS` (default 30). Full write-up: [competitive.md](competitive.md#the-directory-problem-and-the-majestic-fix). (Trust Flow and Topical Trust Flow are Majestic's trademarked metrics.)
> Link intersect for mysite.com vs rival1.com, rival2.com, enrich the top 300 prospects

### `market_sizing`
Market Sizing and Prioritisation: your domain plus one to four named competitors (`competitors` is required), one cached Labs pull each, unioned into a keyword universe. Returns total monthly demand (deduplicated volume), each domain's share of voice (ETV share) overall and per topic cluster, and the leader per cluster. `limitPerDomain` sets the keywords sampled from each (default 1,000).
> Size the market: mysite.com vs rival1.com and rival2.com

### `serp_features`
The SERP-feature footprint: how much of your keyword universe carries each feature - AI Overviews, featured snippets, People Also Ask, shopping, video - weighted by search volume, and how much of that volume you already rank page 1 for. One Labs pull of your 1,000 biggest keywords (`limit` lowers that).
> What's our AI Overview exposure on mysite.com?

## Content and recon

### `keyword_list`
Groups a keyword list from stored data, with no paid calls. Give it up to 2,000 keywords, or let it use your top 500 GSC queries. It groups them by the page Google already shows for them and gives each group a verdict: **own** (position ≤3), **weak** (lower than 3), **absent** (no ranking page), with the ranking URL and 90-day impressions.
> Cluster these keywords for mysite.com: [ ... ]

### `content_opportunities`
A content report from stored data, with no paid calls. Four sections: **write next** (demand you already earn impressions for with no winning page), **refresh now** (pages that lost 20% or more of their clicks), **rewrite snippets** (page-1 rankings with fewer clicks than your site usually gets there), **strengthen** (clusters at position 4-20). `limit` sets the rows per section (default 10).
> Content opportunities for mysite.com

### `recon_targets` [paid]
Content recon: *why* a page is losing, and what to do. For your striking-distance pages (auto-selected: the top query per page at positions 3-15, highest impressions first, at least `minImpressions` (default 300); or pass up to 50 `urls`, which need Search Console data in the last 28 days), it fetches your live page with the crawler, pulls the live Google SERP (DataForSEO SERP-advanced), and classifies the cause on the **organic-rank × AI-Overview-citation** matrix: *defend-and-deepen* (cited and strong), *accuracy-or-freshness* (you rank but the AI Overview doesn't quote you), *consolidate-weak-page*, *competitive-gap*, or *page-cannot-rank* (the crawl says the URL is noindex or canonicalised away, so the fix is resolving the duplicate, not a content plan). It seeds deterministic to-dos (schema, freshness, cannibalisation, video) and returns the competitor set. Set `scrapeCompetitors:true` to fetch them too - free, no API key: Reddit through its own JSON, other pages through a browser-profile fetch, and the ranking videos listed for you to watch (a video page has no readable text over HTTP). `competitorLimit` (default 5, max 12) caps the fetches per page, and anything over the cap is listed as skipped; `crawlAs:"googlebot"` swaps the fetch's browser profile for Googlebot's. Sites behind a bot challenge can't be fetched and are flagged, so you can paste their copy. Pass `location` to match where your impressions come from - organic rank is location-sensitive. `limit` sets the pages per batch (default 5, max 50). It runs as a background job (poll `check_sync_status`), and each page lands in the to-do ledger as it completes. DataForSEO charges about $0.006 a page, plus up to $0.002 when the AI Overview loads late. Asking for it runs it; a smaller `limit` costs less. The guide is [recon.md](recon.md).
> Run content recon on mysite.com, location United Kingdom

### `save_recon_todo`
Writes the content-gap and originality findings from the research session (the competitor diff) back into the ledger for a page, with a baseline snapshot so the fix's effect on rank and AIO citation is measurable later.
> Save these gaps for /my-page: [ ... ]

### `recon_todos`
The recon to-do board. List (optionally filtered by page or status), grouped by page with each page's verdict. With an `id`: update a to-do's status (`open`, `researching`, `drafted`, `shipped` or `dismissed`) and append a dated annotation. On a shipped to-do, `remeasure:true` reads the live results page again (paid, about $0.006) and records whether the AI Overview now cites you and whether you moved up. It uses the market of the first reading unless you pass `location`.
> Show my recon to-dos for mysite.com

## Monitoring

### `detect_changes`
Diffs your two most recent crawls, per URL, severity-classified: a 200 that became a 404 and a noindex that appeared are critical, a canonical flip is high, a title change is medium. `limit` sets how many changes come back (default 50, max 500). Run it after each refresh, and above all during a migration, to catch a stray noindex before the clicks go. It needs at least two crawls.
> Detect changes on mysite.com

## Dashboard and reporting

### `get_dashboard`
The interactive dashboard, rendered right in the chat: ten tabs - Summary, Issues & fixes, Crawl, Site structure, Search performance, Opportunities, Links, Market, AI visibility and Content research. In chat, a keyword click and the video and trend lookups on Content research are paid DataForSEO calls (cents, kept 20 days). In the browser, only the Research page can spend, and it shows the price first. What each tab shows: [dashboard.md](dashboard.md). Needs synced data.
> Show me the dashboard for mysite.com

### `serve_dashboard`
The same dashboard, served on a localhost-only webserver so you can open it in a real browser tab: live data straight from the local database (always current, unlike an exported snapshot), a domain dropdown (All domains, your properties, watched domains), free actions (crawl, sync, inspect, audit, agent readiness), the Research reports, Settings, and PDF, Excel and CSV downloads. Nothing is exposed to the network. A random free port unless you pass `port` (or set `SAC_DASHBOARD_PORT`); `stop:true` shuts it down.
> Serve the dashboard for mysite.com

### `open_dashboard`
Starts the local dashboard server if it isn't running and returns the property's link. Syncs, crawls, inspections, CrUX pulls and refreshes run in the server's own process do this themselves when they finish (jobs run by the external job runner don't), so the completed job's status says the dashboard is updated and gives the link (`run_audit` appends the link too). If the server can't start, it points you at `get_dashboard`, which renders the dashboard in chat. Behind the Docker MCP gateway a link served from inside the container isn't reachable from your machine. The server detects that (a container, with no published `SAC_DASHBOARD_BIND=0.0.0.0` + `SAC_DASHBOARD_PORT`) and, instead of the link, says it only works inside the container and gives the `docker run` line for the standalone dashboard ([dashboard.md](dashboard.md#in-your-browser)), or `get_dashboard` to see it in chat. `SAC_AUTOSERVE=0` stops the automatic start after jobs, but an explicit `open_dashboard` still starts the server, like `serve_dashboard`.
> Open the dashboard for mysite.com

### `get_dashboard_data`, `list_findings`, `get_portfolio_data`, `get_domain_overview`
Internal. The dashboard and portfolio shown in chat fetch their own data through these, because the full set is too large to pass through the conversation. `list_findings` pages the filters on Issues & fixes. Claude doesn't call them.

### `export_report`
The same dashboard as one self-contained HTML file, written to your reports folder. Open it in any browser or email it to a client. `theme` is `light` (default) or `dark`.
> Export the report for mysite.com

With `format: "a4"` it writes a printable report instead: the verdict and headline numbers, search performance, what to fix first, what slows the pages down, content (pages to refresh, searches worth more clicks, competing pages, subjects with no page) and this domain in its market. No other property or watched domain is named, so you can send it to a client. You get the HTML, and a PDF when the optional Playwright browser is installed (`npm i playwright && npx playwright install chromium`, the same one `render_pages` uses). Without it, open the HTML and use Print > Save as PDF.
> Export an A4 report for mysite.com

With `commentary` (up to 12 parts, each with a heading and text) the PDF opens with a written SEO and content audit, marked as Claude's. You don't fill this in yourself: after "Audit my site", Claude writes the audit from the figures and asks if you want the PDF. It is kept with that audit, so the dashboard's own Download PDF has it too. A later audit starts without one.
> Yes, make the PDF

## Utilities

### `seo_audit_help`
Opens with the running version, when it was built and when this process started; if a newer build or version is on disk, it says to restart so the new code loads. Then **Setup on this machine** - whether the Search Console key file is set, exists and is a service-account key (with its email), which optional keys (DataForSEO, Majestic, CrUX) are on, the local properties and the job mode, and how to fix each gap - then the full feature menu with an example prompt for each. Free and local. Ask for it on first use, after any credentials error, or when you've forgotten what's possible.
> run seo_audit_help

### `composition_cookbook`
The data-surface map - every source with its grain, dimensions, join keys, freshness and cost - plus worked recipes and ten methods for site architecture and content. Free, no API calls. Claude reads this before planning any bespoke cross-source question; you can read the expanded version at [composition.md](composition.md).
> Show me the composition cookbook

### `normalize_url`
Returns the `url_key` for any URL - the normalised join key everything matches on. Use it to see why two URLs did or didn't join. Pass `siteUrl` too, so www and the bare domain are treated as they are for that property.
> What's the url_key for https://www.mysite.com/page?utm_source=x

### `data_location`
Reports where the per-property databases live, or sets a new one. Ask for a folder and Claude sets it; if you did not ask, you are asked first, and always for a folder on another computer. It applies after a restart, and your files stay where they are until you move them: quit Claude first, then move everything in the folder. If `SAC_DATA_DIR` is set, that decides, and Claude tells you where to change it.
> Where is my audit data stored?

### `data_storage`
What is stored and how big it is: every property database with its size, key row counts (GSC rows, pages, links, snapshots, findings) and last sync/crawl dates, plus each `link_intersect` prospect set with its capture date (flagged once it's past 20 days, as rivals keep earning links), the shared files (caches, portfolio, research) and the reports folder. `siteUrl` narrows it to one property.

**Pruning.** `prune` offers these actions per property: `vacuum` (compact the file, reports bytes reclaimed), `clear-crawl-history` (drop snapshots and audit runs older than the five most recent, then vacuum), and `delete-property` (remove the database, its backups, its scheduled refresh and its reports; refused when an old file also holds another property). The last two can't be undone, so they are your decision, not Claude's. Without `confirm` they refuse, naming exactly what would go. With it, the server asks you directly in your client ("Yes, I am sure") before deleting anything; in a client that can't ask, `confirm` must be the property name typed out (`confirm:"sc-domain:example.com"`), not `true`. Every action refuses while any job may still be running.

**Backups.** Copies made by a repair or by the 0.16 storage move (`<db>.bak-<stamp>`) are listed with their size and date and counted in the total. Each is a full copy, so delete it yourself once the numbers look right (see [Upgrading to 0.16.0](../README.md#upgrading-to-0160)). Each property also shows whether that move is done: `migrated`, `pending`, `migrating`, or `deferred` with the disk space it needs. `lastCrawl` is the last *completed* crawl; a run that failed or died is listed separately.

**Integrity and repair.** If a sync keeps failing with "database disk image is malformed", run `data_storage` with `check:true` for the property. It runs SQLite's full `integrity_check` as a background job (minutes on a multi-GB file; `check:"quick"` is faster but misses damaged index rows) and names any damaged index. `prune` with `action:"repair"` and `confirm:true` then backs up the file, rebuilds only the damaged indexes and re-checks. Damage in the data itself, not an index, is reported and left alone.

**Hiding a property.** `hide: {siteUrl}` leaves a property out of the dashboard's domain dropdown and the portfolio (`hidden: false` shows it again). Nothing is deleted - use it for a stray URL-prefix twin or a property you no longer look after.

> How much disk is my audit data using?
> Vacuum the mysite.com database
> Clear the old crawl history for mysite.com
