/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// A new user's first screens in the browser dashboard: the sites they can audit, and a site that has nothing yet.
import { esc } from './lib/h.js';
import { askChip, promptTarget } from './askClaude.js';

type Call = (name: string, args: Record<string, unknown>) => Promise<any>;
interface Sites { sites: string[]; connected: boolean; error?: string }
interface Job { type: string; state: string; progress: string; error: string | null }
const got = <T>(r: any): T => (r?.structuredContent ?? r) as T;
const why = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const LIVE = new Set(['queued', 'running', 'queued-no-runner']);
const open = (siteUrl: string): void => { location.href = `/dashboard?siteUrl=${encodeURIComponent(siteUrl)}`; };

function wire(root: HTMLElement, call: Call, started: (siteUrl: string) => void): void {
  root.querySelectorAll<HTMLButtonElement>('[data-first]').forEach(b => b.addEventListener('click', () => {
    const siteUrl = b.dataset.first!, said = root.querySelector<HTMLElement>('[data-first-say]');
    b.disabled = true; b.textContent = 'Starting...'; if (said) said.textContent = '';
    call('first_audit', { siteUrl }).then(() => started(siteUrl), e => { b.disabled = false; b.textContent = 'Run first audit'; if (said) said.textContent = `It didn't start. ${why(e)}`; });
  }));
}
const button = (siteUrl: string): string => `<button type="button" class="btn btn-primary" data-first="${esc(siteUrl)}" aria-label="Run the first audit of ${esc(promptTarget(siteUrl))}">Run first audit</button>`;

/** On All domains: the sites in Search Console that have never been audited here. */
export async function paintSitesToAudit(root: HTMLElement, call: Call, none: boolean): Promise<void> {
  let s: Sites;
  try { s = got<Sites>(await call('sites_to_audit', {})); } catch { return; } // an older or read-only server: the page works without it
  if (!root.isConnected) return;
  if (!s.connected) { if (none) root.innerHTML = '<div class="chart-card"><h2>Connect Search Console first</h2><div class="hint">Then your sites are listed here, ready for a first audit. It is free. <a href="/settings">Set it up</a></div></div>'; return; }
  if (s.error) { if (none) root.innerHTML = `<div class="chart-card"><h2>Your sites could not be listed</h2><div class="hint">Search Console said: ${esc(s.error)} <a href="/settings">Check the key</a></div></div>`; return; }
  if (!s.sites.length) { if (none) root.innerHTML = '<div class="chart-card"><h2>No sites to audit yet</h2><div class="hint">The key works, but it can\'t see a site. In Search Console, open your site, then Settings, Users and permissions, and add the key\'s email address. <a href="/settings">Settings shows it</a></div></div>'; return; }
  const n = s.sites.length, rows = s.sites.map(x => `<li><span class="first-site">${esc(promptTarget(x))}${x.startsWith('sc-domain:') ? '' : ` <span class="muted">${esc(x)}</span>`}</span>${button(x)}</li>`).join('');
  const body = `<div class="hint">It is free. It collects your Search Console history, crawls the site and lists what to fix. A small site takes a few minutes.</div><ul class="first-list">${rows}</ul><div class="set-error" role="status" aria-live="polite" data-first-say></div>`;
  root.innerHTML = none ? `<div class="chart-card"><h2>${n === 1 ? 'Audit your site' : 'Which site first?'}</h2>${body}</div>`
    : `<details class="chart-card first-more"><summary>${n} ${n === 1 ? 'site' : 'sites'} in Search Console not audited yet</summary>${body}</details>`;
  wire(root, call, open);
}

/** A site's own page when nothing is stored for it. While its first audit runs it says how far that is, and opens the dashboard as soon as there is something to show. */
export async function paintNoData(root: HTMLElement, call: Call, siteUrl: string): Promise<void> {
  const site = promptTarget(siteUrl); document.body.classList.add('first-run'); root.classList.add('first-page');
  const card = (title: string, body: string): void => { root.innerHTML = `<div class="chart-card"><h2>${esc(title)}</h2>${body}</div>`; };
  let ran = false;
  const look = async (): Promise<void> => {
    let jobs: Job[] = [], enabled = false;
    try { const s = got<{ enabled: boolean; jobs: Job[] }>(await call('action_status', { siteUrl })); jobs = s.jobs; enabled = s.enabled; } catch { /* asked again below */ }
    const live = jobs.find(j => LIVE.has(j.state));
    if (live || ran) {
      try { const d = got<{ empty?: boolean; summary?: unknown }>(await call('get_dashboard_data', { siteUrl })); if (!d.empty && d.summary) { location.reload(); return; } } catch { /* nothing stored yet */ }
    }
    if (live) {
      ran = true;
      card(`The first audit of ${site} is running`, `<div class="hint" role="status">${esc((live.progress || 'starting').replace(/^./, c => c.toUpperCase()))}. Your Search Console figures come first, then the crawl and the checks. This page fills in by itself, so you can leave it open.</div><div class="first-bar" role="progressbar" aria-label="First audit progress"><span></span></div>`);
      setTimeout(() => { void look(); }, 4000); return;
    }
    const failed = jobs.find(j => j.state === 'failed' || j.state === 'interrupted');
    let mine = false; if (enabled) try { mine = got<Sites>(await call('sites_to_audit', {})).sites.includes(siteUrl); } catch { /* offered through Claude instead */ }
    card(`No data for ${site} yet`, `${failed ? `<div class="hint">The last attempt stopped: ${esc(failed.error ?? 'it was interrupted')}</div>` : ''}<div class="hint">Run its first audit. It is free, and a small site takes a few minutes.</div>${mine ? `${button(siteUrl)}<div class="set-error" role="status" aria-live="polite" data-first-say></div>` : askChip(`Audit my site, ${site}`)}`);
    wire(root, call, () => { ran = true; void look(); });
  };
  await look();
}
