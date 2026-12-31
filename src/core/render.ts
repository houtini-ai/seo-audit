/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Opt-in headless-Chromium renderer (Playwright) for the "Response vs Render" tier. Playwright is an
// OPTIONAL dependency: the default install and the HTTP crawler never touch it, and nothing here runs
// unless the user calls render_pages AND has installed the browser. stdio-safe: Playwright talks to
// the browser over a pipe (not stdout), and this module never console.log (the MCP owns stdout for
// JSON-RPC) — any diagnostics go to stderr.

import { writeFileSync } from 'node:fs';
import { ownPackage } from './ownPackage.js';
import { startRenderProxy, type RenderProxy } from './renderProxy.js';
import { MAX_HTML_BYTES } from './cappedBody.js';
import { stampPdfInfo, type PdfInfo } from './pdfInfo.js';
import { inContainer } from './webServer.js';

let browserP: Promise<any> | null = null;

// Import through a variable specifier so TypeScript doesn't statically resolve the OPTIONAL dependency
// at build time (it isn't installed in the default build), while runtime import still works when present.
const PLAYWRIGHT = 'playwright';
const loadPlaywright = async (): Promise<any> => { if (!ownPackage(PLAYWRIGHT, import.meta.url)) throw new Error('not installed'); return import(PLAYWRIGHT); };

/**
 * The browser's sandbox is what stands between a hacked page and the user's files, so it is on. It is off only where
 * Chromium can't start with it: in a container, which is a wall of its own, and as root on Linux.
 */
