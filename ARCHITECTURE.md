# Architecture and conventions

How seo-audit-console fits together, and the rules the code follows. This is the map for anyone reviewing or changing the code: where a thing lives, what joins to what, and the mistakes the conventions exist to prevent. The user-facing guides are in `README.md` and `manual/`; the release history is `CHANGELOG.md`.

The product in three steps: **collect** (Google Search Console history, a crawl of the site, DataForSEO and a few free APIs), **analyse** (deterministic checks, plus judgement checks behind a flag), and **recommend** in priority order, with every recommendation traceable to a finding and every finding to the bytes behind it.

## Layout

| Path | What it is |
|---|---|
| `src/index.ts`, `src/server.ts` | The MCP server (stdio). Every tool is registered in `server.ts`; `SERVER_VERSION` comes from `package.json` at runtime. The server instructions carry a one-line setup status computed at start (`src/core/setupStatus.ts`: which keys are set, local properties), and `seo_audit_help` leads with the full status; credentials errors point to it. |
| `src/runner.ts` | `seo-audit-runner`: the job runner, for the Docker MCP gateway (see Jobs). |
| `src/dashboard.ts` | `seo-audit-dashboard`: the standalone dashboard server (see Dashboard). |
| `src/core/` | Data collection, storage, clients, jobs, the web server and the dashboard payloads. |
| `src/core/research/` | The Research reports: one definition each, priced, run and saved the same way (see Research). |
| `src/core/sources/` | The free data services (Wikidata, Wikipedia, Google News and others): one list with each one's rate limit, cache time and licence (`registry.ts`), and the client that keeps to it (`SourceClient.ts`). |
| `src/audit/` | The checks, the audit engine, templates, opportunities, drift, schema validation, and the grouping of checks into jobs (`workstreams.ts`). |
| `src/vendor/cheerio.js` | cheerio, bundled from `vendor/cheerio/` by `build:vendor`, so the package installs without it. |
| `src/generators/` | Paste-ready fixes for findings (JSON-LD, redirect rules, internal links): `fix_finding`. |
| `src/ui/` | The dashboard UI: plain TypeScript + ECharts, type-checked by `tsc -p tsconfig.ui.json` (the `build` runs it) and built by Vite into single-file HTML under `dist/src/ui/`. It reads the server's own `DashboardData` type from `src/core`, so the two can't disagree. |
| `scripts/probe-*.mjs` | Probes: scripts that exercise the compiled code (`dist/`) against fixtures. |
| `tests/` | Unit, MCP, browser and install tests; `tests/README.md` says what each covers. |
| `scripts/fixtures/` | Saved API responses (DataForSEO, portfolio) the probes replay. No probe calls a paid API. |

Compiled layout: `dist/core/…`, `dist/audit/…` from `tsc`; `dist/src/ui/*.html` from Vite.

## Storage

