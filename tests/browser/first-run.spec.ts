import { serve, type Served } from './serve.js';
import { expect, settled, test } from './test.js';

// Somebody who installed it a minute ago: the key works, two sites are in Search Console, nothing is stored here.
let s: Served;
test.beforeAll(async () => { s = await serve(['--new']); }); test.afterAll(() => s?.stop());
test.describe.configure({ mode: 'serial' });
const page1 = (siteUrl: string): string => `${s.url}/dashboard?${new URLSearchParams({ siteUrl })}`;
// "No data yet" is an answer the server gives as a refusal; nothing else may go wrong.
test.afterEach(({ faults }) => { expect(faults.filter(f => !/^HTTP 500 .*(get_dashboard_data|not a domain)/.test(f))).toEqual([]); });

test('the first page lists the sites, each with a button', async ({ page }) => {
  await page.goto(s.url); await settled(page); const list = page.locator('.first-list li');
  await expect(page.getByRole('heading', { name: 'Which site first?' })).toBeVisible(); await expect(list).toHaveCount(2); await expect(list.first()).toContainText('larchmere.example');
  await expect(page.getByRole('button', { name: 'Run the first audit of larchmere.example' })).toBeEnabled();
  await expect(page.locator('body')).not.toContainText(/captured never|Export CSV/); // nothing to compare or export yet
  const domain = page.locator('#add-domain input[name=domain]'); await domain.fill('not a domain'); await page.getByRole('button', { name: 'Watch domain' }).click(); await expect(page.locator('.add-error')).toBeVisible(); await expect(list).toHaveCount(2); // still there when the page is redrawn
});
test('a site with nothing yet offers its first audit, not an error', async ({ page }) => {
  await page.goto(page1('sc-domain:larchmere.example')); await expect(page.getByRole('heading', { name: 'No data for larchmere.example yet' })).toBeVisible();
  await expect(page.getByRole('button', { name: /first audit of larchmere/ })).toBeVisible(); await expect(page.locator('#sideActions')).toBeHidden(); await expect(page.locator('body')).not.toContainText('unknown property');
});
test("a site the key can't see is sent to Claude, with no button that would fail", async ({ page }) => {
  await page.goto(page1('sc-domain:stranger.example')); await expect(page.getByRole('heading', { name: 'No data for stranger.example yet' })).toBeVisible();
  await expect(page.locator('.ask-prompt')).toHaveText('Audit my site, stranger.example'); await expect(page.locator('[data-first]')).toHaveCount(0);
});
test('a first audit that fails says why, and can be tried again', async ({ page }) => {
  await page.goto(s.url); await page.getByRole('button', { name: /first audit of .*fellgear/ }).click();
  await expect(page.getByRole('heading', { name: /first audit of .*fellgear\.example is running/ })).toBeVisible(); await expect(page.locator('#empty')).toContainText('12 pages');
  await expect(page.locator('#empty')).toContainText('The last attempt stopped: The site did not answer.', { timeout: 20_000 }); await expect(page.locator('[data-first]')).toBeEnabled();
});
test('one click, then the dashboard opens by itself', async ({ page }) => {
  await page.goto(s.url); await page.getByRole('button', { name: /first audit of larchmere/ }).click(); await expect(page.getByRole('heading', { name: 'The first audit of larchmere.example is running' })).toBeVisible();
  await expect(page.locator('#sumTrendChart canvas').first()).toBeVisible({ timeout: 45_000 }); await expect(page.locator('#sideActions')).toBeVisible();
  await page.goto(`${s.url}/?all=1`); await settled(page); await expect(page.locator('.first-more summary')).toHaveText('1 site in Search Console not audited yet');
});
