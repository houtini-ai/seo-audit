/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// The domain-dropdown's options, as pure data so the UI builds the DOM from it and a probe can
// test it without a browser (the displayRules.ts pattern). The one bug this fixes: a property
// opened by its URL that isn't in the lists - a hidden property, say, which list_domains leaves out
// of `properties`/`others` - matched no option, so the <select> fell back to showing "All domains"
// while the page actually showed that property. The open property/domain is now always an option,
// and selected.

export interface DomainPickerLists {
  properties?: string[];
  others?: string[];
  hidden?: string[];
  watched?: { domain: string; group: string | null; locationCode?: number; country?: string }[];
}
export interface DomainPickerContext {
  /** 'domains' when the All-domains view is open; any other view belongs to no domain. */
  view?: string;
  /** A watched domain, when one is open. */
  domain?: string;
  /** The country it is open for, when the address names one (a domain can be watched in several). */
  locationCode?: number;
  /** The property, when a property dashboard is open. */
  siteUrl: string;
  /** The property Research or Settings is open for. */
  forSite?: string;
}
export interface DomainPickerOption { value: string; label: string; group: string | null; selected: boolean }

type WatchedEntry = NonNullable<DomainPickerLists['watched']>[number];
/** `d:<domain>`, plus `|<locationCode>` only when the domain is watched in more than one country. */
const watchedValue = (w: WatchedEntry, all: WatchedEntry[]): string =>
  all.filter(x => x.domain === w.domain).length > 1 && w.locationCode != null ? `d:${w.domain}|${w.locationCode}` : `d:${w.domain}`;

/** The value the <select> should show for the current context. */
export function currentPickerValue(ctx: DomainPickerContext, watched: WatchedEntry[] = []): string {
  if (ctx.view === 'domains') return '__all';
  if (ctx.view) return ctx.forSite ? `p:${ctx.forSite}` : '__none';
  if (!ctx.domain) return `p:${ctx.siteUrl}`;
  const rows = watched.filter(w => w.domain === ctx.domain);
  const open = rows.find(w => w.locationCode === ctx.locationCode) ?? rows[0];
  return open ? watchedValue(open, watched) : `d:${ctx.domain}`;
}

/** The dashboard address an option's value opens. */
export function pickerHref(value: string, tab?: string | null, page?: { view: 'research' | 'settings'; screen?: string | null }): string {
  if (value === '__all' || value === '__none') return '/?all=1';
  // Research and Settings stay open, for the property chosen.
  if (page && value.startsWith('p:')) return `/${page.view}?${new URLSearchParams({ siteUrl: value.slice(2), ...(page.screen ? { view: page.screen } : {}) })}`;
  if (!value.startsWith('d:')) return `/dashboard?siteUrl=${encodeURIComponent(value.slice(2))}${tab ? `&tab=${encodeURIComponent(tab)}` : ''}`;
  const [domain, loc] = value.slice(2).split('|');
  return `/dashboard?domain=${encodeURIComponent(domain)}${loc ? `&loc=${encodeURIComponent(loc)}` : ''}`;
}

/** The ordered options, exactly one selected (the open property/domain), including one for a
 *  property opened by URL that is in none of the lists (a hidden property). */
export function domainPickerOptions(ctx: DomainPickerContext, lists: DomainPickerLists): DomainPickerOption[] {
  const watched = lists.watched ?? [];
  const current = currentPickerValue(ctx, watched);
  const options: Omit<DomainPickerOption, 'selected'>[] = [
    // A page open for no domain shows that nothing is chosen, so picking any option opens it.
    ...(current === '__none' ? [{ value: '__none', label: 'Choose a domain', group: null }] : []),
    { value: '__all', label: 'All domains', group: null }];
  for (const p of lists.properties ?? []) options.push({ value: `p:${p}`, label: p, group: 'Your properties' });
  for (const w of watched) {
    const value = watchedValue(w, watched);
    const notes = [value.includes('|') ? w.country ?? String(w.locationCode) : null, w.group].filter(Boolean).join(', ');
    options.push({ value, label: notes ? `${w.domain} (${notes})` : w.domain, group: 'Watched' });
  }
  for (const p of lists.others ?? []) options.push({ value: `p:${p}`, label: p, group: 'Backlink data only' });
  if (current !== '__all' && !options.some(o => o.value === current)) {
    const name = current.slice(2);
    const isHidden = (lists.hidden ?? []).includes(name);
    options.push({ value: current, label: isHidden ? `${name} (hidden)` : name, group: current.startsWith('d:') ? 'Watched' : 'This property' });
  }
  return options.map(o => ({ ...o, selected: o.value === current }));
}
