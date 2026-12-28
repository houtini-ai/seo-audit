/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Settings: the add-on that reads text on the user's own computer. Whether it is there, how to add it, and a test.
import { esc } from './lib/index.js';
import { codeBox } from './lib/h.js';

type Call = (name: string, args: Record<string, unknown>) => Promise<any>;
export interface ModelState { installed: boolean; command: string; works?: boolean; ms?: number; error?: string }

const state = (m: ModelState): string => {
  const [tone, text] = m.works ? ['ok', 'Working'] : m.works === false && m.installed ? ['bad', 'Installed, but not working'] : m.installed ? ['off', 'Installed, not tested yet'] : ['off', 'Not installed'];
  return `<span class="set-state ${tone}">${text}</span>`;
};
export const modelCard = (m: ModelState, container: boolean): string => `<div class="chart-card" id="setModel"><h2>Reading your pages on this computer</h2>
    <div class="hint">Two small models compare what your pages say with what people search for. They run on this computer: your text is not sent anywhere, and they cost nothing to use. They compare and score text. They never write any.</div>
    <p>${state(m)}${m.works && m.ms != null ? ` <span class="muted">Tested just now, in ${(m.ms / 1000).toFixed(1)} seconds.</span>` : ''}</p>
    ${m.error && m.installed ? `<div class="set-error" role="alert">${esc(m.error)}</div>` : ''}
    <p class="muted">Used by What to do next, Links to add, Site plan, Topic coverage, AI winners and losers, and the AI answer reports. Everything else works without it.</p>
    ${m.installed ? '' : container ? '<p>The console is running in a container. Add the package to its image: running the command here would be lost when the container restarts.</p>' : `<h3>To add it</h3><p>It is free and takes about 470 MB, and about 175 MB more for the models the first time they are used. Open a terminal, paste this line and press Enter. When it finishes, press Test. You don't need to restart anything.</p>${codeBox(m.command)}`}
    <p><button type="button" class="btn" data-model-test>${m.works === undefined ? 'Test' : 'Test again'}</button> <span class="muted" role="status" data-model-say></span></p></div>`;

export function wireModel(root: HTMLElement, call: Call, changed: (m: ModelState) => void, container = false): void {
  const b = root.querySelector<HTMLButtonElement>('[data-model-test]'), say = root.querySelector<HTMLElement>('[data-model-say]');
  if (!b || !say) return;
  const command = root.querySelector('#setModel pre')?.textContent ?? '';
  b.onclick = async (): Promise<void> => {
    b.disabled = true; say.textContent = 'Testing. The first time, it downloads the models, about 175 MB.';
    let m: ModelState;
    try { const r = (await call('model_test', {})).structuredContent as Omit<ModelState, 'command'>; m = { ...r, command }; }
    catch (e) { m = { installed: true, works: false, command, error: e instanceof Error ? e.message : String(e) }; }
    changed(m);
    const card = document.createElement('div'); card.innerHTML = modelCard(m, container);
    root.querySelector('#setModel')!.replaceWith(card.firstElementChild!); wireModel(root, call, changed, container);
    const again = root.querySelector<HTMLElement>('[data-model-say]')!; again.textContent = m.works ? '' : m.installed ? '' : 'It is not there yet. Has the command finished?'; root.querySelector<HTMLElement>('[data-model-test]')?.focus();
  };
}
