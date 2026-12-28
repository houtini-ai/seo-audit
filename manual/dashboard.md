# The dashboard and reports

Three ways to look at everything at once: the interactive dashboard rendered right in the chat (*"show me the dashboard for mysite.com"*), the same dashboard in a browser tab (*"open the dashboard"*), and a single shareable HTML file (*"export the report"*). All three are built from your synced data, all are organised into ten tabs - Summary, Issues & fixes, Crawl, Site structure, Search performance, Opportunities, Links, Market, AI visibility and Content research - and every number in them traces back to a datapoint in your database.

A sidebar holds the Houtini mark, the domain dropdown with how recent the data is, the menu and the actions (in the browser), beside a slim top bar. On a phone the menu is one row you slide sideways, and the actions are behind one button. There are two themes, dark and light, and one accent, purple: it marks what you can click, what is selected and the main line of a chart. Green only ever means good. The dashboard follows the host's theme in chat, your saved choice in the browser, and opens light in an export unless you ask for dark. The toggle in the top bar overrides any of them. Missing values show as a dash, never a zero. Changes under 5%, or under 0.3 of a position, stay grey.

Run `refresh_property` first, and `run_audit` if you want the findings populated. Panels that depend on an on-demand tool (search visibility over time from `track_ranks`, agent readiness from `check_agent_readiness`, market sizing, the SERP-feature footprint and so on) fill in once you've run it; everything else works from GSC and the crawl alone.

## In your browser

One dashboard covers every domain. The **domain dropdown** at the top of the sidebar lists:
- **All domains**: every domain you look after in one table, with Search Console clicks (measured) beside DataForSEO estimates, Domain Rank, AI mentions and a needs-attention tab. With more than one property, the browser opens here. Add a domain to watch with the form above the table, or remove one from its row: both are free. It's in chat too, as `get_portfolio`. Everything about it is in [portfolio.md](portfolio.md).
- **Your properties**: each opens the tabs described below. Two of them carry that domain's DataForSEO overview (monthly, refreshed from chat): **Market** (estimated traffic and keywords, positions, countries, backlinks, top pages) and **AI visibility** (see below).
- **Watched** domains: each opens its overview.
- **Backlink data only**: a database `pull_backlinks` or `link_intersect` made for a site that isn't yours. It is not counted as one of your domains.

**Actions** (browser only, free): the sidebar starts a crawl, a Search Console sync, URL inspection, an audit or an agent-readiness check for the property, and shows each job's progress with a Cancel link. One job of a kind runs per property at a time. Behind the Docker gateway the dashboard queues Search Console jobs for the job runner, which holds the credentials. Anything that costs money (DataForSEO refreshes, backlinks, rank history) still starts from chat, where it's quoted first. Where a panel needs data the dashboard can't collect itself - a backlink profile, a market sizing, an article brief for a topic cluster - it shows a ready-to-paste prompt with a **Copy for Claude** button rather than a dead end; where it just needs a crawl, a sync or an audit, the button for it is right there. A button that can't run yet says why beside it.

**Download** (top bar, browser only, free) takes away what's held for the domain on screen, and only that one:
- **Excel workbook** - a tab for each table: issues, every finding, Google queries, pages, queries by page, dates, countries and devices, AI, Lens and Discover, every crawled page with every field, images, redirects, internal links, sitemap addresses, index status, backlinks and more. The first tab says what each one is, its dates and its row count. A table with nothing in it is left out.
- **CSV files** - the same tables in one zip. Use this when a table passes Excel's 1,048,576 rows.

Excel is offered in the browser dashboard, beside every table that has a CSV button. Under a filter you get two choices: the rows you filtered, or all of them. In Research and on All domains, **Download everything** (or **Excel: everything**) gives one workbook with a tab for each table, including what the page keeps folded away: the results Google showed, the words of its AI Overview and the sources it named.

- The first tab, **Read me**, lists the others: where each came from, whether it was measured, estimated or sampled, the dates it covers and its number of rows.
- An empty cell means not known or not measured. It never means zero.
- Downloads are free. They read what is stored and look nothing up.
- One site's workbook holds that site only. Keyword lists that belong to no site, and AI prompts that cover several, are left out and named on the first tab.
- Contact details are only ever in an outreach list's own download, and never for someone on your "never contact" list. Keys and webhook addresses are in no file.
- Trust Flow comes from Majestic. Its terms allow it for work on your own or your clients' sites, not for resale.
- **PDF report** - the A4 report.

The Google tables cover the period chosen in the top bar beside the same number of days before it. On a large property an export can take a minute or two.

**More** sections at the foot of some tabs hold the charts you need less often. They stay open or closed as you left them.

