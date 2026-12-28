/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// The keys table on the Settings page, and where to add a key. Nothing is checked until a button is
// pressed, and no key can be typed in here: the page only says which file it goes in.
import { esc, fmtDate } from './lib/index.js';
import type { ConfigFile } from '../core/configFiles.js';
import type { KeyRow } from '../core/keys.js';

type Call = (name: string, args: Record<string, unknown>) => Promise<any>;
const STATE: Record<KeyRow['state'], [string, string]> = {
  working: ['ok', 'Working'], empty: ['warn', 'Working, nothing to read yet'], refused: ['bad', 'Set, but not working'], unknown: ['warn', "Couldn't check"], unchecked: ['off', 'Set, not checked yet'], missing: ['off', 'Missing'],
};
const badge = (r: KeyRow): string => { const [tone, text] = STATE[r.state]; return `<span class="set-state ${tone}">${esc(r.state === 'missing' && r.required ? 'Missing, needed' : text)}</span>`; };
const copy = (text: string, label = 'Copy'): string => `<button type="button" class="ask-copy" data-ask-copy="${esc(text)}">${esc(label)}</button>`;
const link = (r: KeyRow): string => `<a href="${esc(r.get)}" target="_blank" rel="noopener" aria-label="${esc(r.getLabel)} for ${esc(r.name)}, opens in a new tab">${esc(r.getLabel)}</a>`;

const row = (r: KeyRow): string => `<tr data-key="${r.id}">
  <td><b>${esc(r.name)}</b></td>
  <td>${badge(r)}<div class="muted">${esc(r.detail)}</div></td>
  <td>${esc(r.use)}${r.shared && r.state !== 'missing' ? `<div class="muted">Uses the ${esc(r.shared)} key file.</div>` : ''}</td>
  <td>${esc(r.cost)}</td>
  <td data-sort="${esc(r.checkedAt ?? '')}">${r.checkedAt ? `${esc(fmtDate(r.checkedAt))}, ${esc(new Date(r.checkedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }))}` : r.canCheck ? 'Not yet' : 'Nothing to check'}</td>
  <td><div class="key-do">${r.canCheck ? `<button type="button" class="btn" data-check="${r.id}" aria-label="Check ${esc(r.name)}">Check</button>` : ''}
    ${r.state === 'missing' || r.state === 'refused' ? `${link(r)}<button type="button" class="link-btn" data-where="${r.id}" aria-label="Where to add the key for ${esc(r.name)}">Where to add it</button>` : ''}</div></td></tr>`;

export const keysCard = (keys: KeyRow[]): string => `<div class="chart-card" id="setKeys"><div class="sp-head"><div><h2>Keys</h2>
    <div class="hint">Each check is one free call to that service, made only when you press the button. A key is never shown here or sent to this page. Only Search Console is needed: the rest are extras.</div></div>
    <span class="sp-foot"><button type="button" class="btn btn-primary" data-check-all ${keys.some(k => k.canCheck) ? '' : 'disabled'}>Check all</button>${keys.some(k => k.canCheck) ? '' : '<span class="muted">No key to check yet: add one first.</span>'}</span></div>
  <div class="set-error" role="status" aria-live="polite" data-key-say></div>
  <div class="findings-table"><table class="data-grid"><thead><tr><th>Service</th><th>Status</th><th>What it is for</th><th>Cost</th><th>Last checked</th><th data-nosort>Action</th></tr></thead><tbody>${keys.map(row).join('')}</tbody></table></div></div>`;

const snippet = (r: KeyRow): string => Object.entries(r.example).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n');
const codeBox = (text: string): string => `<div class="key-code"><pre tabindex="0">${esc(text)}</pre>${copy(text)}</div>`;
const found = (f: ConfigFile): string => f.unreadable ? "This file is there, but it isn't valid JSON, so Claude can't read it either. Look for a missing comma or quote."
  : !f.exists ? 'Not on this computer yet.' : !f.entries.length ? 'It has no SEO Audit entry.' : '';
const files = (list: ConfigFile[]): string => list.map(f => `<div class="key-file"><div class="key-path"><code>${esc(f.file)}</code>${copy(f.file, 'Copy path')}</div><div class="muted">${esc(found(f))}</div>
  ${f.entries.map(e => `<div>Entry <b>${esc(e.name)}</b>${e.project ? ` for the project <code>${esc(e.project)}</code>` : ''}: ${e.settings.length ? `has ${e.settings.map(s => `<code>${esc(s)}</code>`).join(', ')}` : 'has no settings yet'}${e.others ? ` and ${e.others} other${e.others === 1 ? '' : 's'}` : ''}.</div>`).join('')}</div>`).join('');

