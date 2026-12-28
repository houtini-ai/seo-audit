# Looking at the dashboard in Chrome

A pass for Claude to make with the Claude in Chrome tools, before a release or after a change to how pages look. The Playwright tests are the gate; this is for what only looking can find. It needs a person's Chrome, so it does not run in CI.

## Start

1. `npm run build`, then `node tests/browser/server.mjs 8911` in the background. It serves the invented shop, larchmere.example, on a copy of its data. Paid reports are answered by a stand-in: nothing is spent. Never use a real property for this, or for a screenshot.
2. In a new tab of its own, open `http://127.0.0.1:8911/dashboard?siteUrl=sc-domain:larchmere.example`.

## On every page

Load the checks and run them with the JavaScript tool. The list should be empty:

1. Paste the whole of `tests/shared/page-checks.js`.
2. Run `JSON.stringify(pageChecks(), null, 1)`.
3. Read the console for errors, and take a screenshot.

Do this at 1440 wide, then at 390, in light and then in dark (the button at the top right).

## Pages

- [ ] The ten tabs in the sidebar, with every "More" section open
- [ ] Research: the start page, one screen from each group in its menu, Saved lists and Outreach lists
- [ ] Settings
- [ ] All domains (the logo), and the watched domain fellgear.example

## Look for what the checks cannot see

- [ ] Charts: labels that overlap, a legend over the lines, an empty chart with no reason given
- [ ] Colour: text that is hard to read in the dark, or a red that means nothing
- [ ] Numbers: the same figure on two pages with two values
- [ ] Words: anything a shop owner would not understand
- [ ] Order: the most useful thing on the page is near the top

## Do

- [ ] Change domain, and come back
- [ ] Sort a table by a column of numbers, both ways, and filter it
- [ ] Open a free report, download Excel, and open the file
- [ ] Ask the price of a paid report, cancel, ask again and run it. The price is on the button, and nothing happens before the click
- [ ] Reload a Research page: the same site and the same answer are there

## Finish

Close the tab and stop the server. Write down each fault with its page, width and theme, and a screenshot. If a script could have found it, add the check to `shared/page-checks.js` with a planted fault in `browser/checks.spec.ts`.
