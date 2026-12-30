# The dashboard and reports

You can look at everything in three ways: the interactive dashboard inside the chat (*"show me the dashboard for mysite.com"*), the same dashboard in a browser tab (*"open the dashboard"*), or a single HTML file you can send to someone (*"export the report"*). All three are built from your stored data, and every number traces back to a datapoint in your database.

Each site has ten tabs: Summary, Issues & fixes, Crawl, Site structure, Search performance, Opportunities, Links, Market, AI visibility and Content research. The browser adds Research and Settings below them. An exported file leaves out Market and Content research, because both need a live server.

To fill it, ask Claude to *"audit my site"*. That runs `refresh_property`, which syncs Search Console, crawls the site, checks indexing, audits it all and updates the dashboard. It's free. If you've connected DataForSEO you can add its rank history, about $0.21, and Claude asks first. Some cards need a tool of their own, such as `pull_backlinks` for your backlinks or `market_sizing` for share of voice. An empty card says what it needs, with a button or a request to copy for Claude.

**How to read it.** Purple marks what you can click, what is selected and the main line of a chart. Green only ever means good. A missing value shows as a dash, never a zero. Changes under 5%, or under 0.3 of a position, stay grey. An arrow beside a position shows which way it moved. An **i** beside an estimate opens a note on how it was worked out, with your own figures.

The moon or sun button in the top bar switches between the light and dark themes. In chat the dashboard follows your chat app's theme. The browser remembers your choice, and an export opens light unless you ask for dark.

## In your browser

> Open the dashboard for mysite.com

`open_dashboard` (or `serve_dashboard`) starts a small web server on `127.0.0.1` and gives you a link. It reads the live database on every load, so it's always current. You rarely need to ask: a finished sync, crawl, inspection, refresh or audit starts it and puts the link in its result. Set `SAC_AUTOSERVE=0` to stop that automatic start.

One dashboard covers every domain. The **domain dropdown** at the top of the sidebar lists:
- **All domains**: every domain you look after in one table, with Search Console clicks (measured) beside DataForSEO estimates, Domain Rank, AI mentions and a needs-attention tab. With more than one property, the browser opens here. Add a domain to watch with the form above the table, or remove one from its row: both are free. It's in chat too, as `get_portfolio`. See [portfolio.md](portfolio.md).
- **Your properties**: each opens the tabs described below.
- **Watched** domains: each opens its DataForSEO overview.
- **Backlink data only**: a database `pull_backlinks` or `link_intersect` made for a site that isn't yours.

A line under the domain says how recent the data is: the last day of Search Console data, and the age of the crawl and the audit. An audit that ran before the latest crawl says so, because its findings describe the crawl before.

**Actions** in the sidebar start free jobs: **Run audit**, **Crawl**, **Check AI access**, **Sync search data** and **Check indexing**. Each job shows its progress, with a Cancel link. One job of a kind runs per property at a time, and a button that can't run yet says why. On a phone the actions fold behind one button and the menu is a row you slide sideways.

**What costs money.** Paid DataForSEO work starts in the browser from one place only, Research, and only after you agree to its price. Portfolio refreshes, backlinks and rank history start from chat, where asking for one runs it and the reply says what it cost. Where a card needs one of those, it shows a request with a Copy button for you to paste into Claude.

**Hiding a property**: "Hide this property" at the foot of the actions leaves it out of the dropdown and the portfolio. It suits a stray URL-prefix twin of an `sc-domain:` property. Its data is kept, and All domains lists hidden properties with a Show button. In chat: `data_storage` with `hide: {siteUrl}` (`hidden: false` to show it again).

**The period.** The 7d, 28d, 90d and 180d buttons in the top bar compare that many days with the same number before. They apply to Site structure, Search performance, Opportunities and AI visibility. Summary, Issues & fixes and Crawl always use 28 days, and Market is monthly. The period is in the address (`?days=90`), so a link opens on it.

**Finding your way.** Click a column heading to sort a table, or focus it and press Enter; do it again to reverse. Where only part of a list is on screen, the whole list is sorted. The Back button returns to the tab or crawl list you came from. **More** sections at the foot of some tabs hold the charts you need less often, and stay open or closed as you left them.

**Sharing and screenshots.** Add `theme=dark` or `theme=light` to the address to open in a theme. `redact=1` is for a picture you want to share: it blurs every figure, address, search, table cell and site name, and leaves the headings, labels and dates. Charts keep their shape and lose their scales, names and tooltips. It hides them from a reader of the picture, not from someone at the page, and the address bar still names the site, so leave that out of the picture. Look at the picture before you send it. Put `?` before the first option in an address and `&` before the others.

### Downloads

