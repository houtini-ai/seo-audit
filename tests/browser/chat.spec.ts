import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Frame, Page } from '@playwright/test';
import { address, expect, test } from './test.js';

// The dashboard as it sits inside a chat, with a stand-in for the chat app: what it asks for, and when it says yes.
const siteUrl = 'sc-domain:larchmere.example', html = readFileSync(path.resolve(import.meta.dirname, '../../dist/src/ui/dashboard.html'), 'utf8');
interface Asked { name: string; arguments: Record<string, unknown> }
async function inChat(page: Page, over = false): Promise<{ frame: Frame; paid: () => Promise<Asked[]> }> {
  const base = new URL(address('/')).origin;
  await page.route(`${base}/widget`, r => r.fulfill({ contentType: 'text/html', body: html }));
  await page.route(`${base}/chat`, r => r.fulfill({ contentType: 'text/html', body: `<body><iframe id="w" style="width:1100px;height:900px;border:0"></iframe><script>
    const w = document.getElementById('w'), asked = window.asked = [], usd = { related_terms: 0.002, keyword_volume: 0.09, youtube_discovery: 0.002, topic_trend: 0.011 }, over = ${over};
    const gives = { related_terms: { peopleAlsoAsk: ['Which tent?'], relatedSearches: ['big tents'] }, keyword_volume: { keywords: [{ searchVolume: 5400, cpc: 1 }] }, youtube_discovery: { videos: [{ title: 'Tents tested', channel: 'c', url: 'https://v.example/' }] }, topic_trend: { series: [{ values: { tents: 1 } }, { values: { tents: 9 } }] } };
    const send = m => w.contentWindow.postMessage({ jsonrpc: '2.0', ...m }, '*');
    addEventListener('message', async e => {
      const { id, method, params } = e.data ?? {}; if (method === 'ui/notifications/initialized') return send({ method: 'ui/notifications/tool-result', params: { content: [], structuredContent: { siteUrl: '${siteUrl}' } } });
      if (id === undefined || !method) return;
      if (method === 'ui/initialize') return send({ id, result: { protocolVersion: params.protocolVersion, hostInfo: { name: 'chat', version: '1' }, hostCapabilities: { serverTools: {} }, hostContext: { theme: 'light' } } });
      if (method !== 'tools/call') return send({ id, result: {} });
      const { name, arguments: args } = params;
      if (usd[name]) { asked.push(params); const yes = args.confirm === true && (!over || args.overBudget === true); return send({ id, result: { content: [], structuredContent: yes ? gives[name] : { quote: { usd: usd[name] }, confirmed: false, ...(over ? { overBudget: true } : {}) } } }); }
      const r = await (await fetch('/api/call', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, arguments: args }) })).json(); if (r.structuredContent?.apiKeys) r.structuredContent.apiKeys.dataforseo = true; send({ id, result: r });
    });
    w.src = '/widget';</script>` }));
  await page.goto(`${base}/chat`); const frame = page.frames().find(f => f !== page.mainFrame())!;
  await expect(frame.locator('#sumTrendChart canvas').first()).toBeVisible({ timeout: 30_000 });
  return { frame, paid: () => page.evaluate(() => (window as unknown as { asked: Asked[] }).asked) };
}
for (const [button, name, answer] of [['Videos', 'youtube_discovery', 'Tents tested'], ['Trend', 'topic_trend', 'rising']] as const) test(`in the chat, ${button} shows its price and buys on the button`, async ({ page }) => {
  const { frame, paid } = await inChat(page); await frame.locator('.nav-item[data-panel="research"]').click(); await frame.locator('#researchKw').fill('tents');
  await frame.locator('#researchPanel').getByRole('button', { name: button }).click(); const out = frame.locator('#researchOut');
  await expect(out).toContainText('This costs up to $'); expect((await paid()).filter(a => a.arguments.confirm)).toEqual([]);
  await out.getByRole('button', { name: 'Cancel' }).click(); await expect(out).toBeEmpty(); expect((await paid()).filter(a => a.arguments.confirm)).toEqual([]);
  await frame.locator('#researchPanel').getByRole('button', { name: button }).click(); await out.getByRole('button', { name: 'Look it up' }).click(); await expect(out).toContainText(answer);
  expect((await paid()).filter(a => a.arguments.confirm).map(a => a.name)).toEqual([name]);
});
test('in the chat, a keyword click shows one price for both its lookups', async ({ page }) => {
  const { frame, paid } = await inChat(page); await frame.locator('.nav-item[data-panel="search"]').click(); await frame.locator('#moreSearch').evaluate(d => { (d as HTMLDetailsElement).open = true; });
  const chart = frame.locator('#kwChart canvas').first(); await chart.scrollIntoViewIfNeeded(); await page.waitForTimeout(1200); const b = (await chart.boundingBox())!, out = frame.locator('#related');
  for (let y = 0.03; y < 0.95 && !(await out.textContent())?.trim(); y += 0.02) { await chart.click({ position: { x: b.width * 0.6, y: b.height * y } }); await page.waitForTimeout(80); }
  await expect(out).toContainText('This costs up to $0.0920.'); expect((await paid()).filter(a => a.arguments.confirm)).toEqual([]);
  await out.getByRole('button', { name: 'Look it up' }).click(); await expect(out).toContainText('Which tent?'); await expect(out).toContainText('5400');
  expect((await paid()).filter(a => a.arguments.confirm).map(a => a.name).sort()).toEqual(['keyword_volume', 'related_terms']);
});
test('in the chat, going over the budget is said and is its own yes', async ({ page }) => {
  const { frame, paid } = await inChat(page, true); await frame.locator('.nav-item[data-panel="research"]').click(); await frame.locator('#researchKw').fill('tents'); await frame.locator('#researchPanel').getByRole('button', { name: 'Videos' }).click();
  const out = frame.locator('#researchOut'); await expect(out).toContainText('over your monthly budget'); await out.getByRole('button', { name: 'Go over the budget' }).click(); await expect(out).toContainText('Tents tested'); expect((await paid()).at(-1)!.arguments).toMatchObject({ confirm: true, overBudget: true });
});
