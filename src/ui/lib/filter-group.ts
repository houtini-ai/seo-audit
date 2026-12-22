/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// FilterGroup - a row of count chips with a single active selection.
// Renders into a container and re-renders itself on selection change.
import { esc } from './h.js';

export interface FilterChip {
  key: string;
  label: string;
  count?: number;
  variant?: string; // extra class suffix, e.g. severity for tinting
}

export function filterGroup(
  container: HTMLElement,
  chips: FilterChip[],
  onSelect: (key: string) => void,
  initial = chips[0]?.key ?? '',
): { select: (key: string) => void } {
  let active = initial;
  const draw = (): void => {
    container.innerHTML = chips.map(c =>
      `<button class="sev-chip${c.variant ? ` s-${esc(c.variant)}` : ''}${active === c.key ? ' active' : ''}" data-key="${esc(c.key)}">` +
      `${esc(c.label)}${c.count != null ? ` <b>${c.count}</b>` : ''}</button>`).join('');
    container.querySelectorAll<HTMLButtonElement>('.sev-chip').forEach(b =>
      b.addEventListener('click', () => { active = b.dataset.key!; draw(); onSelect(active); }));
  };
  draw();
  // For a filter set from elsewhere: move the highlight without calling onSelect.
  return { select: key => { active = key; draw(); } };
}
