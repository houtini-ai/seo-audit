import { check, expect, test } from './test.js';

// Each check is shown a page with its fault and must find it, and a page that only looks like it and must not.
const BASE = '<style>body{margin:0;font:14px sans-serif}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}</style>';
const ONE = 'white-space:nowrap;overflow:hidden;width:60px';
const faulty: [string, string, RegExp][] = [
  ['undefined', '<p>Clicks: undefined</p>', /says undefined/], ['NaN', '<p>NaN%</p>', /says NaN/], ['an object', '<p>[object Object]</p>', /says \[object Object\]/], ['a fault in a tooltip', '<p title="NaN clicks">ok</p>', /title says NaN/],
  ['an em dash', '<p>One \u2014 two</p>', /^em dash/], ['an em dash in a label', '<button aria-label="One \u2014 two">x</button>', /em dash in aria-label/],
  ['small text', '<p style="font-size:12px">small</p>', /12px text/], ['small text in a chart', '<svg width="100" height="20"><text y="12" font-size="11">Jan</text></svg>', /11px text/],
  ['a page that scrolls sideways', '<div style="width:3000px">wide</div>', /scrolls sideways/],
  ['a label cut by its own box', `<div style="${ONE}">Phone needs improvement</div>`, /cut off/],
  ['a label cut by a box further out', '<div style="width:80px;overflow:hidden"><div style="display:flex"><span style="white-space:nowrap">Desktop needs improvement</span></div></div>', /cut off/],
  ['a label cut at the left', '<div style="width:200px;overflow:hidden"><span style="display:block;margin-left:-40px">Desktop needs improvement</span></div>', /cut off/],
  ['dots with nothing to point at', `<div style="${ONE};text-overflow:ellipsis">Phone needs improvement</div>`, /nothing to point at/],
  ['a line cut in half', '<div style="height:20px;overflow:hidden">one<br>two<br>three</div>', /cut off/],
  ['a label that runs out of its card', '<div class="metric-card" style="width:60px"><span style="white-space:nowrap">Phone needs improvement</span></div>', /out of its box/],
  ['a chart over a table', '<div style="display:grid;grid-template-columns:100px 200px"><table><tr><td style="white-space:nowrap">a search that is long and wide</td></tr></table><canvas width="200" height="60"></canvas></div>', /a chart is drawn over it/],
  ['words over other words', '<div style="position:relative;padding:14px"><p style="margin:0">Checked today</p><p style="position:absolute;margin:0;top:20px;left:20px">No history yet</p></div>', /words over other words/],
  ['an empty page', '', /nothing on the page/],
];
const fine: [string, string][] = [
  ['words that only contain one', '<p>Undefined terms, a naan</p>'], ['an en dash and a spaced hyphen', '<p>1\u20132 - three</p>'], ['words for screen readers', '<span class="sr-only" style="font-size:9px">long words that are read out</span><p>ok</p>'],
  ['a table that scrolls', '<div style="width:100px;overflow-x:auto"><p style="white-space:nowrap;width:900px">a long row in a box that scrolls by itself</p></div>'],
  ['a chart beside a table that scrolls', '<div style="display:grid;grid-template-columns:100px 200px"><div style="overflow-x:auto"><table><tr><td style="white-space:nowrap">a search that is long and wide</td></tr></table></div><canvas width="200" height="60"></canvas></div>'],
  ['dots with the whole text on pointing', `<div title="Phone needs improvement" style="${ONE};text-overflow:ellipsis">Phone needs improvement</div>`], ['something hidden', '<p style="display:none">undefined</p><p>ok</p>'], ['text that fits', `<div style="${ONE}">ok</div>`],
];
for (const [name, body, want] of faulty) test(`finds ${name}`, async ({ page }) => { await page.setContent(BASE + body); expect(await check(page)).toEqual(expect.arrayContaining([expect.stringMatching(want)])); });
for (const [name, body] of fine) test(`leaves alone ${name}`, async ({ page }) => { await page.setContent(BASE + body); expect(await check(page)).toEqual([]); });
test('notes a script error, a refused request and a call to the outside', async ({ page, faults }) => {
  await page.goto(`${process.env.DASH_URL}/research`); faults.length = 0;
  await page.evaluate(async () => { setTimeout(() => { throw new Error('planted'); }); await fetch('/no-such-page'); await fetch('https://outside.example/').catch(() => null); await new Promise(r => setTimeout(r, 50)); });
  expect(faults).toEqual(expect.arrayContaining([expect.stringMatching(/script error: planted/), expect.stringMatching(/HTTP 404/), expect.stringMatching(/asked for https:\/\/outside\.example/)]));
});
