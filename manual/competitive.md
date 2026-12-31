# Competitive analysis with DataForSEO

Everything in the core audit runs on your own Search Console data and your own crawl. But Search Console can only describe searches where **you already appear**. To ask how big a market is, who you compete with or what they rank for that you don't, you need third-party data.

That's what the DataForSEO integration is for. Together these tools cover most of what I used to open a paid SEO suite for: the organic overview, top pages, ranked keywords and the content gap. They run in the same conversation as your audit and join to your own data.

[Link intersect](#link-intersect-link_intersect) has a second, optional service behind it: **Majestic**, for Trust Flow and Topical Trust Flow. DataForSEO's authority score is the wrong one to sort link prospects by. The same key also adds Trust Flow to your own backlinked pages in `pull_backlinks`.

You can use all of this from chat, as below. The browser dashboard's **Research** has forms for the same questions, such as Keyword gap, Domain overview, Competitors and Top pages, with the price shown before anything runs. See [Research](dashboard.md#research).

## Setting up DataForSEO

[DataForSEO](https://app.dataforseo.com/?aff=5a26ffe8-1cee-437e-ac44-b612ed76e955) is a pay-as-you-go API: no subscription for the core APIs, no seat licence. You register, top up a balance, and calls draw it down at fractions of a cent to a few cents each. Then copy the **API login** and **API password** from the [API Access](https://app.dataforseo.com/api-access) tab of their dashboard. DataForSEO generates these, and they differ from the login you sign in with. Put them into the MCP config:

```json
"env": {
  "DATAFORSEO_USERNAME": "your-api-login",
  "DATAFORSEO_PASSWORD": "your-api-password"
}
```

Stuck on the account side? DataForSEO runs a 24/7 live chat in their dashboard; see [Account, credentials and getting help](dataforseo.md#account-credentials-and-getting-help).

The full config is in [getting-started.md](getting-started.md). **Backlinks has to be activated separately** from the SERP, Keywords and Labs APIs on DataForSEO's side. Until it is, `pull_backlinks` and `link_intersect` stop with a message saying so.

## What it costs

DataForSEO charges your account there for each lookup. Nothing goes through Houtini.

- **Calls happen when you ask a question that needs one.** The one scheduled exception is the portfolio refresh, which is off until you agree to a schedule and a monthly budget cap.
- **Asking is the yes**: a paid lookup runs when you ask for it, and the reply says what it cost. Ask what it would cost and you get the price only. An answer you already have comes straight back, free.
- **Every response is cached for 20 days** (`DATAFORSEO_CACHE_DAYS` changes that). Ask the same question twice in a fortnight and the second answer is free.
- **Live responses show what the call cost**, and cached ones say "cached".
- **Tools that make several calls have a limit.** `topic_gaps` makes four Labs calls at most, `market_sizing` one per domain (five at most), and `recon_targets` one results page per page in its batch (five by default).
- **`page_lighthouse` takes one URL at a time**, because each run is a full Lighthouse test and takes 20 to 120 seconds. The Speed test in Research is free and uses Google's own.
- **Majestic bills separately**, in its own units, and only when `MAJESTIC_API_KEY` is set. `link_intersect` uses roughly one unit per prospect (100 at most by default), and `pull_backlinks` looks up your most-backlinked pages (500 at most per pull). Both are cached for 30 days. Details are in [the Majestic section](#the-directory-problem-and-the-majestic-fix) below.

What a month costs depends on how curious you are. A monthly budget holds every paid lookup to a limit: ask Claude to set one.

## The competitive workflows

### Every domain at once: the portfolio

> Show my portfolio · Watch rival.com and rival2.com as competitors · Refresh my SEO Console portfolio

`domain_visibility` answers "how is this one domain doing?". The [portfolio](portfolio.md) answers it for every domain you care about at once:
- your own properties, added automatically, with their measured Search Console clicks
- the competitors you add, with DataForSEO's estimates: keywords, traffic, referring domains, Domain Rank and AI mentions

**Your sites in context:** group a set of competitors and the domain overview shows traffic share among them. The weekly tier costs cents for the whole list; the monthly history is about $0.68 a domain.

### The organic overview: `domain_visibility`

Monthly ranking-keyword counts, position distribution (1-3 / 4-10 / 11-20 / 21-100) and estimated traffic volume for **any domain or subdomain** - yours or a competitor's, no Search Console access needed. You get a month-by-month table with a trend verdict, for 12 months unless you ask for more (up to 24).

> Show visibility over time for competitor.com
> Is rival.co.uk growing or declining in the UK market?

Point it at your own domain too, to see what your competitors see.

### Their best content: `top_pages`

Any domain's top organic pages by estimated traffic, with ranking-keyword counts and top-3/top-10 splits. Use it to learn where a competitor's traffic lands and which kinds of page earn it. It lists 25 pages unless you ask for more (up to 100).

> Top pages on competitor.com
> What are rival.com's twenty biggest organic pages?

### What anything ranks for: `ranked_keywords`

Every keyword a target ranks for, scoped however you like: a whole domain, a subdomain, one URL (`scope:url`), or a subfolder (`scope:folder` with `folder:"/blog/"`). Each row has the position, volume, estimated traffic, ranking URL, keyword difficulty, search intent and SERP features. You get 50 rows unless you ask for more (up to 200).

> What does competitor.com/blog/ rank for?
> What does this exact page rank for: https://rival.com/best-widgets

**The AI Overview view.** Set `aioOnly:true` and the same tool returns only keywords where the target ranks **and the SERP shows a Google AI Overview**. Run it on yourself to see where AI answers sit above your results; run it on a competitor to see theirs. This data doesn't say who the Overview quotes. To check that, take the short list to a live SERP call per keyword (recipe 1 in [composition.md](composition.md)), or run content recon, which reads the citations for each page it analyses.

> Which of mysite.com's keywords show an AI Overview?

### Who you compete with: `competitors_domain`

Domains competing for your organic keywords, ranked by how many keywords you share. Use it to choose the competitors for the gap work below.

> Find competitors for mysite.com in the UK

### The page-level gap: `page_intersection`

Keywords that specific competitor pages rank for and yours doesn't. Competitor URLs take wildcards (`https://rival.com/guides/*`), and you pass your own page(s) to subtract. Use it when you're planning one page against theirs.

> Content gap: what does rival.com/buying-guide rank for that my /guide doesn't?

### The strategic gap: `topic_gaps`

What should this site cover to be seen as expert in its space? The tool takes up to 1,000 keywords from each competitor, and removes every query you already appear for in Search Console and every topic your pages already cover (title, H1, slug). It groups what's left into topics and ranks them by search volume × how many competitors rank there. Each topic names the owning competitor, an example of their winning URL, and your nearest existing page to build from. Name up to three competitors, or let it pick the top two by shared keywords.

> What topics should mysite.com cover? Compare against rival.com

`suggest_pages` is the free companion: it works from the searches Google already shows you for, and `topic_gaps` finds the ones it doesn't. Run both to plan a quarter's content.

## The supporting keyword tools

- **`keyword_volume`** - monthly volumes, CPC and competition for up to 700 keywords, to size a topic before you write.
- **`related_terms`** - People Also Ask questions and related searches from a live SERP.
- **`search_intent`** - whether each keyword is informational, navigational, commercial or transactional, for up to 1,000 keywords. Pass your `siteUrl` to persist the labels, which switches on the intent-vs-pagetype-mismatch audit check.
- **`page_lighthouse`** - lab Core Web Vitals for one URL. Pass `siteUrl` to persist, which switches on high-yield-cwv-fail.
- **`pull_backlinks`** - your backlink profile with a live status check on every linked page, so backlinks pointing at 404s become `backlinks-to-404` findings, and `triage_404s` folds them into a paste-ready 301 map. Needs Backlinks activated, as above.
- **`link_intersect`** - the domains that link to your competitors but not to you. Needs Backlinks activated. Covered in full below.
- **`track_ranks`** - the monthly rank-distribution history that gives the dashboard's visibility chart its time axis. About $0.21. `refresh_property` adds it when you ask for it (`ranks:true`).

## Market sizing: `market_sizing` and `serp_features`

**`market_sizing`** takes your domain plus up to four named competitors, pulls up to 1,000 keywords for each and combines them. You get the total monthly demand, each domain's share of voice (its share of estimated traffic) overall and per topic, and who leads each topic. It's the table to open a new project with: how big the market is, who owns it and where to start.

**`serp_features`** takes your own top keywords by volume and measures how many carry each SERP feature, such as AI Overviews, snippets, People Also Ask and video. It weights them by search volume and splits them by whether you already rank on page one. Use it to answer "how much of my market gets its answer without a click?". Both fill cards on the dashboard's Opportunities tab.

> Size the market: mysite.com vs rival1.com and rival2.com
> What's our AI Overview exposure?

## Link intersect: `link_intersect`

This answers the outreach question *what links do our competitors have that we don't?* It works for a single company too. One DataForSEO call, up to about $0.035, returns the domains that link to your competitors but not to you. Name the competitors yourself (up to 20), or leave them out and it finds your top ones first with one more call.

It pulls 300 domains (`poolLimit`), starting with those that link to the most competitors, drops those with a spam score over 30 (`maxSpamScore`), and keeps the top 100 (`topN`). For each you see how many of the competitors it links to, its domain trust, its worst spam score, whether the link is followed and what kind of link it is. **Followed links come first, then domain trust.**

> Link intersect for mysite.com vs rival1.com, rival2.com
> What links does rival.com have that we don't?

**Keeping it fresh.** The list is stored with the property and shown on the dashboard's Links tab. Competitors keep earning links, so `data_storage` shows when it was captured and marks it as likely stale after 20 days. Running `link_intersect` again replaces it, and the earlier readings stay in the Excel download.

### The directory problem, and the Majestic fix

DataForSEO's domain rank measures how many links a domain has. Directories, aggregators and syndicated-press domains have plenty, so they rise to the top of a prospect list, and none of them are any use to pitch.

Set an optional **`MAJESTIC_API_KEY`** and each prospect gets two scores from [Majestic](https://majestic.com), a long-running index of the web's links:

- **Trust Flow (0-100)** - authority passed on from a set of trusted sites. It measures who vouches for a domain. In testing, a domain DataForSEO ranked 227 came back with a **Trust Flow of 0**.
- **Topical Trust Flow** - what that authority is *about*, as ranked topics (`Recreation/Autos`, `Computers/Internet`, and so on). A Trust Flow 45 domain in your topic is a better prospect than a Trust Flow 60 domain in someone else's, and this shows you which is which before you write the email.

With the key set, followed links still come first, and within them the list **sorts by Trust Flow**. The `Domain trust` column becomes `Trust Flow`, and a `Top topic` column shows each prospect's leading topic. If you still see `Domain trust`, no prospect was scored. Usually the key isn't reaching the server: add it to the `env` block, then fully restart the client. Otherwise Majestic returned an error or nothing for those domains.

```json
"env": {
  "DATAFORSEO_USERNAME": "your-api-login",
  "DATAFORSEO_PASSWORD": "your-api-password",
  "MAJESTIC_API_KEY": "your-majestic-api-key"
}
```

**What it costs.** Majestic bills roughly one unit per domain looked up. Only prospects that passed the filters are scored, strongest domain trust first, and `enrichLimit` stops at 100 unless you raise it (up to 500). If more prospects qualified than were scored, the response says so, and the unscored ones sit below the scored ones in their followed or nofollow group. Scores are cached for 30 days (`MAJESTIC_CACHE_DAYS`), so running the same intersect again in that time spends nothing.

> Link intersect for mysite.com vs rival1.com, rival2.com, enrich the top 200
> Which of those prospects have Topical Trust Flow in our category?

Majestic is optional. Without it, `link_intersect` still returns the followed-first list.

> Trust Flow and Topical Trust Flow are trademarks of [Majestic](https://majestic.com) (Majestic-12 Ltd). The tool calls the Majestic API with your own key, sending only the prospect domain names it needs scoring (and, from `pull_backlinks`, your own backlinked page URLs); get a key from their [plans and pricing](https://majestic.com/plans-pricing).

## Content recon: why a page is losing

**`recon_targets`** takes your striking-distance pages (each page's top query at position 3-15, most impressions first) or the URLs you name. For each, it reads your live page and the live Google results (about $0.006 a page), and gives a verdict on *why* you're behind:

- **defend-and-deepen** - you rank well, and the AI Overview cites you or there isn't one. Deepen the page to become the primary source.
- **accuracy-or-freshness** - you rank but the AI Overview won't quote you. Correct, update and mark up the facts.
- **consolidate-weak-page** - you're cited on a page that ranks poorly. Strengthen it.
- **competitive-gap** - you rank poorly and aren't cited. Compare the page with the competitors that rank.
- **page-cannot-rank** - the crawl says the page can't be indexed or its canonical points elsewhere. Resolve that first.

It writes to-dos for what it can prove, and `scrapeCompetitors:true` also reads the competing pages, free. **`save_recon_todo`** saves the gaps Claude finds, and **`recon_todos`** is the board where you track them and measure again after a fix. [recon.md](recon.md) covers all of it.

> Run content recon on mysite.com, location United Kingdom
> Save these gaps for /my-page: [ ... ]
> Show my recon to-dos

## Location matters

Most of these tools take a `location`: a name like "United Kingdom" or "Australia", or a numeric code. Set it to the market you compete in, because rankings and volumes differ by country. The default is the United States, except that `market_sizing` and `serp_features` use the country saved for the property. `track_ranks` saves that country when you pass one. Content recon is the most sensitive to it: a page can be outside the top 20 on US results and top 5 on UK ones, and the verdict changes with it.