export const launchOptions = (container = inContainer(), root = process.platform === 'linux' && process.getuid?.() === 0): { headless: true; chromiumSandbox: boolean; args: string[] } => ({
  headless: true, chromiumSandbox: !container && !root, args: ['--disable-dev-shm-usage', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
});
/** Why it didn't start, and what to do. Never tried again without the sandbox. */
export function launchFault(e: unknown): RendererUnavailableError {
  const m = e instanceof Error ? e.message : String(e);
  return new RendererUnavailableError(/No usable sandbox|sandboxing failed/i.test(m)
    ? 'Chromium could not start with its sandbox, which protects this computer from the pages it opens, so nothing was opened. Some Linux systems block it: allow unprivileged user namespaces for Chromium, or run the console in Docker.'
    : `Playwright is installed but Chromium would not launch — run \`npx playwright install chromium\`. (${m.slice(0, 140)})`);
}

/** Rendering can't work at all on this install (no `playwright` package, or no browser binary).
 * Distinct from a per-URL failure (timeout, unreachable page), which a batch skips and carries on from. */
export class RendererUnavailableError extends Error {
  constructor(message: string) { super(message); this.name = 'RendererUnavailableError'; }
}

/** True if the optional `playwright` package is importable. Cheap check for graceful degradation.
 * NOT proof that rendering works: npm installs the optional package without its browser, so the
 * launch can still fail, and renderHtml then throws RendererUnavailableError. */
export async function rendererAvailable(): Promise<boolean> {
  try { await loadPlaywright(); return true; } catch { return false; }
}

/** Launch a headless Chromium, or throw RendererUnavailableError saying what to install. */
async function launchChromium(): Promise<any> {
  let pw: any;
  try {
    pw = await loadPlaywright();
  } catch {
    throw new RendererUnavailableError('Rendering needs the optional "playwright" package: run `npm i playwright && npx playwright install chromium`. The rest of the audit works without it (the crawler is HTTP-only by design).');
  }
  try {
    const how = launchOptions();
    // The small headless browser, or the full one where only that is installed.
    return await pw.chromium.launch(how).catch((e: unknown) => pw.chromium.launch({ ...how, channel: 'chromium' }).catch(() => { throw e; }));
  } catch (e) {
    throw launchFault(e);
  }
}

async function getBrowser(): Promise<any> {
  if (!browserP) {
    browserP = launchChromium();
    // Don't cache a failed launch for the life of the process: once the user installs the browser,
    // the next render_pages call should try again rather than replay the old failure.
    browserP.catch(() => { browserP = null; });
  }
  return browserP;
}

/** Render one URL and return the serialised post-JavaScript DOM as HTML. Reuses one browser process
 * across calls (close it with closeRenderer at the end of a batch). Bounded by `timeoutMs`. */
export async function renderHtml(url: string, ua: string, timeoutMs = 20000): Promise<string> {
  const browser = await getBrowser();
  // The page's only way out, for everything it asks for. '<-loopback>': addresses on this computer go through it too.
  const proxy = await startRenderProxy(new URL(url).hostname);
  let ctx: any;
  try {
    ctx = await browser.newContext({ userAgent: ua, serviceWorkers: 'block', proxy: { server: proxy.server, bypass: '<-loopback>' } });
    const page = await ctx.newPage();
    // networkidle waits for XHR/fetch-driven content to settle — that's the whole point of rendering.
    await page.goto(url, { waitUntil: 'networkidle', timeout: timeoutMs });
    // Asking the page for its HTML has no limit of its own: a script that never ends kept us waiting for good.
    return (await within<string>(page.content(), timeoutMs, 'the page did not stop working')).slice(0, MAX_HTML_BYTES);
  } finally {
    // Nor does closing it. A browser that can't close one page is ended, and the next page starts another.
    await within(Promise.resolve(ctx?.close()).catch(() => { /* already gone */ }), 5000, '').catch(() => closeRenderer());
    await proxy.close();
  }
}

/**
 * Print an HTML document to an A4 PDF with the optional browser (#79 printable report). The
 * document carries its own @page rules; Playwright adds page numbers in the footer. Uses its OWN
 * browser process, closed when done: sharing render_pages' browser let one close it under the
 * other mid-batch. Throws RendererUnavailableError when Playwright or its browser isn't installed,
 * so the caller can fall back to the HTML file (which prints to PDF from any browser).
 */
export async function pdfFromHtml(html: string, outPath: string, footerLabel: string, info: PdfInfo = {}): Promise<void> {
  const browser = await launchChromium();
  let proxy: RenderProxy | null = null, ctx: any;
  try {
    proxy = await startRenderProxy(null); // it loads its fonts, and has no business on this network
    ctx = await browser.newContext({ proxy: { server: proxy.server, bypass: '<-loopback>' } });
    const page = await ctx.newPage();
    await page.setContent(html, { waitUntil: 'networkidle', timeout: 30000 });
    const esc = (s: string): string => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
    const pdf = await page.pdf({
      format: 'A4', printBackground: true, preferCSSPageSize: true,
      displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: `<div style="width:100%;font:8px monospace;color:#6B6B73;padding:0 15mm;display:flex;justify-content:space-between"><span>${esc(footerLabel)}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
    });
    // Chromium writes Creator "Chromium" whatever the page says; name the Software instead. A PDF
    // this can't update is written as Chromium made it.
    let stamped: Buffer | null = null;
    try { stamped = stampPdfInfo(pdf, info); } catch { /* keep Chromium's own */ }
    writeFileSync(outPath, stamped ?? pdf);
  } finally {
    await ctx?.close().catch(() => { /* already gone */ });
    await browser.close().catch(() => { /* already gone */ });
    await proxy?.close();
  }
}

async function within<T>(work: Promise<T>, ms: number, why: string): Promise<T> {
  let clock: NodeJS.Timeout | undefined;
  try { return await Promise.race([work, new Promise<never>((_, no) => { clock = setTimeout(() => no(new Error(why)), ms); })]); } finally { clearTimeout(clock); }
}

/** Close the shared render_pages browser process. Safe to call when none was started. */
export async function closeRenderer(): Promise<void> {
  if (browserP) {
    try { (await browserP).close(); } catch { /* already closed / never launched */ }
    browserP = null;
  }
}