**Download** in the top bar takes away what's held for the domain on screen, and only that one:
- **Excel workbook**: a tab for each table, including issues, every finding, Google queries and pages, AI, Lens and Discover, every crawled page with every field, images, redirects, internal links, index status and backlinks.
- **CSV files**: the same tables in one zip. Use this when a table passes Excel's 1,048,576 rows.
- **PDF report**: the [A4 report](#exporting-export_report). It needs the optional Playwright browser, and tells you if that isn't installed.

Downloads are free. They read what is stored and look nothing up. The Google tables cover the period chosen in the top bar beside the same number of days before it.

The workbook's first tab, **Read me**, lists the others: where each came from, whether it was measured, estimated or sampled, the dates it covers and its number of rows. A table with nothing in it is left out. An empty cell means not known or not measured, never zero. The **Earlier results** tab holds past readings of AI readiness, speed tests, links to a page, link prospects, similar pages, pages after scripts ran, and content recon, because a new reading never wipes out the old one.

Lists in Issues & fixes, Crawl and Research have their own **Download Excel** and **Download CSV** links. Under a filter in Research, you choose between the filtered rows and all of them. A Research result has **Download everything**, and All domains has **Excel: everything**. Each gives one workbook with a tab for each table, including what the page keeps folded away, such as the words of Google's AI Overview and the sources it named.

Some things are left out on purpose:
- Keyword lists that belong to no site, and AI prompts that cover several, are not in a site's workbook. The first tab names them.
- Contact details are only ever in an outreach list's own download, and never for someone on your "never contact" list.
- Keys and webhook addresses are in no file.

Trust Flow comes from Majestic. Its terms allow it for work on your own or your clients' sites, not for resale.

### Behind the Docker MCP gateway

The MCP server's container publishes no ports, so a link it serves can't be reached from your machine. For that setup there's a standalone dashboard, `seo-audit-dashboard` (`dist/dashboard.js` in the package). You run it as its own container on the same data volume and a fixed, published port:

```bash
docker run -d --name seo-audit-dashboard \
  -p 127.0.0.1:8788:8788 \
  -e SAC_DASHBOARD_BIND=0.0.0.0 -e SAC_DASHBOARD_PORT=8788 -e SAC_DATA_DIR=/data \
  -v seo-audit-data:/data \
  --entrypoint node <your-image> dist/dashboard.js
```

Then open `http://127.0.0.1:8788/`. It serves the same dashboard from the database the MCP writes. Use the volume name you gave the MCP server (see the README's [Docker section](../README.md#docker-and-the-docker-mcp-gateway)), and mount it writable, because the actions start jobs. On Git Bash for Windows, prefix the command with `MSYS_NO_PATHCONV=1` so `/data` isn't rewritten into a Windows path.

Search Console jobs are queued for the job runner, which holds the credentials. A crawl, an audit or an AI access check runs in the dashboard container itself when no runner is up. To run paid Research reports there, give this container `DATAFORSEO_USERNAME` and `DATAFORSEO_PASSWORD` as well.

Bound to `0.0.0.0` inside the container, the server still only answers requests addressed to localhost, which stops a web page reaching it. That is not a password: publish the port to `127.0.0.1` only, as the command does.

## Summary

![The Summary tab: the verdict, the five things to do first, four numbers, clicks by month, health per audit, what's broken, what changed and AI search](../assets/dashboard-summary.png)

This is the tab to hand someone who has never seen the site. It says how the site is doing, what to do first, what the main numbers are and what stands behind them. Nothing on it is written by a model, and anything missing says so in words. From top to bottom:

- **The verdict**: one sentence built from a template, such as *"Organic clicks are down 12% on the prior 28 days (non-brand down 18%); 3 critical issues are open, 14 resolved since the last audit; 27 pages changed since the last crawl."* When clicks moved 5% or more, a second line says why: how much came from being shown more or less often, and how much from a higher or lower click rate. A clause is left out when its data is missing.
- **Do this first**: the five most valuable fixes in plain words, with how many pages each affects, the job it belongs to and the clicks those pages get now (not a forecast). Click one to open its issue.
- **Four numbers**:
  - Clicks in 28 days, against the 28 before, and against a year ago once you hold 13 months.
  - Site health: the share of working pages with no critical or high issue. Working pages are those Google may index, plus any other page with such an issue. Pages that are gone, redirected or kept out of Google on purpose are not counted. It is never called good while a critical issue is open.
  - Pages in Google, as *n of M checked*. URL Inspection reads a sample, so this is never a share of the whole site.
  - Speed on phones, from real Chrome visitors. It asks for a CrUX sync until there's data.
- **Organic clicks by month**: up to 16 months. The current month is a hollow bar until it's complete, the dashed line is the same month last year, and each crawl and audit is marked under the axis.
- **Health and audit change**: the health score at each audit, and the issues opened and resolved between audits. Two audits are only compared when they ran the same checks over the same scope; otherwise the reason is printed.
- **What's broken, by area**: pages with a critical, high, medium or low issue in each area, and the change since the last comparable audit. Click a row to open its issues.
- **Changed since the last crawl**: pages now erroring, noindex added, canonicals and titles changed, and pages added or no longer reached. It needs two crawls.
- **Ranking mix** and **Gaining and losing pages**: where your impressions sit by average position, now against the 28 days before, and the biggest click movers among pages with at least 10 clicks in those earlier 28 days.
- **AI search**: the agent-readiness score, which AI crawlers your robots.txt lets in, and how many of the queries content recon checked show an AI Overview. Search crawlers are listed apart from training crawlers: blocking GPTBot, a training crawler, doesn't take you out of ChatGPT search.
- **Data coverage**: what's held, such as months of Search Console, crawled pages and backlinks, and what isn't collected. In chat and in an export, CSV buttons sit below it.

It works from a crawl alone. Before Search Console is connected, the traffic panels ask you to connect it and everything else still works.

![The Summary tab on a phone](../assets/dashboard-summary-mobile.png)

The same tab in the dark theme:

![The Summary tab in the dark theme](../assets/dashboard-summary-dark.png)

## Issues & fixes

![The Issues & fixes tab: up to ten jobs, the most valuable first, each holding its issues](../assets/tab-issues.png)

An audit of thousands of findings comes down to about ten decisions, so the tab opens on **By job**: fix broken pages and redirects, get the right pages indexed, win more clicks from where you rank, and so on. The biggest win for the effort comes first. Each issue counts for its ten most valuable findings, so a tiny gain on a thousand pages doesn't bury a big one on three.

Open a job to see its issues, and an issue to see how to fix it and every page it was found on. Each issue has these buttons:
- **Ask Claude to fix these** copies a request covering the whole issue.
- **Download Excel** and **Download CSV** give you every page kept for it.
- **Make a GitHub issue** writes the fix and up to 50 pages as a list to tick off, and opens GitHub's own new-issue page with it filled in. Nothing is sent until you submit it there. **Copy the text** works for any other tracker.

**What slows the pages down.** The speed job opens with the parts to deal with, by name: heavy images, the files a page waits for before it can draw, code from other hosts, slow server answers and large HTML. Below them is what your busiest pages load. The crawl lists and weighs these; it does not time them. If the list is missing, crawl again.

**Every finding** is the flat list, highest value first, with severity chips and a filter by area. It starts with the 50 most valuable, and a filter or **Show more** pages through the rest. An exported report holds those 50 only and says so.

In either view, click a page for its **Evidence** and **Fix**. **Copy fix** copies the text, **Diagnose with Claude** copies a request holding the evidence, and **Verify live URL** (browser only) fetches the page now so you can see whether it's already fixed. For ready-made JSON-LD, redirect rules or internal links, ask Claude.

Each finding shows its **value, of 100**: how much it is worth beside the biggest finding of that audit. The model behind it does estimate clicks, but a precise number would read as a promise, and it isn't one.

If the site has been crawled since the audit, a note offers to audit again. A **Section** box narrows the jobs to one part of the site.

## Crawl

![The Crawl tab: five totals, the list of areas, and the largest things to fix as bars](../assets/crawl-health.png)

If you grew up on desktop crawlers, this tab is home. Five totals run across the top: pages crawled, indexable pages, errors, redirects and average crawl depth. Below them, the browser has a list of areas down the side:

- response codes, redirects, indexing directives, canonicals, pagination and sitemaps
- page titles, meta descriptions, headings, content and images
- speed, and scripts, styles and fonts
- internal links, structured data, social sharing and languages
- security, URL format, and all URLs

A number beside an area counts the things to fix in it. Pick an area and its counts appear as bars: red to fix, amber to check, grey for information. Click a bar for the pages behind it, with **Download Excel**, **Download CSV** and a request for Claude. The address follows what you click, so a list can be bookmarked or shared. **Overview** shows everything on the fix list, the eight largest things to check, and the classic crawl diagnostics. A **Section** box narrows every count to one part of the site.

**Images** lists every image on every page (up to 300 a page), one row per file: how many pages use it, its alt text, stated size and loading. File sizes come from response headers for a sample, so the images are never downloaded.

Areas that say *crawl again to measure* need a crawl made with 1.2.0 or later. In chat and in an exported report there is no server to ask for rows, so the tab shows charts and top lists instead: status mix, redirects and not-found pages, server errors, slow pages and heavy images.

**Core Web Vitals - real Chrome users** is under Speed, after `sync_crux` (which needs a free `CRUX_API_KEY`). It's the Chrome UX Report's field data for your whole site, phone and desktop side by side. Each device gets a pass or fail on Google's thresholds at the 75th percentile: LCP 2.5 s, INP 200 ms, CLS 0.1. Each metric shows the share of visits that were good, needed improvement or were poor. FCP and TTFB follow as diagnostics, with a breakdown that shows which part of LCP to fix.

Under them, a line per device follows each 28-day window. The windows overlap, so read the lines as a trend. Lab results from `page_lighthouse` have their own card.

## Site structure

![The lower part of Site structure: equity against impressions for every URL, and trapped authority](../assets/tab-network.png)

This tab compares where your internal link equity goes with where your traffic comes from. Link equity here is internal PageRank: a 0 to 100 score for how much your own links point at a page.

- **Site network**: a map of your top pages by internal PageRank and the in-content links between them. Node size is internal PageRank. Green is healthy, amber is hidden from search, red is broken or redirected, so amber or red on a big node is a structural problem. Drag to explore, scroll to zoom, click a node to open the page. Pages with no in-content links to the others are listed below the map.
- **Top linked pages - and their status**: your most internally linked URLs with the HTTP status from the last crawl. A non-200 high on this list means many of your links point at a dead or redirected page.
- **Where your link equity flows vs where traffic comes from**: each template's share of internal PageRank against its share of clicks. A template holding a lot of equity and earning nothing is a decision to revisit.

Under **More**:

- **Where link equity flows - folder to folder**: which sections of the site feed which.
- **Equity vs reality - every URL**: internal PageRank against impressions. Bottom right is high equity and no traffic. Top left is the reverse: pages that earn traffic with few links, and the ones a redesign would quietly kill.
- **Trapped authority**: pages other sites link to that sit three or more clicks from the homepage, or can't be reached through in-content links at all. Link to them from higher up. It needs `pull_backlinks`, and shows Majestic Trust Flow and topic when `MAJESTIC_API_KEY` was set during the pull.
- **Entity & topic graph**: your pages matched to Wikidata entities and the links between those (run `resolve_entities`).

## Search performance

![The Search performance tab: the four totals, daily clicks, impressions and position, and the top keywords and pages](../assets/search-performance.png)

This is the Search Console view you wish Google shipped, and because the history lives in your own database, it isn't capped at 16 months.

- **Four totals**: clicks, impressions, click rate (CTR) and average position, each against the period before.
- **Search performance over time**: daily clicks, impressions and average position as three small charts on one timeline.
- **Top keywords** and **Top pages**: the period against the one before, by clicks.
- **Page performance**: pages marked by trend, such as growing or falling, to show which to update.
- **Branded vs non-branded**: how many clicks came from people searching for you by name. A query counts as branded when its whole words spell your domain name without its ending, spaced or not, or a brand name you added in Settings. For simracingcockpit.gg, "sim racing cockpit" counts but "sim racing cockpits" does not. The spellings it matched are listed above the bar.

Under **More**:

- **Top keyword performance**: the change in clicks for each top keyword.
- **Keyword ranking movement**: risers and fallers over 90 days.
- **Ranking distribution over time**: impressions by position band over 90 days. It's the chart to open for "are we improving?".
- **Search visibility over time**: DataForSEO's monthly count of ranking keywords by position, with estimated traffic below (needs `track_ranks`).
- **Rank & clicks over time**: the last 90 days as two charts on one timeline.
- **Breakdowns** by device and country, once you've synced with `segments:true` ([tools.md](tools.md#sync_gsc)).
- **GSC index coverage**: Google's own status for each URL you've inspected, and any canonical conflicts (run `inspect_urls`).

## Opportunities

![The Opportunities tab: the biggest quick wins, and content decay](../assets/tab-opps.png)

- **Biggest quick wins**: the searches worth working on, in two tables. For those just off page one, improve the page that ranks. For those on page one that few people click, rewrite the title and description. **Clicks to gain** uses your own site's usual click rate for each position, worked out from the last 90 days, and allows for how often Google's AI answers show the page. A site with too little data uses a published curve, and the **i** says which.
- **Wikipedia clicks**: how many people reach the Wikipedia articles on your subjects from a search engine, and what they click next. A next click you have no page for is an idea to check. **Run the free report** opens it in Research.
- **Content decay**: pages that lost 20% or more of their clicks since the period before.
- **Keyword cannibalisation**: searches where two or more of your pages compete, over 90 days. Open one for each page's type, position, clicks and impressions. **Cross-type** means different kinds of page compete, such as a category and an article: fix those first. **Split** means Google rotates between your pages. **Dominant** means it has mostly chosen one.

Under **More**:

- **Content architecture**: the searches you already get impressions for, grouped into topics. Green means a page ranks in the top 10, amber means 11 to 20, and red means no page ranks. Each topic has a coverage score, internal links to add and a request for Claude to research a better article. Run `search_intent` to add the stage of the buying journey.
- **Quick-wins matrix**: every query by position and click rate, against the usual click rate for that position. Bubble size is impressions.
- **Cannibalisation over time**: my favourite chart in the product. For a contested query, it shows which URL Google picked, week by week. When the lines cross, Google can't decide, and that's the page pair to fix first.
- **Market sizing**: share of voice per topic against the competitors you name (after `market_sizing`).
- **SERP-feature footprint**: how much of your keyword volume carries AI Overviews, featured snippets, People Also Ask and the rest, split by whether you're on page one (after `serp_features`).

## Links

![The Links tab: the backlink totals, new and lost referring domains per month, and the referring domains](../assets/links.png)

**Backlink profile** shows your own links, from `pull_backlinks`:

- Five totals: backlinks, referring domains, Domain Rank (DataForSEO's score, 0 to 1000), broken backlinks and the share of domains that only link with nofollow.
- New and lost referring domains per month.
- Referring domains: how many are worth having, nofollow only or high in spam score, then the strongest, those gained in the 90 days before the pull, and those lost. **Ask Claude to review the lost links** copies a request.
- Backlinked pages that answer 4xx or 5xx.
- Under **More**, the anchor text mix (branded, keyword, URL, generic or empty) and your most-linked pages with their live status.

Anything never collected says **not collected** rather than zero.

**Link intersect** lists the domains linking to your competitors but not to you, as an outreach list. Run `link_intersect` to fill it. Followed links come first, then domain trust. With a Majestic key, prospects are sorted by Trust Flow and show their top topic, so directories sink. [competitive.md](competitive.md#link-intersect-link_intersect) explains how it works.

## Market

What DataForSEO holds about your domain, refreshed from chat with *"refresh my SEO Console portfolio"*, which DataForSEO charges for.

You'll see estimated organic and paid traffic and keywords beside your measured Search Console clicks, and your share of traffic among the domains you watch. Below them are the traffic trend, keyword positions by month, the mix of result types, countries, backlinks by month, top pages by traffic and by links, and your tracked keywords. Anything not collected yet is named in one card at the foot. [portfolio.md](portfolio.md#the-domain-overview) covers each part.

## AI visibility

This tab shows how the site appears in AI search:

- **Google's AI features - measured by Search Console**: your impressions, clicks and click rate in AI Overviews and AI Mode, clicks from Discover and Lens, a daily chart, and the pages shown most. These are already counted inside your web search totals. Free, from a Search Console sync.
- **Readiness and access**: the agent-readiness score by category, which AI crawlers robots.txt lets in, and how many of the queries content recon checked show an AI Overview. Free, from **Check AI access**.
- **What AI agents can find**: the checks behind that score, and how to add what is missing.
- **Clear answers**: a model on your computer scores how plainly each ranking page answers its top query in one passage (run `score_passages`). The weakest come first, and under 3 means no passage does. It's our own measure for readers, not a Google score.
- **AI search**: DataForSEO's monthly count of mentions in Google AI Overviews and ChatGPT (US data only), from a portfolio refresh. It includes AI search volume, the pages cited, beside your crawl status and clicks, and the other sources cited alongside. For your own sites it adds rank and citation for each search content recon checked.
- **AI prompt panel**: whether ChatGPT, Claude, Gemini, Perplexity and Google AI Mode mention or cite you when asked your own prompts. It's a paid run from chat (`ai_prompt_panel`), and one answer per prompt is a sample.

There is no single 0 to 100 "visibility score".

## Content research

![The Content research tab: recent news for a topic](../assets/research.png)

Type a topic and press **News** to see what's being published and by whom, free from Google News. **In chat** the tab also has **Videos** (the ranking YouTube videos) and **Trend** (whether Google Trends interest is rising, falling or flat). Those two are paid DataForSEO lookups, kept for 20 days, and the cost is shown once they have run. In the browser, ask Claude to run them.

## Research

Open **Research** at the foot of the browser menu. It holds 52 reports, 33 of them free, plus your saved keyword and outreach lists. Most work for one of your sites, and the ones marked "any" also take a keyword or a site that isn't yours. Type a keyword or a domain into **Look something up**, or use **Find a report**.

**Prices.** A free report has a **Build it** button. A paid one has **Check the price**, which costs nothing: it lists what will be bought and the most it can cost. DataForSEO charges that to your account there. A price is good for one run within 15 minutes, and runs count towards the same monthly budget as the portfolio. Every answer is saved, so opening it again is free. **Get new figures** asks for a new price.

**In chat.** Claude can run these reports too. Ask *"what should I do next on mysite.com?"* or name a report. The `research` tool lists them, gives the price of a paid one and runs it once you agree, and the result appears under **Recent research**. Reports that read a file, and anything that tells Google or Bing something, stay in the browser.

### Your plan

| Report | Question it answers | Works from |
|---|---|---|
| What to do next | What should I write, fix or merge next? | Everything held for the site, best return for your time first. Free |
| Topic map | What should this site cover? | Search Console and your crawl. Free |
| Features to win | Which search features could you win? | DataForSEO, Google's results, your crawl. Paid |
| Facts to check | Which facts on my pages may be out of date? | Prices, versions, dates and requirements on your pages. Listing them is free. Checking them uses your own `GEMINI_API_KEY`, which Google bills, and compares them with the sources your pages link to |
| Saved lists | What am I working on? | Keywords you saved, up to 2,000 a list |
| Outreach lists | Who do I want to contact, and why? | Rows you saved, with a status and your note. Nothing is sent |

**Grouping a saved list.** Two searches go together when at least 3 (or 4) of Google's first 10 results are the same page, and every pair in a group must pass. Pages that rank for more than 40% of a list are left out of that count, unless two searches share half their results. Google hides most result addresses, so pages are matched by address where it is known, and by site and title where it is not. A group's page is the one Google already shows for its searches, else one whose title or heading matches, else a new page. A page you choose yourself is kept when you group again. Grouping by wording is free and less reliable.

### Keywords and sites

| Report | Question it answers | Works from |
|---|---|---|
| Keyword overview | Is this keyword worth targeting? | Any keyword. DataForSEO, Google's first page, Google Trends if ticked. Paid |
| Keyword ideas | What else do people search? | Any keyword. Paid |
| Questions | What do people ask? | Any keyword. "People also ask", and searches worded as questions. Paid |
| Results page | Who ranks and why? | Any keyword. Google's results and who the AI Overview cites. Paid |
| Keyword gap | Where do rivals rank and we do not? | Any site against up to four competitors. Paid |
| Domain overview | How visible is this site in search? | Any site. Traffic is an estimate. Paid |
| Competitors | Who competes in search? | Any site. Paid |
| Top pages | Which pages win search traffic? | Any site. Traffic is an estimate. Paid |

### Audience

| Report | Question it answers | Works from |
|---|---|---|
| Audience | Where is this topic talked about, by whom, and in what words? | Any topic. Up to 40 Google searches, YouTube, Google News, podcasts and Wikipedia reader paths. Paid |
| Compare audiences | Which sources do two or three topics share, and which belong to one? | Saved Audience results. Free |

"More than usual" compares how often a site shows for your topic with 40 ordinary searches, such as recipes and weather. The first run in a country buys those 40, and they are kept for 180 days. Under three searches there is no figure. Wikipedia reader paths download a file of up to 450 MB once a month, only if you tick them.

### Stories and PR

| Report | Question it answers | Works from |
|---|---|---|
| Stories to react to | What is in the news that we could add something to? | Sites and feeds you name, Google News and official newsrooms. Free |
| What publications cite | What do publications in my field link to as sources? | 10, 25 or 50 recent articles from each publication, where robots.txt allows. Free |
| Cited pages to beat | Which pages that others cite are dead, old or weak? | A saved "What publications cite" result. Free |
| Pages worth pitching | Which of my pages could a publication use? | Your crawl. Free |
| Story calendar | What is coming up that a story could be tied to? | Public holidays, awareness days, shopping dates, UK statistics releases and your busiest months. Free |
| Competitor coverage | Who has started linking to or writing about my competitors? | DataForSEO backlinks (about $0.03 a competitor) and Google News. Paid |

Start with What publications cite: it feeds Cited pages to beat, and its writers can be saved to an outreach list. The checks read words, not meaning, so open a page before you tell anyone it is wrong. World news from GDELT is off by default because it often refuses to answer. Alerts are off until you give a webhook address on a stories result. They read your sites and the official newsrooms, not Google News, and need the dashboard or Claude to be running. No outreach message is ever sent from here.

### Links

| Report | Question it answers | Works from |
|---|---|---|
| Links won and lost | Which sites started linking, and which stopped? | Any site. DataForSEO backlinks, then the linking pages. Paid |
| Pages with the most links | What earns links here, and which linked pages of theirs are broken? | Up to five sites. DataForSEO backlinks. Paid |
| Mentions without a link | Who writes about me but does not link? | Google's results, then each page. Paid |
| Google's list of links | Which links does Google itself know about? | The export from the Links report in Search Console. Free |

- *Links won and lost* opens the pages that dropped a link. Some still have it, some pages are gone, and some took the link off: only the last kind is worth a message.
- *Pages with the most links* checks which pages are broken today. Tick the box to list who links to the strongest five.
- *Mentions without a link*: if your name also means something else, the pages on your subject come first, and you can add a word the page must also say.
- *Google's list of links*: add "Latest links" for the linking pages and "Top linked pages" for your own. Google gives a sample, so a site missing from a newer file is never called lost.

### Crawl

| Report | Question it answers | Works from |
|---|---|---|
| Your site by section | Which parts of my site earn their keep? | Your crawl and Search Console. Free |
| What crawlers read | What do Google and the AI crawlers really ask my server for? | Your server or CDN's access log. Free |
| Staging against live | Will the new version of my site lose anything Google relies on? | Both copies of the site. Free |
| Pull data from pages | What does each of my pages say for price, author, date or anything else? | Your pages. Free |

- *Your site by section* starts from your biggest folders. To name your own, write one a line, such as `Guides = /guides/*, /how-to/*`. A `*` stands for anything, and a page counts in the first section it fits. The Section box in Crawl, in Issues & fixes and above Research tables of your pages then uses the same names. Summary and Search performance always cover the whole site.
- *What crawlers read* counts a crawler as real only when its address is in the list its owner publishes. Where there is no list, it says "not checked". If every Googlebot looks fake, your log is recording the address of a service in front of your site instead of the visitor's.
- *Staging against live* accepts a canonical pointing at either address. A noindex on staging is fine as long as it goes before release. It reads the HTML each server sends, so text added by scripts is not compared.
- *Pull data from pages* takes one value a line: `Price = .price` for text, `Author = meta[name=author] @content` for an attribute, `Reviews = .review @count` to count, or `SKU = /"sku":"(.+?)"/` for a pattern in the source.

### Search Console

| Report | Question it answers | Works from |
|---|---|---|
| Did a change work? | Did the pages I changed do better than the ones I left alone? | Search Console. Free |
| What happened when | Which Google updates and changes of mine line up with my clicks? | Search Console, Google's list of updates, your notes. Free |
| Dropped by Google | Which pages left Google, or had their address replaced? | Search Console and URL Inspection. Free |
| Where clicks are heading | How many clicks can I expect if nothing changes? | At least 26 full weeks of Search Console. Free |

- *Did a change work?* compares the two groups in the eight weeks before the change and up to twelve after. It also takes 400 groups of untouched pages of a similar size and counts how often they moved as much. At 5 in 100 or fewer, it calls the change real. It needs two full weeks after the change and 30 clicks before it.
- *What happened when* marks Google's announced updates and your own notes on your clicks.
- *Dropped by Google* gets better if you press **Check indexing** now and then, because each check is compared with the one before.
- *Where clicks are heading* tries three simple guesses on your own past, uses the one that missed by least, and draws the range from how far it missed.

### Connections

| Report | Question it answers | Works from |
|---|---|---|
| After the click | What do visitors from Google and AI assistants do on my site? | Your Google Analytics. Free |
| Speed test | Which of my busiest pages are slow, and what would help most? | Google PageSpeed Insights, up to 25 pages. Free |
| Bing and Copilot | What does Bing show and Copilot cite that Google does not? | An export from Bing Webmaster Tools. Free |
| Tell Bing what changed | Which changed pages should Bing read again? | Your last two crawls. Free |

- *After the click* reads Google Analytics with the service account that reads Search Console. Turn on **Google Analytics Data API** in its Google Cloud project, then in Analytics, under Admin, Property access management, add its address as a **Viewer**. Type the property number, digits only.
- *Speed test* uses your `CRUX_API_KEY`. Turn on **PageSpeed Insights API** in that key's project, and allow the key to use it. The audit's speed check uses the results too.
- *Bing and Copilot* reads one export at a time from AI Performance or Search Performance, and deletes it once read.
- *Tell Bing what changed* can send new, changed and removed pages to Bing, Yandex, Seznam and Naver through IndexNow. Google does not use it. Put the key file on your site first. Nothing is sent until you tick the box and press the button, 50 pages at a time.

### Site plan

| Report | Question it answers | Works from |
|---|---|---|
| Site plan | How should my pages be organised, and which should stay? | Your crawl and Search Console. Free |
| Links to add | Which of my pages should link to each other, and in which sentence? | Your crawl. Free |
| Topic coverage | What is there to say about a subject, and what have I left out? | Wikidata, Wikipedia headings and your pages. Search volumes are paid and optional |
| Wikipedia clicks | How many people read about my subjects on Wikipedia, and what do they click next? | Wikipedia's published reader clicks, one month at a time, and Search Console. The first run downloads up to 450 MB. Free |
| Seasons | When does interest in my subjects rise each year? | Several years of Wikipedia article views. Free |
| Lost pages | Which old pages of mine had value and now fail? | Internet Archive, Search Console and stored backlinks, then your site is asked for each. Free |
| Filter pages | Which filters of my shop deserve a page of their own? | Product markup, category links and Search Console. Search volumes are paid and optional |
| Brand check | Can search engines tell who we are? | Your home page markup, the profiles it links to and Wikidata. Free |

*Site plan* shows your pages in sections, now and as proposed, each marked keep, improve, merge, split or decide, with new pages marked create. It proposes how pages should link to each other, not new addresses, because changing an address costs a redirect and some of its links. Sections and their names are worked out on your computer from what the pages say, so move a page if it reads better elsewhere. A new page is only proposed when there are searches behind it.

### By industry

| Report | Question it answers | Works from |
|---|---|---|
| Merchant Center | What stops my products from showing on Google? | Google Merchant Center, read only, beside your crawl. Needs setting up once. Free |
| Job listings | Which jobs are open, which should close, and what does Google need to know? | Your crawl and Search Console. Free |
| Google traffic by type | How much comes from Discover, Google News, images and AI answers? | Search Console, with the last three days by the hour. Free |
| Authors and old articles | Whose articles bring people in, and which old ones need work? | Your crawl and Search Console. Free |
| AI crawler rules | What may AI companies take from my site, and is that what I want? | Your robots.txt and home page. Free |

**Telling Google about jobs.** Job listings can send new and removed job pages to Google's Indexing API, which Google allows only for job pages. Nothing is sent until you tick the box and press Send. Before the first time:

1. In the Google Cloud project that holds the service account, turn on **Web Search Indexing API**.
2. In Search Console, under Settings, Users and permissions, make the service account's address an **Owner** of the site.

Each page is read again just before it is sent, and skipped if it has changed. You send 25 at a time, and Google takes 200 a day.

**Setting up Merchant Center.** It uses the service account that reads Search Console. The page finds the first step that is missing and says what to do. The steps:

1. In the Google Cloud project that holds the service account, turn on **Merchant API**.
2. In Merchant Center, under Settings, Access and services, add the service account's address. Give it Admin for now.
3. Back in the page, type the address of an Admin of that Merchant Center and press **Send it to Google**. Google requires this contact once per project.
4. In Merchant Center, lower the service account to read only, plus Performance and insights.

Only the third step writes anything, and only when you press the button. Prices and stock are compared with the markup on your pages. Your last crawl finds the pages to look at, and up to 200 that look wrong are read again in each run. A page that could not be read again is marked "not confirmed" and left out of the headline. Google offers benchmarks, best sellers and competitor figures only to some accounts, and each table says when Google refused.

### AI answers

| Report | Question it answers | Works from |
|---|---|---|
| AI winners and losers | Which of my pages do Google's AI answers show more, or less? | Search Console, this month against last. Free |
| AI follow-up searches | What does ChatGPT look up to answer your customers? | ChatGPT, asked through DataForSEO. Paid |
| Gaps in AI Overviews | Where is Google's AI answer weak? | Google's results: skipped questions, figures with no source, old sources and wrong-country prices. Paid |

## Settings

Open **Settings** at the foot of the browser menu. From top to bottom:

**Site profile.** Say what kind of site it is, which countries it serves, its brand names, its competitors and its topics. Audits leave out checks made for other kinds of site, searches with your brand names count as branded, and Research offers your competitors and country first.

**Refresh by itself.** Choose a site, a day, and every week or every month. On that day it syncs Search Console, crawls the site, checks indexing and runs the audit. It is off until you turn it on, and it never makes a paid lookup. It runs only while the dashboard or Claude is open. If the computer was off on the day, it catches up once. If a refresh is cut off, it tries once more an hour later.

You can add a webhook address from Slack, Discord, Teams or your own tool to get a short summary when it ends: clicks, site health, new and fixed findings, and the three things most worth fixing. Press **Send a test** first.

**Keys.** This lists every service the console can use, whether its key is set, and whether it works. Press **Check** beside one, or **Check all**: each is one free call, and nothing is checked until you press. DataForSEO shows the credit you have left, and Search Console shows how many properties the key can read. A key is never shown.

**Where to add a key** gives you the line to copy and the file to put it in. [Getting started](getting-started.md#where-to-add-a-key) has the same steps.

**Reading your pages on this computer.** Two small text models compare what your pages say with what people search for. The card says whether they are installed, gives the command that adds them, and has a **Test** button. Your text is not sent anywhere. What to do next, Links to add, Site plan, Topic coverage and the AI answer reports use them. So do `score_passages`, `find_duplicates` and `draft_content`. The add-on is about 470 MB, and the models are another 175 MB the first time. Everything else works without it.

**Free data sources.** The public services the console reads at no cost, what each is for and when it was last used. Switch off any you would rather not use.

## Exporting: `export_report`

> Export the report for mysite.com

This writes the dashboard, with its data and charts, to a single HTML file in your reports folder. The tool gives you the path. Open it in any browser, attach it to an email or hand it to a client: the recipient needs nothing installed. It's a snapshot, so export again after a refresh when you want current numbers. `theme` gives you light or dark.

> Export an A4 report for mysite.com

`format: "a4"` writes a printable report as HTML, and as a PDF when Playwright is installed. Without it, open the HTML and print to PDF. After *"audit my site"*, Claude writes an SEO audit and a content audit in chat and then offers you this PDF. It holds, in order:

1. **Commentary**: Claude's written audit, marked as Claude's, when it wrote one for the latest audit.
2. **Search performance**: clicks by month, branded search, page movers, the site by section and searches just off page one.
3. **What to fix first**: the same first five as the dashboard, findings by area, and what slows the pages down.
4. **Content**: pages to refresh, searches worth more clicks, pages competing with each other, and subjects with no page in the top ten.
5. **In its market**: this domain's DataForSEO figures. No other domain is named.

Every number names its source and period, and estimates are labelled as estimates.
