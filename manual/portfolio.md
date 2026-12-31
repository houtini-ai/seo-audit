# The portfolio: every domain you look after, on one page

The portfolio is one table for every site you look after and the competitors you watch. It uses data you already hold, plus estimates that DataForSEO charges for. **Every number says whether it was measured or estimated.**

- **Owned domains** come from your Search Console properties, automatically: a Domain property (`sc-domain:`) as soon as it exists, a URL-prefix property (`https://yoursite.com/`) once it has been synced. A database made by crawling a site that isn't in your Search Console (a competitor or research site), or by `pull_backlinks` or `link_intersect` for someone else's site, is not one of them.
- **Watched domains** are added by you: competitors, prospects, clients without Search Console access.

In the browser it's **All domains**, the first entry in the dashboard's domain dropdown, and the page the dashboard opens on once you have more than one property. In chat, ask *"show me the portfolio"* (`get_portfolio`).

## What the table shows

| Column | Source | Notes |
|---|---|---|
| Clicks, 28 days | Google Search Console (measured) | Owned domains only, against the 28 days before |
| Organic keywords, Organic traffic | DataForSEO Labs (estimated) | For the row's country. Traffic is DataForSEO's ETV estimate, not visits you measured |
| Paid keywords and traffic | DataForSEO Labs (estimated) | Behind "Show paid" |
| Referring domains | DataForSEO Backlinks | Root domains |
| Domain Rank | DataForSEO Backlinks, 0 to 100 | DataForSEO's rank, labelled as DataForSEO's. It isn't an industry-standard authority score. The Links tab and `link_intersect` show the same rank on DataForSEO's 0 to 1000 scale, so the two numbers aren't comparable |
| AI mentions | DataForSEO LLM Mentions | How often Google's AI Overviews and ChatGPT name the domain, monthly. ChatGPT data is US-only |
| Audit health | Your latest audit | Owned domains only, out of 100 |

**How the numbers behave:**
- **Change chips** compare the **last complete month** with the month before (Month) or the same month a year earlier (Year). A month in progress is never compared: on the charts it's drawn hollow and marked "to date".
- **Lagging sources:** DataForSEO's Labs history lags a month or two, so each series compares its own latest complete month. The tooltip names the two months.
- **Empty cells say why:** "not fetched yet", "Backlinks API not enabled on the DataForSEO account", "no data at this location", "skipped to stay within the budget". A real zero shows as 0.