- **One SQLite database per property** (`src/core/AuditDatabase.ts`), WAL mode. `src/core/paths.ts` maps a property to its file: `sc-domain:x.com` and `https://x.com/` are different Search Console properties and get different files (URL-prefix properties carry their scheme in the file name). Legacy files that predate that rule are grandfathered when they name exactly one property; since the old URL-prefix name (`x.com.db`) is also the `sc-domain:x.com` stem, a Domain property never opens a file that names other properties and not it (it gets `x.com_domain.db`). Anything that needs a property's file (data_storage, delete-property) asks `dbPathFor`, never rebuilds the name.
- **The join key** is `url_key` (`src/core/url-key.ts`): GSC `page` and crawl `url` both normalise to it (https, www/apex unified per property, default ports, fragments and tracking parameters stripped, parameters sorted, trailing slash trimmed). Every cross-source question joins on it.
- **Search Console rows** have two shapes: totals in `search_analytics`, device/country segments in `search_analytics_segments`. Every reader goes through the views in `src/core/gscRows.ts`; mixing the shapes double-counts. Page and site totals come from `gsc_page_totals` (date × page, `gscPageTotals.ts`), because the query rows leave out searches Google doesn't name. A search's own position and impressions come from `gsc_query_totals` (date × query, `gscQueryTotals.ts`), because Google counts a search once, at its best position, however many of the site's pages it showed. Google's AI features, Discover, Lens and the other tabs are in `gsc_surface_totals` (`gscSurfaces.ts`).
- `pages` keeps **only the latest crawl** (unique on `url_key`); history across crawls is `page_snapshots`, written by the crawler at the end of every crawl (`src/audit/drift.ts`). Two crawl-time tables also hold the latest crawl only: `sitemap_files` (one row per sitemap document requested: how it was found, outcome, kind, entries counted in full, size, relative `<loc>`s, whether the walk hit its cap) and `tls_certs` (the certificate of the crawl host and its www/apex twin). A column or table added for a newer crawl is NULL or empty on an older one, and the check that reads it says "re-crawl" through `collected()` rather than passing.
- **Earlier readings** (`resultHistory.ts`): some tables keep only the newest result (AI readiness, speed tests, link prospects and others). Triggers copy every reading into `result_history`, so no writer can forget to. A new table of that kind goes in `KEPT`.
- Shared files in the data dir: `_jobs.db` (the job registry), `_portfolio.db` (owned and watched domains, tracked keywords, AI prompts and the record of what was spent), `_research.db` (saved reports, results pages, keyword lists, schedules and story alerts), `_sources.db` (answers from the free services), `dataforseo-cache.db` (with an archive of older paid answers), `majestic-cache.db`, `_dashboard.json` (hidden properties) and `.dashboard-secret` (0600; proves a dashboard on the fixed port serves this data dir).
- Data dir: `SAC_DATA_DIR`, else the choice saved by `data_location`, else `~/Documents/seo-audit-console`.

## Collection

