import { readFileSync } from 'node:fs';
import path from 'node:path';
import { VIEWS } from '../../dist/core/research/views.js';
import type { Page } from '@playwright/test';
import { AGENCY_EMAIL, LICENCE_LINE, LICENCE_URL } from '../../dist/core/licenceLine.js';
import { address, expect, settled, sound, test } from './test.js';

const html = readFileSync(path.resolve(import.meta.dirname, '../../src/ui/dashboard.html'), 'utf8');
const TABS = [...html.matchAll(/class="tab-btn[^>]*data-panel="(\w+)"/g)].map(m => m[1]);
const siteUrl = 'sc-domain:larchmere.example';

test('the lists of tabs and screens were read', () => { expect(TABS.length).toBeGreaterThanOrEqual(10); expect(VIEWS.length).toBeGreaterThanOrEqual(51); });
for (const tab of TABS) test(`tab: ${tab}`, async ({ page, faults }) => {
  await page.goto(address('/dashboard', { siteUrl, tab }));
  await expect(page.locator(`section.tab-panel[data-panel="${tab}"]`)).toBeVisible(); await foot(page);
  await sound(page, faults);
});
// A free report runs by itself when its screen opens, so this reads its result too.
for (const v of VIEWS) test(`Research: ${v.id}`, async ({ page, faults }) => {
  const began = Date.now(); await page.goto(address('/research', { siteUrl, view: v.id }));
  await expect(page.locator('#rForm h2')).toHaveText(v.question);
  await settled(page); if (v.free) console.log(`report ${v.id}: ${((Date.now() - began) / 1000).toFixed(1)} s`); // with any wait for the one before it
  await sound(page, faults);
});
const foot = async (page: Page): Promise<void> => {
  const l = page.locator('footer #licenceLine'); await expect(l).toBeVisible(); await expect(l).toHaveText(LICENCE_LINE);
  expect(await l.locator('a').evaluateAll(x => x.map(a => (a as HTMLAnchorElement).href))).toEqual([LICENCE_URL, `mailto:${AGENCY_EMAIL}`]);
};
for (const [name, p, q, sees] of [
  ['Research: start', '/research', { siteUrl }, 'Look something up'], ['Research: saved lists', '/research', { siteUrl, view: 'lists' }, 'Start a list'], ['Research: outreach lists', '/research', { siteUrl, view: 'outreach' }, 'Outreach lists'],
  ['Settings', '/settings', { siteUrl }, 'Free data sources'], ['All domains', '/', { all: '1' }, 'fellgear.example'], ['a watched domain', '/dashboard', { domain: 'fellgear.example' }, 'fellgear.example'],
] as [string, string, Record<string, string>, string][]) test(name, async ({ page, faults }) => {
  await page.goto(address(p, q)); await expect(page.locator('#main')).toContainText(sees); await foot(page); await sound(page, faults);
});