**Needs attention** is a fixed rule list, and each flag names its numbers:
- Search Console clicks down 20% or more, from at least 200.
- Estimated traffic down 30% in a month, or 20% two months running, from at least 100.
- Referring domains down 10% or more, from at least 50.
- Domain Rank down 5 points or more.
- AI mentions down 30% or more, from at least 20.
- Audit health down 5 points or more.
- A critical issue that is new in the latest audit, named (compared with the previous audit at the same scope; a check added by an upgrade doesn't count as new).
- The TLS certificate expiring within 21 days, expired, or not trusted.
- Search Console data more than 10 days old, or a last crawl more than 30 days ago.

## The domain overview

Click a domain for its overview. For your own sites it adds your crawl and Search Console data:
- **Search (estimated) beside Search Console (measured):** the two are never mixed. Traffic share compares the domain with the others in its group, or in the portfolio if it has no group, for the same country.
- **AI search:**
  - per platform (AI Overviews, ChatGPT): mentions and AI search volume (searches a month behind those answers) by month, and the domain's pages cited in AI Overviews;
  - for owned sites, a **rank and citation** table and chart from content recon (Claude's study of the results page for one of your keywords). It shows which keywords show an AI Overview, whether your page is cited (yes / no / unknown, never "no" for unknown), and your organic rank;
  - **Top cited pages**, joined to your crawl status and Search Console clicks;
  - **Sources cited alongside**: the other sites those answers cite. They are sources, and may not be competitors;
  - **AI prompt panel** (once you have one): per engine (ChatGPT, Claude, Gemini, Perplexity, Google AI Mode), how many of your prompts' answers mention the domain and how many cite it, the model that answered and the run month, then one row per prompt;
  - not measured by the mentions data: AI Mode, Gemini and Perplexity. The page says so until the prompt panel has measured them.
- **Traffic trend:** estimated traffic and measured Search Console clicks, a chart each.
- **Keyword positions** in five bands (1-3, 4-10, 11-20, 21-50, 51-100), the search-results mix (organic, AI Overview references, featured snippets, local pack), countries, and new and lost referring domains.
- **Top pages by traffic and by links:** for owned sites each URL carries our crawl status, so you can see when a page with many links no longer works.
- **Tracked keywords:** the domain's position on each keyword you track in its country, the change since the previous check, the ranking page, and when it was checked. "Not in top 100" means the check read 100 results and didn't find the domain.

## Refreshing, and what it costs

DataForSEO charges for these figures. Refreshes, keyword checks and AI prompt runs start from chat, and run when you ask for them. Ask what one would cost and you get the price only. The All domains page itself spends nothing: adding or removing a watched domain there is free. The dashboard's **Research** section can run paid reports, and shows each price first.

- **`refresh_portfolio`** runs as a background job and records what DataForSEO charged. Ask what it would cost (`confirm: false`) for the number of calls and the cost of each group of figures. Answers already in the cache cost nothing.
  - **Weekly tier:** current estimates, Domain Rank, referring domains, backlinks, new and lost, and the search-results mix. Most of these calls cover the whole portfolio at once. One domain costs about $0.12, and each extra one in the same country about $0.012.
  - **Monthly tier:** history, countries, top pages, AI mentions, cited pages and sources. These are per domain, about $0.68 each.
- **Measured on a live run (24 October 2026):** 8 domains on the weekly tier cost $0.22. Two domains on the monthly tier cost $1.40.
- **`schedule_portfolio_refresh`** sets a weekly and monthly cadence with a **monthly budget cap**, in two steps: a preview, then `confirm: true`. Saving the schedule is your consent to spend up to the cap.
  - **Where it runs:** in the MCP process, or in the job runner under the Docker gateway. It needs that process to be running: a missed run happens once, at the next start. Two processes never run it twice.
  - **Within a run**, the cap is checked between groups of figures, and a run that would breach it stops and says so.
  - **If the cost grows** more than 25% since you agreed (domains added), the scheduled run is skipped until you re-confirm.
- **Competitor suggestions** (`portfolio` action `suggest`, about $0.015): one DataForSEO Labs call proposes competitors for an owned property in its country, ranked by shared keywords. Runs on request, cached 20 days, and nothing is added until you pick.
- **Keyword positions** (`track_keywords` action `check`, about $0.0175 a keyword): one live Google results page per tracked keyword answers every portfolio domain in that country at once. Runs on request only, never scheduled. Up to 200 keywords per country.
- **AI prompt panel** (`ai_prompt_panel` action `run`, about $0.09 a prompt for all five engines): each of your prompts asked once of ChatGPT, Claude, Gemini, Perplexity and Google AI Mode. Runs on request only, never scheduled; a prompt already answered this month is not asked again unless you say so. Up to 25 prompts per country.
- **One budget for all of it:** these three, and paid Research reports, are recorded with the refreshes and count toward the monthly budget if you set one. So does every other paid lookup. Turning the schedule off keeps the budget: ask Claude to remove it, or to set one without a schedule.
- **The "Copy refresh prompt" button** puts "Refresh my SEO Console portfolio" on your clipboard, to paste into a chat. When the table is open in chat, **Ask Claude to refresh** sends it for you. Either way, Claude quotes before spending.

**DataForSEO needs:** Labs, Backlinks and LLM Mentions. Labs works on any funded account. Backlinks is a separate subscription, and LLM Mentions has to be enabled. One that isn't enabled fails on its own and the rest of the refresh carries on.

## Managing the list

In the browser, open **All domains**:

- To watch a domain, fill in the form above the table (domain, optional group, country) and click **Watch domain**.
- To move a watched domain to another country, use the country picker in its row. The new country's numbers arrive with the next refresh, and the old history is kept.
- To stop watching, click **Remove** in its row.
- To download the table, click **Excel: this table**, **Excel: everything** or **Export CSV**.

In chat, ask in your own words, such as *"watch rival.com as a competitor in the United Kingdom"*. These are the tools and settings behind that:

```text
portfolio                                   list everything (free)
portfolio action:add domain:rival.com group:competitors location:"United Kingdom"
portfolio action:remove domain:rival.com
portfolio action:group domain:rival.com group:prospects
portfolio action:location domain:mysite.com.au location:2036
portfolio action:suggest domain:mysite.com             paid; confirm:false for the price only
portfolio action:add domains:["a.com","b.com"] location:2840   group defaults to competitors
track_keywords action:add keywords:["sim racing cockpit"] location:2840
track_keywords action:check                              paid; confirm:false for the price only
track_keywords                                           latest positions and change (free)
ai_prompt_panel action:add prompts:["What are the best sim racing cockpits?"] location:2840
ai_prompt_panel action:run                               paid; confirm:false for the price only
ai_prompt_panel domain:mysite.com                        mentioned / cited per engine and prompt (free)
```

**Locations:**
- An owned property uses its saved DataForSEO location. Failing that it uses its country domain (`.com.au` is Australia), and failing that the United States.
- A watched domain uses the location you give it.
- Up to 50 watched domains.
