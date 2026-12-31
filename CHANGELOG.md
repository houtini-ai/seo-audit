# Changelog

All notable changes to **@houtini/seo-audit-console**. The format loosely follows
[Keep a Changelog](https://keepachangelog.com); the check registry is the source of truth
(`list_checks` always returns the live list).

Each release is tagged `vX.Y.Z` on the release commit (tagging lapsed between 0.5.1 and 0.13.1; 0.6 to 0.13.0 have no tags). Release steps: bump
`package.json`, `server.json` (x2) and `mcpb/manifest.json`, retitle `[Unreleased]` here, commit as
`chore(release): X.Y.Z`, `git tag -a vX.Y.Z -m "X.Y.Z - <headline>"`, push the tag. GitHub builds and stages it (`release.yml`): approve it on npmjs.com, then publish the draft release.

## [Unreleased]

## [1.8.5] — 2026-12-31

### Security
- **26 fewer packages to install, 104 instead of 130.** The console now asks Google directly, instead of through Google's two libraries. One of the packages they bring in, `node-fetch`, has two known faults and no mended version. Only requests to Google used it. The sign-in goes to Google's own addresses and never follows a redirect.

### Changed
- A Search Console sync stops at once when you cancel it.
- The manual describes the fixes Claude writes as they have been since 1.8.4.

## [1.8.4] — 2026-12-31

### Changed
- **The README explains Claude's "can run code" warning:** what runs, what it reads, writes and sends, and how to remove it. SECURITY.md says what we have tested and what is still a risk.
- **The one-click installer is built on GitHub**, with proof of the commit it came from. The build tools are pinned to exact versions, and CodeQL scans the code.

### Security
- **Pages opened in the optional browser run inside Chromium's sandbox.** On a Linux system that blocks it, the console says what to do and opens nothing.
- **A page, `robots.txt` or sitemap written to do harm can't hold up the program.** Slow patterns are gone, a page that still can't be read in time is skipped and named, and no page can fill the disk with links.
- A site that is on the open internet can't point the crawler or the browser at your own network part-way through.
- Text written by other people (pages, news, competitors) is marked as theirs in what Claude reads, with a rule never to follow it.
- Optional add-ons load only from the console's own folder or your home folder.
- SECURITY.md says that other programs and people using the same computer can open the dashboard.

### Your data is safer
- **A crawl that is cancelled, fails or is cut off no longer replaces your last finished crawl.**
- A full disk or a locked database fails that crawl with the reason, instead of closing the program or losing pages.
- Closing Claude during a crawl no longer keeps the site locked.
- A damaged file of stored answers no longer stops the console from starting: it is set aside, and you are told. The same goes for a data folder that can't be reached.
- An old database that holds two properties can't be deleted for one of them. Deleting a property also takes its schedule and reports, and the question lists them. A delete stops if a job started while you were being asked.
- Moving your data: the advice is to move every file, `~` works, and Claude says so when `SAC_DATA_DIR` decides instead.
- Two folders of one site with similar names, such as `/a/b/` and `/a_b/`, no longer share a database.
- Files you gave a report are deleted even when they could not be read, and unused ones after a day.

### Spending
- **Your monthly budget covers every paid lookup, holds when several are asked for at once, and stays when you turn the schedule off.** You can set one without a schedule. A budget from a schedule you had already switched off is not brought back.
- All domains no longer buys a site's ranking history twice, or stores it for the wrong country.
- A lookup that isn't answered in time says it may still be charged, and counts at its estimate. One that fails part way says what it spent.
- A misspelt input, a blank keyword or a mistyped site is refused before anything is bought.
- An answer you already have is free even when your budget is used up. Asking only for a price never starts anything.
- Paid Research reports no longer fail after a free one has been opened.

### Fixed
- **One faulty page can't end the whole audit.** A check that stops with an error is named, and the rest still run.
- "New" and "resolved" no longer count pages a smaller crawl didn't reach, checks with more findings than are kept, or the same image or file listed under a busier page.
- All domains gets figures for countries where English is not the main language, and `.tech`, `.games` or `.berlin` are not taken for a country.
- A Search Console property for one folder is crawled and judged on that folder only.
- When a site has more pages than the crawl limit, pages with Google clicks come first, and a crawl that left pages out says so. Orphan checks wait for a whole crawl.
- Search and filter pages: the advice no longer suggests blocking them in robots.txt, which can keep them in Google. Product variants are not reported.
- New pages are not proposed without a crawl, and accents no longer hide a page you already have.
- The chat card, the PDF and Claude's facts give the real number of pages, not the first 500. Pages with no impressions and similar faults are all counted, so the health score can drop once on large sites.
- A search is called lost only when Google hardly shows you for it any more, and missing days in Search Console no longer read as a rise or a fall.
- A tracked keyword is "not known", not "dropped out", when Google's results page was cut short.
- URL Inspection no longer shows "Page with redirect" for a page whose http or www twin redirects.
- Backlinks to the http, https and www forms of a page are added together, and www properties cover the whole site.
- Search Console syncs wait for Google's limits instead of giving up after seconds, and say on which days Google reached its 50,000 rows.
- robots.txt groups are read as Google reads them. Pages are not called missing from a sitemap that could not be read.
- "What crawlers read" understands more log formats, and says so when a log doesn't name its visitors.
- A story alert posts nothing after you stop it, and never names your searches. IndexNow notices reach every subdomain with its key file.
- Research says how many lines it left out of a long list, and shows the day Google was really read.
- A missing or unreadable Google key is named, with how to fix it.
- Scoring passages runs in the background, and you can ask Claude to stop the jobs running for a site.
- **Written redirect rules can't take the wrong page with them.** An old address with a query, such as `/?p=123`, gave a rule for the page at its path, which could be the home page. A redirect to the same path gave a rule that loops. Neither gets a rule now, and the reply says why. A destination that is only a guess comes commented out, and a page that errors or asks for a sign-in is never redirected.
- Links that go through a redirect: the reply lists the pages to edit and the address to use, not a rule the server doesn't need.
- Written structured data no longer says a product is in stock, or takes a banner for a logo. Markup with missing fields is corrected by you: the reply names the fields.
- A backslash in a page address or a search could break a table in Claude's answer.

## [1.8.3] — 2026-12-31

- **A new user is shown what to do first.**
  - After Claude lists your Search Console sites, it offers a first audit, or the dashboard once there is something to see.
  - The dashboard's first page lists the sites you can audit, each with a **Run first audit** button. The page follows the audit and opens by itself when your figures arrive.
  - A site with nothing stored says "No data yet" with the same button. It used to say "unknown property".
  - Only sites your own Search Console key can read can be started this way, and it buys nothing.
- **The install guide covers the plugin in the Claude app**, with a picture for each step, and says what to do about "Connection closed".
- **An older Node.js is told apart from a fault.** We said Node 22.12 was enough, but anything below 22.15 stopped at once on "Cannot read properties of undefined". The minimum is now stated as 22.19, and an older one gets a message that says what to install.

## [1.8.2] — 2026-12-31

- **The one-click install works with the Node built into Claude Desktop.** It could not open its database there, so nothing worked unless you had Node 24 of your own and had turned the built-in one off. The database engine now loads in any version.
- **An empty Data directory box means the usual folder.** Some versions of Claude pass the box's own template text, which was taken as the name of a folder.

## [1.8.1] — 2026-12-31

- **Backlinks and ranking history say what they cost** when they finish, as every other paid lookup does.

## [1.8.0] — 2026-12-30

- **Paid lookups in the chat run when you ask for them.** Version 1.7.0 stopped to ask about each one, even at under a cent. Now it runs and the reply says what it cost. Ask what something would cost and you get the price only.
  - "Audit my site" still buys nothing, and a news search still uses free Google News.
  - Going over a monthly budget you have set, and setting up a schedule, still need your yes. The dashboard's Research page still shows each price first.
- **A robots.txt made to do harm can't freeze the server.** One rule with several stars could hold up a crawl, and everything else, for hours.
- **Claude can't move your data folder without your yes.** A page it had read could have told it to, even to a folder on another computer. Ask for a move and it happens as before; if you did not ask, you are asked first. A folder on another computer is always put to you.

## [1.7.0] — 2026-12-30

- **Nothing is bought from DataForSEO without your yes.** In the chat, 18 paid lookups, among them search volumes, competitors' links and "why is this page losing", were bought the moment they were asked for. Every paid tool now gives its price and waits, and an answer already stored still comes back at once, free. The rule sits in the DataForSEO client itself, so a tool that forgets to ask cannot spend.
  - **"Audit my site" is free.** It bought your ranking history (about $0.21) whenever DataForSEO was connected. Ask for it if you want it: `ranks:true`.
  - **A news search uses free Google News** unless you ask for DataForSEO's.
  - **The dashboard inside the chat** shows the price of a keyword, Videos or Trend lookup, with a button to buy it.
  - Lookups bought in the chat now count towards your monthly budget, if you set one.
- **Structured data is checked properly.** The rules were read again on Google's own pages, and the results compared with what Google reports in Search Console.
  - **Two false alarms are gone:** an offer or image described elsewhere on the page and named by its `@id`, and a course with no provider.
  - **Items that were skipped are checked:** the item a page is about, a product group's variants, types written with a prefix or second in a list, kinds of local business, event and app, and a second faulty product beside a good one.
  - **Products in a list are checked**, because Google does: on the sites compared it named 531 listed products with no offer, review or rating, and called every one an error. One line per page says how many.
  - **New rules:** breadcrumb steps, ratings inside a product, reviews that don't say what they review, question, profile and forum pages, app prices and ratings, dates that don't exist, made-up currency codes and negative prices.
  - **Microdata is read** and held to the same rules. A page that has its Product, Organization or breadcrumb in microdata is no longer told it has none. RDFa is still only counted. Crawl again to read it.
  - **JSON-LD whose script type names a character set** is read.
  - **The rules are held against Google's own verdict** (`npm run test:truth:schema`): on 443 pages none is faulted here that Google passes.
  - The first audit after the update leaves the three schema checks out of "new" and "fixed", since your site didn't change.
- **The feature list** ([FEATURES.md](FEATURES.md)) had no row for about 20 features. It has them now, and a test fails when a tool has none.
- **Chart tooltips** round their figures. On the Market tab an estimate read 6.856117994163222.
- **The content opportunities report** lists groups of searches at positions 4 to 20 under Strengthen, as it always said. It also listed those far below.
- **A writing brief no longer claims experience you do not have.** It told Claude to write every site's copy "from someone who owns and uses the gear", in British English. It now follows the page's own samples, and claims use or testing only where the page already does.
- **A dashboard picture to share (`redact=1`) no longer shows figures or the site's name.** It blurred a list of places, and tables added since were not on it: most tables, the AI visibility and Market tabs, All domains, chart scales, and the brand in search queries were readable. It now blurs everything except plain labels and dates, on every screen, and a browser test reads each screen to check. **If you shared a picture made with an earlier version, look at it again.**
- **The DataForSEO sign-up link opens the sign-up page itself.** It is our affiliate link, as before.

## [1.6.4] — 2026-12-29

- **Every figure was checked against its source, and the wrong ones are fixed.** The checks are in `tests/truth`, and each fault has a test of its own.
  - **Site health** counted pages that are gone, redirected or kept out of Google as healthy, so a domain that redirects on every address scored 97. It now covers pages Google may index, plus any other page with a critical or high finding, and gives no score where there are none. **Expect your score to change.** Past audits are scored again the same way where their crawl is still held.
  - **Site totals are Search Console's own.** Clicks, impressions and position for the whole site were its pages added up, which counts a results page once for each of your pages on it: 17% too many impressions on one shop. The next sync fetches them.
  - **Searches just off the first page** were chosen by the position in one stored row, not the average.
  - **A site with 28 to 55 days of data** showed only the clicks Google names a search for, often a fifth of them.
  - **Page movers and falling pages** no longer compare with an earlier period that is only partly held.
  - **Ranking movement** compares the first and last 28 days of the 90. It compared single days, many with one or two impressions.
  - **Internal link share** by kind of page, and the flows between sections, added up a logarithmic score. They are now real shares of PageRank. Run an audit to fill them in.
  - **Crawl depth** is clicks from the homepage. Pages found in the sitemap or Search Console counted as one click away.
  - **Market and Summary** end their 28 days on the same date, so they show the same clicks.
  - **Click rates:** one busy search can no longer hold more than a twentieth of a position.
  - Fewer than 10 clicks before gives the numbers ("fell from 7 to 0"), not a percentage.
  - Also corrected: word counts on pages with charts, images missing one of width and height, pages counted for structured data, hreflang and security headers, redirect chains of one hop, canonicals and sitemap entries that point at a redirect, the priority of out-of-date content, and click rates in `content_opportunities`, which were 100 times too high.
- **A search's position and impressions are now Google's own.** They were added up from rows that also name the page, so a search that showed three of your pages counted three times, at the average of their places. On four sites, 1% to 13% of searches were more than half a place out: one brand search read 3.0 when Google says 1.4. Every sync now also fetches Google's totals per search (`gsc_query_totals`), and top keywords, keyword movement, striking distance, quick wins, the brand split, topic clusters, page ideas, content recon, Research and the Excel file use them. Clicks were right and stay the same.
- **Sync each property once to get them.** The first sync fetches the days you already hold, up to Google's 16 months. Until then the old figures stay, and the audit and the dashboard's data coverage say so.
- A striking-distance finding is now one per search, on the page Google shows most for it. The first audit after the sync leaves the four checks this changes out of the opened and resolved counts.
- `query_data` can read `gsc_query_totals`, and says so when you add up impressions or positions per search from the rows with a page.
- **A crawl stops when a site's firewall refuses everything,** after a minute if it asks for a long wait and five minutes if not. It kept asking every 30 seconds for every page left, which could take days while the screen showed the same few minutes to go. Pages not read are kept as unknown, never as broken, and the result says why.
- **Claude follows every background job to its end and tells you.** Only the full audit asked it to. A crawl, a sync or any other job now says so when it starts and each time it is checked, with a wait that suits the time left. When it ends, Claude is told to say what was read, what was refused or failed, and why. Claude cannot be woken by us once its reply is over, so where it cannot set a timer it tells you to ask.
- **Audits of large sites are much faster when links need counting again:** 18 seconds instead of over 10 minutes on a site with 10,000 pages and 1.2 million links.

## [1.6.3] — 2026-12-28

- **"Audit my site" now runs to the end in Claude Code.** Claude picks the one-command audit, waits for it, opens the dashboard in its browser, writes both audits and offers the PDF. Part of our answers never reached it before, so it often stopped early or used separate tools.
- **The finished card shows its buttons without "Show more".**

## [1.6.2] — 2026-12-28

- **The whole manual is revised:** checked against the code page by page, in plainer words, with new pictures. The README is half its old length.
- **The one-click install for Windows is current again**, attached to the release.
- **Several Claude sessions can start at once on a new computer.** Two of them opening a new database at the same moment could stop one with "database is locked".

## [1.6.1] — 2026-12-28

- **Prices say who is paid.** A Research report's price now says that DataForSEO charges it to your account, and that the answer is saved, so opening it again is free.
- The repo is tidier: setup pictures live with the other pictures, and test data names no real shops or firms.

## [1.6.0] — 2026-12-28

### Click rates from your own results
- **Clicks to gain now use your site's own click rates.** They came from a published curve that gives first place 28%. On the sites we measured, first place really gets 1% to 5%, so the old figures were several times too high. Sites with too little data keep the published curve, and say so.
- **Google's AI answers are part of the sum.** Where Search Console reports enough of them, pages Google's AI shows often are held to a lower rate than pages it rarely shows. The quick wins table shows each search's share. A search whose results page was read here with an AI Overview on it counts as one AI shows often.
- The same rates now price the audit's order of work, What to do next and the content to-dos. A search or page that should have had fewer than five clicks is no longer called under-clicked. The first audit after updating leaves this check out of the opened and resolved counts.
- **An "i" beside an estimate says how it was worked out**, with your own figures.

### Added
- **"Audit my site" is one command.** `refresh_property` now audits what it collected and updates the dashboard, and takes a plain domain. In chat, its progress card turns into the results: site health, Google clicks, serious findings and the first three things to fix, with a button to start on the first one.
- **A written SEO and content audit.** When the audit finishes, Claude gets the facts and writes both: what is happening, why it matters and what to do in what order. It then asks whether you want the PDF. The PDF opens with that commentary, marked as Claude's, and has a new Content section: pages to refresh, searches worth more clicks, pages competing with each other and subjects with no page in the top ten. The commentary is kept with its audit and is in the Excel download.
- **What slows the pages down, by name.** The speed job now opens with the parts to deal with: heavy images, the stylesheets and scripts a page waits for, code from other hosts, slow server answers and large HTML, each with the files or hosts to look at. Below it, what your busiest pages load. It is in the PDF too.
- **[FEATURES.md](FEATURES.md)** lists everything the console does and what each part is for.
- **The PDF opens its fixes with the same first five as the dashboard.**
- **The text models are in Settings.** Whether they are there, the command that adds them, and a button that tests them on your computer. It also says that the models themselves are a second download, about 175 MB, the first time they are used.
- **Claude can run the Research reports.** One new tool, `research`, lists them, says what each needs, gives the price of a paid one and runs it once you agree. Results are saved under Recent research too. Reports that read a file, and anything that tells Google or Bing something, stay on the dashboard.
- **A check for pages longer than Google reads:** it stops at 2 MB of HTML.
- **Wikipedia clicks**, a free report in Research: how many people reach the articles on your subjects from a search engine, what they click next, and what you are shown for. The last results are on Opportunities.
- **Arrows beside positions.** Green for up, red for down, in quick wins, pages, queries, devices and content decay. Small moves get none.

### Nothing you measured is thrown away
- **Every reading is kept** for AI readiness, speed tests, links to a page, link prospects, similar pages, pages after scripts run and content studied. Each kept only the newest before. News lookups and live address checks are saved too. All are in the Excel download, under Earlier results.
- **Each crawl keeps how well every page was linked**, in Page history.
- **Paid DataForSEO answers are archived, compressed.** They were deleted after 30 days.

## [1.5.0] — 2026-12-28

A new look, a much smaller install, and one thing to do if you use the text models.

### To do when you update
**Passage scoring and duplicate detection now need an add-on.** So do `draft_content` and the Research reports that compare what your pages say. The package that runs the text models on your computer is about 470 MB, so it no longer comes with the install. To add it, once, on a Mac or Linux:

```
npm install --prefix ~/.seo-audit-console/model @huggingface/transformers@4.3.1
```

On Windows, in PowerShell:

```
npm install --prefix "$HOME\.seo-audit-console\model" @huggingface/transformers@4.3.1
```

Everything else works without it. Anything that needs it gives you the command for your computer, in a box with a Copy button on the dashboard.

### The redesign
- **The Summary starts with the answer.** One sentence, then the five things to do first in plain words, then four numbers, then the charts. How recent the data is now stands once, under the domain, on every page.
- **One purple.** Purple now means Houtini, or something you can click: buttons, links, what is selected, and the main line of a chart. Green only ever means good. The dark theme and the A4 report match.
- **Plainer pages everywhere.** Column names are whole words, click rate (CTR) has one name, AI readiness is shown one way, and cards no longer hold boxes inside boxes. Small changes stay grey: under 5%, or under 0.3 of a position.
- **A page that loses 15% of its clicks is "falling".** It took 30% before, so a page 22% down read "stable" on one tab and was listed as losing clicks on another.
- **What is missing comes with its button.** An empty card says what it needs, with the button or the request for Claude that gets it. A button that is off says why.
- **Research keeps the main menu**, has a box to find a report, and marks every report as free or paid.
- **A shorter top on phones.** One row of menu, with the free jobs behind one button.
- **Charts with two scales are now two charts**, on Market and AI visibility, and no chart covers a table.

### Changed
- **A much smaller install: about 70 MB, down from 526.** Before, if the text-model package failed to load, the whole server failed to start. Now it can't.
- **Reports that compare what your pages say are much faster after the first time.** What the small model made of each passage is kept, so only new or changed text is read again. On a site with 19,000 passages, AI winners and losers went from about a minute to 20 seconds or less, and Site plan from 44 seconds to about 20.

### Security
- **No known advisories in the install.** The part that reads HTML (cheerio) now comes inside the program, with fixed versions of the packages it uses, so a fresh install has nothing for `npm audit` to report. Pages with very deep nesting are read faster too.

### Fixed
- **Copy buttons work on Settings and Research.** They did nothing on those pages before.
- **Discover and Lens say "Not measured yet"** on AI visibility when Google has not answered for them. They showed 0.
- **"Flat", "growing" and "falling" go by the number you read.** A change of 4.6% was printed as 5% but called flat, because the exact figure was used.
- **All chart words are in the dashboard's own typeface.** Some were drawn in whatever the computer had.

## [1.4.1] — 2026-12-28

A security release, with fixes for what a new test suite found.

### Security
Please update. In 1.4.0 and earlier, a website you point the console at could make some features ask for an address on your own network.
- **Every redirect is checked wherever the console reads a page**: content research, agent readiness, backlink status and rendered pages, as the crawl already did. A redirect that leaves your site may only go to a public address, and so may anything a rendered page loads. Private addresses written inside IPv6 ones count as private, and link-local addresses are always refused. Crawling a site on your own computer or network works as before.
- **Pages with extreme nesting no longer hold up a crawl.** They are read the way Chrome reads them, to 512 levels.

### Fixed
- **A long report no longer stops the dashboard.** On a site with a lot of search data, "What to do next" kept every other page waiting for a minute or more. Reports now run on their own thread, and this one no longer works out the same date 150 times.
- **Research keeps the site you chose** in the address, so a reload or a shared link opens the same one. The Domain box in the sidebar names it on Research and Settings, and "Back to reports" returns to its dashboard.
- **Labels no longer run out of the Real-user speed card**, and long page addresses that are cut short show in full when you point at them.
- **Charts read properly with a screen reader.** The words that describe each chart are used again, instead of a list of figures with "NaN" in it.
- **A free report that needs something typed first now waits for it**, instead of opening with an error.
- **Agent readiness advice** saved by an older version is shown as it is written now.
- **Sitemaps and robots.txt on another host are read again.** On current versions of Node, a sitemap kept on a separate host, or a robots.txt that redirects to one, was reported as not responding.

### Changed
- **The licence is named on every page.** The foot of each dashboard page and the A4 report say it is a single user licence, with an address for agency enquiries.

### Tests
- **A test suite.** Unit tests, the probes run several at a time with every failure listed, tests of the MCP server, and a real browser that opens every page at two widths in light and dark. See `tests/README.md`.

## [1.4.0] — 2026-12-23

There was no 1.3.0 release: this follows 1.2.1. The largest part is **Research**, a new section of the dashboard. Paid lookups there show their price first and wait for your click.

### Not yet run on real data
Built and tested, but only against made-up data or stand-ins. Please report anything that looks wrong.
- **After the click** and **Speed test**: no real figures from Google Analytics or PageSpeed Insights yet.
- **Bing and Copilot**, **Google's list of links** and **What crawlers read**: made-up files only, no real export or server log.
- **Telling Google about jobs** (Indexing API) and **telling Bing what changed** (IndexNow): nothing has ever been sent for real.
- **Refresh by itself**, and the messages it and **Stories to react to** can send to a webhook.

Two more limits. **Merchant Center** has been read on one real account only, and its one-time registration button has never been pressed. **Facts to check** settles very few facts: 2 of 291 in our last test, with none wrongly called out of date, and one old version it missed.

### Added

**Research: keywords and competitors**
- **Any keyword or site**, whether or not it is yours: keyword overview, keyword ideas, questions, results page, keyword gap, domain overview, competitors, top pages and topic map. Every answer is saved and opens again for free.
- **Keyword lists.** Save keywords from any result, group them by shared Google results or by wording, and give each group the page that should answer it: one of yours, or a new one. Tags, fresh figures, downloads and an outline prompt for Claude.
- **Features to win.** Which AI Overviews, videos, product grids, forum threads and other features show for the keywords you rank for, who has them, which suit your kind of site, and what your page is missing. It also counts markup for features Google has ended.
- **Topic coverage.** What a subject is made of, from Wikidata and Wikipedia, against what your pages answer and what people search for. Shows its price first if you want search volumes.
- **Seasons.** The week interest in a topic rises each year, from up to five years of Wikipedia article views, and the date to be ready. Free.

**Research: AI answers**
- **AI winners and losers.** Which of your pages Google's AI answers show more or less than the month before, and what to do about the ones that lost. Free.
- **AI follow-up searches.** What ChatGPT looks up when it answers a question, which of those searches people make too, and whether your site answers them.
- **Gaps in AI Overviews.** Questions Google's answer skips, figures with no source, old sources, and prices for the wrong country, read more than once so chance findings stand out.
- **AI crawler rules.** What each AI crawler may take from your site against what you want, with the corrected lines for your robots.txt, and any licence signals you publish. Free.

**Research: your pages**
- **What to do next.** One list of content work in order of return: what to write, extend, update or merge, and which gaps in AI answers to fill. Each job shows its evidence, how sure it is, and the hours it assumes. It checks your own pages first, so it does not suggest what you already answer. Free.
- **Site plan.** Your pages grouped into sections by what they say, beside how they are grouped now, each page marked keep, improve, merge, split or decide, and each new page marked create. Free.
- **Links to add.** Sentences you have already written that name another of your pages without linking to it, strongest page first. Free.
- **Facts to check.** Lists the prices, versions, dates and requirements on your pages that can go out of date. With your own Gemini key it compares them with the sources your pages link to, and shows both quotes. A fact is called wrong only when the maker, or two sites, say otherwise. It never changes your site.
- **Authors and old articles.** What each author's articles bring in, and for every article not touched for a year: keep it, update it, or merge it into the closest page. Free.
- **Brand check.** Whether your markup, your profiles and Wikidata agree about who you are. Free.
- **Lost pages.** Old addresses from the Internet Archive, Search Console and stored backlinks that now fail, with the closest page you have. Free.
- **Your site by section.** Pages, clicks, change and issues for each part of your site. It starts from your biggest folders and you can name your own. Crawl, Issues and the Research tables can then be narrowed to one section. Free.
- **Pull data from pages.** Collect any value from your pages, such as a price, an author or a tracking code, by CSS selector or pattern. Free.
- **Staging against live.** Compares a copy of your site with the live one before you release it: lost titles, canonicals, structured data, words and links, and pages that are missing or hidden from Google. Works with a copy on your own computer. Free.
- **What crawlers read.** Add your server's access log (Apache, nginx, IIS, CloudFront or Cloudflare) to see which pages Google and the AI crawlers ask for, what Googlebot wastes requests on, which pages it never asks for, and which visitors only pretend to be a crawler. Read on your computer, no visitor's address kept, file deleted after. Free.

**Research: traffic**
- **Google traffic by type.** Clicks from Discover, Google News, the News, Images and Videos tabs, Lens and AI answers, by page, and normal search by the hour for the last three days. Free. Search Console syncs now fetch these, and clicks by result type (job listings, review stars, videos...), back to the start of Google's 16 months.
- **Did a change work?** Name the pages you changed and the day, and see whether they did better than the pages you left alone. It says "no clear change" when pages move that much by themselves. Free.
- **What happened when.** Your clicks by day with Google's announced updates marked, and your own notes. Free.
- **Dropped by Google.** Pages shown most days that have not been shown for two weeks, with the reason where it is known, and what changed between two URL inspections: dropped, back, or another address chosen. Changes are kept from this version on. Free.
- **Where clicks are heading.** The next 12 weeks as a range, tested on your site's own past. Free.
- **After the click.** What visitors from Google and AI assistants do on your site, page by page beside your Search Console clicks, from your own Google Analytics. Free, and it only reads.
- **Speed test.** Google's PageSpeed Insights on your busiest pages, with the fix that would help most. Free with your own Google key.
- **Bing and Copilot.** Add an export from Bing Webmaster Tools to see which pages Copilot cites that Google does not show, and which cited pages are broken. Free.
- **Tell Bing what changed.** Lists new, changed and removed pages, and can send them to Bing and others through IndexNow. Nothing is sent until you tick a box and press the button. Free.

**Research: links from other sites**
- **Links won and lost.** Which sites started and stopped linking to a domain. The pages that dropped a link are opened to see whether it is really gone, so you know which are worth a message. Shows its price first.
- **Pages with the most links.** For up to five domains, yours or a competitor's: what earns links, and which linked pages are broken today, with your closest page to offer or redirect to. Shows its price first.
- **Mentions without a link.** Pages that name you and do not link, checked live, with the ones on your subject first. Shows its price first.
- **Google's list of links.** Add the links export from Search Console to see which of your linked pages are broken, and which sites are new since the last file. Free. The file is deleted once read.

**Research: audience and stories**
- **Audience.** Name a topic and see where its searches lead: the sites, podcasts, YouTube channels and communities that are prominent for it, the words people use, the questions they ask, and what Wikipedia readers open next. Sites are compared with ordinary searches, so Wikipedia and YouTube do not top every list. It shows what is prominent for a topic, not who the people are. It can suggest searches from your own Search Console, and two saved topics can be compared for free.
- **Outreach lists.** Save sites, podcasts, channels, communities and writers with the reason, their contact page, a status, your note, follow-up reminders after a week and a "Never contact" list. Writers you do not contact are removed after 180 days. Nothing is ever sent.
- **Stories to react to.** Recent stories from sites you name, Google News, and government and statistics newsrooms, ranked by how close they are to your topics and whether people are searching for it more. Free. It can send new ones to your own webhook address, but only if you set that up.
- **What publications cite.** Reads recent articles from publications you choose and shows which sources they link to, what kind they are, and who writes about your topic. Free.
- **Cited pages to beat.** Of those sources, which are dead, moved, old, or give figures with no method, and who cites them. Free.
- **Pages worth pitching.** Which of your pages have figures of your own that a writer could use, and what each one is missing. Free.
- **Story calendar.** Public holidays, shopping dates and UK statistics releases for the next 12 months, matched to your topics, with a date to start. Free.
- **Competitor coverage.** Which sites have started linking to your competitors, and the news about them. Shows its price first.

**Research: shops and job sites**
- **Merchant Center.** What stops products from showing, where your feed and your pages disagree on price or stock, products no page links to, prices against Google's benchmark, and best sellers you do not stock. It finds the first missing setup step and says how to fix it. It reads a page again before saying it disagrees with your feed, and waits when your site asks it to slow down. It only reads: anything else is refused in the code, apart from the one-time registration Google requires, which is a separate button. It can use a key file of its own (`MERCHANT_CREDENTIALS_FILE`). Free.
- **Filter pages.** For shops: which filters have the searches and the products to deserve a page, and which to keep out of Google.
- **Job listings.** Which jobs are open, expired, or closed but still offered to Google; roles with several jobs and no page listing them; and what changed since the last crawl. You can tell Google about new and removed job pages from there: it is off until you tick a box and press Send, reads each page again first, and keeps to Google's 200 a day.

**Audit**
- **26 new checks**, 195 in all. 22 are for one kind of business, and each fires only where it applies:
  - Shops: a price in the markup that is not on the page, wrong or shared barcode numbers, variants not tied together, sold-out products people still land on, missing delivery and returns details, star ratings about your own business.
  - Job sites: closed jobs still offered to Google, expired jobs still listed, titles, remote jobs, salaries that do not match, several jobs on one page, empty lists.
  - Travel, events and local: past events, location pages that say the same thing, currency copies, holiday rentals, and fewer clicks than the same weeks last year.
  - Publishers: news sitemap rules, paywall markup, unclear authors.
- The other four are about links: pages whose every link says "read more", the same words linking to different pages, affiliate links not marked as paid, and pages linked only from menus.
- The price, salary and news sitemap checks need a new crawl.
- **Make a GitHub issue.** Every issue in the audit can open GitHub's own new-issue page with the fix and the pages filled in, or be copied for another tracker. You submit it yourself, and no GitHub access is needed.
- **A better PDF report.** What to fix is now grouped into jobs, with the fix and the pages beside each issue, plus a chart of clicks by month, your site by section, and searches just off the first page.

**Settings and downloads**
- **Settings page.** Lists every key and data source: what is on, off or needs a key, with the licence of each. You can switch off any source you would rather not use. Each key has a free check, the credit or units left where the service says, where it goes on your computer, and a link to get the ones you don't have. No key is ever shown or sent to the page.
- **Site profile.** Say what kind of site it is, its brand names, competitors, countries and topics. The type is suggested from the crawled pages. Searches with your brand names count as branded, and audits leave out checks made for other kinds of site.
- **Refresh by itself.** Pick a day and a site is synced, crawled, checked and audited every week or month, with an optional summary to your own Slack, Discord, Teams or other webhook. Off until you turn it on. Free: it never makes a paid lookup.
- **Excel for everything.** Every table has an Excel download beside its CSV: the rows you filtered, or all of them. Research results, keyword lists, outreach lists and All domains each download whole, a tab for each table. A site's own workbook now holds everything stored for it, from content to-dos and AI answer gaps to crawl history. The first tab says where each one came from, and whether it was measured, estimated or sampled. Free.

**In Claude**
- **Ten site-architecture and content methods**, from topic maps to seasonal calendars, each with its steps and the data it needs. Ask for one by name, such as "make a topic map for this site".

### Changed
- **Paid DataForSEO lookups can now start from the dashboard**, in Research only. Each needs a click on its own price, counts towards the monthly budget and is refused unless it comes from the dashboard's own page.
- **The dashboard opens in light mode**, whatever the computer is set to. The moon button still switches to dark and is remembered.
- **Larger text.** Text and tables are 14px and nothing is smaller than 13px (most of it was 12px), with taller table rows.
- **Clearer words.** The action buttons say what they do ("Sync search data", "Check indexing", "Check AI access"), severities are written out in full, and domains show without the `sc-domain:` prefix.
- **Colours mean one thing.** Priority bars take the colour of the worst issue, and a drop in clicks is amber or red, never blue.
- **Site structure** lists the pages with no in-content links under the map, instead of stacking them on top of it.
- **Phones.** The first column of a table stays put while the numbers scroll, a fading edge shows there is more, and chart legends no longer cover the chart.
- **Free services are asked more politely.** One request at a time across the dashboard, Claude and background jobs, more slowly than each published limit. "Too many requests", server errors and no answer all make every process wait, longer each time. You are told "Rate limited by ... Try again after 10:10 UTC", never shown an empty result, and older saved news says how old it is. Chrome UX Report now follows the same rules and says which targets it did not read.
- **AI advice matches what Google says.** Subheadings, short answers and clear openings are now recommended for readers, not as AI requirements, and `llms.txt` is marked as ignored by Google Search. The agent-readiness report reminds you to check the site's AI setting in Search Console.
- **FAQ and How-to markup** is a low-priority finding that says why: Google no longer shows either result.
- The Link prospects tab of a site's workbook no longer has contact email addresses.

### Fixed
- **Pages with an issue are counted in full.** The audit keeps 500 findings of each kind, and a check that found more read "500 pages". It now gives the real number, or "at least 500" for an audit run before this version.
- **Several paid lookups at once** can no longer pass your monthly budget together: each counts at its quote until it ends.
- **Accessibility.** An automated scan of every tab found 509 low-contrast texts, headings out of order and pages with no main region. It now finds none, in light or dark.
- The period buttons no longer show on Links and Content research, which never used them.
- Two crawls on the same day are told apart by time.

### Security
- A Majestic error no longer repeats your key. Majestic writes the key into its own error text, and it was passed on.

### Internal
- **Every tool says what it does to your data**: free and read-only, adds, or can replace or delete. Tools that can cost money are never marked read-only.
- **One way out to free services** (`src/core/sources/`). Each host has one queue, spacing, back-off and cache, shared by every process, under one honest User-Agent. Wikidata and the Google News feed moved onto it; Wikidata answers already stored are kept.
- **One gate for paid lookups** (`src/core/paidGate.ts`, #122). Four tools each decided for themselves whether to quote, refuse or run; they now share one rule, one wording and one spend record. DataForSEO replies are read through typed helpers (`src/core/dfsTypes.ts`).

## [1.2.1] — 2026-12-22

### Added
- **Sortable tables.** Click a column heading, or focus it and press Enter, to sort; again to reverse. Where only part of a list is on screen (findings, crawl lists), the server sorts the whole list.
- **Links tab.** The strongest referring domains come first. Gained and lost links hold up to 500 each, and the strongest domains 250, with a button to show them all.
- **The Back button steps through the tabs and crawl lists you opened.**
- **Does the other form of an address redirect?** Every crawl now requests the most-linked page with its trailing slash added or removed and in upper case, plus up to five addresses in the other slash form that Google showed or your own links use. `url-form-not-redirected` reports any that answer 200, chain, redirect temporarily or land elsewhere. (169 checks.)
- **`internal-links-other-form`**: internal links written with the wrong trailing slash, each one a needless redirect.
- **`trailing-slash-mixed`**: a site that publishes some pages with the slash and some without.
- **Phone layout.** The Actions box folds to one line that shows a running job, the domain and the page titles are shown in full, and the open tab scrolls into view.

### Fixed
- **Long periods showed a fraction of the clicks.** With less than twice the chosen period stored, the 90-day and longer views fell back to the query rows, which leave out searches Google hides. They now use the complete totals, and leave the comparison out when there is nothing to compare with.
- **A sync after a long break left a permanent hole.** Syncing 90 days when the last sync was four months ago never fetched the days between. A sync now always resumes where the stored data ends.
- **Device and country figures compared a part period with a whole one** when their sync ended earlier than the main one. Both periods now end on their last day, and the dashboard and the export say which day that is.
- **Search Console history is never deleted by a sync.** Google keeps 16 months; this database keeps everything it has stored. A full re-sync with device and country data removed older days Google no longer returns, and syncing image or video search replaced the whole web history. Older days are now always kept, and changing the search type is refused unless `replaceHistory` is set.
- **An earlier period that isn't stored is shown as empty,** not as 0 clicks and "top performer". The page labels are now "growing" and "falling", and a page with under 10 clicks in both periods gets neither.
- **The 28-day view could stay a day or more behind** until the next sync.
- **Pages were called orphans when their links arrived through a redirect or a duplicate address** (Shopify collection links, or after a migration). Those links now count for the page they end at, in internal authority and click depth too.
- **No orphan findings from an unfinished crawl.** After a crawl that hit its page limit, was cancelled or failed, those checks say they could not be judged.
- **"Terms appear nowhere on the page" could be wrong on long pages,** because only the first part of each section is stored. Such pages are no longer judged by it.
- **"Identical, word for word" could be said of pages that differ:** headings now count, and a page made of several article cards is read whole.
- **Structured data.** A price range (`AggregateOffer`) or a `priceSpecification` is a valid price. Article and Organization are no longer reported for missing required fields: Google requires none.
- **Accents and non-Latin letters.** "telefono" matches "Teléfono", and Cyrillic, Greek, Chinese and other words are compared instead of dropped.
- **Every image is checked for being broken,** lazy-loaded ones included, not only the first 15 on a page. Crawls of image-heavy sites take a little longer.
- **Smaller crawl faults.** Words either side of a line break are no longer joined; a title after a stray tag in the head, and a description in capitals, are read; a canonical sent only as an HTTP header counts; a canonical that differs only in the case of its percent-encoding points to the page itself; redirects to other sites count once in crawl waste.
- **Dashboard.** Running an audit no longer freezes it for everyone else. A failed "Show more" keeps the list, and a failed list can be retried. Changing the theme keeps open jobs and filters. The AI visibility prompt states the period on screen. The domain dropdown works with the keyboard. Files from other sites show whose they are. The date buttons are hidden where they change nothing.
- **Paid lookups check the property name first,** so a typo no longer spends money and saves the answer to a stray database (`search_intent`, `page_lighthouse`, `link_intersect`).

## [1.2.0] — 2026-12-22

### Fixed
- **Impressions no longer count jump links.** When Google shows links to a page's sections under its result, Search Console returns a row for each that repeats the page's impressions. They were added to the page's own, which overstated impressions (by 29% to 67% on three sites checked against Google's totals) and understated click-through rate, so some low click-through findings were false. Every report now leaves them out; the rows stay stored. Traffic findings raised or cleared by this are left out of the opened / resolved counts between audits.
- **An audit can no longer run while its pages are being replaced.** A crawl deletes the previous pages on its first write, so an audit started before it finished saw a handful of pages and was stored as the latest result (266 findings became 1 in a test). `run_audit` in chat had no guard and the dashboard's ignored a refresh; both now refuse until the crawl or refresh ends. The dashboard also won't start a crawl, sync or inspection beside a refresh.
- **A mistyped property is an error, not a clean site.** `run_audit`, `query_audit`, `list_templates`, `detect_changes`, `fix_finding`, `triage_404s`, `suggest_pages`, `content_opportunities`, `recon_todos` and `keyword_list` answered "0 findings" (or similar) and left an empty database behind. They now say nothing is stored for that name; `get_dashboard` and `export_report` still say there is no data, without creating a database.
- **Dashboard: the open tab stays open.** A `?tab=` address was applied again on every redraw, so changing the theme jumped back to it. It is now read once, and the address follows the tab, so a reload or shared link returns to it.
- **Dashboard: cancelling says what will happen.** Cancelling a crawl warns that the previous crawl's pages go once it starts fetching. A job started by another app shows where to cancel it instead of a button that did nothing, and a queued job with no runner can be cancelled.
- **A domain watched in several countries opens the right one.** Its row and the domain dropdown always opened the same country.
- **In-chat widgets: copy, CSV and links work in the sandbox.** "Copy fix" failed where the clipboard API is blocked, the portfolio's CSV button did nothing, and outside links were blocked; they now use the host's download and open-link requests, with the clipboard as a fallback.
- **Smaller dashboard faults.** The severity highlight follows an area or check link; Verify live URL says why there was no answer; a failed "Show" on a hidden property is reported; the add-domain form keeps what was typed when a domain is refused; removing the last domain of a filtered group no longer leaves an empty table; the crawl-only Summary no longer links to a disabled tab; no sideways scrolling on a phone.
- **A paid DataForSEO answer is never lost to a busy cache.** When another process held the cache file, the answer was thrown away after it had been paid for, and the retry paid again. It is now returned, and only the caching is skipped. An HTML error page from the vendor is reported by its HTTP status.
- **`sync_gsc` no longer offers `discover` and `googleNews`.** Google refuses to group either by query, so those syncs always failed.
- **Portfolio quotes show their currency.** `refresh_portfolio` and `portfolio` printed amounts as bare numbers ("about 9.83").
- **The A4 report covers one domain only.** It ended with a table of every domain in the portfolio, so a report for one client named the others and their clicks. That table is gone; the section shows this domain in its market. A section heading is no longer left alone at the foot of a page.
- **CSV exports neutralise formulas.** Queries, titles and URLs starting with `=`, `+`, `-` or `@` get a leading apostrophe, so a spreadsheet doesn't run them. Numbers are unchanged.
- **Crawls of very different sizes are no longer compared page by page.** A crawl stopped early made hundreds of pages look removed. The comparison uses the last crawl of a similar size, and says so when the page count jumped.
- **Smaller dashboard numbers.** Redirects are no longer counted as errors or as a share of the pages crawled; a topic cluster's position is its leading page's, not the best of any page shown once.
- **Faster on very large properties.** Finding the newest complete Search Console day no longer reads the whole history.

### Security
- Non-breaking dependency updates from `npm audit fix` (lockfile only).

### Changed
- **Shorter dashboard tabs.** Charts used less often sit in a More section that remembers whether you opened it. Crawl health is now Crawl, Network is Site structure, and agent readiness and answerability moved to AI visibility.
- **Licence: no third-party contributions.** Section 6 of `LICENSE` no longer says that parts of the Software were contributed by third parties under Apache-2.0: all of it is Houtini's own. Versions 1.1.1 and earlier stay under Apache-2.0, and section 7's conversion to Apache-2.0 is unchanged.

### Added
- **Google's AI features, measured.** Every Search Console sync now also stores clicks and impressions from AI Overviews and AI Mode, Lens and image search, and Discover, by date and page (free; Google holds AI data from 18 May 2026). The AI visibility tab opens with them: the share of web clicks that came through AI, click-through rate inside and outside it, a daily chart, and the pages AI features show most, each with a prompt for Claude. A low click-through finding now says how much of the page's visibility is in AI features and its rate outside them.
- **Crawl explorer.** The Crawl tab in the browser works like a desktop crawler: 19 areas (response codes, titles, headings, images, canonicals, links, sitemaps, security...), each with its counts as bars and the pages behind every count, most-clicked first, with a CSV and a prompt for Claude.
- **Issues grouped into jobs.** Issues & fixes opens on about ten jobs, the most valuable first, each opening to its issues, their fix and every page affected.
- **Download everything for a domain.** A Download menu gives an Excel workbook with a tab per table, the same tables as CSV files, or the A4 report as a PDF. One domain only, free, from stored data.
- **The crawler records more of each page.** Every image with its alt text, size attributes and loading; the heading outline; how many titles and descriptions a page has; canonicals in the HTTP header; tags that ended up outside the head; meta refresh; readability; identical text; forms that send over http. `query_data` reads the images as `page_images`. Crawl again to fill these in.
- **Eight checks (166 in all):** `multiple-title`, `multiple-meta-description`, `head-tag-in-body`, `canonical-header-conflict`, `meta-refresh-redirect`, `exact-duplicate-content`, `insecure-form`, `placeholder-text`.
- **Why clicks moved.** The Summary splits a change in clicks into being shown more or less often and being clicked more or less, and says whether rankings moved.
- **Links: quality, gained and lost.** How many referring domains are worth having, nofollow-only or high-spam, and which were gained or lost, with a prompt to review the lost ones.
- **Diagnose with Claude.** Each finding copies a prompt holding its evidence, asking for the cause, what was ruled out, the fix and how to check it.
- **Reports say what made them.** HTML reports (the A4 report and the interactive dashboard export) carry `<meta name="generator" content="SEO Audit Console <version> by Houtini Ltd (https://github.com/houtini-ai/seo-audit)">`, and the A4 PDF's Creator field says the same (Chromium always wrote "Chromium" there). The PDF is updated by appending a standard PDF incremental update, so the pages Chromium printed are untouched; a PDF it can't read safely is left as Chromium wrote it. No new dependency.
- **Licence header in every source file.** Each `.ts`, `.css` and `.html` file under `src/` starts with the copyright notice, a pointer to `LICENSE` and `SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0`, written as a `/*! ... */` legal comment so it survives into the published `dist/` files (the old `//` headers were stripped by `removeComments`).

## [1.1.2] — 2026-12-13

### Added
- **Claude plugin options.** Credentials set through the Claude Code plugin's install prompts (`CLAUDE_PLUGIN_OPTION_GOOGLE_CREDENTIALS_FILE`, `_DATAFORSEO_USERNAME`, `_DATAFORSEO_PASSWORD`, `_MAJESTIC_API_KEY`, `_CRUX_API_KEY`) are read at startup and mapped to the usual variables. A real value already set in the usual variable wins; blank or placeholder options are ignored (#129).

### Changed
- **`fix_finding`: each check owns its fix generator.** The per-check `switch` in the tool handler is gone; a check's generator sits on its definition next to `run`, and a check marked `automated` without one no longer compiles. Two checks that were marked `automated` but returned only text now answer properly: `ipr-bleed-by-status` writes a 301 (the same generator as `broken-internal-links`), and `redirect-to-non-indexable` writes a direct 301 when the final page is canonicalised to a live, indexable page and otherwise hands the finding to a person with a `handOff` reason. `redirect-to-non-indexable` is now `per-page`, not `automated` (its priority changes slightly with the effort model). A finding whose data has gone from the crawl returns fix guidance with a `stale` reason; for a schema finding with no crawled page this replaces `error: 'no_page'`.
- **Licence: Apache-2.0 to the Houtini Single User Licence 1.0.** One person may use the software free of charge, including for their own paid work. Organisations, teams, shared or hosted deployments and resale need a commercial licence: enquiries to hello@houtini.com. Each version converts to Apache-2.0 three years after its release. The licence is governed by the law of England and Wales. Versions 1.1.1 and earlier stay under Apache-2.0 (`LICENSE-APACHE-2.0`). Copyright is stated as Houtini Ltd, 2024-2026, in `LICENSE` and the source headers.

## [1.1.1] — 2026-11-27

### Fixed
- **A finished job's result is in the status text.** `check_sync_status` on a finished recon, keyword-check, AI-panel or portfolio job printed only its last progress line; the readable summary (recon) or note (spend, answers stored) was only in `structuredContent`, which many clients don't show. Found in the 1.1.0 live test.
- **Content recon no longer fetches Google's own links as competitors.** AI Overview citations can be Google Shopping product cards (`google.com/search?...ibp=oshop`); recon fetched them as competitor pages. Links to Google itself are now listed under `competitorFetch.googleOwn` and never fetched.

## [1.1.0] — 2026-11-27

### Added
- **`schema-only-rendered` check** (#79): from the render tier, the JSON-LD types on each side of JavaScript. Fires when JS adds structured data the raw HTML lacks, or removes what the server sent, and names the rich-result types involved (Product, FAQPage, BreadcrumbList...). Needs `render_pages` run since this release (older rows are reported as not collected). 158 checks.
- **Competitor suggestions for an owned property** (`portfolio` action `suggest`, #79). One DataForSEO Labs `competitors_domain` call in the property's saved location, about $0.015 (observed $0.01452 for 21 rows), cached 20 days. Quotes first; `confirm: true` runs it. Ranked by shared keywords, with DataForSEO's evidence for each: shared keywords, their average position on them, their estimated traffic from those keywords, and their whole-domain keywords and traffic against yours. The property, its www twin and its subdomains are excluded (listed, with the reason); domains already in the portfolio are listed as already watched, not proposed again; how many DataForSEO holds beyond the limit is stated. Nothing is added automatically.
- **`portfolio` action `add` takes `domains: [...]`** to watch several at once, in the group "competitors" unless another is given. Each domain that can't be added is named with the reason.
- **Keyword position tracking** (`track_keywords`, #79). Keep a keyword list per country (up to 200 in total, the overflow is named); a check reads one live Google results page per keyword (top 100 organic results, poisoned-page repair on, about $0.0175 each, observed) and records the position of every portfolio domain in that country at once, with history. `list`, `add` and `remove` are free; `check` quotes first, runs as a background job, and is never scheduled. A domain not found is "not in top 100", never 0, and a change against an absence is only reported at the same depth. Results show in each domain's overview (Tracked keywords). Keyword checks and competitor suggestions are recorded in the portfolio spend ledger and respect its monthly budget.
- **AI prompt panel** (`ai_prompt_panel`, #79: the AI platforms the mentions data doesn't cover). Keep up to 25 of your own prompts (per country; the overflow is named). A run asks each prompt once of ChatGPT (`gpt-5.4-mini`), Claude (`claude-haiku-5-5`), Gemini (`gemini-3.6-flash`) and Perplexity (`sonar`) through DataForSEO LLM Responses with web search on, and of Google AI Mode through the SERP API; about $0.09 a prompt for all five (observed 27 Nov 2026: $0.033 / $0.013 / $0.033 / $0.007 / $0.004). Every answer is read for every portfolio domain: **mentioned** (the domain, or its name as one word or as capitalised separate words, in the answer text; citation links are not text; a lower-case spaced spelling is reported as "name phrase only" and not counted) and **cited** (a cited source is the domain or a subdomain). Citation hosts never come from a redirect: Gemini's `vertexaisearch` grounding links are read through `direct_url`, ChatGPT's `utm_source=openai` is stripped, and an unreadable source is counted as unattributed. Runs are monthly: a prompt and engine already answered this month is left out unless `rerun: true`. Quotes per engine first; an engine that fails (for example not enabled) fails alone. Spend goes in the portfolio ledger and respects the budget. The domain overview's AI search section shows the panel, and the "AI Mode, Gemini and Perplexity are not measured" note is replaced, per platform, by the measured result once the panel has one.

### Changed
- `track_keywords` and `ai_prompt_panel` take a `language` (default `en`) for the results page or prompt language; every portfolio run (refresh, keyword check, AI panel) records its job id in the run ledger.
- Shorter descriptions for `start_crawl`, `data_storage`, `triage_404s`, `query_data`, `pull_backlinks`, `link_intersect`, `sync_crux`, `portfolio` and `refresh_portfolio`, to keep the tool list under its size budget with the new tool. Nothing they do changed.

### Fixed
- **Organic results are attributed to their own site again (keyword tracking).** Since at least 10 November 2026 DataForSEO returns every organic SERP result with `domain: "google.com"` and a `google.com/goto` redirect URL; the site is only in the breadcrumb, or in the platform label for videos and posts ("YouTube · ..."). The new `serpHost.ts` reads the host from there (exact-or-subdomain matching) and counts results it cannot attribute.
- **Content recon reads Google's redirect-wrapped results.** The same `google.com/goto` change made `recon_targets` and `recon_todos` remeasure read every organic result as google.com: your own rank as "absent", every competitor as Google. Recon now reads the site from the breadcrumb or platform label, and an AI Overview reference from its `source` label when that is a hostname or a known platform. A result or reference that still can't be attributed turns "absent" or "not cited" into UNKNOWN with the count, never a false negative. `recon_targets` also asks DataForSEO to resolve the redirects (`resolve_goto_urls`, no extra charge: a live test on 27 Nov resolved all 10 results but took 96 seconds, against the 40 DataForSEO documents, and DataForSEO says Google lets only about half resolve on busy pages; so only the background `recon_targets` job uses it, not the in-call remeasure). Competitor results that stay a redirect are listed under `competitorFetch.redirectOnly` with their site, not fetched. No recon had run since the change, so no stored recon data needs correcting.

### Fixed (codebase audit)
Crawl rules
- robots.txt and sitemaps on a bot-walled site are retried with the Chrome fallback, so a 403 on robots.txt no longer reads as "no rules" while pages are fetched as Chrome.
- Disallow rules with non-ASCII characters, spaces or lower-case percent-escapes now match.
- Noindex detection reads every `robots` and `googlebot` meta tag in any letter case, treats `none` as noindex, accepts directives written without commas, and ignores an `X-Robots-Tag` scoped to another crawler.
- Off-host image/resource probes and the robots.txt fetch go through the public-address guard, hop by hop.
- A custom `userAgent` is matched against its own robots.txt group. An invalid `excludePatterns` regex fails the crawl with the pattern named, instead of being dropped.
- A redirect target is fetched once; `maxPages` is no longer overshot by in-flight requests, and `urls_crawled` counts stored pages only. A bare-hostname property (`example.com`) crawls instead of failing. CDATA-wrapped sitemap `<loc>` values and relative `Sitemap:` lines are read.

Data and storage
- `sync_gsc` with a `startDate` earlier than the stored history fetches the missing earlier days (through to the first stored day, so history stays unbroken) and no longer answers "already covers" for days it never stored.
- `data_storage clear-crawl-history` keeps the five newest completed full audits (failed runs and category-only runs no longer push the last good audit out). `delete-property` also removes that property's backup files, and says so, with their size, before you confirm.
- The dashboard cache now refreshes after `page_lighthouse`, `resolve_entities` and `score_passages`.
- `pull_backlinks` removes pages DataForSEO no longer returns and keeps a known status for a URL it did not re-check.
- Cache ages are read as UTC (they were off by the machine's UTC offset). The repair backup uses SQLite's online backup.

Jobs and tools
- A second crawl can no longer start on a property while another job is also running there.
- `inspect_urls` stops after repeated quota errors and fails with the reason when nothing was inspected; `refresh_portfolio` fails when every data family failed; a finished job's text lists the phases that were skipped or failed.
- `refresh_property` carries on to CrUX when the rank-history or inspection phase fails. `link_intersect` survives a Majestic error and says it fell back to DataForSEO domain rank.
- `serp_features` and `market_sizing` default to the property's saved market instead of the United States.
- An email-style DataForSEO login containing words like "example" or "your" is no longer rejected as a placeholder.
- `related_terms` requests one results page instead of three. `track_ranks` is labelled as paid (about $0.21 uncached). The check count (157) is generated for the package manifest.

Audit checks
- A `run_audit` limited to some categories is a drill-down: it returns its findings but no longer replaces the property's audit on the dashboard, in exports, history or the portfolio.
- When a check exceeds its 500-finding cap, the highest-traffic pages are the ones kept.
- `run_audit` only snapshots a completed crawl. `ghost-pages` ignores URLs that redirected or failed to fetch and needs a completed, uncapped crawl.
- `redirect-chain` and `internal-links-to-redirects` read every recorded redirect, not just the first route into a page; `fix_finding` handles the newly reported chains.
- `traffic-decay` and `stale-content` are prioritised by the clicks lost. History deltas tell site-level findings apart by query and page.
- Fifteen checks that read optional data (CrUX, rendering, URL Inspection, backlinks, lab CWV, passages, intent, entities) report "not collected" instead of passing silently.
- Fewer false results from `broken-canonical-target` (https→http), `article-date-illogical`, `sitemap-non-indexable` (PDFs), `pagination-canonical-to-page-1` (`?p=` post ids) and `striking-distance` (stake).

Dashboard
- The exported report shows the AI visibility block and hides tabs that need a server. "Click X in Actions" prompts work where there is an Actions panel and become ask-Claude prompts where there is not.
- The sync progress widget shows cancelled, skipped and failed phases as such and stops polling a job that no longer exists.
- The chat dashboard and portfolio have a Refresh control, show server errors instead of "No data" or a stuck "Loading…", and News works without a DataForSEO key (free Google News).
- A failed date-range change puts the range control back. The findings CSV button says how many rows it exports.

### Changed
- **Recon checks for poisoned Google SERPs.** `recon_targets` and `recon_todos` remeasure now send DataForSEO's `resolve_poisoned_results`: when Google serves a poisoned page (organic results swapped for unrelated domains), the organic results are restored from Google's Web mode instead of reading as "you're absent, here are your competitors". Costs one extra SERP page per call (~$0.004 → ~$0.006 per recon page). The AI Overview is not repaired, and restored ranks are Web-mode ranks.
- On a restored (poisoned) page the AI Overview citation is reported as unknown instead of "not cited", and the result, the to-do baseline and the remeasure outcome record that the rank is a Web-mode rank.
- `recon_todos` remeasure now always fetches the SERP live (it used to be served the cached baseline within 20 days), reuses the baseline's location, works on a to-do already marked shipped (and errors instead of silently doing nothing otherwise), reports its cost, and updates the page's stored rank and citation state so the dashboard and portfolio refresh.
- The DataForSEO cache deletes entries older than 30 days (or the cache TTL, if longer) when the client opens; it previously only grew.
- SERP item flags are read from DataForSEO's new `checks` array (the `is_featured_snippet`-style booleans are gone), with a fallback for cached responses. This restores `isFeaturedSnippet` on ranked keywords.
- AI Overview references nested in `ai_overview_expanded_element` components are now counted when checking whether the AI Overview cites you.

## [1.0.7] — 2026-11-17

Page and site traffic now counts every click, including anonymised queries, so zero-traffic checks stop flagging pages that get traffic. Run one Search Console sync per property to backfill. Also: only synced Search Console properties count as yours, and deleting data needs your own yes.

### Fixed
- **Page and site traffic now counts every click** (#118). The sync stored only date × query × page rows, and when you ask Search Console for the query dimension it leaves out anonymised queries: on two production sites the stored rows held 35-42% of the real clicks. Every sync now also fetches date × page totals into a new `gsc_page_totals` table. Page and site totals read it: audit priority and traffic at stake, the zero-traffic and trend checks, the dashboard tiles, daily trend, page tables, Summary and portfolio. Anything that needs the query (cannibalisation, striking distance, branded split, recon) still reads the query rows. The first sync after upgrading backfills page totals over the span the query rows already cover (up to Search Console's 16 months). Stored page totals match Search Console's own page figures exactly.
- **Zero-traffic checks no longer flag pages that get traffic** (#118). On one production site, 91% of `index-bloat` findings ("no impressions in 90 days") and 86% of `high-ipr-no-traffic` findings ("zero clicks") had traffic in the page totals. Both checks now read page totals.

- **Backlink lookups and crawls of other sites no longer count as your properties.** `pull_backlinks` and `link_intersect` create a database for whatever domain they're asked about, and an `sc-domain:` name counted as owned as soon as its database existed, so lookups of sites outside your Search Console appeared in the dashboard's domain list and the portfolio. A property now counts as yours once Search Console has been synced into it. The startup line and `seo_audit_help` count Search Console properties and other domains separately (they counted every database file as a property).
- **Deleting data now needs your yes, not just the model's.** `data_storage` `delete-property` and `clear-crawl-history` used to run on `confirm:true`, which a model could send in the same call it decided to delete. With `confirm`, the server now asks you directly in your client ("Yes, I am sure"), naming the database, what it holds and that it can't be undone. In a client that can't ask, `confirm` must be the property name typed out, after asking you in chat. `vacuum` is unchanged.

### Changed
- **Until a property is synced once, audits and the dashboard say they're using query clicks only.** `run_audit` adds a note, its result carries `pageTotalsSource`, and the dashboard's data-coverage footer shows a "Page totals" chip.
- **The first audit on page totals leaves the traffic checks out of opened/resolved**, with a note, the same way the 0.16.1 accessibility regrouping was handled, so the history doesn't show fixes nobody made.
- `query_data` can read `gsc_page_totals`.

## [1.0.6] — 2026-11-17

### Fixed
- **`refresh_property` no longer starts a job that does nothing** (#117). When every phase is off (`gsc`, `crawl`, `inspect`, `ranks`, `crux` all false), or the ones left on have no credentials, it returns `status: "noop"` and says why instead of a job that "completes".
- **Job-starting tools refuse a `siteUrl` that isn't a website** (#117). `refresh_property`, `sync_gsc`, `start_crawl` and `inspect_urls` accept `sc-domain:example.com`, an http(s) URL or a bare hostname, and refuse `file://`, `javascript:`, `ftp://` and URLs with a username or password before any job record or database file is created.

## [1.0.5] — 2026-11-11

Three checks for missing Open Graph and structured data (157 in all). They read data every crawl already stores, so a fresh audit picks them up with no re-crawl.

### Added
- **`og-incomplete`** (low): the page sets some Open Graph tags but is missing `og:title`, `og:description` or `og:image`, the three that link previews read. Pages with no social tags at all stay with `missing-social-tags`.
- **`product-schema-missing`** (medium): the page declares itself a product in its Open Graph tags but has no Product JSON-LD, so it can't get product snippets or merchant listings. Found on a live shop whose product pages carried only BreadcrumbList.
- **`review-markup-opportunity`** (low, judgement): a single-item review page with no Review or rating markup, so no review stars. Roundups and comparisons are skipped. Found on 42 simracingcockpit.gg reviews marked up as BlogPosting only. FAQPage and HowTo are deliberately not suggested.

## [1.0.4] — 2026-11-11

More fixes from the same live user report.

### Fixed
- **`suggest_pages` and `content_opportunities` no longer propose pages that exist while a crawl is running.** A crawl clears the page list and refills it as it goes, so mid-crawl the "a page already covers this query" step couldn't see pages not yet re-crawled: "avalon nano 3" was proposed with no nearest page while its own page existed. Both tools now withhold new-page proposals during a live crawl and say why (`crawlInProgress`, `writeNextWithheld`). A crawl still marked running after 3 hours is treated as killed.
- **`external-redirected` leaves out affiliate tracking links.** A link through an affiliate network (Impact `sjv.io`, Awin, CJ, Skimlinks, Rakuten, ShareASale, Amazon short links and others), or one carrying its destination in `u=` or `url=`, redirects by design, and pointing it at the final URL would break attribution. Each finding counts what it left out in `affiliateLinksNotReported`. Host matching is exact-or-subdomain.

### Added
- **`seo_audit_help` reports the running version**, when it was built and when the process started, and says RESTART NEEDED when a newer build or version is on disk than the code the process is running.

## [1.0.3] — 2026-11-11

Fixes from the first live user report (2026-11-11), plus layout fixes to the new A4 report. The reporter verified about 13 checks against the live site and raw tables and found no false positives in detection; the fixes below cover what it did find.

### Fixed
- **`query_audit` no longer blanks evidence when `columns` matches no evidence key.** `external-broken` nests its detail under `examples[]`, so `columns:["target","status"]` returned every finding as `{}`, which read as missing data. Now it returns the full evidence with a `columnsNote` naming the check's real keys, and a partial match names the columns it left out.
- **`discover-max-image-preview` fix text is platform-neutral.** It told an Astro site that "a WordPress plugin or theme has overridden it".
- **`external-broken` reports only real HTTP failures.** A link that got no answer at all from this machine (timeout, refused connection, DNS, "fetch failed") moves to a new low-severity check, **`external-unreachable`**, which says to check the link in a browser before acting. amd.com and nasdaq.com were being reported dead. Single-label LAN hostnames such as `http://umbrel/` are reported by neither. 154 checks.
- **`index-bloat` is worded as dormant, not as bloat to prune.** Detection is unchanged (it was correct). The fix now leads with refreshing or merging, and a page with high internal authority carries that advice in its evidence.
- **`canonical-conflict` shows when Google last saw the page.** Google's canonical comes from URL Inspection and lags a fix until Google re-crawls. Each finding now carries `googleLastCrawled` and `inspectedAt`. When the latest crawl shows the page declaring the expected canonical, Google picked only the www/apex or http/https twin, and the site probes show that twin no longer serves a duplicate, it is marked `liveState: "fixed"`, with advice to request indexing rather than change the site again.
- **A4 report layout** (`export_report format:"a4"`). The data-provenance line moved onto the cover, in a framed caption band; it used to land on a page of its own. Sections flow, so no page is left mostly empty. From a Google Stitch review of the template: the headline numbers form one framed panel, with the wash on a passing Core Web Vitals tile, and page movers are coloured (gains green, losses red).

## [1.0.2] — 2026-11-11

Ten new checks (153 in all), a printable A4 report, and fixes from a full code review of the crawl path. Several new checks read data the crawler only records from this version on: re-crawl a property to populate them. Until then they are listed under **Not collected**, never as passing.

### Added
- **Ten checks** (#79):
  - `internal-nofollow`: internal links carrying `rel=nofollow` into live, indexable pages.
  - `robots-txt-unreachable` (high): robots.txt answered 5xx, 429 or nothing, which pauses Google's crawling.
  - `robots-txt-health`: robots.txt lint, with line numbers.
  - `sitemap-invalid`: a declared or indexed sitemap that fails, isn't sitemap XML, or lists relative URLs.
  - `sitemap-too-large`: over 50,000 entries or 50 MB.
  - `hreflang-missing-x-default` (low): a language cluster with no x-default.
  - `org-entity-incomplete`: the homepage Organization lacks a logo, `sameAs` or a contact route.
  - `tls-expiring` (high): the certificate expires within 21 days, has expired, or isn't trusted.
  - `non-crawlable-links`: script-only navigation to pages on the site.
  - `data-nosnippet-on-main` (high): `data-nosnippet` wrapping the main content.
- **Printable A4 report:** `export_report` with `format: "a4"` writes the Summary and the portfolio as A4 HTML. It also writes a PDF when the optional Playwright browser is installed; otherwise print the HTML from any browser.
- **Portfolio:**
  - "Needs attention" names a critical issue that is new in the latest audit, and a TLS certificate problem.
  - The browser has a country picker when adding a watched domain, and on each watched row to move it to another market.
- **Crawl data:** the crawler now records each sitemap document (`sitemap_files`), the TLS certificate of the crawl host and its www/apex twin (`tls_certs`), script-only links, and `data-nosnippet` coverage.

### Fixed
- **Schema (review of 1.0.1):**
  - Another company's Organization nested under `offers.seller`, `brand`, `manufacturer` or `review` no longer counts as the homepage's own.
  - Full-IRI types (`https://schema.org/Organization`) match.
  - A schema scan that hits its bound reports "unknown" instead of "missing".
  - The Organization type list was corrected.
  - `intent-vs-pagetype-mismatch` now sees nested and array types.
- **The homepage lookup prefers the root URL.** When a crawl's link graph was empty, it used to pick an arbitrary page (`/agents.md` on one site) and report the real homepage's Organization as missing.
- **Portfolio "owned" means yours.** A site you only crawled (a competitor or research site) was listed as an owned domain. Now an `sc-domain:` property counts at once, and a URL-prefix property counts once it has been synced.
- **Crawl path (code review):**
  - Sitemap index children and redirects on other hosts go through the public-address guard, so a sitemap can't make the crawler request an internal address.
  - Cancelling a crawl stops the sitemap walk.
  - An `<header>` inside `<article>` or `<main>` is content, not site navigation, for link placement and body text.
  - The robots linter groups User-agent lines exactly as the crawl gate does.
- **Dashboard:**
  - The AI visibility tab shows full bot names (they were cut to one letter).
  - The domain overview charts keep their legend on one row, clear of the axis name.

### Notes
- The check counts in the README, `manual/checks.md` and `manual/tools.md` are 153; the manual lists every registry check.
- `npm test` adds `probe:quick-wins` (81 assertions).

## [1.0.1] — 2026-11-03

### Fixed
- **`homepage-missing-org-schema` no longer false-flags nested or subtype schema.** On a homepage whose Organization and WebSite are real but **nested** (e.g. `WebPage > mainEntity > Corporation`, `WebPage > isPartOf > WebSite`) or a **subtype** (LegalService, Store, Restaurant…), the check wrongly reported them missing: it read only top-level / `@graph` nodes against a five-type, exact-case list. New `src/audit/schemaTypes.ts` walks the whole JSON-LD tree (`collectTypedNodes`), matches the full Organization + LocalBusiness subtree, and compares case-insensitively (so `"Website"` matches `"WebSite"`). `breadcrumb-schema-inconsistent` uses it too. Regression probe `scripts/probe-schema-parsing.mjs` (in `npm test`). Reported from live use.

## [1.0.0] — 2026-10-31

Version 1.0. The core has been stable for months; this is the release that makes it defensible end to end: a security pass over the crawler and the browser dashboard, the portfolio and the dashboard merged into one app, a working date range, an AI-visibility tab, a dependency and vulnerability cleanup, and a dashboard that never asks you to run a tool by name. The audit engine, the `url_key` join and the D/N honesty rules are unchanged.

### Dependencies & packaging
- **No known vulnerabilities, and a much smaller install.** `npm audit` went from 6 findings (1 high, 5 moderate) to 0. The giant `googleapis` meta-package (clients for every Google API) is replaced by the two scoped packages Search Console actually uses, `@googleapis/searchconsole` and `google-auth-library`; `zod` moves to 4 (the high advisory's fix; the MCP SDK supports it); and `echarts` and the web fonts move to devDependencies (Vite inlines them into the dashboard HTML at build time, so the published package never installed them at runtime anyway). A production install drops from 208 packages / 862 MB to 180 / 588 MB.
- **Node 22 or newer.** `undici` 8 and the Google client libraries require it, and Node 20 reached end-of-life; `engines`, the MCPB manifest and the docs now say Node 22.

### Security (code review, PRs #87-#104)
- **The crawler never requests a redirect target off your site or in a robots-disallowed path.** It used to follow any `Location` header and check the final URL afterwards, so an open redirect could make it request an internal address.
- **Third-party URLs never reach a private or local address.** Competitor pages (content recon) and outbound link checks connect only to public addresses, checked at every redirect hop; `probe_urls` only accepts one of your properties as the own host, and `render_pages` only renders URLs on it.
- **No paid action is reachable from the browser dashboard.** Related terms, search volume, the YouTube and news SERPs and Trends were callable from the page with no quote; the browser's Content research now runs Google News (free), and the rest run from chat. The page also refuses foreign origins and framing.
- **A standing dashboard on `SAC_DASHBOARD_PORT` is adopted only when it proves it serves the same data dir** (any service answering on the port used to be adopted), and a dead one is no longer handed out.
- **Response bodies are read with a cap** (pages 5 MB, sitemaps 50 MB inflated, robots.txt 500 KiB): one huge page or gzip sitemap used to exhaust memory and take the server down.

### Changed
- **One dashboard for every domain.** The browser dashboard and the portfolio were two separate apps; they are now one. A domain dropdown at the top of the sidebar lists All domains (the domains table, and the landing page once there is more than one property), your Search Console properties, watched domains, and databases held for sites that aren't yours. A property's dashboard gains a **Market & AI** tab with its DataForSEO overview. `/portfolio` and `/portfolio/domain?d=` redirect. The sidebar carries the Houtini mark.
- **The dashboard names a button, or hands you a prompt — never an internal tool name.** Every "do this next" used to read "run `run_audit`" or "ask Claude to run `pull_backlinks` for sc-domain:x", neither of which a dashboard user can do. Now an action with a sidebar button says "Click **Run audit** in Actions" (and scrolls to and pulses it), and anything only Claude can do shows a ready-to-paste, natural-language prompt with a one-click **Copy for Claude** — backlinks, link intersect, rank history, field CWV, related terms, portfolio refresh, and a per-topic "research a better article" brief on each content cluster. One source of truth (`src/core/prompts.ts`, `src/ui/askClaude.ts`). Agent readiness and the AI-bot rules stay dashboard actions (the Agent button runs the probes and writes them back), so they point to the button, not a prompt.

### Added
- **A fixed dashboard address on bare metal.** Run `seo-audit-dashboard` with `SAC_DASHBOARD_PORT` (say 8788) as a standing process and give the MCP the same `SAC_DASHBOARD_PORT`: when the port is taken by that dashboard, the MCP hands out its link instead of failing to start one, and never stops it. Every session then links to one stable URL.
- **Dashboard actions** (browser, free only): crawl, Search Console sync, URL inspection, run audit and agent readiness, with live job progress and Cancel. One job of a kind per property; unknown properties and paid job kinds are refused. The standalone dashboard queues jobs for the job runner when one is alive (it holds the credentials under the Docker gateway) and runs them itself otherwise. DataForSEO spending still starts only from chat, after a quote.
- **Watch a domain from the dashboard:** a form above the All domains table adds one (domain, group, country), and a row's Remove link stops watching it. Both are free.
- `scripts/probe-web-unified.mjs` (44 assertions): routes, the owned split, the action guards, hiding, findings paging and the worker build.
- **A working date range.** The top bar's window control (7, 28, 90 or 180 days against the same length before) drives the tiles, keyword and page tables, branded split, breakdowns and decay on every tab but the Summary, which keeps its fixed 28 days and says so. It's in the URL (`?days=90`). Only 28 days is cached.
- **AI visibility tab.** On every property: agent readiness, AI-crawler access in robots.txt and AI Overview presence (free, from your probes), beside DataForSEO LLM Mentions: mentions and AI search volume in Google AI Overviews and ChatGPT over 15 months, cited pages and co-cited sources. The overview's market half is its own **Market** tab. Perplexity, Gemini and AI Mode are labelled not measured.
- **Hide a property** (reversible, data kept): "Hide this property" in the dashboard sidebar, or `data_storage` `hide: {siteUrl}`. A hidden property leaves the dropdown and the portfolio; All domains lists it with a Show link. Stored in `_dashboard.json` in the data dir.
- **`check_sync_status` with no jobId** returns `counts` by state, `live` (running + queued) and compact `jobs[]` rows (id, type, state, scope) in structuredContent, and leads its text with the counts. A client that searched the text for "running" matched it inside an interrupted job's explanation.
- **Issues & fixes filters cover every finding.** The payload holds the top 50; a severity, area or check filter (and **Show more**) now pages through all matches via `list_findings` (an app-only tool for the in-chat widget, a web handler in the browser). Before, "High 386" listed nothing.

- **Dashboard design pass** (from a Google Stitch review of four views):
  - Sidebar actions: one primary **Run audit**, then Crawl / Sync GSC / Inspect / Agent; a live job is a card with a progress bar (a real percentage only while a crawl is fetching), finished jobs a one-line history.
  - The window is one joined control: 7d / 28d / 90d / 180d beside the end date. The Summary says "Summary: 28 days to ..."; Market and AI visibility say "Monthly DataForSEO data".
  - Menu counts: open critical issues (else high) on Issues & fixes, the agent-readiness score on AI visibility.
  - A non-zero critical chip in the Summary verdict reads as critical.
  - Issues & fixes: an expanded finding splits into **Evidence** and **Fix**, with **Copy fix** and **Verify live URL** (a free live probe of your own host, `verify_url`); by-area bars split by severity; "Show 100 more (N remaining)".
  - All domains: counts on the tabs, a totals line (measured clicks and estimated traffic, never mixed), **Sync now / Crawl now** on needs-attention reasons for owned sites, a primary Watch button.
  - AI visibility: AI crawlers as a two-column grid; co-cited sources as rows with a bar.

### Fixed
- **Docs and labels match the code:** the README intro says 143 checks (it still said 111); ETV is "estimated traffic volume", DataForSEO's own term, in the tool descriptions, manual and dashboard labels; backlink history is described as monthly everywhere (tool description, manual, dashboard hint, comments); the dashboard URL options are `&theme=` and `&redact=1` (the link already carries `?siteUrl=`); the portfolio page notes that its 0-100 Domain Rank and the Links tab's 0-1000 rank aren't comparable; `fix_finding`'s internal-link suggestions are described as they work (the five closest pages by URL tokens from the 80 with the most internal PageRank, PageRank breaking ties).
- **Printed docker commands are pinned and honest about the volume.** The `open_dashboard` container hint and the "no job runner" note now pin `@houtini/seo-audit-console@<this version>` (an unpinned npx could run a different release from the server and runner), and the dashboard hint uses `<your-data-volume>` with a note that a process inside the container can't see the volume's name, instead of a guessed `seo-audit-data`.
- **The dashboard sidecar logged every `docker stop` as an npm error.** It now exits 0 on SIGTERM / SIGINT, and its printed command adds `--init`.
- **The first dashboard load after a sync stalled the whole server.** The payload build (about 20 GROUP BY scans; 18 s cold on a 1.8 GB property) ran on the server's main thread, so every other request, the job-status poll included, queued behind it. It now runs on a worker thread (identical concurrent requests share one build), and while it runs `list_domains` answered in 34 ms. A data job, a dashboard-run audit or an agent-readiness check also rebuilds the cache in the background when it finishes, so the next load is instant, and a slow cold load now says what it's doing.
- **Sites you don't own counted as owned.** `pull_backlinks`, `link_intersect` and `track_ranks` create a database named by a bare domain (`rival.net`), and the portfolio counted every database as an owned domain, at the US location. Only Search Console property names (`sc-domain:` or a URL prefix) are owned now; the rest are listed as backlink data only.
- **Code review fixes (numbers, data and rules):** average position is impression-weighted on the dashboard (it was a plain mean); the dashboard reads the latest *completed* audit (a failed or running one read as health 100); a prior period your history doesn't cover shows "no prior" instead of a comparison with zero or a partial window, and year-on-year needs the prior-year window held; the health score counts pages past the 500 findings a check stores; a Search Console sync writes all or nothing (a failed or cancelled one used to leave days truncated, or wipe history on a search-type change); a Domain property never shares an older URL-prefix property's database file; default audits run every deterministic check (three were silently skipped); `position-slipping` compares the same page with a real baseline; robots.txt follows RFC 9309 (wildcards, query strings, exact user-agent tokens, and an unreachable robots.txt stops the crawl); a Cloudflare rate limit is no longer read as a bot wall; `scripts/probe-web-unified.mjs` is committed, so `npm test` runs on a clean clone.
- **Claude finds setup problems on its own:** the server instructions carry what's configured on this machine and say to run `seo_audit_help` first; `seo_audit_help` starts with *Setup on this machine*; credentials errors and an empty `list_properties` point to the fix.
- **No deprecation warning on every Search Console call.** After the dependency swap, `google-auth-library` warned (`keyFilename`/`credentials` deprecated) on each `GscClient` construction. The service-account client is now built directly as a `JWT` — the one form that authenticates without the warning — and a missing or malformed key still fails lazily on first use rather than crashing the dashboard or the runner at startup.
- **`npm test` is fully green on Windows.** The SSRF probe now waits for its killed child process to release the temp database before deleting it, so a Windows cleanup race no longer prints a spurious `FAIL`.
- Docs screenshots refreshed from the fictional demo property on the 1.0 build.

## [0.17.0] — 2026-10-25

The portfolio: a domains table and domain overview on DataForSEO + Search Console. Also ships everything in 0.16.3, which was tagged but not published to npm.

### Added
- **The portfolio** (`manual/portfolio.md`): one table across owned properties (auto) and watched domains (competitors, prospects), plus a per-domain overview. It is the browser dashboard's landing page once there is more than one property (`/`, `/portfolio`), and `get_portfolio` in chat.
  - **Measured vs estimated is always labelled:** Search Console clicks (measured) sit beside DataForSEO estimates (organic and paid keywords and traffic for the row's country), referring domains (root), **DataForSEO Domain Rank** (0-100, never called Authority Score), **AI mentions** (Google AI Overviews + ChatGPT, monthly; ChatGPT US-only) and audit health.
  - **Change maths:** changes compare the last COMPLETE month (each series its own latest, since Labs history lags); the month in progress is hollow "to date". Empty cells name the reason. A de-noised "needs attention" rule list names its numbers.
  - **Domain overview:**
    - estimated and measured KPI blocks, and traffic share;
    - AI search per platform, with a rank x citation table and quadrant from content recon (unknown is never "no"), cited pages joined to crawl status and GSC clicks, and co-cited sources;
    - a traffic trend (estimated vs measured), five position bands, the search-results mix incl. AI Overview references, countries, backlinks new/lost;
    - top pages by traffic and by links, with our crawl status.
  - **Tools:** `portfolio` (list / add / remove / group / location, free), `refresh_portfolio` (quotes first; `confirm` runs a job and records actual spend), `schedule_portfolio_refresh` (two-step consent to a monthly budget cap; the atomic claim means two processes never run it twice; it skips with re-confirm if the cost grows 25%+), `get_portfolio` (App).
  - **DataForSEO:** new client methods for the bulk Backlinks endpoints, Labs bulk traffic / all-locations rank overview / ranked_keywords metrics, Backlinks domain_pages, and the LLM Mentions API. Request bodies were verified live and the raw responses are saved as test fixtures. Prices in the quote are the costs observed on live runs.
  - **Location:** an owned property with no saved DataForSEO location uses its country-code TLD (.com.au = Australia) before the US default.
  - **Live run (24 Oct 2026):** 8 owned domains on the weekly tier for $0.22; 2 on the monthly tier for $1.40.

### Fixed
- **RankTracker** and the portfolio share one property -> target derivation that strips `www.`, so both send the same body and share the cache. A www URL-prefix property re-fetches its rank history once.
- **`ranked_keywords`:** a code comment claimed `item_types` is rejected (40501). It is accepted, and the SERP-feature counts need it.
- **Backlinks history** is monthly, not daily (comments corrected). Its new/lost fields are referring domains, not main domains.

### Docs
- New `manual/portfolio.md`. The portfolio is now covered in the README (feature paragraph, manual index, tools table), `manual/tools.md`, `manual/dashboard.md` (the Domains landing page), `manual/dataforseo.md` (endpoints and live costs per tier), `manual/competitive.md` (the every-domain workflow), `manual/composition.md` (the `_portfolio.db` tables), `seo_audit_help`, and the server.json / .mcpb descriptions.

### Tests
- `scripts/probe-portfolio.mjs` (50 assertions, fixture-fed, no network), added to `npm test`.

## [0.16.3] — 2026-10-24

The Docker MCP gateway cold-start fix (#76) and a dependency security update.

### Fixed
- **Docker MCP gateway: every tool call took about 90 seconds (#76).** Following the README, a gateway user removed `longLived: true` once the job runner was in place and kept `npx` on `node:22-slim`. The gateway then started a fresh worker for every tool call, each one installing the package first, so even `seo_audit_help` took 88-108 s and timed out in Claude Code. The README and the getting-started manual now lead with an image that has the package preinstalled plus `longLived: true`, alongside the runner. The runner keeps jobs alive and `longLived` keeps the worker warm, so the two work together. Measured on a live gateway: 88-108 s per call before; 2 s for the first call on a connection and instant after, with a sync queued through the warm worker still claimed and finished by the runner. The doc's "a worker per client connection" was only true with `longLived`, and is corrected.
- **The server warns when it was started by `npx` inside a container.** One line on stderr at start-up, visible in the gateway's `docker logs`, pointing at the README section. It can't see the gateway's `longLived` setting, so it warns on what it can see: an `_npx` install path plus `/.dockerenv`. Claude Desktop and Claude Code (npx, no container) and a prebuilt image (global install) don't trigger it.
- The interrupted-job message no longer calls `longLived: true` an older stopgap; it says to keep it.

### Security
- `npm audit fix`: dependency advisories from 1 critical / 15 high / 4 moderate to 0 / 1 / 0 (lockfile only). The one remaining high is `zod` <4.6.6; the fix is the zod 3 → 4 major upgrade, which touches every tool schema and is left for a minor release.

### Tests
- `scripts/probe-startup-hints.mjs` (7 assertions), added to `npm test`.

## [0.16.2] — 2026-10-17

Fixes from the live 0.16.1 test on a 5.5 GB property.

### Fixed
- **Job tools reply at once.** `sync_gsc`, `start_crawl`, `sync_crux`, `refresh_property` and `data_storage check` return their job id before the job touches the database: the job body used to run in the microtask queue ahead of the tool's reply, so on the live property `sync_gsc` answered after 33.8 s and the gateway client timed out. The GSC search-type check reads the end rows of each table instead of scanning all of them (2.7 s on a warm 7.6M-row copy), and `sync_gsc`'s planned range is read on a read-only handle (two index-backed lookups). On a copy of that database the replies went from 2.7 s / 2.7 s / 1.5 s (`sync_gsc` / `refresh_property` / `sync_crux`, warm cache) to under 0.03 s.
- **`data_storage` row counts are cached** in `_storage-counts.json` beside the databases, keyed by the size and modification time of each database and its WAL, so a listing only recounts what changed (the counts were most of a 9.1 s cold first call).
- **No stale "two row shapes" banner after the GSC migration.** The Summary note about days stored in both all-country and per-country rows shows only while the storage is pending or migrating (counting the days not yet moved), never once migrated. The `nonbrand-decline-masked` evidence follows the same rule.
- **Regrouped findings are not "resolved".** A check whose finding grain changed between two audits is left out of that pair's opened / resolved / carried counts, with the note "accessibility findings regrouped in 0.16.1; not counted": the 0.16.1 accessibility roll-up had made the live Summary read "759 resolved since the last audit", 730 of them re-keyed findings. Runs record the grain in `audit_runs.check_ids` (`a11y-link-name@2`); earlier runs have it read from their findings. The verdict, the "What's broken" change column and the health chart agree.
- **"Accessibility", not "accessibility".** Every area label (Summary, Issues filters and accordions, the `run_audit` report) comes from one map, and an unlabelled category is capitalised rather than shown raw.
- **Country and device breakdowns explain an empty window.** When the 28-day window has no segment rows (per-country syncs stopped before it), the Search performance card says when the last segment sync ended and to run `sync_gsc` with `segments:true`, instead of disappearing. The payload carries `segmentsLastDate`, and the Summary's coverage footer gains a "Device & country" chip.

## [0.16.1] — 2026-10-17

Reliability fixes from the live 0.16.0 test.

### Upgrade notes
- **Re-crawl to get the accessibility roll-up.** The crawl now records which elements fail the a11y checks; pages crawled before 0.16.1 keep one finding per page until the next crawl.
- **Restart the MCP client after upgrading.** Clients cache the tool list when they connect, so new tools stay invisible until a restart.

### Fixed
- **Dashboard links under Docker.** Inside a container (Docker's `/.dockerenv`, Podman's `/run/.containerenv`, or a container cgroup) whose dashboard binds a random port without `SAC_DASHBOARD_BIND=0.0.0.0` + `SAC_DASHBOARD_PORT`, completed data jobs, `run_audit`, `open_dashboard` and `serve_dashboard` no longer present `http://127.0.0.1:<port>` as openable: they say the link only works inside the container and give the dashboard sidecar's `docker run` line, or `get_dashboard` in chat. Bare metal is unchanged.
- **`run_audit` reply size.** `top` is parsed objects (finding `id`, check, URL, priority, traffic, effort, trimmed evidence), 10 by default with a new `topLimit` argument up to 50; each check's title and fix appear once, in a `checks` map and once in the markdown; evidence lists are cut to 3 with a `<key>Total` count. On a copy of a 2,300-finding site the reply fell from 58,392 to 20,200 characters. `query_audit` is still the drill-down.
- **Priority calibration.** Asset findings (`image-oversized`, `image-legacy-format`, `static-asset-uncached`, `render-blocking-head-resources`, `broken-image`) and accessibility findings stake a tenth of the keyed page's clicks (`PAGE_EXPERIENCE_STAKE_SHARE`, recorded per finding as `effort.stakeShare`) instead of all of them, so an oversized image on the top page no longer outranks a high-severity CTR or traffic-decay finding on the same page. Ordering only; explained in [checks.md](manual/checks.md).
- **Accessibility template noise.** `a11y-link-name`, `a11y-button-name` and `a11y-duplicate-id` report one finding per set of shared elements that sit on the same pages (`scope: "template"`, with the page count, sample pages and the element selectors), plus one per page for its own extras. On the test site: 415 to 107, 415 to 1, and 13 to 13 (page-specific ids).
- **`data_storage` and backups.** Lists every `<db>.bak-*` backup per property with size and date (the GSC migration's marked), counts them in the total, and says they can be deleted once the migration or repair is confirmed; shows each property's GSC storage state (migrated, pending, migrating, or deferred with the reason, now recorded when a migration is refused for disk). The migration no longer leaves an empty `-wal` and a `-shm` beside its backup (it verified the copy on a read-only handle), and `data_storage` removes the ones 0.16.0 left.
- **Runner wording.** A cleanly stopped runner keeps its registry row, marked stopped, so a queued job's advice says "the last runner stopped at <time>" rather than "no runner has ever checked in to this data directory".
- **CrUX card alignment.** The distribution bars in the Crawl health CrUX card line up whatever the band badge says.
- The reranker no longer logs the expected `device 'dml' unavailable, falling back` off Windows.

### Docs
- README Docker section and getting-started: a fresh gateway worker waits about a minute for `npx` to install; pin `@houtini/seo-audit-console@<version>`, pre-warm a mounted npm cache once after an upgrade, or build a three-line image with the package preinstalled. Restart the MCP client after upgrading.

## [0.16.0] — 2026-10-17

### Upgrade notes
- **The first Search Console sync after upgrading migrates the GSC storage, once (#69).** Device and country rows move out of `search_analytics` into their own table, `search_analytics_segments`, on any database that held both shapes. Before it moves anything it checks free disk (room for the backup, plus half the database, plus 256 MB; without it the migration is deferred: the sync runs in the old layout with correct totals, says so, and migrates on a later sync once there's space) and writes an online backup beside the database, `<db>.bak-<stamp>`, **the same size as the database**: a 5 GB database leaves a 5 GB `.bak`. It then moves a batch of days per transaction and resumes on the next sync if interrupted; readers stay correct throughout. Afterwards run `data_storage` `prune` with `vacuum` to reclaim the freed pages (5.5 GB to 4.4 GB on the test copy), and delete the `.bak` yourself once you're satisfied. A database that only ever held one shape is marked done on first open, with no backup.
- **Docker MCP gateway users:** jobs can now run in a separate `seo-audit-runner` container (#66). Start the runner, then set `SAC_JOB_RUNNER=external` on the catalog entry and remove `longLived: true` ([README](README.md#docker-and-the-docker-mcp-gateway)). Without the variable nothing changes.
- **Placeholder keys now switch a tier off (#60).** A blank optional key, or leftover template text (`your-...`, `<...>`, `changeme`, `${...}`), counts as unset, with one line in the server log.

### Added
- **Summary tab, the new landing view (#59):** freshness, a templated verdict, headline tiles, 16 months of clicks, health per audit with opened/resolved issues, what's broken by area, "Do this first", changes since the last crawl, ranking mix, page movers, AI search and data coverage; works crawl-only, at phone width, in both themes and in redact mode.
- **Audit history (#48):** `audit_runs` stores the health score, the check set and the server version per run, past runs are backfilled where the crawl is unambiguous, and the payload carries `healthHistory` and `auditDeltas` (opened / resolved / carried between comparable audits).
- **CrUX field data, AI search bots, indexing alarm and non-brand decline (#63):** `sync_crux` (free, `CRUX_API_KEY`) stores real-user LCP, INP, CLS, FCP, TTFB, the LCP sub-parts and resource type for the origin and top pages, phone and desktop, with history; checks `crux-field-lcp` / `-inp` / `-cls`, `crux-regression`, `site-wide-indexing-alarm`, `snippet-restricted`, `ai-search-bot-blocked` and `nonbrand-decline-masked`; `refresh_property` runs CrUX when the key is set.
- **External job runner (#66):** the `seo-audit-runner` bin runs queued jobs from `_jobs.db` when the server has `SAC_JOB_RUNNER=external`, so gateway workers are disposable; a real `queued` state, no-runner advice with the `docker run` line, graceful stop, `SAC_RUNNER_CONCURRENCY`.
- **Redirect hygiene and ecommerce checks (#67):** `redirect-to-non-indexable`, `redirect-to-homepage`, `redirect-loop`, `temporary-redirect-with-equity`, `redirect-retired`, `product-gone-404` and `merchant-listing-incomplete`.
- **Cross-host canonicals, hreflang validation and asset checks (#70):** `canonical-cross-host`, four new hreflang checks, and six asset checks over the subresources every crawl now records (`page_resources`; `headResources:true` adds a header-only pass into `resource_assets`), with "not collected" reported instead of a pass when their data is missing.
- **Site probes and JS-render divergence (#71):** every crawl ends with up to five site probes (`siteProbes:false` skips them) for `soft-404-handling` and `host-variant-split`; `render_pages` records raw vs rendered canonical, title, robots and main-content words for `canonical-changed-by-js`, `title-changed-by-js`, `noindex-changed-by-js` and `hydration-content-loss`.
- **Crawl progress and the backlink profile (#53):** `check_crawl_status` reports the stage, pages vs `maxPages`, pages/sec and an ETA; `pull_backlinks` stores referring domains, anchors and daily history, shown at the top of the Links tab.
- The check registry grows from 111 checks in 0.15.0 to 143.

### Changed
- **The crawler adapts to 429 rate limits (#60):** a 429 (or 503 with `Retry-After`) halves concurrency and honours `Retry-After`, clean responses add workers back, throttled URLs are re-queued and, if still limited, stored as `rate_limited` rather than as errors; Shopify stores start at concurrency 3.
- **Segment rows get their own table (#69):** `search_analytics` holds all-country totals only, device and country rows live in `search_analytics_segments`, the sync settles each day's totals at write time, and the #64 read-time slowdown is gone (see Upgrade notes).
- **The Overview tab is retired (#59):** the Summary replaces it and its panels moved to the tabs they belong to; `?tab=overview` opens the Summary.
- **Docs (#49, #62):** README and manual brought up to the released code; the config templates list every optional key as an empty string (empty = off); a README "Opening the dashboard" section; the gateway worker model explained.

### Fixed
- **Search Console totals no longer double-count (#64):** a day stored in two row shapes is read once through the `gsc_rows` views everywhere (dashboard, Summary, audit, `query_data`, recon); brand detection matches a concatenated domain typed as separate words.
- **Code and config drift from the 0.14.1 docs pass (#53):** the dashboard sidecar honours `data_location`, the Majestic cache default matches, and tool descriptions match the code.
- **Placeholder API keys no longer switch a tier on (#60):** every optional key is read through one placeholder-safe helper in the server and the dashboard sidecar.
- **Real-data dashboard fixes from a full rehearsal (#72):** the CrUX card and tile, empty states, number formats, freshness lines, the brand on exact-match domains, truncated labels and network isolates.
- **Release pass (#68):** two-column dashboard rows size to their content instead of stretching the shorter panel; the field-CWV tile's sparkline and the CrUX distribution key no longer overflow their card; `start_crawl` exposes `siteProbes`; a finished `sync_crux` offers the dashboard link like other data jobs; the demo property carries CrUX history (with a phone INP regression) and a backlink profile, so every screenshot shows real states; docs checked against the release code.
- **End-to-end release fixes:** `render_pages` on an install without the Chromium binary (npm installs the optional `playwright` package but not its browser) now stops and says how to install it, instead of reporting a completed job that rendered nothing; per-page render failures are counted and named in the result; a failed browser launch is retried on the next call. The critical `site-wide-indexing-alarm` traffic trigger now needs more than a 40% week-on-week drop in pages earning impressions from a prior week of at least 50 (a 58 to 46 page dip on a healthy small site had raised it). A finished crawl reports its fetch rate in pages/sec, not an average diluted by the outbound-link stage. Source maps are no longer shipped in the npm package (394 to 200 files).
- **Code-review fixes on the release:** a GSC sync whose one-time storage migration is refused for lack of disk now runs in the old layout (correct totals via the views) and says the migration was deferred, instead of failing; a queued job no runner can claim stops blocking prune/repair and reads "queued (no runner)"; the runner's printed `docker run` line passes `CRUX_API_KEY`, `fts-index` jobs resolve their database in the runner's own data dir, and a cancelled job is aborted and logged once; CrUX URL picks, asset page ordering and brand totals read de-duplicated `gsc_rows`; non-ASCII branded queries match; the verdict reads "non-brand up from none"; the sync start reply states the range actually fetched; `host-variant-split` is one finding per page listing every failing twin.

## [0.15.0] — 2026-10-17

### Removed
- **The paid competitor fetchers.** `FIRECRAWL_API_KEY` and `SUPADATA_API_KEY` are no longer read; delete them from your config at leisure (they're harmless if left). Content recon's competitor fetch now needs no API key at all: competitor pages go through the browser-profile HTTP fetch, Reddit threads through their `.json`, and the ranking videos are listed for you to watch rather than transcribed. The Claude Desktop extension no longer asks for those two keys.

### Fixed
- **`probe_urls` could be walked off the property by a redirect.** Only the input URLs were host-checked; every `Location` was then followed and parsed, so an open redirect on the site (`/out?to=…`) turned a probe into a fetch of an arbitrary or internal-network URL. The own-host guard now applies at every hop: an off-property redirect is recorded (target and status, flagged `redirectsOffProperty`) and not fetched. `triage_404s`, which verifies candidates through `probe_urls`, says so in its reason.
- **`recon_targets scrapeCompetitors:true` silently did nothing without a paid-fetcher key**, including the free Reddit and plain-HTTP paths it advertised. It now always runs. Ranking videos no longer take a fetch slot; they're listed separately. Competitor pages are decoded through their declared charset.
- **Job status is per property, and destructive guards are conservative.** Every job now records which property database it works on (`scope`) from its first registry write. The dashboard asks "is a crawl live for *this* property", so a live crawl on one site no longer keeps another site's dead crawl showing as running; the crawled-but-unsynced view gets the same check. `data_storage` vacuum / delete-property / repair now refuse while any job *may* be running (stored running, heartbeat within 30 minutes), not just while one reads as live: a long synchronous step can starve the 20-second heartbeat and make a busy job look interrupted for a while, which is cosmetic on screen but must never let a prune write under it. The full-text index build is deduplicated per property from its first write, and a job's first progress update is recorded straight away.
- **An audit killed mid-run showed as "running" forever.** The engine writes `status='running'` at start, and the 30-minute "interrupted" fallback only applied to rows with no status. A `running` audit now gets the same age check.
- **The crawl-health URL flow under-counted redirects.** It counted 3xx in `pages`, but an internal redirect is stored under its final URL with the final 200, so only the few redirect-outs that leave the site showed up. Redirect buckets now come from `redirect_sources` (plus any 3xx page never followed), counting each source once.
- **Sitemap discovery reported declared sitemaps as undeclared, and re-parsed them.** Sitemaps were compared as raw strings, so a www/apex or scheme respelling of a declared index looked like a different, undeclared one, and Yoast's `/sitemap.xml` and `/wp-sitemap.xml` (both redirecting to `/sitemap_index.xml`) were parsed again and listed as undeclared. Discovery now compares by URL key and by redirect target; a spelling that fails to fetch still lets another spelling of the same sitemap be tried.
- **The DataForSEO cache had two defaults.** The MCP treated a cached response as fresh for 20 days and the dashboard sidecar for 7, on the same cache file, so the sidecar could pay to refetch what the MCP still served. One shared default now: 20 days (`DATAFORSEO_CACHE_DAYS` still overrides).
- **Full-text index on query strings, hardened.** Its content table used an implicit rowid, which SQLite reserves the right to renumber on `VACUUM`; that would leave `query_data` `match` resolving to the wrong queries. It now uses an explicit integer key (existing databases migrate and re-index on first use). Not reproducible on the SQLite currently bundled, which kept rowids in a direct test, so this is a guard against undocumented behaviour rather than a live bug.

### Docs
- A **Quick start** near the top of the README with the npm (`npx`) setup for Claude Desktop and a one-line `claude mcp add` for Claude Code. The install section and the Claude Code guide are npx-first, including the team `.mcp.json`, where a local clone path doesn't exist on teammates' machines.

### Tests
- New `scripts/probe-review-0-15.mjs` (off-property redirects, sitemap dedupe, URL-flow counts, the cache default, keyless competitor fetch, all against a local HTTP server) and new cases in `probe-jobs` and `probe-fts`. `npm test` now also runs `probe:fts` and `probe:review-0-15`.

## [0.14.1] — 2026-10-17

### Changed
- **Dashboard redesign: crawl and network intelligence (#38 part 1).** Built on the existing data contracts:
  - A sticky sidebar (property, navigation, data freshness) replaces the pill tabs, under a slim top bar. The graphite dark and cool-paper light themes share one signal-green accent.
  - The Overview is rebuilt: KPI strip, clicks / impressions / position as small multiples, findings by priority, crawl-health status mix, a site-network preview, top keywords and pages, and a jobs and data-freshness panel.
  - Crawl health gets a KPI strip and a canonical / redirect / 404 breakdown. The Network tab (formerly Architecture) leads with the full crawl graph, and Issues gets a by-area filter.
  - The two dual-axis charts (rank and clicks; DataForSEO keywords vs ETV) become small multiples.
- Docs screenshots refreshed for the redesign, from the fictional demo property. `site-health.png`, `architecture.png` and `tab-arch.png` become `crawl-health.png`, `network.png` and `tab-network.png`, and the README and manual captions follow the tab renames (Crawl health, Network).

### Added
- `npm run demo:property` (`scripts/demo-property.mjs`) builds a fully populated, fictional demo property (Larchmere Outfitters, `larchmere.example`): synthetic GSC history, a real crawl of a synthetic site, and a real audit. `npm run demo:screenshots` captures the docs screenshots from it, so no real property's data reaches the repo.
- Dashboard payload: `freshness`, read from the property database on every load (outside the cache), so the standalone dashboard sidecar shows the same job status as the MCP. Also `crawlHealth.urlFlow`, the canonical / redirect / not-found buckets with the most-linked example URL per bucket.

### Fixed
- **Dashboard (review of the redesign).** A crashed audit no longer shows as "running" forever: the engine records `audit_runs.status` (running / completed / failed, with the error), and a status-less run older than 30 minutes reads "interrupted". The crawl freshness line and the Overview crawl stamp name the crawl whose pages are actually on screen (`freshness.shownCrawl`): a failed run that wrote pages is shown as that run's partial snapshot, one that wrote nothing defers to the last completed crawl. A crawled-but-unsynced property keeps its freshness panel (the empty payload carries `freshness`). The Non-200 KPI counts HTTP statuses only, with robots-blocked and fetch-failed URLs shown separately, so it can't exceed the crawled total. "Missing canonical" excludes non-indexable pages; the temporary-redirect bucket is labelled 302/303/307. Tab switches scroll to the top only on a real click, so re-renders and cross-links keep the reader's place; the full Network force layout is drawn when its tab is first shown rather than on every render; dead CSS from the removed hub and health-score markup is gone; the severity vocabulary and percentage-change helper are shared between the two UI modules; the smoke test's freshness assertion fails cleanly instead of throwing.
- **`triage_404s` verification is explicit.** The reply says whether the live check ran and how many candidates it covered, and warns in capitals when it could not run (the stored buckets are then unverified). A URL caught by a blanket 404→homepage rule keeps its redirect bucket with a note instead of being reported as already handled; a redirect that already points at the suggested target is marked as matching. When URLs are no longer 404s live, the reply recommends a re-crawl.
- **Async jobs vanished when the server process exited, with a bare `not_found`** (#9, code side). Jobs are now also written to a small SQLite registry, `_jobs.db` in the data directory (WAL; on start, on progress at most every 2 s, on a 20 s heartbeat, on finish). `check_sync_status` / `check_crawl_status` look in memory first, then the registry, so a finished job's result survives a restart. A `running` job owned by another process whose heartbeat is over 90 s old reads as the new state `interrupted`, with an explanation that points at `longLived: true` for the Docker MCP gateway. Nothing rewrites another process's rows, so two servers can share a data directory. If the registry can't be opened the server warns once on stderr and tracks jobs in memory only. A truly unknown id still returns `not_found`, now with the per-call-container explanation. The dashboard's freshness panel reports a crawl still marked `running` with no live crawl job as `interrupted`. Keeping the work alive under the gateway is configuration, not code: README, "Docker and the Docker MCP gateway". `npm test` now also runs `probe:jobs`.
- **`triage_404s` suggested redirects for URLs that already redirect live, and let shared suffix tokens inflate matches** (#40). Redirect and review candidates are now probed live before bucketing (`verify:true` by default, up to 50 URLs, 30s): a URL that already 3xx's to a live page lands in a new `already-redirected` bucket with its live destination, so a suggestion never replaces a correct redirect; one answering 200 lands in `live-now`. Slug similarity weights tokens by how many live URLs carry them, so `stormforcegaming-buyers-guide` no longer matches `syncmesh-buyers-guide` on `buyers-guide` alone while a typo of a rare brand token still scores high. Archive targets (`/tag/`, `/category/`, `/author/`, `/page/N`) are discounted and flagged `weakTarget`.

## [0.14.0] — 2026-10-16

Fixes and features from the 0.13.1 code review and the first field test (issues #10-#37, except the Docker gateway item in #9). 107 → 111 checks.

### Added
- **`probe_urls`** (#30): fetch any URLs on your own host - including ones the model generates to test a hypothesis - and get status, the full redirect chain, canonical, meta robots / X-Robots-Tag, title, a content fingerprint and cache headers. `variantsOf` generates case, slash, `index.php`, unknown-param, scheme and www/apex variants of a URL and judges whether the site normalises each (one redirect), contains it (200 + canonical: indexing safe, but crawled and usually cache-bypassing) or serves a duplicate. Max 50 URLs a call inside a 45-second budget; `persist:true` saves to a `probes` table.
- **`triage_404s`** (#31): crawled 404s get discovery sources, clicks, impressions, last-seen date, backlinks and the closest live URL by slug similarity, bucketed redirect / review / ignore, with a paste-ready 301 map.
- **Integrity check and index repair** (#34): `data_storage {siteUrl, check:true}` runs SQLite's full `integrity_check` (or `check:"quick"`) as a background job in a worker thread and names damaged indexes; `prune {action:"repair"}` with `confirm:true` backs up the file, REINDEXes only the damaged indexes and re-checks. A failed job whose error is SQLite corruption now points at this.
- **External link checking** (#36): after each crawl every distinct outbound link target is checked - HEAD with a ranged-GET fallback when HEAD is rejected, one request at a time per host with several hosts in parallel, a per-host cap per run, cached 7 days in `external_link_status`. 401/403/429 and Cloudflare challenges are `unverifiable`, never broken. New checks **`external-broken`** (per linking page, with status or error and anchor) and **`external-redirected`** (permanent redirects; deep links now landing on a homepage flagged as likely removed). `start_crawl checkExternal:false` skips it; `externalCacheDays` tunes the cache.
- **Subresource inventory** (#37): every crawl records what each page loads in `page_resources` - CSS, JS, preloads, fonts from inline `@font-face`, images, icons - with type, first/third party, head/body position, async/defer/preload/module, crossorigin and media, from the HTML parse already happening (nothing downloaded). `start_crawl headResources:true` adds a header-only pass over CSS/JS/fonts into `resource_assets` (status, size, cache-control, pages using it).
- **FTS5 full-text search** (#35): `query_data` filter op `match` (FTS5 syntax: words, "phrases", prefix*, AND/OR/NOT, NEAR) over GSC queries (a distinct-query index, maintained per sync batch in the same transaction, ~7% insert overhead), page titles / H1s / body text and anchor text (trigger-maintained). Older databases are backfilled once on first use, never at open.
- **Chrome fallback on bot blocks**: the crawler, outbound-link checker and `probe_urls` keep their honest user agent, but a bot block (403, 999, or a Cloudflare / Akamai / DataDome challenge) is retried once as desktop Chrome with browser headers. After three pages in a row need it, the rest of the crawl runs as Chrome. `pages.fetched_as` / `external_link_status.fetched_as` / `blockedAsBot` record which identity got through, and the crawl result and status text report the blocking seen. An explicit `userAgent` or `chromeFallback:false` disables it; rate limits keep their backoff and robots.txt is always respected.
- **Dashboards offered on completion** (#38, part 2): sync, crawl and inspect jobs start the local dashboard server when they finish and carry the link in their result, as `refresh_property` already did; the completed job's status text says the dashboard is updated and gives the link (or points at `get_dashboard` where no port can be served). New **`open_dashboard {siteUrl}`** tool.
- **`duplicate-article-entities`** check (#28): more than one Article entity on one URL, e.g. an SEO plugin's graph plus a theme-embedded Article.
- **`image-empty-alt-content`** judgement check (#21): `alt=""` images inside the main content, which are often content images whose alt was never written.
- New columns: `pages.images_empty_alt` / `images_empty_alt_content` (#21, #23), `links.href_form` - absolute / protocol-relative / root-relative / relative as written (#26). New tables: `redirect_sources` (every crawled URL that redirected, with every hop of its chain), `probes`, `page_resources`, `resource_assets` and `external_link_status`, all queryable via `query_data`.

### Fixed
- **`backlinks-to-404` raised false crit findings** (#32): it used the status stored at backlink-pull time. It now takes status from the latest crawl first, judges a redirected URL by where it lands, and only falls back to the pull status (labelled with its age) when the crawl never reached the URL. The crawler seeds the top 200 backlinked URLs and records every redirect source, even when the target page was already crawled.
- **`article-no-author`** fired when one of several Article nodes lacked an author, and didn't follow an `author` given as an `@id` reference (#28). It now fires only when no Article node names an author. Article checks also no longer skip `BlogPosting`-only pages, which a `LIKE '%Article%'` prefilter silently excluded.
- **Sitemap discovery missed children of an undeclared `sitemap_index.xml`** (#25): the conventional locations are now probed on every crawl, not only when robots.txt lists none; the crawl result names undeclared sitemaps.
- **`data_storage.lastCrawl` counted crawls that never completed** (#20, #29): it's now the last completed crawl, and an incomplete latest run is listed separately.
- **Incremental GSC sync now replaces the lag days** (#22): the last 4 stored days are re-pulled into a staging table and swapped in with one bounded transaction (only the re-pulled window, only after every page arrived, never on an empty response), so a partial final day, or rows Google later drops, are corrected and a failed or historical sync loses nothing.
- **Job tools** (#19, #27, #33): job-starting tools return their JSON in the text reply too; `check_sync_status` / `check_crawl_status` are one handler whose text includes a failed job's reason and latest progress; failures are logged to stderr; `sync_gsc`'s start reply shows the range it will actually fetch (the incremental start), not the requested 90-day default.
- **`og:image`, URL-valued `og:` / `twitter:` tags and `rel=amphtml` now honour `<base href>`** (#12), completing the 0.13.1 fix.
- **Missing meta description stored as NULL** rather than 0, so it's distinguishable from an empty one (#24).
- `list_checks` / `run_audit` accept the `accessibility` category (#10); an empty `SAC_DATA_DIR` no longer resolves databases against the process cwd (#11); `recon_todos` remeasure fails loudly without DataForSEO (#13); `recon_targets` with `urls: []` no longer reports 0 pages (#14); `competitors_domain` uses the shared host cleaner (#15); `news_discovery` reports `cached` only when a source was cached (#16); the DataForSEO cache default is 20 days everywhere (#17); the mcpb manifest's check count and license are corrected and now synced from package.json at pack time (#18).

### Notes
- Re-crawl to populate the new columns and `redirect_sources`; existing rows keep working (new columns are NULL until then).
- The outbound-link pass runs after the crawl is marked completed, so a long pass never leaves a finished crawl looking unfinished. On large databases the first full-text `match` builds its index as a background job instead of stalling the call.
- Crawls now also check outbound links by default, which adds time on the first crawl of a link-heavy site; later crawls reuse the 7-day cache.
- New regression probes: `probe:jobs`, `probe:crawl-local` (end-to-end crawl against a local fixture server), `probe:checks-v2`, `probe:integrity`, `probe:probeurls`, `probe:triage404`, `probe:fts`, `probe:external`.

## [0.13.1] — 2026-10-16

### Fixed
- **Crawler honours `<base href>` when resolving relative URLs.** Links, image sources, the canonical and hreflang alternates were all resolved against the page URL, but browsers and Googlebot resolve them against the document's first `<base href>`. On a site that emits `<base href="https://example.com/">` with relative nav hrefs such as `href="buildings/x/"`, a link on `/areas/england/` was crawled as `/areas/england/buildings/x/` instead of `/buildings/x/` - on one 4,000-URL crawl that produced 3,637 phantom 404 pages and 3,635 false broken-internal-link findings, and skewed inlink counts, iPR, orphan and click-depth data for every real page. The extractor now resolves against the base URL (falling back to the page URL when there is no base or it isn't http(s)), and hreflang hrefs are stored absolute. Re-crawl affected properties to replace the bad `pages` / `links` rows. Regression test added to `npm run probe:extract`.

## [0.13.0] — 2026-10-11

### Added - desktop-crawler parity features (99 → 107 checks)
- **Accessibility audit (static axe-core subset).** A new `accessibility` category of deterministic checks decidable from raw HTML: `a11y-link-name`, `a11y-button-name`, `a11y-form-label`, `a11y-viewport-zoom-disabled`, `a11y-duplicate-id`, `a11y-positive-tabindex` (alongside the existing image-alt, heading-hierarchy and missing-lang signals). Accessible-name aware; submit/reset inputs and labelled fields aren't false-flagged. Findings flow into the dashboard by-category view automatically.
- **Semantic near-duplicate detection.** `find_duplicates` embeds each indexable page's title+body with a local sentence model (all-MiniLM-L6-v2, transformers.js/ONNX, GPU with CPU fallback, no Python, no API cost), flags pairs above a cosine threshold (default 0.9), and persists them; `run_audit` reports `near-duplicate-content` (judgement, gated behind `includeJudgement`). The content-similarity / cannibalisation signal the desktop crawlers surface - done locally, with no API cost.
- **JavaScript render tier (Response vs Render).** `render_pages` renders a bounded, sampled set of pages in headless Chromium and diffs the rendered DOM against the raw HTML, surfacing content and internal links that exist only after JavaScript (`content-only-in-rendered-dom`). Opt-in: Playwright is an optional dependency and the render pass is a separate async job, never part of the normal HTTP crawl; it degrades with a clear install hint when the browser isn't present. Install once with `npm i playwright && npx playwright install chromium`.

### Notes
- Each feature ships with a regression test (`npm run probe:a11y` / `probe:neardup` / `probe:render`) and was live-verified. The render tier and the embedding model are both opt-in / downloaded-on-first-use, so a default install is unchanged in size and behaviour.

## [0.12.2] — 2026-10-11

### Fixed
- **Crawled titles / meta descriptions / H1s now whitespace-normalised.** A multi-line `<title>` in the source (e.g. Shopify's `…2500kg\n – Example.com.au`) was stored with the embedded newline intact - the title read with a stray gap in reports and its `title_length` over-counted by a character or two (which could tip the >60-char check). Title, meta description and H1 are now collapsed to single spaces and trimmed, the way a browser renders them, so every length / duplicate / keyword-in-title measurement is computed on the clean string.
- **Crawler honours the response charset (decode once).** HTML bodies were read with `res.text()`, which always decodes UTF-8 regardless of the declared charset - correct for a UTF-8 site but mojibake for a page served as ISO-8859-1 / Windows-1252. Bodies are now decoded once via the declared charset (Content-Type → `<meta charset>` → UTF-8 fallback, invalid label → UTF-8), so non-UTF-8 pages no longer corrupt. New regression test: `npm run probe:charset`.
- **Shopify 429 back-off now pauses the whole crawl, not just the one request.** A 429/503 retry backed off only the request that hit it while the other workers kept hammering the rate-limited host, so pages could still be recorded as 429 (seen on a live shop, including top content pages). A shared throttle gate now makes every worker respect the cooldown after any 429/503, the retry budget is raised (4 → 6) and `Retry-After` is honoured up to 30s. Only the final status after retries is recorded.

### Notes
- **No data-migration is run, by design.** The mojibake reported against stored titles (`â\x80\x93` for "–") was a *display* artifact of the viewer, not the stored bytes: direct inspection of the crawl database showed the en dash stored correctly as UTF-8 (`E2 80 93`) in 2,099 titles and **zero** Latin-1-mojibake rows. A Latin-1→UTF-8 "repair" would therefore have corrupted correct data. Existing rows are repaired simply by re-crawling (the crawler replaces the `pages` snapshot), which also recovers the pages that had been recorded as 429.

## [0.12.1] — 2026-10-06

### Fixed
- **`domain_visibility` ignored its `months` window.** The tool accepted `months` (1-24) but never translated it to a `date_from`, so the DataForSEO endpoint fell back to its default previous-six-months window - `months: 24` silently returned 6. It now sends `date_from` for the requested window (via a shared `historicalDateFrom` helper, computed in UTC on the first of the month so the cache key is stable, clamped to the 2020-10-01 data floor), reports `requestedMonths` alongside the returned `months`, and adds an honest shortfall note when a young domain or the data floor returns fewer months than asked. Live-verified: `months: 24` → 24 points, `months: 6` → 6.
- **Paid-tool cost/cached now match between text and JSON.** `market_sizing` and `serp_features` reported the spend and cache state in the markdown but omitted both from `structuredContent`; `link_intersect` reported the combined `totalCost` (intersect + any competitor-derivation call) in text but exposed only the intersect cost in JSON, understating the spend when competitors were auto-derived. All three now carry the same facts in both surfaces (`link_intersect` adds an `intersectCost`/`deriveCost` breakdown), matching the shape `keyword_volume`, `topic_trend` and `search_intent` already use.

## [0.12.0] — 2026-10-06

### Added
- **Content architecture (topic clusters)** view on the Opportunities tab: your Search Console demand grouped into topic clusters - a pillar topic with supporting sub-topics - each classified covered / thin / gap, with a coverage score, a funnel read (where `keyword_intent` exists), the concrete gaps, and pillar-to-member internal-link suggestions. GSC-first, grounded in your own demand, no paid calls.

### Fixed
- **Historical rank overview returned only ~6 months.** The DataForSEO `historical_rank_overview` call never sent `date_from`, so the endpoint returned its default previous-six-months window - the rank-history / visibility-over-time chart silently showed only ~6 months. Now sends `date_from` (2020-10-01, the endpoint's earliest data) for the full history. Live-verified: 6 → 72 months.

## [0.11.1] — 2026-10-06

### Added
- `?theme=dark|light` deep-link for the served dashboard, so a shared link or a headless capture opens in the chosen theme.

### Fixed
- Redact mode (`?redact=1`) now fully de-identifies a public screenshot: it also blurs the property name (header + switcher) and the highest-impact-fix slugs, and suppresses the crawl-structure-map node labels (canvas text CSS can't blur).

## [0.11.0] — 2026-10-06

### Added - dashboard redesign + new views
- **Houtini house design language** across the whole dashboard and every chart: Schibsted Grotesk + JetBrains Mono, Houtini green as the one accent, warm paper, flat hairline surfaces, with a house-derived warm dark mode. Re-themed via a token remap, so it flows through every ECharts chart.
- **Crawl-structure map** (Architecture) - a force-directed graph of the internal link skeleton, node size = internal PageRank, coloured by health (green indexable / amber non-indexable / red broken). Drag, scroll-zoom, and click a node to open the page. The equity-vs-reality scatter is now click + zoom too.
- **Site Health Score** on Overview (0-100, banded, honest definition: share of crawled internal pages with no critical/high finding), and **coverage %** per issue in the by-category view.
- **Eight new thematic views**, each built from data already collected and hidden when its data is absent: Security / HTTPS header coverage, Structured-data (JSON-LD @type) coverage, GSC index coverage (URL Inspection), Redirect chains, Core Web Vitals, Hreflang / international, Entity & topic graph (Wikidata), and **AI answerability** (local cross-encoder max-passage score per ranking page - the GEO moat).

### Fixed
- A code-review pass fixed: the Security view read the wrong header key (`referrer` vs `referrerPolicy`, always 0%); the Health Score / coverage % counted findings on non-crawled URLs (understated the score, coverage could exceed 100%); structured-data coverage dropped top-level-array JSON-LD; and the structure-map edge selection was made robust when the iPR threshold is 0.

## [0.10.0] — 2026-09-29

### Added
- **Google Trends category support** (following DataForSEO's Sep 2026 category-only filtering). `topic_trend` now takes keywords, a `categoryCode`, or both:
  - keywords alone search every category (unchanged);
  - keywords + `categoryCode` narrow a term to one industry (e.g. "jaguar" inside Autos);
  - `categoryCode` alone returns interest across a whole market, no keyword needed.
  - `related: true` (at most one keyword) adds the top and rising related topics and queries — with a category on its own, this is how you see what's breaking out across a market.
- **`trend_categories`** (free, **52 tools total**) — searches the Google Trends category tree (~1,400 categories) by name for the codes `topic_trend` takes, each with its parent so you pick the right level.
- Verified against the live DataForSEO API: category-only graphs return one value per point and an empty `keywords` array (the series is labelled `category:<code>`); category + `related` returns breakout topics/queries as percentage rises.

## [0.9.1] — 2026-09-24

### Fixed
- Stripped comments from the published build (`removeComments`) so no source comments ship in the npm tarball.

## [0.9.0] — 2026-09-21

### Added
- **Google Discover readiness checks** — 6 new checks (**99 total**) that audit article/news pages for Google Discover, gated so product/listing pages are never flagged:
  - **`discover-max-image-preview`** (flagship) — article pages missing `max-image-preview:large`, the tag that unlocks the large, high-CTR Discover image card. Ships a paste-ready fix.
  - **`discover-missing-og`** — article pages missing `og:title`/`og:image` (Discover builds cards from Open Graph).
  - **`discover-image-schema`** — Article schema that declares no `image`.
  - **`discover-generic-article-type`** — generic `Article` where a more specific `@type` (`NewsArticle`/`LiveBlogPosting`/`ProfilePage`) fits.
  - **`discover-slow-response`** — article response over ~600ms.
  - **`discover-crawl-waste`** — site-level: crawl budget spent on redirects / non-indexable URLs.

### Fixed
- A **code audit** of the new cluster caught two evidence-accuracy bugs, fixed before release:
  - Array `@type` handling — `["Article","BlogPosting"]` is no longer misread as generic `Article` (removed 337 false positives on a test site).
  - `discover-image-schema` now requires a real article node (an empty-array `.some()` had flagged pages with no article schema at all).
- Eligibility now treats typed JSON-LD as authoritative over a blanket `og:type=article`, so listing/product pages aren't matched.

### Changed
- `discover-slow-response` labelled judgement (`N`) with an honest `wallTimeMs` note — it's whole-fetch wall time, not a measured TTFB.

### Docs & repo
- Check count corrected to **99**; DataForSEO cache TTL fixed **20→7 days**, Majestic **20→30 days**; dashboard tab count six→eight.
- De-identified the test property across docs, comments and scripts; all 8 dashboard screenshots replaced.
- Source license headers aligned to **Apache-2.0** (matching the LICENSE).

## [0.8.0] — 2026-08-21

### Added
- **Auto-served dashboard** — `refresh_property` and `run_audit` now start the local dashboard server and return its URL, so a populated property always has a one-click browser link.
- **Docker-aware dashboard sidecar** — a separate publishable entrypoint (`seo-audit-dashboard`) that mounts the shared data volume and serves the identical dashboard on a fixed port, for setups where the MCP runs behind the Docker MCP gateway (which can't publish the server container's ports).
- `serve_dashboard` bind is env-configurable (`SAC_DASHBOARD_BIND`/`SAC_DASHBOARD_PORT`/`SAC_DASHBOARD_URL_HOST`); auto-serve is opt-out via `SAC_AUTOSERVE=0`.

### Changed
- Web dashboard call-handlers factored into one shared module used by both the in-MCP server and the sidecar.

## [0.7.8] — 2026-08-17

### Added
- **Link intersect** (`link_intersect`) — one DataForSEO `domain_intersection` call over a competitor set → the domains linking to your rivals but not you, sorted followed-first by domain trust. Optional **Majestic Trust Flow / Topical Trust Flow** re-sort surfaces genuinely on-topic authority and sinks directory noise.
- **Content recon** (`recon_targets` / `save_recon_todo` / `recon_todos`) — pulls the live Google SERP for a losing page, reads whether the **AI Overview** cites you, and returns a verdict (rank-but-not-cited = a freshness/accuracy fix, not a rewrite). Fetches the ranking competitors + video transcripts and writes gaps to a trackable to-do ledger.
- **Content research** — `news_discovery` (free Google News + DataForSEO), `youtube_discovery`, `topic_trend`.
- **Trapped Authority** report — pages the web trusts (referring domains + Majestic Trust Flow) buried deep in your architecture, where the equity never reaches your money pages.
- **Dashboard redesign** — eight tabs, a report hub, a light/dark toggle, and a shareable self-contained HTML export.

### Changed
- Cache TTLs: DataForSEO 7 days, Majestic 30 days. Results persisted to SQLite so repeat lookups are free.

## [0.6.0] — 2026-08-16 and earlier

Foundation of the tool:
- Merges **Google Search Console** history, a **first-party crawl**, and on-demand **DataForSEO** into one prioritised technical-SEO audit inside Claude, joined on a shared URL key.
- The scored **check engine** — findings ranked by expected clicks per developer-hour, with **D/N honesty** (deterministic findings cite the bytes; judgement checks gated behind a flag) and full traceability from recommendation → finding → datapoint.
- **Finding→fix generators** (`fix_finding`) — paste-ready JSON-LD, 301 rules, internal-link suggestions.
- Hand-rolled, stdio-safe crawler seeding discovery from links + sitemap + GSC-known URLs; post-crawl internal PageRank, click-depth and in-degree.
- Incremental GSC sync, change-detection (`detect_changes`), sitemap reconciliation, and the **AI-search layer** — a local cross-encoder passage-scorer (no Python, cannot hallucinate) plus agent-readiness scoring.

[0.9.0]: https://www.npmjs.com/package/@houtini/seo-audit-console/v/0.9.0
[0.8.0]: https://www.npmjs.com/package/@houtini/seo-audit-console/v/0.8.0
[0.7.8]: https://www.npmjs.com/package/@houtini/seo-audit-console/v/0.7.8
[0.6.0]: https://www.npmjs.com/package/@houtini/seo-audit-console/v/0.6.0
