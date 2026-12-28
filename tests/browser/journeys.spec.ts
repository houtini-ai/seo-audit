import { readFileSync } from 'node:fs';
import type { Download, Page } from '@playwright/test';
import { rowsByTab } from '../shared/unzip.mjs';
import { serve, type Served } from './serve.js';
import { expect, settled, test } from './test.js';

// What people do, step by step, on a dashboard of its own: these change things.
let s: Served;
test.beforeAll(async () => { s = await serve(); }); test.afterAll(() => s?.stop());
test.describe.configure({ mode: 'default' });
const at = (p: string, q: Record<string, string> = {}): string => `${s.url}${p}?${new URLSearchParams(q)}`, siteUrl = 'sc-domain:larchmere.example';
const asked = async (): Promise<number> => (await fetch(s.asked)).json() as Promise<number>;
const box = (page: Page) => page.getByLabel('Choose a domain'), param = (page: Page, k: string): string | null => new URL(page.url()).searchParams.get(k);
const rows = async (d: Download): Promise<Record<string, number>> => rowsByTab(readFileSync(await d.path()));
test.afterEach(({ faults }) => { expect(faults).toEqual([]); });

test('change domain and come back', async ({ page }) => {
  await page.goto(at('/dashboard', { siteUrl })); await settled(page);
  await box(page).selectOption({ label: 'fellgear.example' }); await expect(page).toHaveURL(/domain=fellgear\.example/); await expect(page.locator('#pageTitle')).toHaveText('fellgear.example');
  await box(page).selectOption({ label: 'larchmere.example' }); await expect(page).toHaveURL(/siteUrl=sc-domain/); await expect(page.locator('#pageTitle')).toHaveText('Summary');
});
test('Research keeps the site: in the address, the links, the sidebar and after a reload', async ({ page }) => {
  await page.goto(at('/research', { siteUrl })); await expect(box(page)).toHaveValue(`p:${siteUrl}`);
  await page.locator('#rFind').fill('google updates'); await expect(page.locator('.r-sect .r-card:visible')).toHaveCount(1); await page.locator('.r-card:visible', { hasText: 'What happened when' }).click(); await expect(page).toHaveURL(/view=timeline/);
  await expect.poll(() => param(page, 'id'), { timeout: 60_000 }).toBeTruthy(); await settled(page); expect(param(page, 'siteUrl')).toBe(siteUrl);
  await page.reload(); await expect(page.locator('#rSite')).toHaveValue(siteUrl); await expect(box(page)).toHaveValue(`p:${siteUrl}`);
  await page.locator('#pageBack').click(); await expect(page.locator('#rFound')).toHaveText(/^\d+ reports, \d+ of them free$/);
  await page.locator('#tabs .tab-btn', { hasText: 'Links' }).click(); await expect(page).toHaveURL(/\/dashboard\?siteUrl=sc-domain%3Alarchmere\.example&tab=links/);
});
test('Settings names the site it is open for', async ({ page }) => { await page.goto(at('/settings', { siteUrl })); await expect(box(page)).toHaveValue(`p:${siteUrl}`); });

