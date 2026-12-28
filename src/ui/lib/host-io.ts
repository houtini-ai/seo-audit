/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Copy, save a file and open a link, in a browser tab or inside an MCP host's sandboxed iframe.
// The sandbox blocks the clipboard API, blob downloads and pop-ups, so each has a way round it.
import type { App } from '@modelcontextprotocol/ext-apps';

/** Brief visible notice (top-centre) - so download success/failure is never silent. */
export function toast(msg: string, kind: 'ok' | 'warn' = 'ok'): void {
  const t = document.createElement('div');
  t.setAttribute('role', 'status');
  t.textContent = msg;
  t.style.cssText =
    'position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:9999;' +
    'padding:10px 16px;border-radius:8px;font-size:13px;max-width:90%;' +
    'box-shadow:0 4px 16px rgba(0,0,0,.25);color:#fff;' +
    `background:${kind === 'ok' ? 'var(--accent-button,#6D28D9)' : 'var(--color-warning,#b45309)'};`;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 4200);
}

/** Copy text: the clipboard API where allowed, else a hidden-textarea execCommand. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through to execCommand */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
}

/** A plain browser download (the web dashboard and exported reports). */
export function browserDownload(filename: string, csv: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

/**
 * Save a CSV from inside an MCP host: ui/download-file when the host offers it, else copy it to the
 * clipboard. The outcome is always said.
 */
export async function hostDownload(app: App, filename: string, csv: string): Promise<void> {
  if (app.getHostCapabilities()?.downloadFile) {
    try {
      const r = await app.downloadFile({
        contents: [{ type: 'resource', resource: { uri: `file:///${filename}`, mimeType: 'text/csv', text: csv } }],
      });
      if (!r?.isError) { toast(`Saved ${filename}`); return; }
    } catch (e) { console.warn('downloadFile failed', e); }
    // denied / cancelled / threw → fall through to clipboard so the data isn't lost
  }
  const copied = await copyText(csv);
  toast(
    copied
      ? `This host can't save files - ${filename} copied to clipboard (paste into a .csv)`
      : "This host can't save files and the clipboard is blocked - open the browser dashboard to download it",
    'warn',
  );
}

/** Open a web page from inside an MCP host: through the host when it offers that, else copy the address. */
async function hostOpen(app: App, url: string): Promise<void> {
  try {
    const r = await app.openLink({ url });
    if (!r?.isError) return;
  } catch (e) { console.warn('openLink failed', e); }
  toast(await copyText(url) ? 'This host would not open the link - address copied' : `This host would not open ${url}`, 'warn');
}

const isWebUrl = (url: string): boolean => /^https?:\/\//i.test(url);

/** Open a page in a new tab. `app` is the MCP host connection, null in a browser. */
export function openExternal(app: App | null, url: string): void {
  if (!isWebUrl(url)) return;
  if (app?.getHostCapabilities()?.openLinks) void hostOpen(app, url);
  else window.open(url, '_blank', 'noopener');
}

/** In an MCP host, send every new-tab link through it: a sandbox without allow-popups blocks them. */
export function routeLinksThroughHost(app: App): void {
  document.addEventListener('click', ev => {
    const a = (ev.target as Element | null)?.closest?.<HTMLAnchorElement>('a[target="_blank"][href]');
    if (!a || !isWebUrl(a.href) || !app.getHostCapabilities()?.openLinks) return;
    ev.preventDefault();
    void hostOpen(app, a.href);
  });
}
