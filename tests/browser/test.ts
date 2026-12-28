import { expect, test as base, type Page } from '@playwright/test';
import path from 'node:path';

export interface Fault { fault: string; text: string; where: string; times: number }
/** A page that notes every script error, refused request and call to the outside, and makes none of those calls. */
export const test = base.extend<{ faults: string[] }>({
  faults: [async ({ page, context }, use) => {
    const l: string[] = [], outside = (u: string): boolean => /^https?:/.test(u) && !/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(u);
    await context.route(u => outside(u.href), r => { l.push(`asked for ${r.request().url()}`); return r.abort(); });
    // What typeface each word on a canvas was drawn in, and whether it had arrived by then.
    await page.addInitScript(() => {
      const seen = new Set<string>(), draw = CanvasRenderingContext2D.prototype.fillText; (window as unknown as { canvasFonts: Set<string> }).canvasFonts = seen;
      CanvasRenderingContext2D.prototype.fillText = function (this: CanvasRenderingContext2D, ...a: Parameters<typeof draw>) { if (this.canvas.isConnected && String(a[0]).trim()) seen.add(`${document.fonts.check(this.font, 'Aa0') ? '' : 'before it arrived: '}${this.font.replace(/^.*?px (\/ ?\S+ )?/, '').split(',')[0].replaceAll('"', '')}`); return draw.apply(this, a); };
    });
    page.on('pageerror', e => l.push(`script error: ${e.message}`));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) l.push(`console: ${m.text()}`); });
    page.on('response', r => { if (r.status() >= 400) l.push(`HTTP ${r.status()} ${r.request().postData() ?? r.url()}`.slice(0, 300)); });
    page.on('requestfailed', r => { if (!outside(r.url()) && r.failure()?.errorText !== 'net::ERR_ABORTED') l.push(`failed: ${r.url()} ${r.failure()?.errorText}`); });
    await use(l);
  }, { auto: true }],
});
export { expect };

/** Nothing on the page says it is still being fetched or worked out. */
export async function settled(page: Page, ms = 60_000): Promise<void> {
  await page.waitForFunction(() => {
    const shown = (e: Element): boolean => (e as HTMLElement).offsetParent !== null;
    return ![...document.querySelectorAll('.r-spin, .busy, [aria-busy="true"]')].some(shown) && ![...document.querySelectorAll('.state, .loading, .muted, .hint')].some(e => shown(e) && /^(Loading|Working|Starting|Looking|Reading)\b.*(\.\.\.|…)$/.test((e.textContent ?? '').trim()));
  }, undefined, { timeout: ms, polling: 100 });
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => Promise.all([document.fonts.ready, ...document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => Promise.race([a.finished.catch(() => null), new Promise(r => setTimeout(r, 1500))])), new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))]));
}
export async function check(page: Page): Promise<string[]> {
  await page.addScriptTag({ path: path.resolve(import.meta.dirname, '../shared/page-checks.js') });
  const f = await page.evaluate(() => (window as unknown as { pageChecks: () => Fault[] }).pageChecks());
  return f.map(x => `${x.fault}: "${x.text}" in ${x.where}${x.times > 1 ? ` (${x.times} times)` : ''}`);
}
/** As it opens, and again in the dark. */
export async function sound(page: Page, faults: string[]): Promise<void> {
  await settled(page);
  // Twice: some folds are only filled, with folds of their own, when they are opened.
  const unfold = async (): Promise<void> => { for (let i = 0; i < 2; i++) { await page.evaluate(() => { for (const d of document.querySelectorAll('.tab-panel.active details:not([open]), .domains-view details:not([open])')) (d as HTMLDetailsElement).open = true; }); await settled(page); } };
  await unfold();
  const light = await check(page);
  await page.locator('#themeToggle').click(); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark'); await unfold();
  const same = (x: string): string => x.replace(/[\d.]+px|".*"|\(\d+ times\)/g, ''), had = new Set(light.map(same)), dark = (await check(page)).filter(x => !had.has(same(x)));
  expect([...light, ...dark.map(x => `(dark) ${x}`), ...faults]).toEqual([]);
}
export const address = (p: string, q: Record<string, string> = {}): string => `${process.env.DASH_URL}${p}?${new URLSearchParams({ theme: 'light', ...q })}`;