- **Search Console** (`GscClient.ts`, `GscSync.ts`): paginated, incremental (resumes from the latest stored day minus `LAG_DAYS`, 4); `fullResync` re-pulls the window. Every write is staged and applied at the end (see Conventions), so a failed sync never destroys the previous data. Another `searchType` would replace the stored history, so it is refused without `replaceHistory`.
- **Crawler** (`Crawler.ts`, `extract.ts`, `robots.ts`): hand-rolled fetch + cheerio, not Crawlee (Crawlee logs to stdout, which corrupts the MCP's stdio channel). Discovery is links + sitemap + GSC-known URLs. Redirects that leave the property are recorded, never followed: every hop is checked before it is requested (another host, a skip pattern or a robots-disallowed path stops the chain). robots.txt follows RFC 9309 (`robots.ts`): the group naming the crawler's product token exactly replaces `*`; patterns match path and query with `*` and `$`, longest wins, Allow wins a tie; a 4xx robots.txt means crawl everything, an unreachable one (5xx, 429, no response) stops the crawl before it writes anything. Site probes obey it too. Rate limits back off (AIMD, `rateLimit.ts`); a 429 is never stored as a page status. Before the crawl it stores robots.txt and reads the TLS certificate (`tlsProbe.ts`, one handshake per host, no HTTP). After the crawl: link graph (internal PageRank, click depth, in-degree, `linkGraph.ts`), the snapshot, outbound-link checks and site probes. Link placement treats `<nav>` and the site's `<header>` as navigation; a `<header>` inside `<article>` or `<main>` is the content's own (title, byline) and stays body.
- **User agents** (`userAgents.ts`): the crawler's own name first; one Chrome retry only on a bot-block signature (403, 999, a WAF challenge), never on plain rate limiting. Every result records which UA produced it.
- **URL Inspection** (`UrlInspector.ts`), **CrUX** (`CruxClient.ts`), **DataForSEO** (`DataForSeoClient.ts`: serialised, cached 20 days by default; `serpHost.ts` works out which site a result belongs to when Google hides the address), **Majestic** (`MajesticClient.ts`), **Wikidata** (`WikidataClient.ts`).
- **Sitemaps** (`sitemap.ts`): discovered from robots.txt and the conventional locations, index children followed, bounded (60 files, 100,000 URLs, 50 MB a file, and the crawl's cancel signal). Redirects are followed hop by hop: the property's own host is fetched as-is, any other host through `publicOnlyAgent` (below), because an index or a redirect can name an internal address.
- **Live probes of the user's own site** (`probeUrls.ts`): the own-host guard applies at every redirect hop. `probe_urls` accepts only a property with local data as that own host.
- **Third-party URLs** (competitor pages from a SERP, outbound link targets, and their redirects) are fetched through `publicOnlyAgent` (`netGuard.ts`), which refuses to connect to a loopback, private, link-local or otherwise reserved address, checked on the address it connects to (so a redirect or a DNS name can't reach 169.254.169.254 or 10.x). `render_pages` only renders URLs on the property's host. The user's own site is not guarded this way: a local or intranet property is legitimate. A page being rendered can only reach the web through `renderProxy.ts`, which applies the same rule. Research reads other people's pages through `politeReader.ts`: robots.txt respected, one request a second to a site.

## Audit

- The checks live in `src/audit/checks.ts` and `checks-*.ts`; `list_checks` returns the live registry. `engine.ts` runs them and scores each finding by expected clicks per developer-hour: `(T × Y × C) / E` (traffic at stake from GSC data, expected yield, certainty, effort).
- **Click rates** (`clickRates.ts`): the share of people who click at each position, measured on the site's own searches over 90 days, with separate curves for pages Google's AI answers show often. Too little data falls back to the published curve in `ctrModel.ts`. Every estimate of clicks to gain reads `clickRates`, and `estimates.ts` holds the text that explains each one to the user.
- **"Audit my site"** is the `refresh` job: `Refresh.ts` collects, then `jobKinds.ts` audits when the crawl or the sync ran. `propertyFor.ts` turns a plain domain into a property. `auditCard.ts` is the short result for the card in chat. `auditCommentary.ts` gives Claude the figures and keeps what it writes with that audit, for the PDF and the Excel download.
- **What slows the pages down** (`speedCauses.ts`): the images, stylesheets, scripts, hosts and answer times behind slow pages, from the crawl. It counts and weighs them; it doesn't time them.
- **D/N:** every check is deterministic (D: cites the bytes it saw) or judgement (N: a heuristic, only run with `includeJudgement`).
- **Schema presence** goes through `src/audit/schemaTypes.ts`: types are read from every top-level block and `@graph` member, plus entities nested under the page's or site's own edges (`mainEntity`, `isPartOf`, `publisher`, `about`, `provider`, `department`...), never under `offers`, `brand`, `manufacturer` or `review` (someone else's company). Types are lowercased with the schema.org prefix stripped, and a bounded scan that finds nothing reports "unknown", not "absent".
- The engine self-heals a crawl whose link graph was left empty, and snapshots a crawl that was never snapshotted.
- Trend checks guard on enough history (56 days; 90 for some) and measure to the finalised GSC end date (trailing unfinalised days trimmed, `gscFreshness.ts`).

## Jobs

- Long work is a **job**: the tool returns a job id at once and the client polls `check_sync_status`. Kinds are named in `src/core/jobKinds.ts` and run from their arguments alone, so the same job can run in the MCP process or in the runner.
- `JobManager.ts` keeps a durable registry (`_jobs.db`). Every job has a `scope` (the property's database file name), so "is a crawl live for this property" can be answered. Destructive operations check `possiblyRunning()` (stored state + heartbeat), never the derived display state. One property runs one collection job at a time (crawl, refresh, sync, inspect, crux: the kinds that write the shared crawl / Search Console tables): the runner queues the second (`claimNext`), and in-process `submit()` refuses it (`COLLECTION_KINDS`, `liveForScope`), since two would wipe each other's `pages` mid-crawl. Other kinds write disjoint tables and may run alongside.
- **External runner** (`SAC_JOB_RUNNER=external`): the MCP only queues; `seo-audit-runner` claims and runs. This exists because Docker MCP gateway workers are disposable.
- **Schedules**: a site refreshed weekly or monthly (`siteSchedule.ts`, free steps only), portfolio refreshes under a budget (`portfolioSchedule.ts`) and story alerts (`research/alerts.ts`). Each is off until the user makes one.

## Research and paid work

- **A report is a `View`** (`research/base.ts` has the type, `research/views.ts` the list). One definition gives its form fields, its price (`plan`) and its `run`. `service.ts` prices, runs and saves it to `_research.db`; `store.ts` is that file. Long reports run on a worker thread (`viewRunner.ts`).
- **Two ways in, one set of handlers**: the dashboard's Research page, and the `research` tool in chat (`research/chat.ts`). One tool covers every report because the tools list has a size limit. Reports that take a file, and anything that tells Google or Bing something, are on the dashboard only.
- **One gate for quoted spending** (`paidGate.ts`): it answers ask first, over budget, or run. A Research quote is a one-use code that lasts 15 minutes, and a run that goes past its quote is stopped. What was spent is recorded in `portfolio_run`.
- **Wikipedia clicks** (`research/wikiClicks.ts`, from Wikipedia's monthly clickstream in `sources/clickstream.ts`) is free, and its last results are also shown on Opportunities.
- **The two small text models** (`reranker.ts`, `embeddings.ts`) need a package that isn't installed with the console. `localModel.ts` loads it on first use, or gives the command that adds it.

## Dashboard

- **One dashboard for every domain** (`src/ui/dashboard.html` + `dashboard.ts` + `shell.ts`): a domain dropdown (All domains, the user's Search Console properties, watched domains, backlink-only databases), the property tabs, a Market tab and an AI visibility tab (the DataForSEO domain overview, `portfolio-domain.ts`), sidebar actions, and the Research and Settings pages (`research.ts`, `settings.ts`). `settingsModel.ts` is the text-models card in Settings. `explain.ts` is the "i" beside an estimate.
- **Two delivery surfaces, one set of handlers** (`src/core/webHandlers.ts`): the MCP serves it on `127.0.0.1` (`serve_dashboard`, auto-started after data jobs and audits), and `seo-audit-dashboard` serves the same UI as a standalone process for Docker. `webServer.ts` answers only requests addressed to localhost (a DNS-rebinding guard, not access control: bound to 0.0.0.0 it answers anyone who sends `Host: localhost`, so publish the port to 127.0.0.1 only), requires JSON and a localhost Origin for `POST /api/call`, looks handlers up as own properties only, and refuses to be framed. With `SAC_DASHBOARD_PORT` set and the port taken, the MCP adopts the dashboard already there only when it proves it serves the same data dir (`/api/identity`: an HMAC of a nonce with the data dir's `.dashboard-secret`), and re-checks it before handing the link out again.
- **Only Research can spend from the browser**, through the quote above, and `webServer.ts` refuses a paid call that has no localhost Origin (`PAID_CALLS`). The other actions are free: crawl, Search Console sync, URL inspection, audit, agent readiness, a live URL check, watched domains, hiding a property, and Google News. Never add a direct paid call to `webHandlers.ts`: any page able to post to the dashboard could then spend the user's credit. In chat (the MCP App) the Content research tab calls the paid tools through the host. Handlers refuse unknown properties (so no empty database is created) and a second job of a kind for the same property.
- **Owned vs other properties** (`webServer.ts` `isOwnedGscProperty`): an `sc-domain:` property counts as the user's from the start, a URL-prefix one only once it has been synced, because `start_crawl` creates a URL-prefix database for any site. The portfolio and the domain dropdown both use it.
- **The printable report** (`printReport.ts`, `export_report format:"a4"`) is a pure function of the dashboard and portfolio payloads, the site's sections and the commentary; `reportA4.ts` gathers those and writes the files, for the tool and the Download PDF button; `render.ts` prints it to PDF with its own Playwright browser (never the one `render_pages` shares).
- The payload (`dashboardData.ts`) is built on a **worker thread** (`dashboardAsync.ts`) and cached for the default 28-day window; data jobs re-warm the cache when they finish.
- **Downloads** (`dataExport.ts`, `workbook.ts`): everything stored for one property as an Excel file or a zip of CSVs, written on a worker thread.
- **In chat** the same UI is an MCP App (`get_dashboard`, `get_portfolio`). Its large data comes through app-only tools (`get_dashboard_data`, `list_findings`, `get_portfolio_data`, `get_domain_overview`), because a model-facing result is capped at roughly 60k characters.

## Conventions (the rules, and why)

- **Never write to stdout** in server code. It is the MCP JSON-RPC channel; use `console.error`.
- **Never claim a measurement that wasn't taken.** Unknown is `null`, never `false` or `0`. Every figure carries its window or scale. An AI Overview whose citations didn't load is "unknown", not "not cited". A prior period the synced history doesn't hold (it starts later, or the window is mostly gaps: `summaryData.priorHeld`) is null, never a row of zeros or a partial sum, so nothing reads as "up from none".
- **No silent caps.** Anything bounded reports what it skipped.
- **Bounded reads.** A fetched body (crawled page, sitemap, robots.txt, a competitor page) is read through `readCapped` (`src/core/cappedBody.ts`), never `arrayBuffer()` / `text()`: HTML up to 5 MB (extraction costs ~70x the size in memory), sitemaps up to 50 MB inflated, robots.txt 500 KiB. A cut body is recorded (`errors.error_type = 'body-truncated'`, `sitemap_files.outcome = 'oversized'`).
- **Host matching is exact-or-subdomain, never substring** (`hostIsOneOf`). Otherwise `examplex.com` would be treated as `x.com`.
- **DataForSEO is never called in bulk.** On-demand only; cached; location per property. Research, portfolio refreshes, keyword checks, AI prompt runs and competitor suggestions are quoted before they run.
- **Owned-site crawling only**, polite, robots-respecting.
- **A Search Console sync writes all or nothing** (`GscSync.ts`): every page is staged (a TEMP table on disk) and applied in one transaction only after the whole fetch succeeded, whether it is a wipe (another search type), a window replace, the lag-day replace or a plain upsert. A sync that fails or is cancelled part-way writes nothing and leaves `last_synced_at` alone, so it can neither destroy history nor leave days truncated behind the incremental resume point (latest stored day minus `LAG_DAYS`, 4).
- **Secrets** are read from the environment (placeholder values count as unset, `secrets.ts`); `.secrets/`, `*.db`, `.env` and credentials files are gitignored.
- ES modules with `.js` import extensions; Node 22.12 or later (undici 8 and the Google client libraries require it; Node 20 is end-of-life).

## Testing

`npm test` builds the server and runs the unit tests, the probes and the MCP tests. The browser and install tests run on their own (`tests/README.md`). A probe is a plain Node script over `dist/` with `ok` / `FAIL` lines and a `N passed, M failed` summary. A new one goes in a list in `scripts/run-probes.mjs`: `SUITE`, or `BY_HAND` when it needs keys, the network or real data. New behaviour gets a test that fails without the change. The suite uses temporary data dirs and saved fixtures; nothing in it spends money or needs credentials.

## Releasing

Keep `package.json`, `server.json` (two fields) and `mcpb/manifest.json` on the same version, and retitle `[Unreleased]` in the changelog. npm is published by hand; the MCP registry entry is published only by the GitHub Action (`.github/workflows/publish-mcp.yml`, OIDC), never from a local login.
