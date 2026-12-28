/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// The site profile form in Settings: what the site is, its names, rivals, countries and topics.
import { esc } from './lib/index.js';
import type { SiteProfile, TypeSuggestion } from '../core/siteProfile.js';

type Call = (name: string, args: Record<string, unknown>) => Promise<any>;
interface View { profile?: SiteProfile; suggestion?: TypeSuggestion | null; types: { id: string; label: string }[]; countries: { code: number; label: string }[] }
type ListKey = 'brandNames' | 'competitors' | 'topics';

const LISTS: { key: ListKey; label: string; help: string; example: string }[] = [
  { key: 'brandNames', label: 'Brand names', help: 'Names people search for you by, besides your domain. Searches with these count as branded.', example: 'Add a name' },
  { key: 'competitors', label: 'Competitors', help: 'Sites you compete with in search. Research offers these first.', example: 'example.com' },
  { key: 'topics', label: 'Topics', help: 'What the site is about, in the words your customers use.', example: 'Add a topic' },
];
const bare = (s: string): string => s.replace(/^sc-domain:/, '');

export async function showSiteProfile(root: HTMLElement, call: Call, properties: string[], siteUrl: string, onSite?: (siteUrl: string) => void): Promise<void> {
  root.hidden = false;
  root.innerHTML = '<h2>Site profile</h2><div class="hint">Loading...</div>';
  let v: View;
  try { v = (await call('site_profile', { siteUrl })).structuredContent as View; } catch (e) {
    root.innerHTML = `<h2>Site profile</h2><div class="set-error" role="alert">Couldn't load it: ${esc(e instanceof Error ? e.message : String(e))}</div>`;
    return;
  }
  if (!v.profile) { root.hidden = true; return; }
  let p = v.profile;
  const country = (code: number): string => v.countries.find(c => c.code === code)?.label ?? String(code);
  const type = (id: string): string => v.types.find(t => t.id === id)?.label ?? id;
  let note: { text: string; err?: boolean } | null = null;
  let changed = false;

  const chip = (key: string, value: string, label = value): string => `<span class="sp-chip">${esc(label)}<button type="button" data-drop="${key}" data-value="${esc(value)}" aria-label="Remove ${esc(label)}">&times;</button></span>`;
  const paint = (focus?: string): void => {
    const s = v.suggestion;
    root.innerHTML = `<div class="sp-head"><div><h2>Site profile</h2><div class="hint">What the console should know about this site. Audits and Research read it.</div></div>
        ${properties.length > 1 ? `<select class="field-in" style="width:auto" data-site aria-label="Site">${properties.map(x => `<option value="${esc(x)}"${x === siteUrl ? ' selected' : ''}>${esc(bare(x))}</option>`).join('')}</select>` : `<span class="muted">${esc(bare(siteUrl))}</span>`}</div>
      <form class="sp-form"><div class="sp-grid">
        <div class="sp-field"><label for="spType">Type of site</label>
          <select class="field-in" id="spType"><option value="">${s ? `Use the suggestion: ${esc(type(s.type))}` : 'Not chosen'}</option>${v.types.map(t => `<option value="${t.id}"${t.id === p.siteType ? ' selected' : ''}>${esc(t.label)}</option>`).join('')}</select>
          <span class="sp-help">${s ? `Suggested: ${esc(type(s.type))}. ${esc(s.reason)}.` : 'No suggestion yet: crawl the site first.'} Choosing a type leaves out checks made for other kinds of site.</span></div>
        <div class="sp-field"><label for="spCountry">Main country</label>
          <select class="field-in" id="spCountry">${v.countries.map(c => `<option value="${c.code}"${c.code === p.markets[0] ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}</select>
          <span class="sp-help">Search volumes and rankings are looked up here unless you choose another.</span>
          <div class="sp-chips">${p.markets.slice(1).map(c => chip('markets', String(c), country(c))).join('')}</div>
          <select class="field-in" id="spMore" aria-label="Add another country"><option value="">Add another country</option>${v.countries.filter(c => !p.markets.includes(c.code)).map(c => `<option value="${c.code}">${esc(c.label)}</option>`).join('')}</select></div>
        ${LISTS.map(l => `<div class="sp-field"><label for="sp-${l.key}">${l.label}</label><span class="sp-help">${esc(l.help)}</span>
          <div class="sp-chips">${p[l.key].map(x => chip(l.key, x)).join('')}</div>
          <div class="sp-add"><input class="field-in" id="sp-${l.key}" data-add="${l.key}" placeholder="${esc(l.example)}" autocomplete="off"><button type="button" class="btn" data-add-btn="${l.key}">Add</button></div></div>`).join('')}
      </div><div class="sp-foot"><button type="submit" class="btn-primary"${changed ? '' : ' disabled'}>Save profile</button><span role="status" class="${note?.err ? 'set-error' : 'muted'}">${esc(note?.text ?? (changed ? 'Not saved yet.' : 'Nothing to save yet.'))}</span></div></form>`;
    wire();
    if (focus) root.querySelector<HTMLElement>(focus)?.focus();
  };
  const touch = (next: Partial<SiteProfile>, focus?: string): void => { p = { ...p, ...next }; changed = true; note = null; paint(focus); };
  const add = (key: ListKey): void => {
    const el = root.querySelector<HTMLInputElement>(`[data-add="${key}"]`)!;
    // Commas and new lines separate several pasted at once.
    const words = el.value.split(/[,\n]/).map(x => x.trim()).filter(x => x && !p[key].includes(x));
    if (words.length) touch({ [key]: [...p[key], ...words] }, `[data-add="${key}"]`);
  };
  const wire = (): void => {
    root.querySelector<HTMLSelectElement>('[data-site]')?.addEventListener('change', e => {
      const to = (e.target as HTMLSelectElement).value;
      if (changed && !window.confirm('Leave without saving this profile?')) { paint(); return; }
      history.replaceState(null, '', `/settings?siteUrl=${encodeURIComponent(to)}`); onSite?.(to);
      void showSiteProfile(root, call, properties, to, onSite);
    });
    root.querySelector<HTMLSelectElement>('#spType')!.onchange = e => touch({ siteType: ((e.target as HTMLSelectElement).value || null) as SiteProfile['siteType'] }, '#spType');
    root.querySelector<HTMLSelectElement>('#spCountry')!.onchange = e => { const c = Number((e.target as HTMLSelectElement).value); touch({ markets: [c, ...p.markets.slice(1).filter(x => x !== c)] }, '#spCountry'); };
    root.querySelector<HTMLSelectElement>('#spMore')!.onchange = e => touch({ markets: [...p.markets, Number((e.target as HTMLSelectElement).value)] }, '#spMore');
    root.querySelectorAll<HTMLButtonElement>('[data-drop]').forEach(b => { b.onclick = () => {
      const k = b.dataset.drop as ListKey | 'markets';
      touch(k === 'markets' ? { markets: p.markets.filter(x => String(x) !== b.dataset.value) } : { [k]: p[k].filter(x => x !== b.dataset.value) }, k === 'markets' ? '#spMore' : `[data-add="${k}"]`);
    }; });
    root.querySelectorAll<HTMLButtonElement>('[data-add-btn]').forEach(b => { b.onclick = () => add(b.dataset.addBtn as ListKey); });
    root.querySelectorAll<HTMLInputElement>('[data-add]').forEach(i => { i.oninput = () => { if (i.value.trim()) root.querySelector<HTMLButtonElement>('.btn-primary')!.disabled = false; }; i.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add(i.dataset.add as ListKey); } }; });
    root.querySelector('form')!.onsubmit = e => {
      e.preventDefault();
      LISTS.forEach(l => add(l.key)); // a word typed but not added yet is meant to be saved
      const { siteType, brandNames, competitors, markets, topics } = p;
      root.querySelector<HTMLButtonElement>('.btn-primary')!.disabled = true;
      void call('save_site_profile', { siteUrl, profile: { siteType, brandNames, competitors, markets, topics } })
        .then(r => { p = r.structuredContent.profile; changed = false; note = { text: 'Saved. The next audit uses it.' }; paint(); })
        .catch(err => { note = { text: err instanceof Error ? err.message : String(err), err: true }; paint('.btn-primary'); });
    };
  };
  paint();
}