**Hiding a property**: "Hide this property" at the foot of a property's actions leaves it out of the dropdown and the portfolio - for a stray URL-prefix twin of an `sc-domain:` property, say. Its data is kept; All domains lists hidden properties with a Show link. In chat: `data_storage` with `hide: {siteUrl}` (`hidden: false` to show it again).

The old `/portfolio` links redirect.

## AI visibility

One tab for how the site shows up in AI search:
- **Readiness and access** (free, from your own probes): the agent-readiness score by category, which AI crawlers robots.txt lets in (search and citation crawlers apart from training ones), and AI Overview presence on the queries content recon checked.
- **AI mentions** (DataForSEO LLM Mentions, monthly, from a portfolio refresh): mentions and AI search volume per platform - Google AI Overviews, and ChatGPT (US data only) - over 15 months, the pages cited, joined to your crawl status and Search Console clicks, the sources cited alongside, and for owned sites the rank-and-citation table from content recon.
- **What AI agents can find** - the checks behind the readiness score from `check_agent_readiness`, and how to add what is missing.
- **Clear answers** - a model on your computer scores how plainly each ranking page answers its top query in one passage (run `score_passages`). Weakest first; under 3 means no passage does. It is our own measure for readers, not a Google score.
- **Not measured**, and said so: Perplexity, Gemini, AI Mode, and any single 0 to 100 "visibility score".


> Open the dashboard for mysite.com

`open_dashboard` (or `serve_dashboard`) starts a small webserver on `127.0.0.1` and hands you a link. It reads the live database on every load, so it's always current, and it adds the domain dropdown, the actions and working CSV downloads. You rarely need to ask: a finished sync, crawl, inspection or refresh starts it and puts the link in the job's result, and `run_audit` does the same. Set `SAC_AUTOSERVE=0` to stop that automatic start. Two URL options help with sharing and screenshots (add them after `?`, or after `&` when the link already carries `?siteUrl=`): `theme=dark` or `theme=light` opens in a theme, and `redact=1` blurs the property name, the traffic figures and the URLs in the tables, and hides the network map's labels.

**Behind the Docker MCP gateway** the MCP server's container publishes no ports, so a link it serves can't be reached from your machine. For that setup there's a standalone dashboard, `seo-audit-dashboard` (`dist/dashboard.js` in the package), which you run as its own container on the same data volume and a fixed, published port:

```bash
docker run -d --name seo-audit-dashboard \
  -p 127.0.0.1:8788:8788 \
  -e SAC_DASHBOARD_BIND=0.0.0.0 -e SAC_DASHBOARD_PORT=8788 -e SAC_DATA_DIR=/data \
  -v seo-audit-data:/data \
  --entrypoint node <your-image> dist/dashboard.js
```