test('filter and sort a table of findings', async ({ page }) => {
  await page.goto(at('/dashboard', { siteUrl, tab: 'health' })); await settled(page);
  await page.locator('#cxMain [data-view]:not([disabled])').first().click(); await settled(page);
  const table = page.locator('#cxMain table').first();
  // A column of figures that differ: sorting one that is all the same shows nothing.
  const n = await table.evaluate(x => [...x.querySelectorAll('thead th')].findIndex((h, i) => h.classList.contains('num') && new Set([...x.querySelectorAll('tbody tr')].map(r => r.children[i]?.textContent)).size > 5)); expect(n).toBeGreaterThan(-1);
  const head = table.locator('thead th').nth(n);
  const col = (): Promise<number[]> => table.locator('tbody tr').evaluateAll((l, i) => l.map(r => Number((r.children[i] as HTMLElement).innerText.replace(/[^\d.-]/g, ''))).filter(x => !Number.isNaN(x)), n);
  await head.click(); await settled(page); const a = await col(); await head.click(); await settled(page); const b = await col();
  const up = (l: number[]): boolean => l.every((x, i) => !i || l[i - 1] <= x), down = (l: number[]): boolean => l.every((x, i) => !i || l[i - 1] >= x);
  expect(a.length).toBeGreaterThan(3); expect([up(a) && down(b), down(a) && up(b)]).toContain(true); expect(a).not.toEqual(b);
});
test('run a free report, narrow it, and take it away in Excel', async ({ page }) => {
  await page.goto(at('/research', { siteUrl, view: 'topics' })); await settled(page);
  const find = page.locator('.rt-find').first(), card = find.locator('xpath=ancestor::*[.//*[contains(@class,"fi-count")]][1]'), said = card.locator('.fi-count'), total = Number(/of ([\d,]+)/.exec(await said.innerText())![1].replace(/,/g, ''));
  const word = (await card.locator('tbody tr').nth(3).locator('td:not(.rt-c)').first().innerText()).trim(); await find.fill(word);
  await expect(said).toContainText('filtered from'); const left = Number(/of ([\d,]+)/.exec(await said.innerText())![1].replace(/,/g, '')); expect(left).toBeGreaterThan(0); expect(left).toBeLessThan(total);
  for (const [button, want] of [[/^Excel: [\d,]+ filtered/, left], [/^Excel: all/, total]] as const) { const [d] = await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: button }).click()]); expect(Object.values(await rows(d))).toContain(want + 1); }
});
test('download everything held for a site', async ({ page }) => {
  await page.goto(at('/dashboard', { siteUrl })); await settled(page); await page.locator('#dlMenu summary').click();
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.locator('[data-dl="xlsx"]').click()]), t = await rows(d);
  expect(Object.keys(t).length).toBeGreaterThan(15); expect(Object.values(t).filter(n => n > 100).length).toBeGreaterThan(5);
});
test('a paid report shows its price, and spends nothing before the click', async ({ page }) => {
  await page.goto(at('/research', { siteUrl, view: 'keyword' })); await page.getByRole('textbox', { name: 'Keyword' }).fill('walking boots'); const before = await asked();
  await page.getByRole('button', { name: 'Check the price' }).click(); const go = page.locator('[data-run]'); await expect(go).toHaveText(/Run it for up to \$0\.\d+/); await expect(page.locator('.r-price li').first()).toContainText('$');
  await page.locator('[data-no]').click(); await expect(go).toHaveCount(0); expect(await asked()).toBe(before);
  await page.getByRole('button', { name: 'Check the price' }).click(); await go.click(); await expect(page.locator('#rOut .metric-card').first()).toBeVisible({ timeout: 20_000 }); expect(await asked()).toBeGreaterThan(before);
  const paid = await asked(); await page.reload(); await expect(page.locator('#rOut .metric-card').first()).toBeVisible(); expect(await asked()).toBe(paid); // a saved answer is free
});
test('the theme is kept', async ({ page }) => {
  await page.goto(at('/settings', { siteUrl })); const html = page.locator('html'), was = await html.getAttribute('data-theme');
  await page.locator('#themeToggle').click(); await expect(html).not.toHaveAttribute('data-theme', was ?? ''); const now = await html.getAttribute('data-theme');
  await page.goto(at('/dashboard', { siteUrl })); await expect(html).toHaveAttribute('data-theme', now!);
});
test('Settings are saved', async ({ page }) => {
  await page.goto(at('/settings', { siteUrl })); const type = page.locator('#spType'); await expect(type).toBeVisible();
  const other = await type.locator('option').evaluateAll((l, v) => (l as HTMLOptionElement[]).map(o => o.value).find(x => x && x !== v)!, await type.inputValue());
  await type.selectOption(other); await page.locator('#setProfile').getByRole('button', { name: /^Save/ }).click(); await settled(page);
  await page.reload(); await expect(type).toHaveValue(other);
});
test('a report that needs the add-on gives its command to copy, with nothing after it', async ({ page }) => {
  const command = 'npm install --prefix "C:\\Users\\you\\.seo-audit-console\\model" @huggingface/transformers@4.3.1';
  await page.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { (window as unknown as { took: string }).took = t; } } }); });
  await page.route('**/api/call', async r => {
    if (r.request().postDataJSON()?.name !== 'research_progress') return r.fallback();
    return r.fulfill({ json: { structuredContent: { state: 'failed', step: '', error: `This needs the add-on. To add it, run this in a terminal and try again: ${command}`, spentUsd: 0 } } });
  });
  await page.goto(at('/research', { siteUrl, view: 'site-plan' })); await expect(page.locator('.key-code pre')).toHaveText(command, { timeout: 30_000 }); await expect(page.getByText('Nothing was spent.')).toHaveCount(1);
  await page.locator('.key-code button').click(); expect(await page.evaluate(() => (window as unknown as { took: string }).took)).toBe(command);
});
test('Settings: the text model says how to add it, then that it works', async ({ page }) => {
  const command = 'npm install --prefix "C:\\Users\\you\\.seo-audit-console\\model" @huggingface/transformers@4.3.1'; let there = false;
  await page.route('**/api/call', async r => {
    const name = r.request().postDataJSON()?.name;
    if (name === 'model_test') return r.fulfill({ json: { structuredContent: there ? { installed: true, works: true, ms: 2300 } : { installed: false, works: false, error: `It is missing: ${command}` } } });
    if (name !== 'settings') return r.fallback();
    const x = await r.fetch(), j = await x.json(); j.structuredContent.model = { installed: false, command }; return r.fulfill({ response: x, json: j });
  });
  await page.goto(at('/settings', { siteUrl })); const card = page.locator('#setModel'); await expect(card).toContainText('Not installed'); await expect(card.locator('pre')).toHaveText(command);
  await card.getByRole('button', { name: 'Test' }).click(); await expect(card).toContainText('Has the command finished?'); await expect(card.locator('pre')).toHaveText(command);
  there = true; await card.getByRole('button', { name: 'Test again' }).click(); await expect(card).toContainText('Working'); await expect(card).toContainText('2.3 seconds'); await expect(card.locator('pre')).toHaveCount(0);
});
test('the Copy buttons on Settings copy', async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { (window as unknown as { took: string }).took = t; } } }); });
  await page.goto(at('/settings', { siteUrl })); await settled(page); const b = page.locator('[data-ask-copy]:visible').first(), text = await b.getAttribute('data-ask-copy');
  await b.click(); await expect.poll(() => page.evaluate(() => (window as unknown as { took: string }).took)).toBe(text);
});
test('AI visibility: a surface Google has not answered for is not measured, never zero', async ({ page }) => {
  await page.goto(at('/dashboard', { siteUrl, tab: 'ai' })); await settled(page); const tile = (l: string) => page.locator('#aiSearchTiles .note-tile', { hasText: l });
  await expect(tile('Discover clicks')).toContainText('Not measured yet'); await expect(tile('Impressions in AI features').locator('.nt-v')).toHaveText(/^[\d,]+$/); 
});
test('no page is both losing clicks in Opportunities and stable in Search performance', async ({ request }) => {
  for (const days of [7, 28, 90]) {
    const r = await request.post(`${s.url}/api/call`, { headers: { origin: s.url }, data: { name: 'get_dashboard_data', arguments: { siteUrl, days } } }), j = await r.json(), d = j.structuredContent ?? j.result?.structuredContent ?? j;
    const losing = new Set((d.contentDecay as { urlKey: string }[]).map(x => x.urlKey)), both = (d.pagePerformance as { urlKey: string; category: string }[]).filter(x => losing.has(x.urlKey));
    if (days === 28) expect(both.length).toBeGreaterThan(0); expect(both.filter(x => x.category !== 'falling')).toEqual([]);
  }
});
test('the boxes of the add-a-domain form stand in one line', async ({ page }) => {
  await page.goto(at('/', { all: '1' })); await expect(page.locator('.add-domain select')).toBeVisible(); const y = await page.locator('.add-domain input:visible, .add-domain select:visible').evaluateAll(l => l.map(e => { const b = e.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)].join(); }));
  expect(y.length).toBe(3); expect(new Set(y).size).toBe(1);
});
test('a table is shaded at its edge only when there is more to scroll to', async ({ page }) => {
  const edge = async (sel: string): Promise<{ more: boolean; marks: number }> => {
    const box = page.locator(sel); await box.evaluate(e => e.scrollIntoView({ block: 'center' })); const more = await box.evaluate(e => e.scrollWidth > e.clientWidth), b = (await box.boundingBox())!;
    // The strip under the last row or beside it: hide the words, keep the box's own background.
    await box.evaluate(e => { for (const c of e.children) (c as HTMLElement).style.opacity = '0'; });
    const png = (await page.screenshot({ clip: { x: b.x + b.width - 14, y: Math.max(b.y + 8, 400), width: 13, height: 20 } })).toString('base64');
    const marks = await page.evaluate(async d => { const i = new Image(); i.src = `data:image/png;base64,${d}`; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d')!; x.drawImage(i, 0, 0); const p = x.getImageData(0, 0, i.width, i.height).data, l = new Set<string>(); for (let n = 0; n < p.length; n += 4) l.add([p[n], p[n + 1], p[n + 2]].join()); return l.size; }, png);
    return { more, marks };
  };
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto(at('/dashboard', { siteUrl, tab: 'search' })); await settled(page);
  for (const id of ['#spKeywords', '#spPages']) { const e = await edge(id); expect(e, id).toEqual({ more: false, marks: 1 }); }
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(at('/dashboard', { siteUrl, tab: 'search' })); await settled(page); const e = await edge('#pagePerfTable'); expect(e.more).toBe(true); expect(e.marks).toBeGreaterThan(1);
});
