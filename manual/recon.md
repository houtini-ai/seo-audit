# SEO Recon: why a page is losing, and what to do about it

An audit tells you what is wrong on a page. Recon answers a harder question: **why is this page losing, and is it even a content problem?** It takes your striking-distance pages (the ones ranking just off the top), pulls the live Google results for each, reads whether the **AI Overview** cites you and checks what your own crawl says about the URL. Then it gives each page a verdict. *"You rank, but the AI Overview won't quote you"* calls for corrected facts, which is a much smaller job than a rewrite.

Recon runs on demand and costs a little, because each page needs a live results page. You get back a prioritised to-do board you can annotate, and you can measure again after you ship the fix.

> **Needs a DataForSEO key.** Each page is a paid call of about $0.006, which DataForSEO charges to your account there. Asking for it runs it: ask what it would cost if you want the total first. Fetching competitors' pages needs no key. See [getting-started.md](getting-started.md#environment-variables).

## The one prompt

> Run content recon on mysite.com

Recon picks your striking-distance pages for you. It takes each page's top query over the last 28 days, keeps those at position 3-15 with at least 300 impressions (`minImpressions`), and starts with the most impressions. A batch is five pages unless you set `limit` (up to 50).

It runs as a background job, so you get a job id straight away and Claude checks it with `check_sync_status`. A page takes from a few seconds to a couple of minutes, because each needs a page fetch and a live results page, one at a time. Each page is saved as it completes, so `recon_todos` shows results even mid-run.

You can also aim it:

> Run content recon on the top 10 pages for mysite.com, location United Kingdom

> Run content recon on these two URLs: mysite.com/best-running-shoes and mysite.com/buying-guide

Pass `location` to match where your impressions come from. Rankings differ by country, and without it a UK site is read against US results. Pass `urls` to choose the exact pages. A URL needs Search Console data in the last 28 days, because recon reads its top query from there, and one without any is skipped.

## How it works

For each target page, recon does four things:

1. **Fetches your live page** with the crawler's extractor: headings, JSON-LD types, whether it carries Product or Review markup, and its `dateModified`.
2. **Pulls the live Google results** for the page's top query, 20 organic results deep. From that it reads where you rank, whether the AI Overview cites you, who it does cite, and whether there's a video pack.
3. **Checks the crawl.** Search Console keeps reporting impressions for a URL long after it's been canonicalised away or set `noindex`. If the crawl says the page can't rank, that overrides everything else.
4. **Judges cannibalisation across the whole topic**, because pages often compete under different phrasings that a single query would miss.

### The verdict matrix

The verdict comes from where you rank, crossed with whether the AI Overview (AIO) quotes you:

| Verdict | What it means | What to do |
|---|---|---|
| **defend-and-deepen** | You rank in the top 5, and the AIO cites you, there is no AIO, or its citations couldn't be read | You're winning. Deepen the page to become the primary source. |
| **accuracy-or-freshness** | You rank in the top 5 but the AIO does **not** cite you | Google ranks you but won't quote you, which points at the accuracy or freshness of your facts. Make them current, correct and marked up. No rewrite needed. |
| **consolidate-weak-page** | The AIO cites you but you rank below the top 5 | You have something quotable on a weak page. Consolidate and strengthen it. |
| **competitive-gap** | You rank below the top 5 or not at all, and you're not cited, there is no AIO, or its citations couldn't be read | Compare the page with the competitors that rank. |
| **page-cannot-rank** | The crawl says the URL isn't indexable (noindex, an error, a redirect, blocked by robots.txt) or its canonical points elsewhere | Its Search Console history belongs to another page. Resolve that first, because content work here is wasted. |

`accuracy-or-freshness` is usually the most useful verdict: the page already earns the ranking, and the fix is small.

### What it says when it can't tell

- **Every Search Console figure carries its 28-day window.** Read against an all-time number, a 28-day one looks like a decline when it isn't.
- **`organicRank: null` means "absent from the top 20 organic results".** Rank 21 and rank 80 both come back as null.
- **`aioCitesUs: null` means unknown, never "not cited".** Google loads some AI Overviews late or hides a source behind its own redirect. Recon asks for both to be resolved, and says so when they aren't.

## The data you get back

For each page, the result holds:

- **The verdict and its reason**, such as *"You rank organic #4 but the AI Overview does NOT cite you (checked 7 references) - a data-accuracy or freshness signal."*
- **Your live organic rank**, your average position in Search Console and your impressions. For pages recon picked itself, it also says whether the position slipped against the 28 days before.
- **The AI Overview**: present or not, and whether it cites you, doesn't, or is unknown.
- **Whether there's a video pack.** If Google is showing video, some of your lost clicks are down to format.
- **The opportunity**: the clicks you'd gain in 28 days if the page moved from where it is to a realistic target. It uses your own site's click rates where there is enough data, and the published ones where there isn't. To-dos are then ordered by that figure, adjusted for the verdict, so a page with room to grow comes before a #4 page near its ceiling. It says whether the position came from the live results or from Search Console.
- **Your page's facts**: whether it carries Product schema, its `dateModified`, and how many to-dos were written.
- **A readable summary** of the whole run. It names any group of your own URLs that compete on the topic, and on how many queries.

In the dashboard, the **AI visibility** tab shows rank and citation for each search checked. The Excel download holds the to-dos, the content studied and earlier readings.

### Optional: read the competitors too

Add `scrapeCompetitors: true` and recon also fetches the pages that beat you, as text. These are the organic results above you and the pages the AI Overview cites. It is free and needs no API key.

- **Reddit** threads come from Reddit's own `.json` (the post and the top comments), with the plain page as a fallback.
- **Other pages** are fetched the way a browser would. `crawlAs: "googlebot"` sends the request as Googlebot instead.
- **Video** (YouTube, TikTok, X, Vimeo and similar) is listed for you to watch, because a video page has no readable text.

`competitorLimit` (default 5, maximum 12) caps how many are fetched. Videos don't use up a place. Whatever isn't fetched is listed as skipped, so you always see the full set. Sites behind a Cloudflare challenge can't be fetched and come back as an error. If one of those is important, paste its copy into the chat and Claude will compare it with the rest.

## The to-do board: recon, research, track

1. **`recon_targets`** gives each page its verdict and writes the to-dos it can prove:
   - missing Product or Review schema on a commercial page
   - facts to update on an accuracy-or-freshness page
   - a `dateModified` more than 90 days old
   - pages that compete with each other
   - a video, where Google favours video
   - a research to-do to compare the page with its competitors

   A page-cannot-rank page gets just one: resolve the duplicate or make it indexable. Each to-do keeps the page's rank and citation at the time, so you can measure the fix later.

2. **`save_recon_todo`** writes the research back. After Claude has compared the competitors with your page, it saves the content gaps and original angles against that page. They sort on the same scale as the rest.

3. **`recon_todos`** is the board. Without an id, it lists the to-dos grouped by page, each with its verdict. With an id, it updates one: move its status through open, researching, drafted, shipped or dismissed, and add dated notes as you work.

When a fix is live, mark it shipped and measure again. `remeasure: true` fetches the live results (about $0.006, never from the cache) in the same country as the first reading, and records whether you gained the citation or moved up.

> Show me the recon to-dos for mysite.com

> Mark recon to-do #14 as shipped and re-measure

## What it costs

Each page is about $0.006, so a 10-page recon is a few cents. That covers two pages of Google results, a check for poisoned results and a small surcharge when an AI Overview loads late. DataForSEO's answers are kept for 20 days, so running the same pages again in that time is free. Fetching competitors' pages is always free.

**Poisoned results.** Google serves some automated traffic a normal-looking results page with the organic results swapped for unrelated domains. Read as it stands, that makes a page ranking #4 look absent. Recon asks DataForSEO to check every page against Google's Web mode and restore the organic results when that has happened. A restored rank can differ from a normal one by a few places, so recon marks it. The AI Overview is not repaired, so its citation is reported as unknown. When you measure again, recon warns you if the two readings came from different modes.

## When to reach for it

Run the audit and the dashboard for the broad picture. Reach for recon when a **specific page is slipping** and you want to know which job it needs: refresh the facts, merge a duplicate, close a coverage gap, or leave it alone because the results are all video.

See also: [competitive.md](competitive.md) for the wider DataForSEO workflows, and [tools.md](tools.md) for every input of `recon_targets`, `save_recon_todo` and `recon_todos`.