Then open `http://127.0.0.1:8788/`. It serves the identical dashboard from the database the MCP writes, including the job and data-freshness status. Mount the volume writable: the actions start jobs. Its Search Console jobs are queued for the job runner, which holds the credentials; a crawl, audit or agent-readiness check runs in the dashboard container itself when no runner is up. Content research in the browser runs the free Google News lookup only; the paid DataForSEO lookups run from chat. Use the volume name you gave the MCP server (see the README's [Docker section](../README.md#docker-and-the-docker-mcp-gateway)); on Git Bash for Windows, prefix the command with `MSYS_NO_PATHCONV=1` so `/data` isn't rewritten into a Windows path. Bound to `0.0.0.0` inside the container, the server still only answers requests addressed to localhost, which stops a web page reaching it, but it is not a password: publish the port to `127.0.0.1` only, as the command does.

## Summary

![The Summary tab - the verdict, the five things to do first, four numbers, 16 months of clicks, health per audit, what's broken, what changed and AI search](../assets/dashboard-summary.png)

The landing tab, and the one to hand someone who has never seen the property. It answers, top to bottom: how is the site doing, what should I do first, what are the main numbers, and what stands behind them. Every number on it comes from your database; nothing is estimated or written by a model, and anything missing says so in words instead of showing a zero.

- **How recent it is** - one line under the domain on every page: the last day of Search Console data, and the age of the crawl and the audit. An audit that ran before the latest crawl says so, because its findings describe the crawl before.
- **The verdict** - one sentence built from a template, e.g. *"Organic clicks are down 12% on the prior 28 days (non-brand down 18%); 3 critical issues are open, 14 resolved since the last audit; 27 pages changed since the last crawl."* "Flat" means within ±5%. A clause is left out when its data is missing, so you'll never read "0 critical issues" before an audit has run, and the issues shown are always the latest audit that finished (a failed or still-running audit never replaces it). When your synced history doesn't fully cover the prior 28 days (it starts later, or a sync gap leaves under 90% of its days), there's no comparison: the verdict gives the current clicks and says so, and the tiles read "no prior" rather than comparing with zero. Year-on-year follows the same rule.
- **Do this first** - the five most valuable fixes in plain words, with how many pages each affects, the job it belongs to and the clicks those pages get now (not a forecast). Click one to open its issue, which also says whether it is a measured fact or a judgement to check.
- **Four numbers** - clicks in 28 days (against the 28 before, and against a year ago once you hold 13 months), **site health** (the share of crawled pages with no critical or high issue, counting every affected page even past the 500 findings a check stores; it is never called good while a critical issue is open), pages in Google as *n of M checked* (URL Inspection is a sample, never a share of the site), and speed on phones from the Chrome UX Report (LCP, INP and CLS at the 75th percentile; it asks Claude to pull CrUX until there's data).
- **Organic clicks by month** - up to 16 months. The current month is a hollow bar until it's complete, the dashed line is the same month last year (only where both months are complete), and each crawl and audit is ticked under the axis.
- **Health and audit change** - the health score at each audit, and the issues opened and resolved between audits. Two audits are only compared when they ran the same checks over the same scope; otherwise the reason is printed (for example, a release added checks).
- **What's broken, by area** - the latest audit by category: pages with a critical, high, medium or low issue, and the change since the last comparable audit. Click a row to open its issues.
- **Changed since the last crawl** - pages now erroring, noindex added, canonicals and titles changed, pages added or no longer reached: `detect_changes`, summarised. With one crawl it says it needs two; if a newer crawl was never snapshotted, it says the comparison isn't current instead of showing old numbers.
- **Ranking mix** and **gaining and losing pages** - where your impressions sit by average position now vs the prior 28 days, and the biggest click movers among pages with at least 10 clicks in the prior 28 days.
- **AI search** - the agent-readiness score, which AI crawlers your robots.txt lets in (grouped into search and citation bots vs training crawlers: blocking GPTBot, a training crawler, doesn't take you out of ChatGPT search), AI Overview presence as *n of M checked queries* from content recon, and a plain "not measured" for answer share in chat assistants, because we don't query them.
- **Data coverage** - what's held (months of Search Console, crawled pages, URL inspection, lab Core Web Vitals, backlinks, field Core Web Vitals with its windows) and what isn't collected (server logs, and anything you haven't pulled yet). The CSV exports sit below it.

It works crawl-only: before Search Console is connected, the traffic panels ask you to connect it and everything else still works. If your Search Console history holds two row shapes for the same days (all-country and per-country rows, which a plain sum would count twice), the Summary says so; every figure in the dashboard and the audit reads one shape per day, the fuller one, so each day counts once.

![The Summary tab on a phone](../assets/dashboard-summary-mobile.png)

The same tab in the dark theme:

![The Summary tab in the dark theme](../assets/dashboard-summary-dark.png)

**Every table sorts.** Click a column heading, or focus it and press Enter; again to reverse. Where only part of a list is on screen, the whole list is sorted, not the part. The Back button returns to the tab or crawl list you came from.

## Issues & fixes

![The Issues & fixes tab - ten jobs, the most valuable first, each with the issues inside it](../assets/tab-issues.png)

An audit of thousands of findings comes down to about ten decisions, so the tab opens on **jobs**: fix broken pages and redirects, get the right pages indexed, win more clicks from where you rank, and so on. The biggest win for the effort comes first (each issue counts for its ten most valuable findings, so a tiny gain on a thousand pages doesn't bury a big one on three). Open a job to see its issues, and an issue to see how to fix it, every page it was found on, a **Download CSV** button and a prompt for Claude covering the whole issue. The speed job opens with what slows your pages down, by name: heavy images, the files a page waits for before it can draw, code from other hosts, slow server answers and large HTML, then what your busiest pages load. The crawl lists and weighs these; it does not time them. If the site has been crawled since the audit, a note says so.

**Every finding** is the flat list, highest impact first, with severity chips and a by-area filter. It starts with the 50 highest-impact findings; a filter, or **Show more**, pages through every finding that matches (an exported report, which has no server behind it, holds the top 50 and says so). In either view, click a finding for its **Evidence** and **Fix**: **Copy fix** copies the fix text, and **Verify live URL** (in the browser) fetches the page now, so you can see whether it's already fixed. For generated fixes (JSON-LD, redirect rules, internal links) ask Claude for a ready-to-apply fix.

Each finding shows its **value, of 100**: how much it is worth beside the run's biggest finding, not a forecast of clicks. The model behind it does estimate recoverable clicks, but a precise number would read as a promise, and it isn't one. Measured traffic stays measured; estimates stay relative.

**Make a GitHub issue** (inside each issue) writes the fix and up to 50 pages as a list to tick off, and opens GitHub's own new-issue page with it filled in. Nothing is sent until you submit it there. **Copy the text** works for any other tracker.

## Crawl

![The Crawl tab - crawl diagnostics as stat bars](../assets/crawl-health.png)

If you grew up on desktop crawlers, this tab is home. In the browser it has a list of areas down the side: response codes, redirects, indexing directives, page titles, meta descriptions, headings, content, images, speed, canonicals, internal links, structured data, social sharing, languages, pagination, sitemaps, security, URL format, and scripts, styles and fonts. A number beside an area counts the things to fix in it.

Pick an area and its counts appear as bars: red to fix, amber to check, grey for information. Click a bar for the pages behind it, most-clicked first, with **Download Excel**, **Download CSV** and a prompt for Claude. The address follows what you click, so a list can be bookmarked or shared. The overview shows everything on the fix list, the largest things to check, and the classic diagnostics.

**Images** lists every image on every page (up to 300 a page), one row per file: how many pages use it, its alt text, stated size and loading. File sizes come from response headers for a sample, so the image bytes are never downloaded.

Areas that say *crawl again to measure* need a crawl made with 1.2.0 or later. In chat and in an exported report there is no server to ask for rows, so the tab shows the charts and top lists instead: status mix, redirects and not-found pages, server errors, slow pages and heavy images.

**Core Web Vitals - real Chrome users** (after `sync_crux`, which needs a free `CRUX_API_KEY`): the Chrome UX Report's field data for your origin, phone and desktop side by side. Each device gets a pass or fail on Google's thresholds at the 75th percentile (LCP 2.5 s, INP 200 ms, CLS 0.1), each metric its p75, its band and the share of visits that were good, needed improvement or were poor, then FCP and TTFB as diagnostics and the LCP breakdown (server response, resource load delay, load duration, render delay: which part of LCP to fix). Under them, p75 per 28-day window for LCP, INP and CLS, one line per device, with Google's "good" line dashed. The windows overlap a week apart, so read the lines as a trend, never add them up. A metric with too little Chrome traffic says so instead of showing a zero, and when CrUX has no current record (only older history windows) the card says how old its newest window is. Before the first `sync_crux` the card says how to fill it.

## Opportunities

![The Opportunities tab - the biggest quick wins and content decay](../assets/tab-opps.png)

Where the growth work lives:

- **Content architecture** - your search demand grouped into topic clusters, each a pillar topic with its supporting sub-topics. Every member is coloured by how well you cover it (green = a page ranks page 1, amber = striking distance, red = a gap with no covering page), with a coverage score per cluster, a funnel read where intent data exists (run `search_intent`), and pillar-to-member internal-link suggestions. **How it works:** the clusters come from your own Search Console demand, not a third-party keyword index - we take the queries you earn impressions for, group them lexically, map each to the page that serves it and the position it holds, classify it covered (ranks ≤10) / thin (11-20, striking distance) / gap (no page ranks), and roll that up into the cluster with its coverage %. It answers "given what my site already covers, what should I strengthen or create next, and where does it fit" - grounded in real demand, inventing nothing.
- **Quick-wins matrix** - current clicks against recoverable potential, per page, so the underpriced fixes jump out.
- **Biggest quick wins** - the searches worth working on, in two tables: just off page one (improve the page that ranks), and on page one but clicked by few people (rewrite the title and description).
- **Market sizing** - share of voice per topic cluster against your named competitors (after `market_sizing`).
- **SERP-feature footprint** - how much of your keyword volume carries AI Overviews, featured snippets, People Also Ask and the rest, split by whether you're on page 1 (after `serp_features`).
- **Content decay** - the refresh list: pages losing clicks period-over-period.
- **Keyword cannibalisation** - the competing URLs per query, with each URL's share of the impressions, so the consolidate-or-differentiate call is made on numbers.
- **Cannibalisation over time** - my favourite chart in the product: for a contested query, which URL Google picked, week by week. When the lines braid, Google can't decide, and that's the page pair to fix first.

## Search performance

![The Search performance tab - ranking distribution over time](../assets/search-performance.png)

The Search Console view you wish Google shipped - and because the history lives in your own database, it isn't capped at 16 months.

**The window** (browser only): the control in the top bar sets the comparison window - the last 7, 28, 90 or 180 days against the same length before - for the tiles, the keyword and page tables, the branded split, the breakdowns and content decay, on every tab except the Summary. The Summary keeps its fixed 28 days, and says so in the top bar. The window is in the URL (`?days=90`), so a link opens on it. 28 days is cached; another window is built when you pick it.


- **Search performance over time** - daily clicks, impressions and average position as three small charts on one timeline.
- **Top keywords and top pages** - the window against the one before, by clicks.
- **Branded vs non-branded** clicks split. The brand is your domain name without its ending; a query counts as branded when its whole words spell it, spaced or not (for simracingcockpit.gg: "simracingcockpit", "sim racing cockpit", "simracingcockpit.gg", but not "sim racing cockpits"). The spellings it matched are listed above the bar. On a descriptive domain the spaced name is also the generic search, so read the split with that in mind.
- **Ranking distribution over time** - impressions by position bucket, the honest "are we improving" chart.
- **Search visibility over time** - the DataForSEO monthly rank distribution, with the keyword count and estimated traffic volume as separate small charts rather than a dual axis, reconciled with your GSC dates (needs `track_ranks`).
- **Rank & clicks over time** - average position and clicks as two small charts on one shared timeline.
- **Top keyword and page performance**, the window against the one before.
- **Keyword ranking movement** over 90 days - risers and fallers.
- **Breakdowns by device and country** - these appear when you've synced with `segments:true` ([tools.md](tools.md#sync_gsc)).
- **GSC index coverage** - Google's own per-URL index status from URL Inspection (run `inspect_urls`): the coverage-state distribution and any Google-vs-declared canonical conflicts.

Every table exports to CSV, and to Excel in the browser dashboard.

## Site structure

![The Site structure tab - equity vs reality, and the top linked pages with their status](../assets/tab-network.png)

The structural story - where your internal link equity goes versus where your traffic comes from:

- **Site network** - a force-directed graph of your internal link skeleton: the top pages by internal PageRank and the in-content links between them. Node size is internal PageRank; colour is health (green indexable, amber non-indexable, red broken or redirected), so a cluster of amber or red high up is a structural problem you can see at a glance. Drag to explore, scroll to zoom, click a node to open the page.
- **Equity flow vs traffic by template** - each template's share of internal PageRank against its share of impressions. A template hoarding equity while earning nothing is a structural decision worth revisiting.
- **Where link equity flows, folder to folder** - a Sankey of internal PageRank moving between site sections, so you can see which sections feed which.
- **Equity vs reality, every URL** - the scatter of internal PageRank against impressions. The corners are the findings: high equity + no traffic (wasted authority), high traffic + no equity (underlinked winners, and the pages a redesign would quietly kill).
- **Top linked pages and their status** - your most internally linked URLs with their live HTTP status. A non-200 high on this list is an equity leak in plain sight.
- **Trapped authority** - pages the web trusts (referring domains from `pull_backlinks`, plus Majestic **Trust Flow** and its top topic when `MAJESTIC_API_KEY` is set during the pull) that sit buried deep in your architecture - click depth 3+ from the homepage, or unreachable through the body - so their link equity never reaches your money pages. The fix: link to them from higher up.
- **Entity & topic graph** - your pages resolved to Wikidata entities (run `resolve_entities`) and the subclass / part-of edges between them - a map of the concepts your site covers.

## Links

![The Links tab - the backlink profile: KPI strip, new vs lost referring domains per month, top referring domains](../assets/links.png)

**Backlink profile** (top of the tab): your own links, from `pull_backlinks`. A KPI strip (backlinks, referring domains, DataForSEO Domain Rank, broken backlinks, nofollow share), a new-vs-lost referring-domains chart per month from DataForSEO's monthly history, the top referring domains by rank, the anchor mix (branded, keyword, URL, generic, empty, by share of backlinks), your most-linked pages with the live HTTP status the pull resolved, and the backlinked pages that answer 4xx/5xx. Every number is a stored row; a section whose table was never filled says **not collected** rather than showing zero, and a pull made before 0.16 shows the summary and pages only until you re-run it.

Link intersect: the domains linking to your competitors but not to you - a ready-made outreach list. Run `link_intersect` for a property (a DataForSEO Backlinks call) and this fills with the prospects, sorted followed-first then by domain trust. With a **Majestic** key set, each prospect is re-sorted by **Trust Flow** and shows its top topic, so directory noise sinks and genuinely on-topic authority rises. No DataForSEO key? The tab shows a one-click prompt to connect one.

## Content research

![The Content research tab - News, Videos and Trends for a topic](../assets/research.png)

On-demand topic research: type a keyword and pull recent **News** (free Google News plus DataForSEO), the ranking **Videos** (YouTube SERP), or the **Trend** direction (Google Trends - rising, falling or flat). The "what's being published and who's covering it" panel - each button is a live lookup, and the DataForSEO calls are cached for 20 days. **In chat** (`get_dashboard`) all three run, and need DataForSEO credentials (without them the tab shows a prompt to connect an account); clicking a keyword there also looks up its related searches and volume, a paid call. **In the browser dashboard** only the free Google News lookup runs: anything that spends DataForSEO money starts from chat, where it's quoted first, so a web page can never spend your credit. Research never runs in an export.

## Research

In the browser dashboard only, under **Research** in the menu. It works for any keyword or site.

| View | Answers | Source |
|---|---|---|
| Keyword overview | Is this keyword worth targeting? | DataForSEO keyword data, Google's first page, Google Trends if ticked, your Search Console position |
| Keyword ideas | What else do people search? | Searches that contain the keyword, searches on the same topic |
| Questions | What do people ask? | Google's "People also ask", and searches worded as questions |
| Results page | Who ranks and why? | Google's results, who the AI Overview cites, link strength if ticked |
| Keyword gap | Where do rivals rank and we do not? | You against up to four competitors: missing, untapped, weak, holding your own |
| What to do next | What should I write, fix or merge next? | One list, best return for your time first, with the evidence for each job. Free |
| Facts to check | Which facts on my pages may be out of date? | Prices, versions, dates and requirements on your pages. Listing them is free. Checking them needs your own `GEMINI_API_KEY`, compares them with the sources your pages link to, and shows both quotes |
| AI winners and losers | Which of my pages do Google's AI answers show more, or less? | Times shown and clicks from AI answers, this month against last, with the job waiting for each page. Free |
| AI follow-up searches | What does ChatGPT look up to answer your customers? | The searches it makes, which of them people make too, and whether your site answers them |
| Gaps in AI Overviews | Where is Google's AI answer weak? | Skipped questions, figures with no source, old sources and wrong-country prices |
| Features to win | Which search features could we win? | For the keywords you rank for: which AI Overviews, videos, products, threads and other features show, who has them, and what your page is missing |
| Domain overview, Competitors, Top pages | How visible is a site, who competes with it, which pages win? | DataForSEO rankings; traffic is an estimate |
| Audience | Where are people interested in a topic, and what do they say? | Up to 40 Google searches, YouTube, Google News, Apple Podcasts with each show's own feed, and Wikipedia reader paths. Shows what is prominent for the topic, not who the people are |
| Compare audiences | What do two topics share? | Two saved Audience results, free |
| Stories to react to | What is in the news that we could add something to? | Sites and feeds you name, Google News, government and statistics newsrooms, and your own rising searches. Free |
| What publications cite | What do publications in my field link to as sources? | Reads up to 25 recent articles from each publication, within their robots rules. Free |
| Cited pages to beat | Which cited pages are dead, old or weak? | A saved "What publications cite" result, free |
| Pages worth pitching | Which of my pages could a publication use? | Your crawl, free |
| Story calendar | What is coming up that a story could be tied to? | Public holidays, shopping dates, UK statistics releases and your busiest months. Free |
| Competitor coverage | Who has started linking to or writing about my competitors? | DataForSEO backlinks (about $0.03 a competitor) and Google News |
| Outreach lists | Who do I want to contact, and why? | Rows you saved, with a status and your note. Nothing is sent |
| Site plan | How should my pages be organised, and which should stay? | Your crawl and Search Console: your pages in sections, now and as proposed, each marked keep, improve, merge, split or decide, with new pages marked create. Free |
| Links to add | Which of my pages should link to each other, and in which sentence? | Your crawl, free |
| Topic coverage | What is there to say about a subject, and what have I left out? | Wikidata, Wikipedia headings and your pages. Search volumes are paid and optional |
| Wikipedia clicks | How many people read about my subjects on Wikipedia, and what do they click next? | Wikipedia's own published reader clicks, one month at a time, and your Search Console. Free. The first run downloads up to 450 MB. |
| Seasons | When does interest in my subjects rise each year? | Five years of Wikipedia article views, free |
| Lost pages | Which old pages of mine had value and now fail? | Internet Archive, Search Console and stored backlinks, then your site is asked for each. Free |
| Filter pages | Which filters of my shop deserve a page of their own? | Product markup, category links, Search Console, and paid search volumes if ticked |
| Brand check | Can search engines tell who we are? | Your home page markup, the profiles it links to, Wikidata and Search Console. Free |
| Merchant Center | What stops my products from showing on Google? | Google Merchant Center, read only, beside your crawl. Free. Needs setting up once |
| Job listings | Which jobs are open, which should close, and what does Google need to know? | Your crawl and Search Console. Free |
| Google traffic by type | How much comes from Discover, Google News, images and AI answers? | Search Console, with the last three days by the hour. Free |
| Authors and old articles | Whose articles bring people in, and which old ones need work? | Your crawl and Search Console. Free |
| AI crawler rules | What may AI companies take from my site, and is that what I want? | Your robots.txt and home page. Free |
| Topic map | What should this site cover? | Your own Search Console data, free |
| After the click | What do visitors from Google and AI assistants do on my site? | Your own Google Analytics, free |
| Speed test | Which of my busiest pages are slow, and what would help most? | Google PageSpeed Insights, free |
| Bing and Copilot | What does Bing show and Copilot cite that Google does not? | An export you add from Bing Webmaster Tools, free |
| Tell Bing what changed | Which changed pages should Bing read again? | Your last two crawls, free |
| Saved lists | What am I working on? | Keywords you saved |

**Prices.** "Check the price" costs nothing. It lists what will be bought and the most it can cost, and the price is good for one run within 15 minutes. Runs count towards the same monthly budget as the portfolio. A saved answer opens again for free; "Get new figures" asks for a new price.

**Audience.** "More than usual" compares how often a site shows for your topic with 40 ordinary searches such as recipes and weather. The first run in a country buys those 40, and they are kept for 180 days. Under three searches there is no figure. Home pages and podcast feeds are read once, slowly, and never where a site's robots.txt says no. Wikipedia reader paths download a file of about 440 MB once a month, only if you tick them.

**Stories and PR.** Start with What publications cite: it feeds Cited pages to beat, and its writers can be saved to an outreach list. The checks read words, not meaning, so open a page before you tell anyone it is wrong. World news from GDELT is off by default because it often refuses to answer. Alerts are off until you give a webhook address on a stories result. They read your sites and the official newsrooms, not Google News, and need the dashboard or Claude to be running. No outreach message is ever sent from here.

**Site plan.** It proposes how pages should link to each other, not new addresses. Changing an address costs a redirect and some of its links. Sections and their names are worked out on your computer from what the pages say, so move a page if it reads better elsewhere. A page is never proposed only because an encyclopaedia covers the subject: it needs searches behind it.

**Telling Google about jobs.** Job listings can send new and removed job pages to Google's Indexing API, which Google allows only for job pages. Nothing is sent until you tick the box and press Send. Before the first time:

1. In the Google Cloud project that holds the service account, turn on **Web Search Indexing API**.
2. In Search Console, under Settings, Users and permissions, make the service account's address an **Owner** of the site.

Each page is read again just before it is sent, and skipped if it has changed. Google takes 200 a day.

**Merchant Center.** It uses the service account that reads Search Console. The page finds the first step that is missing and says what to do. The steps:

1. In the Google Cloud project that holds the service account, turn on **Merchant API**.
2. In Merchant Center, under Settings, Access and services, add the service account's address. Give it Admin for now.
3. Back in the page, type the address of an Admin of that Merchant Center and press "Send it to Google". Google requires this contact once per project.
4. In Merchant Center, lower the service account to read only, plus Performance and insights.

Only the third step writes anything, and only when you press the button. Prices and stock are compared with the markup on your pages. Your last crawl finds the pages to look at, and each one that looks wrong is read again before we say it is, up to 200 a run. A page that could not be read again is marked "not confirmed" and left out of the headline. Best sellers are limited to the categories you already sell in. Google offers benchmarks, best sellers and competitor figures only to some accounts. Each table says whether Google refused it or we did not ask for it, and why.

**Search Console.** Four free pages built from the figures already synced.

- *Did a change work?* compares the pages you changed with the ones you did not, in the eight weeks before and up to twelve after. It also takes 400 groups of untouched pages of a similar size and counts how often they moved as much. Fewer than 5 in 100, and it calls the change real. It needs two full weeks after the change and 30 clicks before it.
- *What happened when* marks Google's announced updates and your own notes on your clicks. Updates are judged from the day they finish.
- *Dropped by Google* lists pages that vanished from the results. Run Inspect now and then: each run is compared with the one before.
- *Where clicks are heading* tries three simple guesses on your own past, uses the one that missed by least, and draws the range from how far it missed.

**Connections.** Four free pages that use services you already have.

- *After the click* reads Google Analytics with the service account that reads Search Console. Turn on **Google Analytics Data API** in its Google Cloud project, then in Analytics, under Admin, Property access management, add its address as a **Viewer**. Type the property number, digits only. It only reads.
- *Speed test* runs PageSpeed Insights on your busiest pages, or the ones you name. It uses your `CRUX_API_KEY`: turn on **PageSpeed Insights API** in that key's project, and allow the key to use it. The audit's speed check uses the results too.
- *Bing and Copilot* reads one export at a time from AI Performance or Search Performance in Bing Webmaster Tools, and deletes it once read.
- *Tell Bing what changed* lists new, changed and removed pages, and can send them to Bing, Yandex, Seznam and Naver through IndexNow. Google does not use it. Put the key file on your site first. Nothing is sent until you tick the box and press the button, 50 pages at a time.

**Crawl.** Four free pages about your own site.

- *Your site by section* starts from your biggest folders. To name your own, write one a line, such as `Guides = /guides/*, /how-to/*`. A `*` stands for anything, and a page counts in the first section it fits. The Section box in Crawl, in Issues and above Research tables of your pages then uses the same names. Overview and Search performance always cover the whole site, and an issue about the whole site belongs to no section.
- *What crawlers read* needs the access log from your web server or CDN. A crawler counts as real only when its address is in the list its owner publishes; where there is no list, it says "not checked". If every Googlebot looks fake, your log is recording the address of a service in front of your site instead of the visitor's.
- *Staging against live* reads the same pages from both sites. A canonical pointing at either address is fine, and so is a noindex on staging, as long as it goes before release. It reads the HTML each server sends, so text added by scripts is not compared.
- *Pull data from pages* takes one value a line: `Price = .price` for text, `Author = meta[name=author] @content` for an attribute, `Reviews = .review @count` to count, or `SKU = /"sku":"(.+?)"/` for a pattern in the source.

**Links.** Four pages about links from other sites.

- *Links won and lost* asks DataForSEO which sites started and stopped linking, then opens the pages that dropped a link. Some are still there, some pages are gone, and some took the link off: only the last kind is worth a message.
- *Pages with the most links* shows what earns links for up to five domains, and which of those pages are broken when we look. Tick the box to list who links to the strongest five.
- *Mentions without a link* finds pages that use your name and opens each one. If the name also means something else, the pages on your subject come first, and you can add a word the page must also say.
- *Google's list of links* reads the export from the Links report in Search Console. Add "Latest links" for the linking pages and "Top linked pages" for your own. Google gives a sample, so a site missing from a newer file is never called lost.

**Groups.** Two searches go together when at least 3 (or 4) of Google's first 10 results are the same page, and every pair in a group must pass. Pages that rank for more than 40% of a list are left out of that count, unless two searches share half their results. Google hides most result addresses, so pages are matched by address where it is known and by site and title where it is not. A group's page is the one Google already shows for its searches, else one whose title or heading matches, else a new page. A page you choose yourself is kept when you group again.

## Refresh a site by itself

**Keys.** Settings lists every service the console can use, whether its key is set, and whether it works. Press **Check** beside one, or **Check all**: each is one free call, and nothing is checked until you press. DataForSEO shows the credit you have left, and Search Console shows how many properties the key can read. A key is never shown. To add one, see **Where to add a key** on the same page, or [Getting started](getting-started.md#where-to-add-a-key).

In Settings, under **Refresh by itself**, choose a site, a day, and every week or every month. On that day it syncs Search Console, crawls the site, checks indexing and runs the audit. It is off until you turn it on, and it never makes a paid lookup.

It runs only while the dashboard or Claude is open. If the computer was off on the day, it catches up once. If a refresh is cut off, it tries once more an hour later.

You can add a webhook address from Slack, Discord, Teams or your own tool to get a short summary when it ends: clicks, site health, new and fixed findings, and the three things most worth fixing. Press **Send a test** first.

## Exporting: `export_report`

> Export the report for mysite.com

Writes the whole dashboard - data and charts inlined - to a single self-contained HTML file in your reports folder (under the data directory, path returned by the tool). Open it in any browser, attach it to an email, hand it to a client; the recipient needs nothing installed and nothing running. It's a snapshot of the moment you exported, so re-export after a refresh when you want current numbers. A `theme` option gives you light or dark.

> Export an A4 report for mysite.com

`format: "a4"` writes a printable report rather than the interactive dashboard: Claude's written SEO and content audit (when it wrote one for the latest audit), then search performance, what to fix first, what slows the pages down, content, and this domain in its market, as HTML plus a PDF when Playwright is installed (otherwise print the HTML to PDF from any browser). Every number names its source and window, and estimates are labelled as estimates.

One honest limitation: the in-chat widget and the export are the same dashboard, so anything the widget can't show (because you haven't synced or run the relevant tool), the export can't either. The export tells you the finding count it shipped with, which is a decent staleness check.
