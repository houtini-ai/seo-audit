import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { VIEWS } from '../../dist/core/research/views.js';
import { address, expect, settled, test } from './test.js';

// ?redact=1 on every screen: what is left readable is looked at with rules of this file's own, not the page's.
const html = readFileSync(path.resolve(import.meta.dirname, '../../src/ui/dashboard.html'), 'utf8');
const TABS = [...html.matchAll(/class="tab-btn[^>]*data-panel="(\w+)"/g)].map(m => m[1]), siteUrl = 'sc-domain:larchmere.example';

/** Every word a person could read: on the page, in its boxes, and on its charts. */
async function readable(page: Page): Promise<{ words: string[]; cells: number; blurred: number; faint: string[]; heads: number }> {
  return page.evaluate(() => {
    const blurred = (e: Element | null): boolean => { for (; e; e = e.parentElement) if (getComputedStyle(e).filter.includes('blur')) return true; return false; };
    const words: string[] = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); const faint: string[] = []; let cells = 0, hidden = 0;
    while (w.nextNode()) {
      const t = (w.currentNode.textContent ?? '').trim(), e = w.currentNode.parentElement!;
      if (!t || !e.checkVisibility() || e.closest('footer, script, style, option')) continue;
      if (blurred(e)) { hidden++; let b = 0; for (let x: Element | null = e; x; x = x.parentElement) b = Math.max(b, Number(/blur\(([\d.]+)px/.exec(getComputedStyle(x).filter)?.[1] ?? 0)); if (b < parseFloat(getComputedStyle(e).fontSize) * 0.4) faint.push(t); continue; } if (e.closest('td')) cells++; words.push(t);
    }
    for (const e of document.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"], [type="radio"], [type="file"]), select, textarea')) if (e.checkVisibility() && e.value && !blurred(e)) words.push(e.value);
    for (const e of document.querySelectorAll('[title]')) if (e.checkVisibility()) words.push(e.getAttribute('title')!);
    words.push(...(window as unknown as { drawn: Set<string> }).drawn);
    return { words, cells, blurred: hidden, faint, heads: [...document.querySelectorAll('h1, h2')].filter(e => e.checkVisibility() && !blurred(e) && !e.querySelector('.rd')).length };
  });
}
const DATE = /\d+[- ]?(?:days?|weeks?|months?|years?|hours?|minutes?|seconds?|[hdm])\b|\d{4}-\d\d(?:-\d\d)?|(?:\d{1,2} )?\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\w*(?: \d{1,4})?|\bW\d\d\b|top \d+|\bH[1-6]\b|[1-5]xx|\/100|0(?:-| to )100|page \d|^Pos [\d\u2013+]+$|^\d\/\d$/gi;
async function hides(page: Page, faults: string[]): Promise<void> {
  for (let i = 0; i < 2; i++) { await page.evaluate(() => { for (const d of document.querySelectorAll('.tab-panel.active details:not([open])')) (d as HTMLDetailsElement).open = true; }); await settled(page); }
  const own = new Set([...html.replace(/<(script|style|svg)[\s\S]*?<\/\1>/g, '').matchAll(/>([^<>]+)</g)].map(m => m[1].replace(/&amp;/g, '&').trim())), r = await readable(page);
  const bad = r.words.filter(t => /larchmere|fellgear/i.test(t) || (!own.has(t) && (/\d/.test(t.replace(DATE, '')) || /(?:^|\s)\/[a-z]/i.test(t) || /["\u201c]/.test(t) || /\b[a-z0-9-]+\.(?:example|com|co\.uk|org)\b/i.test(t))));
  expect([...new Set(bad)].slice(0, 25)).toEqual([]); expect(r.cells, 'table cells left readable').toBe(0);
  expect(r.faint.slice(0, 10), 'blurred too little for its size').toEqual([]); expect(r.heads, 'headings still readable').toBeGreaterThan(0); expect(faults).toEqual([]);
}
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const drawn = new Set<string>(), draw = CanvasRenderingContext2D.prototype.fillText; (window as unknown as { drawn: Set<string> }).drawn = drawn;
    CanvasRenderingContext2D.prototype.fillText = function (this: CanvasRenderingContext2D, ...a: Parameters<typeof draw>) { if (this.canvas.isConnected && String(a[0]).trim()) drawn.add(String(a[0])); return draw.apply(this, a); };
  });
});
for (const tab of TABS) test(`to share, tab: ${tab}`, async ({ page, faults }) => {
  await page.goto(address('/dashboard', { siteUrl, tab, redact: '1' })); await expect(page.locator(`section.tab-panel[data-panel="${tab}"]`)).toBeVisible(); await hides(page, faults);
  await page.locator('#themeToggle').click(); await hides(page, faults);
});
for (const v of VIEWS.filter(x => x.free)) test(`to share, Research: ${v.id}`, async ({ page, faults }) => {
  await page.goto(address('/research', { siteUrl, view: v.id, redact: '1' })); await expect(page.locator('#rForm h2')).toHaveText(v.question); await hides(page, faults);
});
for (const [name, p, q] of [['Research', '/research', { siteUrl }], ['Settings', '/settings', { siteUrl }], ['All domains', '/', { all: '1' }], ['a watched domain', '/dashboard', { domain: 'fellgear.example' }]] as [string, string, Record<string, string>][])
  test(`to share, ${name}`, async ({ page, faults }) => { await page.goto(address(p, { ...q, redact: '1' })); await hides(page, faults); });
test('without redact, the same page is readable', async ({ page }) => {
  await page.goto(address('/dashboard', { siteUrl, tab: 'opportunities' })); await settled(page); const r = await readable(page);
  expect(r.cells).toBeGreaterThan(50); expect(r.blurred).toBe(0);
});
