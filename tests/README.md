# Tests

Everything but the truth checks runs on invented data. Nothing here spends money, and only the truth checks need a key or your own sites.

| What | Run it | What it covers |
|---|---|---|
| Unit | `npm run test:unit` | One module at a time, from `src/` (it builds cheerio in first, which takes a moment) |
| Probes | `npm run test:probes` | The `scripts/probe-*.mjs` scripts, several at a time; every failure is listed |
| MCP | `npm run test:mcp` | The built server over stdio, as Claude starts it |
| Install | `npm run test:install` | The package installed as a user gets it: its size, that it starts, crawls and audits, and what it says without the text-model add-on. Needs the npm registry |
| Built in | `npm run test:built-in` | Asks npm for advisories against the packages built into `dist/vendor` (npm audit can't see them) |
| Browser | `npm run test:browser` | Every dashboard tab, Research screen, Settings and All domains, at 1440 and 390 wide, light and dark, and what people do on them |

`npm test` builds the server and runs the first three. The last three need `npm run build` first; the browser tests also need `npx playwright install chromium`, once.

- **One probe:** `npm run test:probes -- excel`. A new probe goes in the `SUITE` list in `scripts/run-probes.mjs`, or in `BY_HAND` there if it needs keys, the network or real data: those are not run for you, so keep the list short.
- **One page:** `npm run test:browser -- -g "tab: summary"`. After a failure, `npx playwright show-trace test-results/<folder>/trace.zip` shows each step.
- **A new tab or Research screen** is tested without adding anything: the lists are read from the dashboard and from `VIEWS`.
- **A new page check** goes in `shared/page-checks.js`, with a planted fault in `browser/checks.spec.ts` that proves it can fail.
- **The demo shop** is made once by `scripts/demo-property.mjs` and kept in `node_modules/.cache/sac-demo` until the program changes. Each run works on a copy.
- **With your own eyes:** [chrome-mcp.md](chrome-mcp.md) is the pass Claude makes in Chrome.

## Truth checks: are the numbers right?

They compare your own properties with their sources, and print what differs. Expected values come from Google, from Chrome's own reading of the page, or from sums done in the check; the product only supplies the value being tested. Run `npm run build` first, and sync the properties. Nothing here is paid.

| What | Run it | What it compares |
|---|---|---|
| Google | `npm run test:truth:google` | Clicks, impressions, positions, months, pages and searches, with Search Console asked directly |
| Pages | `npm run test:truth:pages -- --sample 12` | Title, headings, canonical, robots, links, images, words and every schema block, with the page fetched again |
| Schema | `npm run test:truth:schema` | Our structured data verdict, page by page, with the one Google gives in URL Inspection. Pages changed since Google's last visit can differ. Reads stored data only, so inspect URLs first |
| Search sums | `npm run test:truth:search -- --data <copies>` | Click rates, clicks to gain, movement, brand, priority, the PDF and the written audit's facts |
| Crawl sums | `npm run test:truth:crawl -- --data <copies> --audit` | Site health, PageRank, depth, counts, every Crawl list and 20 checks in both directions |
| Screen | `npm run test:truth:screen` | The numbers on the dashboard at port 8788, with the data the page was sent |

All take `--only example.com,example.org` and `--show 50`. The two that need `--data` write to the databases they read, so give them a folder of copies. What they catch goes in `unit/truth.test.ts` as a case on invented data, so it runs everywhere.