export function whereCard(keys: KeyRow[], c: { container: boolean; files: ConfigFile[] }): string {
  const code = c.files.filter(f => f.app !== 'Claude Desktop'), desk = c.files.filter(f => f.app === 'Claude Desktop'), hidden = '<p class="muted">The console is running in a container, so it can\'t see the files on your computer.</p>';
  const way = (id: string, title: string, body: string, open: boolean): string => `<details class="key-way" id="way-${id}" ${open ? 'open' : ''}><summary>${esc(title)}</summary><div>${body}</div></details>`;
  const has = (l: ConfigFile[]): boolean => l.some(f => f.entries.length > 0);
  return `<div class="chart-card" id="setWhere" tabindex="-1"><h2>Where to add a key</h2>
    <div class="hint">Keys go in a settings file on your computer. The console never changes that file, and this page is told only the names of the settings in it, never what they hold.</div>
    <h3>1. Copy the line for your key</h3>
    <label class="key-pick">Key for <select id="keyPick">${keys.map(k => `<option value="${k.id}">${esc(k.name)}</option>`).join('')}</select></label>
    <div id="keyLine"></div>
    <h3>2. Put it in the right place</h3>
    <p>Choose the one that matches how you run the console.</p>
    ${way('code', 'Claude Code', `<p>Open the file below. Find <code>mcpServers</code>, then the SEO Audit entry, then <code>env</code> inside it. Paste the line there, with a comma between it and the line before. If the entry is in a project's <code>.mcp.json</code>, change that file instead.</p>${c.container ? hidden : files(code)}`, has(code) || !has(desk))}
    ${way('desktop', 'Claude Desktop', `<p>In Claude, open Settings, then Developer, then Edit Config. That always opens the right file, wherever it is kept. Find the SEO Audit entry and paste the line inside its <code>env</code>.</p>${c.container ? hidden : files(desk)}<p class="muted">It is usually <code>%APPDATA%\\Claude\\claude_desktop_config.json</code> on Windows and <code>~/Library/Application Support/Claude/claude_desktop_config.json</code> on a Mac.</p>`, has(desk) && !has(code))}
    ${way('extension', 'The extension for Claude Desktop (.mcpb)', '<p>In Claude Desktop, open Settings, then Extensions (under Desktop app in newer versions), and choose SEO Audit Console. Paste the key into its box in the form and save. There is no file to change.</p>', false)}
    ${way('plugin', 'The Claude Code plugin', '<p>The plugin asks for its keys when you turn it on. Later, type <code>/plugin</code> in Claude Code to find it again, or run <code>claude plugin configure</code> with its name in a terminal to see which settings are still empty.</p>', false)}
    ${way('docker', 'Docker, or the dashboard on its own', `<p>Give the setting to the program that runs it as an environment variable: <code>-e NAME=value</code> with Docker, or the <code>env</code> of the entry in your Docker MCP catalogue. A key file must also be readable inside the container, so its path is the one the container sees.</p>${c.container ? hidden : ''}`, c.container)}
    <h3>3. Restart, then check</h3>
    <p>Save the file. Restart Claude, or start a new session. If you run the dashboard on its own, restart that too: it reads its keys when it starts. Then press Check above.</p>
    <p class="muted">Don't paste a key into a chat, and leave the rest of the file as it is.</p></div>`;
}

export function wireKeys(root: HTMLElement, call: Call, keys: KeyRow[], changed: (keys: KeyRow[]) => void): void {
  const body = root.querySelector<HTMLElement>('#setKeys tbody')!, say = root.querySelector<HTMLElement>('[data-key-say]')!, all = root.querySelector<HTMLButtonElement>('[data-check-all]')!, pick = root.querySelector<HTMLSelectElement>('#keyPick')!;
  let list = keys;
  const show = (): void => {
    const k = list.find(x => x.id === pick.value)!;
    root.querySelector<HTMLElement>('#keyLine')!.innerHTML = `${codeBox(snippet(k))}<p>${link(k)}. Replace the example with your own.${k.hint ? ` ${esc(k.hint)}` : ''}${/CREDENTIALS/.test(k.settings[0]) ? ' On Windows, write each \\ in the path twice.' : ''}</p>`;
  };
  // One row at a time, so a sorted table keeps its order.
  const draw = (r: KeyRow): void => { const t = document.createElement('tbody'); t.innerHTML = row(r); body.querySelector(`[data-key="${r.id}"]`)?.replaceWith(t.firstElementChild!); };
  const check = async (id: string): Promise<void> => {
    const b = body.querySelector<HTMLButtonElement>(`[data-check="${id}"]`); if (!b || b.disabled) return;
    b.disabled = true; b.textContent = 'Checking...'; let error = '';
    try { list = (await call('key_check', { id })).structuredContent.keys as KeyRow[]; changed(list); } catch (e) { error = `Couldn't check ${list.find(k => k.id === id)!.name}: ${e instanceof Error ? e.message : String(e)}`; }
    draw(list.find(k => k.id === id)!); say.textContent = error;
  };
  body.onclick = (e): void => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-check], [data-where]'); if (!t) return;
    if (t.dataset.check) { const id = t.dataset.check; void check(id).then(() => body.querySelector<HTMLElement>(`[data-check="${id}"]`)?.focus()); return; }
    pick.value = t.dataset.where!; show(); const w = root.querySelector<HTMLElement>('#setWhere')!; w.scrollIntoView({ block: 'start' }); w.focus({ preventScroll: true });
  };
  all.onclick = async (): Promise<void> => { all.disabled = true; const errors: string[] = []; for (const k of list.filter(x => x.canCheck)) { await check(k.id); if (say.textContent) errors.push(say.textContent); } say.textContent = errors.join(' '); all.disabled = false; };
  pick.value = (list.find(k => k.state === 'missing' && k.id !== 'merchant') ?? list[0]).id; pick.onchange = show; show();
}
