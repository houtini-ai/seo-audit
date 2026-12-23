/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Excel downloads. The dashboard's own server writes the workbook, so they are offered only in the
// browser dashboard: a chat window and an exported report have no server to ask, and keep their CSV.
import { toast } from './host-io.js';

export const canExcel = (): boolean => !!(window as unknown as { __SAC_WEB__?: unknown }).__SAC_WEB__;

export interface PageTable { name: string; about?: string; columns: { label: string; kind?: string }[]; rows: unknown[][] }
export interface PageWorkbook { title: string; source?: string; basis?: string; dates?: string; read?: string; place?: string; notes?: string[]; tables: PageTable[] }

/** Saves what the server sends. Throws with its own words when it sends none. */
export async function saveReply(r: Response, fallback: string): Promise<string> {
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${r.status}`);
  const name = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? fallback;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await r.blob()); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  return name;
}

/** Runs a download from a button: it says it is working, and says what came of it. */
async function press(b: HTMLButtonElement, get: () => Promise<Response>): Promise<void> {
  const label = b.textContent; b.disabled = true; b.textContent = 'Preparing...';
  try { toast(`Downloaded ${await saveReply(await get(), 'table.xlsx')}`); }
  catch (e) { toast(`Nothing downloaded: ${e instanceof Error ? e.message : String(e)}`, 'warn'); }
  finally { b.disabled = false; b.textContent = label; }
}
/** The table on the page. */
export const excelTable = (b: HTMLButtonElement, make: () => PageWorkbook | Promise<PageWorkbook>): Promise<void> =>
  press(b, async () => fetch('/api/workbook', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(await make()) }));
/** A stored result, list, outreach list, or every domain: one workbook, a tab per table. */
export const excelStored = (b: HTMLButtonElement, what: 'result' | 'list' | 'outreach' | 'domains', id: number): Promise<void> => press(b, () => fetch(`/export/research?${what}=${id}`));
