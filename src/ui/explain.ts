/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */
/** The "i" beside an estimate: how the figure was worked out. It opens on hover, on focus and on a tap. */
const esc = (s: string): string => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
export const explain = (label: string, text: string): string => `<button type="button" class="xp" data-xp="${esc(text)}" aria-label="${esc(`How ${label} is worked out`)}">i</button>`;

let box: HTMLElement | null = null, owner: Element | null = null, pinned = false;
function close(): void { box?.remove(); box = null; owner?.removeAttribute('aria-describedby'); owner = null; pinned = false; }
function open(b: HTMLElement): void {
  if (owner === b) return;
  close();
  owner = b; box = document.createElement('div');
  box.className = 'xp-box'; box.id = 'xpBox'; box.setAttribute('role', 'tooltip'); box.textContent = b.dataset.xp ?? '';
  document.body.append(box); b.setAttribute('aria-describedby', 'xpBox');
  const at = b.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight, below = at.bottom + 8 + h <= innerHeight;
  box.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, at.left + at.width / 2 - w / 2))}px`;
  box.style.top = `${below ? at.bottom + 8 : Math.max(8, at.top - h - 8)}px`;
}
export function wireExplain(): void {
  const of = (e: Event): HTMLElement | null => (e.target instanceof Element ? e.target.closest<HTMLElement>('.xp') : null);
  document.addEventListener('mouseover', e => { const b = of(e); if (b) open(b); else if (!pinned && box && !box.contains(e.target as Node)) close(); });
  document.addEventListener('focusin', e => { const b = of(e); if (b?.matches(':focus-visible')) open(b); });
  document.addEventListener('focusout', e => { if (of(e)) close(); });
  // Before the table's own handler: asking about a column must not sort it.
  document.addEventListener('click', e => { const b = of(e); if (!b) { if (!box?.contains(e.target as Node)) close(); return; } e.stopPropagation(); e.preventDefault(); if (owner === b && pinned) close(); else { open(b); pinned = true; } }, true);
  document.addEventListener('keydown', e => { const b = of(e); if (b && (e.key === 'Enter' || e.key === ' ')) e.stopPropagation(); if (e.key === 'Escape') close(); }, true);
  addEventListener('scroll', close, true); addEventListener('resize', close);
}
