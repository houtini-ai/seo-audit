/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// ?redact=1: a dashboard whose picture can be shared. Everything is blurred unless it is known to be a plain label.
// It was the other way round once, a list of what to blur, and every new table was left readable until someone
// remembered to add it. So a new table, tile or chart needs nothing here: at worst a harmless label is blurred.

/** Words that hold a figure without saying anything about the site: windows, dates, "top 10", "4xx", "H1". */
const HARMLESS = new RegExp([
  '\\d+\\s*-?\\s*(?:days?|weeks?|months?|years?|hours?|minutes?|seconds?)\\b', '\\b\\d+[dhm]\\b',
  '\\b\\d{4}-\\d\\d-\\d\\d\\b', '\\b(?:\\d{1,2} )?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*(?: \\d{1,4})?\\b', '\\bW\\d{1,2}\\b',
  '\\btop \\d+\\b', '\\bpage \\d\\b', '\\bH[1-6]\\b', '\\b[1-5]xx\\b', '(?:\\b0-|\\b0 to |/)100\\b',
].join('|'), 'gi');
const FILE = /\b[\w-]+\.(?:txt|xml|json|md|csv|xlsx|html?|js|css)\b/gi;

/** Whether words are safe to leave readable: no figure, address, quoted search or name of a site in them. */
export function isPlain(text: string, names: Iterable<string> = []): boolean {
  const t = text.replace(HARMLESS, ' ').replace(FILE, ' ');
  if (/\d|["\u201c\u201d\u00ab\u00bb`]/.test(t) || /https?:|(?:^|[\s(])\/[\w-]/i.test(t) || /\b[a-z0-9-]+\.[a-z]{2,}\b/i.test(t)) return false;
  const low = t.toLowerCase(); for (const n of names) if (low.includes(n)) return false;
  return true;
}
/** "sc-domain:shop.example" or "https://www.shop.example/" gives "shop": the word people would know it by. */
export const siteName = (s: string): string | null => /^(?:sc-domain:|https?:\/\/)?(?:www\.)?([a-z0-9-]{2,})(?:\.[a-z0-9-]+)+(?:[:/].*)?$/i.exec(s.trim())?.[1].toLowerCase() ?? null;

export const redacting = (): boolean => typeof document !== 'undefined' && document.documentElement.classList.contains('redacted');

// Where our own labels go. Their words are still read by isPlain, so a search or a figure in one is blurred.
const LABELS = 'h1, h2, h3, h4, th, button, label, legend, .hint, .badge, .side-fresh, .range, .link-btn, .nav-item, .job-title, .job-why, .rec-title, .r-card, [class*="label"], [class*="lbl"]';
// A heading here is what the user typed: a keyword, a domain, a list's name.
const TYPED = '.r-head, .r-chart h2, .pf-title, [data-list]';
const LEAVE = 'footer, script, style, .rd, td';

export function startRedacting(root: HTMLElement = document.body): void {
  document.documentElement.classList.add('redacted');
  const names = new Set<string>(), ours = new Set<string>(), q = new URLSearchParams(location.search);
  const learn = (s: string | null | undefined): boolean => { const n = s ? siteName(s) : null; if (!n || names.has(n)) return false; names.add(n); return true; };
  learn(q.get('siteUrl')); learn(q.get('domain'));
  const texts = (from: Node): Text[] => { const w = document.createTreeWalker(from, NodeFilter.SHOW_TEXT), l: Text[] = from instanceof Text ? [from] : []; while (w.nextNode()) l.push(w.currentNode as Text); return l; };
  for (const t of texts(root)) ours.add(t.data.trim()); // the page as we wrote it, before any data is in it
  const blur = (t: Text): void => {
    const words = t.data.trim(), e = t.parentElement;
    if (!words || !/[\p{L}\p{N}]/u.test(words) || !e || ours.has(words) || e.closest(LEAVE)) return;
    if (e.matches('option')) return; // the list's own box is blurred
    if (e.closest(LABELS) && !e.closest(TYPED) && isPlain(words, names)) return;
    if (e instanceof SVGElement) { e.classList.add('rd'); return; }
    const s = document.createElement('span'); s.className = 'rd'; t.replaceWith(s); s.append(t);
  };
  const pass = (from: Node): void => {
    for (const t of texts(from)) blur(t);
    if (from instanceof Element) for (const e of [from, ...from.querySelectorAll('[title]')]) { const said = e.getAttribute('title'); if (said && !ours.has(said) && !isPlain(said, names)) e.removeAttribute('title'); }
  };
  const learnFrom = (from: Node): boolean => { let more = false; if (from instanceof Element) for (const o of [from, ...from.querySelectorAll('option')]) if (o.matches('option')) more = learn(o.textContent) || more; return more; };
  pass(root);
  new MutationObserver(l => {
    const fresh = l.flatMap(m => (m.type === 'childList' ? [...m.addedNodes] : [m.target])).filter(n => n.isConnected);
    if (fresh.map(learnFrom).some(Boolean)) pass(root); else for (const n of fresh) pass(n);
  }).observe(root, { childList: true, subtree: true, characterData: true, attributeFilter: ['title'] });
}

// ── Charts: drawn on a canvas, which a stylesheet cannot reach ───────────────────────────────
const MEASURE = /^(?:clicks|impressions|health|opened|resolved|crawl|audit|partial month|same month last year|internal equity|organic traffic|(?:new|lost) referring domains|striking distance|under-clicked|on track|usual click rate|clicks a day from ai features|rest of web search|google switched winner|pos(?:ition)? [\d+-]+)\b/i;
const DATED = /^(?:W?\d{1,2}|\d{4}-\d\d(?:-\d\d)?|(?:\d{1,2} )?[A-Z][a-z]{2} ?\d{0,4})(?: \(to date\))?$/;
const list = <T>(x: T | T[] | undefined): T[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
type Any = Record<string, any>;

/** The same chart with its shape and dates, and without its figures, names and tooltips. */
export function redactChart(o: Any): Any {
  const off = (x: Any): Any => ({ ...x, show: false });
  const axis = (a: Any): Any => {
    const dated = a.type === 'time' || (a.data?.length > 0 && list(a.data).every((d: any) => DATED.test(String(d?.value ?? d))));
    return { ...a, ...(dated ? {} : { axisLabel: off(a.axisLabel ?? {}) }), ...(a.name && !isPlain(String(a.name)) ? { name: '' } : {}), axisPointer: { show: false } };
  };
  const quiet = (x: any): any => {
    if (Array.isArray(x)) return x.map(quiet);
    if (!x || typeof x !== 'object' || Object.getPrototypeOf(x) !== Object.prototype) return x;
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, /^(?:label|endLabel|edgeLabel|upperLabel|breadcrumb)$/.test(k) ? { show: false } : k === 'data' && list(v as any).every(d => typeof d !== 'object' || Array.isArray(d)) ? v : quiet(v)]));
  };
  // Labels are on unless told otherwise in some kinds of chart, so each series is told.
  const series = list(o.series).map(s => ({ ...quiet(s), label: { show: false }, endLabel: { show: false }, edgeLabel: { show: false }, ...(s.type === 'treemap' ? { upperLabel: { show: false }, breadcrumb: { show: false } } : {}) }));
  const legend = list(o.legend).map(l => { const said = l.data ? list(l.data).map((d: any) => String(d?.name ?? d)) : list(o.series).map(s => String(s.name ?? '')); return said.every(n => MEASURE.test(n)) ? l : off(l); });
  const keep = (k: string, f: (a: Any) => Any): Any => (o[k] === undefined ? {} : { [k]: Array.isArray(o[k]) ? o[k].map(f) : f(o[k]) });
  return { ...o, tooltip: { show: false }, ...keep('xAxis', axis), ...keep('yAxis', axis), ...keep('title', t => (isPlain(String(t.text ?? '')) ? t : off(t))), ...keep('visualMap', off), ...(o.graphic === undefined ? {} : { graphic: [] }),
    ...(o.series === undefined ? {} : { series }), ...(o.legend === undefined ? {} : { legend }) };
}
