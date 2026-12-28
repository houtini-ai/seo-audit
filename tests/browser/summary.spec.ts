import { address, expect, settled, test } from './test.js';

const siteUrl = 'sc-domain:larchmere.example';
test('Summary: the answer, and what to do first, are on the first screen', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto(address('/dashboard', { siteUrl })); await settled(page);
  const box = async (s: string): Promise<{ y: number; height: number }> => (await page.locator(s).boundingBox())!, end = (b: { y: number; height: number }): number => b.y + b.height;
  const verdict = await box('#sumVerdict'), first = await box('#sumDoCard'), tiles = await box('#sumTiles'), chart = await box('#sumTrendCard');
  expect(end(verdict)).toBeLessThanOrEqual(first.y); expect(end(first)).toBeLessThanOrEqual(900); expect(end(first)).toBeLessThanOrEqual(tiles.y); expect(end(tiles)).toBeLessThanOrEqual(chart.y);
  await expect(page.locator('#sumDoCard .df-row')).toHaveCount(5); await expect(page.locator('#sumTiles .metric-card')).toHaveCount(4);
});
test('Summary on a phone: the answer starts within 200px, under one row of menu', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(address('/dashboard', { siteUrl })); await settled(page);
  expect((await page.locator('#sumVerdict').boundingBox())!.y).toBeLessThanOrEqual(200);
  const y = await page.locator('.nav-item:visible').evaluateAll(l => [...new Set(l.map(e => Math.round(e.getBoundingClientRect().top)))]); expect(y).toHaveLength(1);
  await expect(page.locator('[data-act="audit"]')).toBeHidden(); await page.locator('.sa-toggle').click(); await expect(page.locator('[data-act="audit"]')).toBeVisible();
});
test('on a phone the menu shows the page you are on', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const at of [address('/dashboard', { siteUrl, tab: 'ai' }), address('/research', { siteUrl }), address('/settings', { siteUrl })]) {
    await page.goto(at); await settled(page); await expect(page.locator('.nav-item.active')).toHaveCount(1); await expect(page.locator('.nav-item.active')).toBeInViewport({ ratio: 0.9 });
  }
});
test('Summary: said once, in words', async ({ page }) => {
  await page.goto(address('/dashboard', { siteUrl })); await settled(page);
  await expect(page.locator('#sideFresh')).toHaveText(/^Search data to \d+ \w+\. Crawled .+ ago\. Audited .+\.$/); await expect(page.getByText(/^Crawled .+ ago/)).toHaveCount(1); await expect(page.locator('.vchip, .fc-chip')).toHaveCount(0);
  // The sentence and the tile agree on what is flat, and nothing is "Good" while a critical issue is open.
  await expect(page.locator('#sumVerdict')).toContainText('flat'); await expect(page.locator('#sumTiles .chg').first()).toHaveClass(/\bflat\b/); await expect(page.locator('#sumTiles')).not.toContainText(/Good|Excellent/);
  const words = await page.locator('section[data-panel="summary"]').innerText();
  for (const code of [/\bXL\b/, /\bD·G\b/, /includeJudgement/, /\bPos \d/, /\bCrit\./, /\bCWV\b/, /\bCrUX\b/]) expect(words).not.toMatch(code);
});
test('Summary: a row opens its issue', async ({ page }) => {
  await page.goto(address('/dashboard', { siteUrl })); await settled(page); await page.locator('#sumDoCard .df-row').first().click();
  await expect(page.locator('section[data-panel="issues"]')).toBeVisible(); await expect(page.locator('section[data-panel="issues"] details[open]').first()).toBeVisible();
  await expect(page.getByText(/^A (measured fact, from|judgement)/).first()).toBeVisible(); // what the letters D, N and G used to say
});
