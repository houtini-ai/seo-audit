/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Tiny DOM/string helpers shared by the display library. No framework - the
// library renders HTML strings (matching the dashboard's innerHTML pipeline)
// plus a small h() element factory for components that need live wiring.

export const esc = (s: string): string =>
  s.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] as string));
/** An address for a link's href. It can come from somebody else's page, so anything but a web address (javascript:, data:) goes nowhere. */
export const safeHref = (url: string | null | undefined): string => (/^https?:\/\//i.test(url ?? '') ? esc(url!) : '#');

/** Text to copy, in its own box with a button. Selecting it by hand takes nothing else with it. */
export const codeBox = (text: string, said = 'Copied'): string => `<div class="key-code"><pre tabindex="0">${esc(text)}</pre><button type="button" class="ask-copy" data-ask-copy="${esc(text)}" data-said="${esc(said)}">Copy</button></div>`;
/** What went wrong. When the message holds an install command, the command gets its own box. `after` is said last. */
export function failureHtml(text: string, after = ''): string {
  const m = /npm install --prefix "[^"]+" \S+@\d+\.\d+\.\d+/.exec(text), p = (t: string, cls: string): string => (t.trim() ? `<p class="${cls}">${esc(t.trim())}</p>` : '');
  if (!m) return `<div role="alert">${p(`${text} ${after}`, 'set-error')}</div>`;
  return `<div role="alert">${p(text.slice(0, m.index), 'set-error')}${codeBox(m[0], 'Copied - paste into a terminal')}${p(`${text.slice(m.index + m[0].length)} ${after}`, 'muted')}</div>`;
}

/** Element factory: h('button', { class: 'btn', onclick: fn }, 'Label'). */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, unknown> = {},
  ...children: (string | Node)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') (el as any)[k] = v;
    else if (k === 'dataset') Object.assign(el.dataset, v as Record<string, string>);
    else el.setAttribute(k, String(v));
  }
  for (const c of children) el.append(c);
  return el;
}

// One number rule for the whole dashboard: tables, lists and sentences print the full grouped
// figure (14,659); only headline KPI values and chart labels use the compact form (14.7K), via
// fmtCompact. Mixing the two in one column read as two different kinds of number.
/** Full grouped number: 14659 -> 14,659 · 2.25 -> 2.3. */
export const fmtNum = (n: number): string =>
  new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 }).format(n);
/** Compact number for headline values and chart labels: 56700 -> 56.7K · 1234 -> 1,234. */
export const fmtCompact = (n: number): string =>
  new Intl.NumberFormat('en-GB', { notation: Math.abs(n) >= 10000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(n);

// One date rule: prose and labels "15 Oct 2026"; axes and compact chips "15 Oct"; months "Jul 26".
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 'YYYY-MM-DD…' -> "15 Oct 2026" (or "15 Oct" with short). Unparseable input is returned as-is. */
export const fmtDate = (iso: string | null | undefined, short = false): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  if (!m) return iso ?? '';
  return `${Number(m[3])} ${MON[Number(m[2]) - 1]}${short ? '' : ` ${m[1]}`}`;
};
/** 'YYYY-MM' -> "Jul 26". */
export const fmtMonth = (ym: string): string => { const m = /^(\d{4})-(\d{2})/.exec(ym); return m ? `${MON[Number(m[2]) - 1]} ${m[1].slice(2)}` : ym; };
/** 'YYYY-WW' (SQLite %W) -> "W28". */
export const fmtWeek = (w: string): string => w.replace(/^\d{4}-/, 'W');

/** Axis-discipline formatter (brief pattern #4): 14M not 14,000,000. */
export const fmtAxis = (n: number): string => {
  const abs = Math.abs(n);
  if (abs >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${+(n / 1e3).toFixed(1)}k`;
  return String(n);
};

/** Null-vs-zero discipline (brief pattern #2): 0 renders as 0; missing as a dash. */
export const fmtCell = (v: number | null | undefined, fmt: (n: number) => string = fmtNum): string =>
  v == null || Number.isNaN(v) ? '<span class="cell-null">–</span>' : fmt(v);

/** On a phone the whole menu is one sideways strip: bring this item into it, without moving the page. */
export function showInMenu(item: HTMLElement): void {
  const strip = document.getElementById('navWrap');
  const show = (): void => { if (strip && strip.scrollWidth > strip.clientWidth) strip.scrollLeft += item.getBoundingClientRect().left - strip.getBoundingClientRect().left - 16; };
  show();
  // The font arrives later and widens the menu. A newer choice wins.
  void document.fonts.ready.then(() => { if (item.classList.contains('active')) show(); });
}
