/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Settings: sites the console refreshes by itself. Nothing is on until the user adds it.
import { esc, fmtDate } from './lib/index.js';
import type { Schedule } from '../core/research/types.js';

type Call = (name: string, args: Record<string, unknown>) => Promise<any>;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const bare = (s: string): string => s.replace(/^sc-domain:/, ''), why = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function wireSchedules(root: HTMLElement, call: Call, properties: string[], site: string, list: Schedule[]): void {
  let every = 'week';
  const options = (chosen: number): string => (every === 'week' ? [1, 2, 3, 4, 5, 6, 0].map(d => `<option value="${d}"${d === chosen ? ' selected' : ''}>${DAYS[d]}</option>`) : Array.from({ length: 28 }, (_, i) => `<option value="${i + 1}"${i + 1 === chosen ? ' selected' : ''}>${i + 1}</option>`)).join('');
  const paint = (note = '', bad = false): void => {
    root.hidden = false;
    const mine = list.find(s => s.siteUrl === site); if (mine) every = mine.every;
    root.innerHTML = `<h2>Refresh by itself</h2><div class="hint">Syncs Search Console, crawls the site, checks indexing and runs the audit, on the day you choose. Free: it never makes a paid lookup. It runs while the dashboard or Claude is open, and catches up once if this computer was off.</div>
      ${list.length ? `<div class="findings-table"><table class="data-grid"><thead><tr><th>Site</th><th>When</th><th>Summary sent to</th><th>Next</th><th>Last time</th><th data-nosort>Change</th></tr></thead><tbody>${list.map(s => `<tr><td><b>${esc(bare(s.siteUrl))}</b></td><td>${s.every === 'week' ? `Every ${DAYS[s.day]}` : `Day ${s.day} of each month`}</td><td>${s.host ? esc(s.host) : 'Nobody'}</td><td>${esc(fmtDate(s.nextAt))}</td><td>${s.running ? 'Running now' : s.lastAt ? `${esc(fmtDate(s.lastAt))}: ${esc(s.lastResult ?? '')}` : 'Not yet'}</td><td><button type="button" class="btn" data-stop="${esc(s.siteUrl)}" aria-label="Stop refreshing ${esc(bare(s.siteUrl))}">Stop</button></td></tr>`).join('')}</tbody></table></div>` : ''}
      <form class="sp-form"><div class="sp-grid">
        <div class="sp-field"><label for="scSite">Site</label><select class="field-in" id="scSite">${properties.map(p => `<option value="${esc(p)}"${p === site ? ' selected' : ''}>${esc(bare(p))}</option>`).join('')}</select></div>
        <div class="sp-field"><label for="scEvery">How often</label><select class="field-in" id="scEvery"><option value="week"${every === 'week' ? ' selected' : ''}>Every week</option><option value="month"${every === 'month' ? ' selected' : ''}>Every month</option></select></div>
        <div class="sp-field"><label for="scDay">${every === 'week' ? 'On' : 'On day'}</label><select class="field-in" id="scDay">${options(mine?.day ?? 1)}</select><span class="sp-help">From 06:00 UTC.</span></div>
        <div class="sp-field"><label for="scHook">Send a summary to (optional)</label><input class="field-in" id="scHook" type="url" placeholder="${mine?.host ? `Keep ${esc(mine.host)}` : 'https://hooks.slack.com/...'}" autocomplete="off"><span class="sp-help">A webhook address from Slack, Discord, Teams or your own tool. Whoever has it can read the summary.</span>${mine?.host ? '<label class="sc-none"><input type="checkbox" id="scNone"> Stop sending it</label>' : ''}</div>
      </div><div class="sp-foot"><button class="btn-primary">${mine ? 'Save the change' : 'Turn it on'}</button><button type="button" class="btn" data-test>Send a test</button><span role="status" class="${bad ? 'set-error' : 'muted'}">${esc(note)}</span></div></form>`;
    const $ = <T extends HTMLElement>(q: string): T => root.querySelector<T>(q)!, hook = (): string => $<HTMLInputElement>('#scHook').value.trim();
    const run = async (b: HTMLButtonElement, name: string, args: Record<string, unknown>, done: string): Promise<void> => {
      b.disabled = true;
      try { const r = (await call(name, args)).structuredContent; if (r?.schedules) { list = r.schedules; paint(done); } else say(done); } catch (e) { say(why(e), true); } finally { b.disabled = false; }
    };
    const say = (t: string, err = false): void => { const s = $('[role=status]'); s.textContent = t; s.className = err ? 'set-error' : 'muted'; };
    $<HTMLSelectElement>('#scSite').onchange = e => { site = (e.target as HTMLSelectElement).value; paint(); $('#scSite').focus(); };
    $<HTMLSelectElement>('#scEvery').onchange = e => { every = (e.target as HTMLSelectElement).value; $('#scDay').innerHTML = options(1); root.querySelector('label[for=scDay]')!.textContent = every === 'week' ? 'On' : 'On day'; };
    $<HTMLFormElement>('form').onsubmit = e => { e.preventDefault(); const none = root.querySelector<HTMLInputElement>('#scNone')?.checked; void run($('.btn-primary'), 'schedule_save', { siteUrl: site, every, day: Number($<HTMLSelectElement>('#scDay').value), ...(none ? { webhook: '' } : hook() ? { webhook: hook() } : {}) }, `Saved. ${bare(site)} will refresh by itself.`); };
    $<HTMLButtonElement>('[data-test]').onclick = e => { if (!hook()) return say('Paste the address first.', true); void run(e.target as HTMLButtonElement, 'schedule_test', { webhook: hook() }, 'Sent. Look for it where that address posts.'); };
    root.querySelectorAll<HTMLButtonElement>('[data-stop]').forEach(b => { b.onclick = (): void => void run(b, 'schedule_delete', { siteUrl: b.dataset.stop }, `${bare(b.dataset.stop!)} no longer refreshes by itself.`); });
  };
  paint();
}
