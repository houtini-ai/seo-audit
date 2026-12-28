# Tests

Everything runs on invented data. Nothing here needs a key, spends money or leaves this computer.

| What | Run it | What it covers |
|---|---|---|
| Unit | `npm run test:unit` | One module at a time, from `src/` (it builds cheerio in first, which takes a moment) |
| Probes | `npm run test:probes` | The `scripts/probe-*.mjs` scripts, several at a time; every failure is listed |
| MCP | `npm run test:mcp` | The built server over stdio, as Claude starts it |
| Install | `npm run test:install` | The package installed as a user gets it: its size, that it starts, crawls and audits, and what it says without the text-model add-on. Needs the npm registry |
| Built in | `npm run test:built-in` | Asks npm for advisories against the packages built into `dist/vendor` (npm audit can't see them) |
| Browser | `npm run test:browser` | Every dashboard tab, Research screen, Settings and All domains, at 1440 and 390 wide, light and dark, and what people do on them |

`npm test` builds the server and runs the first three. The last three need `npm run build` first; the browser tests also need `npx playwright install chromium`, once.

- **One probe:** `npm run test:probes -- excel`. A new probe goes in the `SUITE` list in `scripts/run-probes.mjs`.
- **One page:** `npm run test:browser -- -g "tab: summary"`. After a failure, `npx playwright show-trace test-results/<folder>/trace.zip` shows each step.
- **A new tab or Research screen** is tested without adding anything: the lists are read from the dashboard and from `VIEWS`.
- **A new page check** goes in `shared/page-checks.js`, with a planted fault in `browser/checks.spec.ts` that proves it can fail.
- **The demo shop** is made once by `scripts/demo-property.mjs` and kept in `node_modules/.cache/sac-demo` until the program changes. Each run works on a copy.
- **With your own eyes:** [chrome-mcp.md](chrome-mcp.md) is the pass Claude makes in Chrome.
