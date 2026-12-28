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
  await expect(page.locator(`section.tab-panel[data-panel="${tab}"]`)).toBeVisible(); await foot(page); await colours(page);
  await sound(page, faults);
});
// A free report runs by itself when its screen opens, so this reads its result too.
for (const v of VIEWS) test(`Research: ${v.id}`, async ({ page, faults }) => {
  const began = Date.now(); await page.goto(address('/research', { siteUrl, view: v.id }));
  await expect(page.locator('#rForm h2')).toHaveText(v.question);
  await settled(page); await colours(page); if (v.free) console.log(`report ${v.id}: ${((Date.now() - began) / 1000).toFixed(1)} s`); // with any wait for the one before it
  await sound(page, faults);
});
/** Green never marks something to click, and what is selected looks the same everywhere: purple words on the wash. */
const colours = async (page: Page): Promise<void> => {
  await settled(page);
  expect(await page.evaluate(() => {
    const probe = document.createElement('i'); probe.style.transition = 'none'; document.body.append(probe);
    const as = (v: string): string => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; }, green = [as('--intent-success'), as('--intent-success-bg')], purple = as('--accent'), wash = as('--accent-bg');
    const bad: string[] = [], name = (e: Element): string => `${e.tagName.toLowerCase()}.${[...e.classList].join('.')} "${(e.textContent ?? '').trim().slice(0, 40)}"`, shown = (e: Element): boolean => e.checkVisibility();
    for (const e of [...document.querySelectorAll('button, a, input, select, summary, [role="tab"], .nav-item')].filter(shown)) { const s = getComputedStyle(e); if ([s.color, s.backgroundColor, s.borderTopWidth === '0px' ? '' : s.borderTopColor].some(c => green.includes(c))) bad.push(`green on ${name(e)}`); }
    for (const e of [...document.querySelectorAll('button.active, a.active, .is-active, [aria-selected="true"], [aria-pressed="true"]')].filter(shown)) { const s = getComputedStyle(e); if (s.color !== purple || s.backgroundColor !== wash) bad.push(`selected ${name(e)}: ${s.color} on ${s.backgroundColor}, not ${purple} on ${wash}`); }
    const text = getComputedStyle(document.body).fontFamily.split(',')[0], mono = getComputedStyle(document.documentElement).getPropertyValue('--font-mono').split(',')[0].trim();
    for (const e of [...document.querySelectorAll('button, input, select, textarea')].filter(shown)) { const f = getComputedStyle(e).fontFamily.split(',')[0]; if (f !== text && f !== mono) bad.push(`${f} on ${name(e)}`); }
    const blue = as('--intent-info'); for (const e of [...document.querySelectorAll('a[href]')].filter(shown)) if (getComputedStyle(e).color === blue) bad.push(`a blue link, ${name(e)}`);
    // A button that is off says why, beside it or on pointing.
    for (const e of [...document.querySelectorAll<HTMLButtonElement>('button:disabled')].filter(shown)) if (!e.title && ![...(e.parentElement?.children ?? [])].some(x => x !== e && x.tagName !== 'BUTTON' && x.checkVisibility() && (x.textContent ?? '').trim())) bad.push(`no reason beside ${name(e)}`);
    for (const e of [...document.querySelectorAll('body *')].filter(shown)) if (getComputedStyle(e).textTransform === 'uppercase') bad.push(`capitals on ${name(e)}`);
    const said = /[^.]*\bin Actions\b[^.]*|[^.]*Actions panel[^.]*/.exec(document.body.innerText); if (said) bad.push(`points to a button elsewhere: ${said[0].trim()}`);
    const codes = [...document.querySelectorAll('th')].filter(shown).map(e => (e.textContent ?? '').trim()).filter(t => /^(Pos|Impr|CTR|Vol|KD|DR|TF)\b\.?/.test(t)); if (codes.length) bad.push(`headings in code: ${codes.join(', ')}`);
    for (const f of (window as unknown as { canvasFonts: Set<string> }).canvasFonts) if (![text, mono].some(x => x.replaceAll('"', '') === f)) bad.push(`a chart's words in ${f}`);
    // A few pixels too wide: it scrolls, and is shaded, for nothing.
    for (const e of [...document.querySelectorAll('.findings-table')].filter(shown)) { const over = e.scrollWidth - e.clientWidth; if (over > 0 && over < 24) bad.push(`${over}px too wide: ${name(e)}`); }
    probe.remove(); return [...new Set(bad)];
  })).toEqual([]);
};
const foot = async (page: Page): Promise<void> => {
  const l = page.locator('footer #licenceLine'); await expect(l).toBeVisible(); await expect(l).toHaveText(LICENCE_LINE);
  expect(await l.locator('a').evaluateAll(x => x.map(a => (a as HTMLAnchorElement).href))).toEqual([LICENCE_URL, `mailto:${AGENCY_EMAIL}`]);
};
for (const [name, p, q, sees] of [
  ['Research: start', '/research', { siteUrl }, 'Look something up'], ['Research: saved lists', '/research', { siteUrl, view: 'lists' }, 'Start a list'], ['Research: outreach lists', '/research', { siteUrl, view: 'outreach' }, 'Outreach lists'],
  ['Settings', '/settings', { siteUrl }, 'Free data sources'], ['All domains', '/', { all: '1' }, 'fellgear.example'], ['a watched domain', '/dashboard', { domain: 'fellgear.example' }, 'fellgear.example'],
] as [string, string, Record<string, string>, string][]) test(name, async ({ page, faults }) => {
  await page.goto(address(p, q)); await expect(page.locator('#main')).toContainText(sees); await foot(page); await colours(page); await sound(page, faults);
});
