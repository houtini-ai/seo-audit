<p align="center">
  <img src="https://raw.githubusercontent.com/houtini-ai/seo-audit/master/assets/logo.png" width="120" height="120" alt="SEO Audit Console" />
</p>

# SEO Audit Console - the SEO console for Claude

**Audit your site, research keywords and competitors, plan content and watch every site you run, from your own Search Console data and a live crawl.**

[![npm version](https://img.shields.io/npm/v/@houtini/seo-audit-console.svg?style=flat-square)](https://www.npmjs.com/package/@houtini/seo-audit-console)
[![npm downloads a month](https://img.shields.io/npm/dm/@houtini/seo-audit-console?style=flat-square)](https://www.npmjs.com/package/@houtini/seo-audit-console)
[![Listed in the Claude plugin directory](https://img.shields.io/badge/Claude_plugin_directory-listed-D97757?style=flat-square)](https://claude.ai/customize/plugins/id/00ef5ac1-2c75-479d-9cb1-0eff0377e786%40anthropic-plugin-directory?via=directory)
[![Listed in the MCP Registry](https://img.shields.io/badge/MCP_Registry-listed-blue?style=flat-square)](https://registry.modelcontextprotocol.io)
[![Licence: Houtini Single User](https://img.shields.io/badge/Licence-Houtini_Single_User-blue.svg?style=flat-square)](./LICENSE)

[![Tests](https://github.com/houtini-ai/seo-audit/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/houtini-ai/seo-audit/actions/workflows/ci.yml)
[![CodeQL code scan](https://github.com/houtini-ai/seo-audit/actions/workflows/github-code-scanning/codeql/badge.svg)](https://github.com/houtini-ai/seo-audit/actions/workflows/github-code-scanning/codeql)
[![Socket package scan](https://socket.dev/api/badge/npm/package/@houtini/seo-audit-console)](https://socket.dev/npm/package/@houtini/seo-audit-console)
[![Snyk](https://snyk.io/test/github/houtini-ai/seo-audit/badge.svg)](https://snyk.io/test/github/houtini-ai/seo-audit)
[![No telemetry](https://img.shields.io/badge/telemetry-none-2ea44f?style=flat-square)](#privacy-and-data)

You start with one sentence:

> Audit my site, yoursite.com

Claude then collects your Google Search Console history, crawls the site, asks Google how it sees your top pages, runs 196 checks and updates a dashboard on your computer. It writes you an SEO audit and a content audit from the results, and offers both as a PDF. Findings are ranked by the clicks a fix could win for the time it takes, and for some of them Claude can write the fix: the redirect rule, the structured data or the internal links.

To install it you need [Node.js](https://nodejs.org) 22.19 or newer, and a Google key file that can read your Search Console. In Claude Code it is then one command:

```bash
claude mcp add seo-audit-console --env GOOGLE_APPLICATION_CREDENTIALS=C:/path/to/service-account.json -- npx -y @houtini/seo-audit-console
```

[Installation](#installation) below covers Claude Desktop and the key file. **New to Claude? [Install SEO Audit Console step by step](https://houtini.com/articles/seo-audit-in-claude/)** has a picture for each screen. If this is your first MCP server, the **[Getting started guide](manual/getting-started.md)** goes from a fresh machine to your first audit in about ten minutes, with screenshots.

The audit needs only Search Console, which is free. **DataForSEO** and **Majestic** are optional paid services for competitor, keyword and link research. The databases stay on your machine.

[![The Summary tab: a one-line verdict, the five things to do first, four numbers, 16 months of clicks, health per audit, what's broken, what changed since the last crawl and AI search](https://raw.githubusercontent.com/houtini-ai/seo-audit/master/assets/dashboard-summary.png)](https://github.com/houtini-ai/seo-audit)

> Source-available and free for single users; each release becomes open source (Apache-2.0) after three years. For licensing, server hosting and customisation enquiries please contact **[hello@houtini.com](mailto:hello@houtini.com)**.

## Installation

The package is on npm, so there is nothing to clone or build.

**1. Give it access to Search Console.** Create a Google Cloud service account and download its JSON key. Then add the service account's email address as a user on your property in Search Console. That second part is the step everyone misses, and without it the tool can't see your data. [Getting started](manual/getting-started.md#2-connect-google-search-console) shows each screen.

**2. Add it to Claude.** Pick the one that fits:

- **Claude Desktop on Windows: the one-click install.** Download `seo-audit-console.mcpb` from the [latest release](https://github.com/houtini-ai/seo-audit/releases/latest). In Claude, open **Settings > Desktop app**, click **Manage** next to **Extensions** (**Settings > Extensions** in older versions) and install the file from there. It asks for your key file in a form, so there is no config to edit and no Node.js to install. It doesn't update itself: to update, install the newer file the same way. [Every step is here](manual/getting-started.md#one-click-install-claude-desktop-on-windows).
- **Claude Code:** use the command above.
- **Claude Desktop on a Mac, or by hand on Windows:** open Settings > Developer > Edit Config and add this to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "seo-audit-console": {
      "command": "npx",
      "args": ["-y", "@houtini/seo-audit-console"],
      "env": {
        "GOOGLE_APPLICATION_CREDENTIALS": "C:/path/to/service-account.json",
        "DATAFORSEO_USERNAME": "",
        "DATAFORSEO_PASSWORD": "",
        "MAJESTIC_API_KEY": "",
        "CRUX_API_KEY": "",
        "GEMINI_API_KEY": ""
      }
    }
  }
}
```

**3. Restart Claude**, ask *"list properties"* to check that it is connected, then *"audit my site, yoursite.com"*.

Only `GOOGLE_APPLICATION_CREDENTIALS` is required. An empty value switches that service off, and so does leftover template text such as `your-key-here`.

| Setting | What it adds | Cost |
|---|---|---|
| `DATAFORSEO_USERNAME`, `DATAFORSEO_PASSWORD` | Search volumes, live results pages, competitors and backlinks. Use the API login and password, not the ones you sign in with | Paid per lookup |
| `MAJESTIC_API_KEY` | Trust Flow, to sort link prospects by authority | Your Majestic plan |
| `CRUX_API_KEY` | Core Web Vitals from real Chrome users, and the speed test in Research | Free |
| `GEMINI_API_KEY` | Checks facts on your pages against the sources they link to | Billed by Google |

The dashboard's Settings page shows which keys are set, checks that they work, and says where to add a missing one. The other settings, such as `SAC_DATA_DIR` for where the databases live, are in the [environment variables table](manual/getting-started.md#environment-variables).

**The text-model add-on.** Scoring passages, finding near-duplicate pages, `draft_content` and the Research reports that compare what your pages say use two small language models on your own computer. The package that runs them is about 470 MB, so it is not part of the install. The Settings page gives you the command and a button to test it. On a Mac or Linux it is:

```
npm install --prefix ~/.seo-audit-console/model @huggingface/transformers@4.3.1
```

On Windows, use `"%USERPROFILE%\.seo-audit-console\model"` (Command Prompt) or `"$HOME\.seo-audit-console\model"` (PowerShell) for the folder. The models themselves are a second download, about 175 MB, the first time you use them.

**Other ways to install.** There is a Claude plugin, listed in the [Claude plugin directory](https://claude.ai/customize/plugins/id/00ef5ac1-2c75-479d-9cb1-0eff0377e786%40anthropic-plugin-directory?via=directory) ([source](https://github.com/houtini-ai/houtini-plugins/tree/main/plugins/houtini-seo)). To run from source, clone this repo, run `npm install` and `npm run build`, and use `"command": "node"` with `"args": ["C:/path/to/seo-audit/dist/index.js"]`.

**After an update, restart Claude fully** (from the tray on Windows). It reads the list of tools once, when it connects, so new tools stay invisible until then.

## Your first audit

The audit runs as one background job, and a card in the chat follows each step. The first one collects 90 days of searches; ask for an earlier start date if you want more. Later ones fetch only the new days. A small site takes a few minutes and a large one longer.

The audit is free. With DataForSEO set up you can also ask for your ranking history, at about $0.21. Version 1.6.4 and earlier fetch it unless you say *"skip the ranks"*.

When it finishes, Claude gives you the dashboard link and writes the two audits. From there you can ask:

- *"Generate the fix for #1"* for something ready to paste. Nothing is ever changed on your site.
- *"Show me the evidence for the cannibalisation findings"* to see the data behind a finding.
- *"Include the judgement findings"* for the checks that need a person to decide.
- *"Yes, make the PDF"* for an A4 report that opens with Claude's commentary, then shows search performance, what to fix first, the content to work on and the site in its market. A PDF needs the optional Playwright browser (`npx playwright install chromium`); without it you get an HTML page to print.

If you forget what is possible, ask *"run seo_audit_help"* for the menu, with an example prompt for each feature.

Claude Desktop is the easy start, but in my view **Claude Code is the best home for this tool**. The same session has your site's repo, a terminal and git, so Claude can find the issue, write the fix, apply it to your code, commit it and crawl again to check.

## Opening the dashboard

| You want | Ask Claude | What you get |
|---|---|---|
| A quick look in the chat | *"show me the dashboard for yoursite.com"* | The dashboard drawn inside the conversation |
| The full dashboard | *"open the dashboard for yoursite.com"* | A link that opens it in your browser |
| Something to send a client | *"export the report"*, or *"export an A4 report"* | One HTML file with the whole dashboard, or a printable PDF |
| The figures | Click Download on the dashboard | An Excel workbook or CSV files with every table, including earlier readings |

The link works only on your own computer, and its port changes each time the server starts, so use the one in the latest reply. [Dashboard and reports](manual/dashboard.md) covers each of the ten tabs, a fixed address, dark mode and blurring the numbers for a screenshot.

Estimates of clicks to gain use your own site's click rates where there is enough data. The "i" beside an estimate shows how it was worked out. Arrows beside positions show what moved up or down.

## The manual

| Page | What's in it |
|---|---|
| [Features](FEATURES.md) | Everything it does and what each part is for, in plain words |
| [Getting started](manual/getting-started.md) | Installing, connecting Search Console, your first audit, troubleshooting |
| [Dashboard and reports](manual/dashboard.md) | What each tab and chart shows, Research, schedules and exports |
| [Tool reference](manual/tools.md) | Every tool: what it does, its inputs and an example prompt |
| [The check registry](manual/checks.md) | All 196 checks: what each catches and how to fix it |
| [Composition](manual/composition.md) | Fourteen recipes for asking your own questions across the data |
| [Competitive analysis](manual/competitive.md) | Competitors, market size and link prospects, with the costs |
| [SEO Recon](manual/recon.md) | Why a page is losing, and the to-do list that comes from it |
| [The portfolio](manual/portfolio.md) | Every domain you look after in one table |
| [DataForSEO functions](manual/dataforseo.md) and [Majestic functions](manual/majestic.md) | What the paid services add, and what each call costs |
| [Architecture](ARCHITECTURE.md) | For contributors: how the code fits together |

## Why I built it

The technical audit I was writing for clients in 2006 is, structurally, the audit most agencies still sell today. A crawler runs, a template fills, and a 60-page PDF lands, with no idea which findings are worth money and which are cosmetic.

Almost every technical SEO audit I've been handed in twenty years is a crawler's opinion, and a crawler only ever sees half the picture. It tells you what your site *says*. It has nothing to say about what Google *did* about it: which queries you rank for, which pages earn the impressions, where the clicks land.

Search Console has that other half. In my experience, the gap between the two is where nearly all of the recoverable traffic hides, so this tool joins them page by page.

> **Your crawl is intent. Search Console is reality. The money is where they diverge.**

A crawler tells you that a page returns a 404. Joined with Search Console and your internal links, the same finding tells you how many clicks the page used to earn and how much of your homepage's authority still flows into it. A page in third place that hardly anyone clicks ranks above a cosmetic fault, because a better title there is likely to win more.

It is for the SEO consultant who wants the collecting and checking automated, the in-house marketer who's been quoted four figures for a standard audit, and anyone newer to this who wants to learn what a good audit looks at. Every finding shows its evidence.

## What the audit checks

| Family | What it catches |
|---|---|
| **Crawling and indexing** | Broken links, redirect chains and loops, missing pages that answer 200, http/https and www twins that don't redirect, orphan pages, index bloat, blocked pages that still earn traffic, canonical and hreflang mistakes, and why each page can't be indexed |
| **On-page and structured data** | Titles, descriptions, H1s and alt text, and the fields Google requires in structured data (JSON-LD and microdata), followed to where they are described |
| **Speed and page weight** | Stylesheets and scripts that hold up the page, heavy images, files with no cache lifetime, slow server answers. "What slows the pages down" names the files and hosts to look at |
| **By industry** | Shops: prices and barcodes that don't match, sold-out products people still land on. Jobs: closed jobs still offered to Google. Travel and local: past events. Publishers: news sitemaps, paywalls and authors. Each runs only where it applies |
| **Trends** | Pages losing clicks, rankings slipping, searches that vanished, and pages on the way up |
| **Search Console and crawl together** | Pages competing for one search, searches just off the top positions, traffic to dead addresses, authority spent on pages nobody visits, titles missing the query you rank for |
| **AI search** | Phrases you rank for but never say, questions your copy never answers in one passage |
| **Accessibility** | Links, buttons and form fields with no name, zoom switched off, duplicate ids, heading order and missing `lang` |
| **JavaScript and duplication** | On request: content, links and directives that change after scripts run (`render_pages`), and pages that say the same thing in different words (`find_duplicates`) |

Every check is labelled **D** (deterministic: it cites what is in the data) or **N** (a judgement). The judgement checks are off until you ask, because in my view a wrong finding is worse than no finding at all. A check whose data was never collected is listed as *not collected*, with the step that collects it. The full list is in [the check registry](manual/checks.md).

## How the crawl works

- **It finds pages three ways:** links, your XML sitemaps, and every URL Search Console has seen. A page Google ranks but your own site doesn't link to still gets crawled, and becomes a finding. On one of my own sites, this took the crawl from 29% of the pages Google knows about to 70%.
- **It records why a page can't be indexed:** 404, noindex, an X-Robots header, canonicalised elsewhere, blocked by robots.txt or not HTML.
- **It is polite.** It follows robots.txt per RFC 9309, stops if robots.txt returns a server error, and never downloads image bytes. A 429 halves its speed, waits as long as the host asks and tries the URL again later. A URL still limited at the end is recorded as *rate limited*, never as broken.
- **It tests what links can't show.** Up to 12 extra requests check that a made-up address returns a 404, that the http/https and www versions redirect, and that a slash or capital letters don't create a second copy of a page.
- **It works out your link graph:** internal PageRank with menu and footer links counted for less, click depth from the homepage, and links into each page.

Only crawl sites you control. All the options are under [`start_crawl`](manual/tools.md#start_crawl).

[![The Crawl tab: the canonical, redirect and not-found breakdown, then crawl diagnostics as stat bars](https://raw.githubusercontent.com/houtini-ai/seo-audit/master/assets/crawl-health.png)](https://github.com/houtini-ai/seo-audit)

## What to ask for next

| Job | Ask Claude | More |
|---|---|---|
| Decide what to write, refresh or rewrite | *"Content opportunities for yoursite.com"*, then *"draft the brief for row 1"* | [Content and recon](manual/tools.md#content_opportunities) |
| Find new pages worth making | *"Suggest new pages for yoursite.com"* | [suggest_pages](manual/tools.md#suggest_pages) |
| Say what you already rank for | *"Score the passages on yoursite.com"* | [AI-search readiness](manual/tools.md#ai-search-readiness) |
| Fix many pages at once | *"List the page templates"* | [list_templates](manual/tools.md#list_templates) |
| Watch a migration | *"Detect changes on yoursite.com"* compares your two latest crawls | [Monitoring](manual/tools.md#monitoring) |
| Get ready for AI assistants | *"Check agent readiness for yoursite.com"* | [check_agent_readiness](manual/tools.md#check_agent_readiness) |
| Learn why a page is losing (paid) | *"Run content recon on yoursite.com"* | [SEO Recon](manual/recon.md) |
| Size a market (paid) | *"Size the market: yoursite.com vs rival1.com and rival2.com"* | [Competitive analysis](manual/competitive.md) |
| Run a Research report | *"List the research reports"* | [Research](manual/dashboard.md#research) |
| Ask your own question | *"Which pages rank well but have hardly any internal links?"* | [Composition](manual/composition.md) |

During a migration, *"detect changes"* is the difference between catching a stray noindex on Tuesday and explaining a traffic graph in a board meeting three weeks later. I've been on the wrong end of that one.

**Research** has 52 reports, and 33 of them are free: what to do next, a topic map, links to add, whether a change worked, seasons, lost pages, Wikipedia clicks and more. They are on the Research page of the dashboard, and Claude can run most of them in the chat. [Features](FEATURES.md#research-reports) lists them all.

[![The Site structure tab: a map of your internal links, equity against traffic by template, and the folder-to-folder flow](https://raw.githubusercontent.com/houtini-ai/seo-audit/master/assets/network.png)](https://github.com/houtini-ai/seo-audit)

[![Content architecture: your search demand grouped into topic clusters, each with a coverage score, striking-distance members and gaps](https://raw.githubusercontent.com/houtini-ai/seo-audit/master/assets/content-architecture.png)](https://github.com/houtini-ai/seo-audit)

## What DataForSEO adds (and what it costs)

Search Console only describes searches where you already appear. For the size of a market, or what competitors rank for that you don't, you need third-party data. [DataForSEO](https://app.dataforseo.com/?aff=5a26ffe8-1cee-437e-ac44-b612ed76e955) is a pay-as-you-go API that has it.

It switches on keyword volumes and ideas, live results pages, competitors, content gaps, market sizing, content recon, lab speed tests, the paid Research reports and the [portfolio](manual/portfolio.md), which puts every domain you look after or watch in one table.

DataForSEO charges your own account. Most lookups cost between $0.01 and $0.13, and answers are kept for 20 days, so asking again in that time is free. Asking for a paid lookup in the chat runs it, and the reply says what it cost; ask what it would cost to see the price first. The dashboard's Research page shows each price before you buy. (Version 1.7.0 asks before every lookup.) Backlink data needs DataForSEO's separate Backlinks subscription. Costs per call are in [DataForSEO functions](manual/dataforseo.md).

## Link intersect, and the Majestic Trust Flow tier

*"Link intersect for yoursite.com vs rival1.com, rival2.com"* lists the domains that link to your competitors and not to you, with followed links first and spam filtered out. It needs the DataForSEO Backlinks subscription.

DataForSEO sorts domains by a rank based on links, so directories tend to float to the top. Set `MAJESTIC_API_KEY` and the list is sorted by [Majestic](https://majestic.com)'s **Trust Flow** instead, which scores how close a domain is to trusted sites. In testing, a domain that topped the DataForSEO order came back with a Trust Flow of 0. **Topical Trust Flow** adds what each domain's authority is about, so you can see whether a strong link is also a relevant one.

By default the first 100 prospects are enriched, at about one Majestic unit each, and the answer says when more qualified. Results are kept for 30 days. The workflow is in [Competitive analysis](manual/competitive.md#link-intersect-link_intersect).

## The tools, at a glance

You don't need these names: ask in your own words and Claude picks the tool. Inputs and example prompts are in [the tool reference](manual/tools.md).

| For | Tools |
|---|---|
| The whole audit | `refresh_property` |
| One part of it | `sync_gsc`, `start_crawl`, `inspect_urls`, `track_ranks`, `sync_crux`, `run_audit` |
| Following a job | `check_sync_status`, `check_crawl_status` |
| Findings and fixes | `query_audit`, `list_checks`, `fix_finding`, `detect_changes`, `list_templates` |
| Testing addresses | `probe_urls`, `triage_404s`, `render_pages`, `check_agent_readiness` |
| Content | `content_opportunities`, `suggest_pages`, `keyword_list`, `score_passages`, `draft_content`, `find_duplicates`, `resolve_entities` |
| Why a page is losing | `recon_targets`, `save_recon_todo`, `recon_todos` |
| Research reports | `research` |
| Keywords and topics | `keyword_volume`, `related_terms`, `search_intent`, `serp_features`, `topic_trend`, `trend_categories`, `youtube_discovery`, `news_discovery` |
| Competitors and links | `competitors_domain`, `domain_visibility`, `ranked_keywords`, `top_pages`, `page_intersection`, `topic_gaps`, `market_sizing`, `page_lighthouse`, `pull_backlinks`, `link_intersect` |
| The portfolio | `portfolio`, `get_portfolio`, `refresh_portfolio`, `schedule_portfolio_refresh`, `track_keywords`, `ai_prompt_panel` |
| Dashboard and reports | `get_dashboard`, `open_dashboard`, `serve_dashboard`, `export_report` |
| Your own questions | `query_data`, `composition_cookbook` |
| Housekeeping | `seo_audit_help`, `list_properties`, `data_location`, `data_storage`, `normalize_url` |

The dashboard also uses four tools of its own to fetch its data: `get_dashboard_data`, `list_findings`, `get_portfolio_data` and `get_domain_overview`.

## How it works under the hood

- **One address per page.** Search Console and crawl addresses are reduced to the same key (https, one of www or apex, no tracking parameters), and everything joins on it.
- **One SQLite database per property**, in `~/Documents/seo-audit-console` unless you move it.
- **One order of work.** Priority is `(clicks at stake × expected yield × certainty) / effort`.
- **A failed run keeps your data.** The last crawl or sync is replaced only once new data has arrived.
- **Fixes are text.** The tool writes the rule or the markup for you to use, and never writes to your site.

## Why Claude warns you

When you add this plugin, Claude says it "can run code there without asking". It says that about every plugin that runs on your computer, and it's right to: this one is a program. It has to be, because it crawls your site and keeps your data on your own machine instead of ours. This is all it does there:

| | |
|---|---|
| **Runs** | One Node.js program, started by Claude. It starts no other program, unless you add Playwright for PDFs and JavaScript checks, which opens its own Chromium. |
| **Reads** | Its own data folder, and the Google key file you point it to. Its Settings page also looks in Claude's settings files, to tell you which of its keys are set. It shows the names, never the values, and doesn't change those files. |
| **Writes** | Its data folder (`Documents/seo-audit-console`, unless you choose another), a small settings file in your home folder, and a cache for the optional downloads. |
| **Opens** | A dashboard at `127.0.0.1`, which only your own computer can reach. |
| **Sends** | Only what the next section lists. Nothing goes to Houtini, and there is no telemetry. |
| **Spends** | Nothing, unless you add a paid DataForSEO or Majestic account. Then it pays only for lookups you ask for or put on a schedule. |

It never changes your website.

**Check it yourself.** All the code is in this repo. [Socket](https://socket.dev/npm/package/@houtini/seo-audit-console) scans each npm release, [CodeQL](https://github.com/houtini-ai/seo-audit/actions/workflows/github-code-scanning/codeql) scans the code, and [SECURITY.md](SECURITY.md) says what we have tested, what we found and what is still a risk.

**To remove it,** remove the plugin in Claude and delete the data folder. Then delete the service account in Google Cloud, so that its key stops working.

## Privacy and data

Your Search Console data, crawls and results live in SQLite files on your own computer, under `SAC_DATA_DIR`. There is no telemetry, and nothing is sent to Houtini. What Claude reads to answer you goes to Claude, like the rest of your conversation.

The console contacts these services, with your own keys, and keeps the answers so that it doesn't ask twice:

- **Google:** Search Console; the Chrome UX Report and PageSpeed Insights if you set `CRUX_API_KEY` (your site's origin and page addresses); Google Analytics and Merchant Center if you give the service account access, for the Research reports that read them.
- **DataForSEO and Majestic**, if you set them up: the keywords, domains and page addresses you ask about.
- **Gemini**, if you set `GEMINI_API_KEY` and ask Facts to check to compare your pages with their sources. It is sent text from public pages, never Search Console data. On Gemini's free tier Google may use what is sent to improve its products.

It also makes requests that need no key:

- The crawl reads your site, then checks the outbound links on it, with one light request to each linked address. `checkExternal:false` turns that off.
- Content recon and some Research reports read other sites' public pages directly.
- Free public sources such as Wikidata, Wikipedia, Google News and the Internet Archive answer the reports that use them. Settings lists every one, with a switch for each.
- The text models download once from Hugging Face, then run on your computer. The A4 report loads its fonts from Google Fonts.
- Two buttons in Research tell Bing or Google that your pages changed, only when you click them. A scheduled audit can post a summary to a web address you give it.

## Docker and the Docker MCP gateway

With npx or Claude Desktop, the server is one long-running process and does its own background work. You can skip this section.

The Docker MCP gateway starts the server in worker containers and replaces them when it likes. That causes two problems, and [the getting-started guide](manual/getting-started.md#running-under-the-docker-mcp-gateway) has the steps for both:

- **Every call times out.** A worker started with `npx` installs the package first, which takes 60-90 seconds, longer than Claude Code waits. Build an image with the package already in it, and add `longLived: true` to the catalog entry. The first call then takes about 2 seconds.
- **Jobs die with their worker.** Set `SAC_JOB_RUNNER=external` on the server and run `seo-audit-runner`, from the same package, as its own long-running container on the same data volume. Keep the runner and the server on the same release.

Without the gateway, `docker run -i --rm` with your volumes mounted is one process for the whole session and needs no runner. Mount named volumes for the data folder and the key file (for example `-v seo-audit-data:/data -e SAC_DATA_DIR=/data` and `-v seo-audit-creds:/creds:ro -e GOOGLE_APPLICATION_CREDENTIALS=/creds/service-account.json`), so your data survives a restart. There is no published image; this repo's `Dockerfile` builds one from source.

A dashboard inside a gateway container can't be reached from your browser. Run `seo-audit-dashboard` as a second container on the same volume, with a published port: the command is in [Dashboard and reports](manual/dashboard.md#in-your-browser). `get_dashboard` still draws the dashboard in the chat.

## Upgrading to 0.16.0

This applies only to databases made with 0.15 or earlier that hold device and country rows (a sync with `segments:true`). The first sync after the update moves those rows into their own table.

- It backs the database up first, to `<database>.bak-<date-time>` beside it. The backup is a full copy.
- It needs free disk space for that backup, plus half the database again, plus 256 MB. Without it, the sync still runs, the totals stay correct, and the move waits for a later sync.
- If it is interrupted, the next sync carries on from where it stopped.
- To get the space back afterwards, ask *"vacuum the yoursite.com database"*. Delete the `.bak` file yourself once you're happy with the numbers.

## What's coming

- **Structured-data opportunities, by template:** which templates could earn review stars or product details in Google and don't yet.
- **A per-page content scorecard:** every ranking phrase your copy misses, where today you see the top one.
- **More agent readiness:** which actions your site could offer to AI agents (WebMCP), and the agent-commerce protocols.

Got a weird edge case you wish a tool caught? [Open an issue](https://github.com/houtini-ai/seo-audit/issues) and tell me.

## About Houtini

[Houtini](https://houtini.com) builds automation for the grunt work of digital marketing: collecting data, crawling, merging and checking. That leaves your team's time for the strategy and the client work that needs a person.

Questions, licensing, or something you'd like automated: **hello@houtini.com**

## Credits

The console uses [Google Search Console](https://search.google.com/search-console), and optionally [DataForSEO](https://app.dataforseo.com/?aff=5a26ffe8-1cee-437e-ac44-b612ed76e955) (an affiliate link) and [Majestic](https://majestic.com). Trust Flow and Topical Trust Flow are trademarks of Majestic (Majestic-12 Ltd).

It is built with [better-sqlite3](https://github.com/WiseLibs/better-sqlite3), [cheerio](https://cheerio.js.org) and [Apache ECharts](https://echarts.apache.org). Passages are scored by a local [ms-marco cross-encoder](https://huggingface.co/Xenova/ms-marco-MiniLM-L-6-v2), run with [Transformers.js](https://github.com/huggingface/transformers.js).

## Contributing

Issues and PRs welcome. The checks (`src/audit/checks.ts` and the `checks-*.ts` files beside it) are built to be extended: each one reads the joined data and returns findings with evidence. `npm test` runs the unit tests, the per-feature probes and the MCP server tests, and `npm run test:browser` opens every page of the dashboard. [tests/README.md](./tests/README.md) says how to run one of them. By submitting a PR you keep your copyright and grant Houtini Ltd the right to use and relicense your contribution, as set out in section 5 of the [LICENSE](./LICENSE).

## License

**Houtini Single User Licence 1.0.** Copyright (c) 2024-2026 Houtini Ltd.

- **One person, free.** Install it, run it and modify it for your own use, including your own paid client work.
- **Organisations, teams, shared or hosted deployments, and resale need a commercial licence.** Send an enquiry to **hello@houtini.com** with your organisation's name and what you'd like to do.
- **Open source after three years.** Each version becomes available under Apache-2.0 on the third anniversary of its release.

This is a source-available licence: the code is public, but it is not open source until that conversion.

Full terms in [LICENSE](./LICENSE). Versions 1.1.1 and earlier were published under Apache-2.0 and stay available under it ([LICENSE-APACHE-2.0](./LICENSE-APACHE-2.0)).

---

<sub>Copyright (c) 2024-2026 Houtini Ltd. For licensing, server hosting and customisation enquiries please contact [hello@houtini.com](mailto:hello@houtini.com).</sub>
