/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Settings in the browser dashboard: the keys and free data sources the console can use, and whether
// each works. A key itself never reaches this page.
import { esc, fmtDate, fmtNum } from './lib/index.js';
import { keysCard, whereCard, wireKeys } from './settingsKeys.js';
import { showSiteProfile } from './siteProfile.js';
import { modelCard, wireModel, type ModelState } from './settingsModel.js';
import { wireSchedules } from './schedules.js';
import type { Schedule } from '../core/research/types.js';
import type { KeyRow } from '../core/keys.js';
import type { ConfigFile } from '../core/configFiles.js';
import type { SourceStatus } from '../core/sources/SourceClient.js';

type Call = (name: string, args: Record<string, unknown>) => Promise<any>;
interface SettingsData { schedules: Schedule[] | null; sources: SourceStatus[]; keys: KeyRow[]; config: { container: boolean; files: ConfigFile[] }; model: ModelState }

const badge = (tone: 'ok' | 'off' | 'warn', text: string): string => `<span class="set-state ${tone}">${esc(text)}</span>`;

function sourceState(s: SourceStatus): string {
  if (s.state === 'off') return badge('off', 'Off');
  if (s.state === 'needs-key') return badge('warn', 'Needs a key');
  if (s.waitUntil) return badge('warn', `Waiting until ${new Date(s.waitUntil).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`);
  return badge('ok', 'On');
}

export async function showSettings(page: HTMLElement, call: Call, properties: string[], forSite?: string, onSite?: (siteUrl: string) => void): Promise<void> {
  page.innerHTML = '<div class="chart-card" id="setProfile" hidden></div><div class="chart-card" id="setSchedule" hidden></div><div id="setMain"><div class="state">Loading settings...</div></div>';
  const root = document.getElementById('setMain')!;
  if (properties.length) void showSiteProfile(document.getElementById('setProfile')!, call, properties, forSite && properties.includes(forSite) ? forSite : properties[0], onSite);
  let d: SettingsData;
  try { d = (await call('settings', {})).structuredContent as SettingsData; } catch (e) {
    root.innerHTML = `<div class="state error-state">Couldn't load the settings: ${esc(e instanceof Error ? e.message : String(e))}</div>`;
    return;
  }
  const paint = (error = ''): void => {
    root.innerHTML = `
      ${keysCard(d.keys)}
      ${whereCard(d.keys, d.config)}
      ${modelCard(d.model, d.config.container)}
      <div class="chart-card"><h2>Free data sources</h2><div class="hint">Public services the console can read at no cost. It asks them slowly, one request at a time, and keeps the answers. Switch off any you would rather not use.</div>
        ${error ? `<div class="set-error" role="alert">${esc(error)}</div>` : ''}
        <div class="findings-table"><table class="data-grid"><thead><tr><th>Source</th><th>Status</th><th>Used for</th><th>Last used</th><th class="num">Stored answers</th><th>Licence</th><th data-nosort>Switch</th></tr></thead><tbody>
          ${d.sources.map(s => `<tr>
            <td><a href="${esc(s.docsUrl)}" target="_blank" rel="noopener"><b>${esc(s.name)}</b></a></td>
            <td>${sourceState(s)}</td>
            <td>${esc(s.use)}${s.note ? `<div class="muted">${esc(s.note)}</div>` : ''}${s.lastError ? `<div class="set-error">Last problem: ${esc(s.lastError)}</div>` : ''}</td>
            <td>${s.lastOkAt ? esc(fmtDate(s.lastOkAt)) : 'Not yet'}</td>
            <td class="num">${s.ownStore ? '<span title="Stored with each domain">With the domain</span>' : fmtNum(s.cachedAnswers)}</td>
            <td>${esc(s.licence)}</td>
            <td><button type="button" class="btn" data-source="${esc(s.id)}" data-on="${s.state === 'off' ? '1' : ''}" aria-label="Switch ${esc(s.name)} ${s.state === 'off' ? 'on' : 'off'}">Switch ${s.state === 'off' ? 'on' : 'off'}</button></td></tr>`).join('')}
        </tbody></table></div>
        ${d.sources.some(s => s.state === 'needs-key') ? '<p class="muted">A source that needs a key takes it from the table above.</p>' : ''}
      </div>`;
    wireModel(root, call, m => { d = { ...d, model: m }; }, d.config.container);
    wireKeys(root, call, d.keys, keys => { d = { ...d, keys }; });
    root.querySelectorAll<HTMLButtonElement>('[data-source]').forEach(b => {
      b.onclick = (): void => {
        b.disabled = true;
        const id = b.dataset.source!;
        void call('set_source_enabled', { id, enabled: b.dataset.on === '1' })
          .then(r => { d = { ...d, sources: r.structuredContent.sources }; paint(); root.querySelector<HTMLElement>(`[data-source="${id}"]`)?.focus(); })
          .catch(e => paint(`Couldn't change it: ${e instanceof Error ? e.message : String(e)}`));
      };
    });
  };
  paint();
  if (d.schedules && properties.length) wireSchedules(document.getElementById('setSchedule')!, call, properties, forSite && properties.includes(forSite) ? forSite : properties[0], d.schedules);
}
