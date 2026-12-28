/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Research: any keyword or site, whether or not it is yours. A landing page, one form per view with its
// price before it runs, the saved result, and keyword lists grouped with a page for each group.
import { esc, fmtDate, fmtNum } from './lib/index.js';
import { failureHtml } from './lib/h.js';
import { copyText, toast } from './lib/host-io.js';
import { askChip, askClaudePrompt } from './askClaude.js';
import { cellText, drawTable } from './result-table.js';
import { canExcel, excelStored, excelTable } from './lib/excel.js';
import { LIST_SAYS, ORIGIN } from '../core/research/origin.js';
import { BASIS_LABEL, type Payload, type ResultTable } from '../core/research/types.js';
import type { Field, PlanLine } from '../core/research/base.js';
import type { ListView } from '../core/research/lists.js';
import type { ListRow, SavedResult } from '../core/research/store.js';
import type { Contact, OutreachList } from '../core/research/outreach.js';
import type { Alert } from '../core/research/alerts.js';
import type { Section } from '../core/segments.js';

type Call = (name: string, args: Record<string, unknown>) => Promise<any>;
type Input = Record<string, any>;
interface ViewInfo { id: string; label: string; question: string; group: string; fields: Field[]; free: boolean; needsSite: boolean; country?: boolean }
interface Site { siteUrl: string; domain: string; locationCode: number; competitors: string[]; topics: string[] }
interface Home { views: ViewInfo[]; countries: { code: number; label: string }[]; sites: Site[]; watched: string[]; recent: SavedResult[]; lists: (ListRow & { keywords: number; clusters: number })[]; outreach: OutreachList[]; alerts: Alert[]; connected: boolean; budget: { cap: number | null; spent: number } }
interface Quote { quoteId: string; usd: number; lines: PlanLine[]; budget: Home['budget']; connected: boolean; seconds?: number }
type Drawn = SavedResult & { input: Input; payload: Payload; /** Parts of the user's site, to narrow its tables. */ siteSections?: Section[] };
export interface ResearchCtx { root: HTMLElement; call: Call; downloadCsv: (name: string, rows: unknown[][]) => Promise<void>; setTitle: (t: string) => void; forSite?: string; /** Told the property these screens are for, now and when it changes. */ onSite?: (siteUrl: string) => void }

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const usd = (v: number): string => (v === 0 ? 'nothing' : v < 0.01 ? 'less than $0.01' : `$${v.toFixed(2)}`);
/** A quote is a ceiling, so it rounds up. */
const upTo = (v: number): string => `$${(Math.ceil(v * 100 - 1e-9) / 100).toFixed(2)}`;
const SITE_KEY = 'research-site';
const wait = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));

export async function showResearch(ctx: ResearchCtx): Promise<void> {
  const { root, setTitle } = ctx;
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => (await ctx.call(name, args)).structuredContent;
  let home: Home;
  root.innerHTML = '<div class="state">Loading Research...</div>';
  try { home = await call('research_home'); } catch (e) { root.innerHTML = `<div class="state error-state">${esc(errText(e))}</div>`; return; }
  let turn = 0; // a page left behind must not draw over the one that replaced it
  const site = (): Site | undefined => home.sites.find(s => s.siteUrl === stored) ?? undefined;
  let stored = ctx.forSite ?? (() => { try { return localStorage.getItem(SITE_KEY) ?? ''; } catch { return ''; } })();
  if (!home.sites.some(s => s.siteUrl === stored)) stored = home.sites.length === 1 ? home.sites[0].siteUrl : '';
  const href = (p: Record<string, string | number>): string => `/research?${new URLSearchParams(Object.entries({ ...(stored ? { siteUrl: stored } : {}), ...p }).map(([k, v]) => [k, String(v)]))}`;
  const link = (kind: 'keyword' | 'domain', v: string): string => href({ view: kind, [kind]: v });

  if (stored) ctx.onSite?.(stored);

  // ── Moving about ──
  const go = (url: string): void => { history.pushState(null, '', url); route(); };
  root.addEventListener('click', e => {
    const a = (e.target as Element).closest<HTMLAnchorElement>('a[href^="/research"]');
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
    e.preventDefault(); go(a.getAttribute('href')!);
  });
  window.addEventListener('popstate', () => route());
  const back = document.getElementById('pageBack') as HTMLAnchorElement | null;
  back?.addEventListener('click', e => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); go(back.getAttribute('href')!); });
  const groups = (): string[] => [...new Set(home.views.map(v => v.group))].sort((a, b) => Number(a === 'Your plan') - Number(b === 'Your plan'));
  /** The way back to the full list, on every page but that one. */
  const drawNav = (active: string): void => { if (back) { back.hidden = !active; back.href = href({}); } };
  const refreshHome = async (): Promise<void> => { try { home = await call('research_home'); } catch { /* the old one will do */ } };

  function route(): void {
    turn++;
    const q = new URLSearchParams(location.search), v = home.views.find(x => x.id === q.get('view'));
    window.scrollTo(0, 0);
    if (q.get('list')) void openList(Number(q.get('list')));
    else if (q.get('outreach')) void openOutreach(Number(q.get('outreach')));
    else if (q.get('view') === 'lists') lists();
    else if (q.get('view') === 'outreach') outreach();
    else if (v) void openView(v, q);
    else landing();
  }

  // ── Landing ──
  const listTable = (): string => home.lists.length
    ? `<div class="findings-table"><table><thead><tr><th>List</th><th>Site</th><th class="num">Keywords</th><th class="num">Groups</th><th>Changed</th></tr></thead><tbody>${home.lists.map(l => `<tr><td><a class="r-link" href="${href({ list: l.id })}">${esc(l.name)}</a></td><td>${esc(l.siteUrl?.replace(/^sc-domain:/, '') ?? 'No site')}</td><td class="num">${fmtNum(l.keywords)}</td><td class="num">${l.clusters ? fmtNum(l.clusters) : '-'}</td><td>${fmtDate(l.updatedAt)}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="muted">None yet. Tick keywords in any result and choose Save to a list.</p>';
  function landing(): void {
    setTitle('Research'); drawNav('');
    root.innerHTML = `${home.connected ? '' : `<div class="chart-card"><h2>Connect DataForSEO to run new research</h2><div class="hint">Saved results, lists and the topic map work without it.</div>${askChip('Help me connect DataForSEO to SEO Audit Console', 'Ask Claude:')}</div>`}
      <div class="chart-card"><h2>Look something up</h2><div class="hint">Any keyword or site, whether or not it is yours. You see the price before anything runs, and every answer is saved.</div>
        <form class="r-quick"><input class="field-in" aria-label="A keyword or a domain" placeholder="A keyword, or a domain such as example.com" autofocus><button class="btn-primary">Look up</button></form></div>
      <div class="r-findbar"><label for="rFind">Find a report</label><input class="field-in" id="rFind" type="search" autocomplete="off" placeholder="Such as links, seasons or speed"><span class="muted" id="rFound" role="status"></span></div>
      ${groups().map(g => `<section class="r-sect"><h2 class="r-group">${esc(g)}</h2><div class="r-cards">${[...home.views.filter(v => v.group === g).map(v => ({ href: href({ view: v.id }), label: v.label, q: v.question, free: v.free })), ...(g === 'Your plan' ? [{ href: href({ view: 'lists' }), label: 'Saved lists', q: 'What am I working on?', free: true }, { href: href({ view: 'outreach' }), label: 'Outreach lists', q: 'Who do I want to contact, and why?', free: true }] : [])]
        .map(v => `<a class="r-card" href="${v.href}"><b>${esc(v.label)}</b><span>${esc(v.q)}</span><em>${v.free ? 'Free' : 'Paid, price shown first'}</em></a>`).join('')}</div></section>`).join('')}
      <div class="chart-card"><h2>Saved lists</h2>${listTable()}</div>
      <div class="chart-card"><h2>Recent research</h2>${home.recent.length ? `<div class="findings-table"><table><thead><tr><th>Looked up</th><th>View</th><th>Date</th><th class="num">Cost</th></tr></thead><tbody>${home.recent.map(r => `<tr><td><a class="r-link" href="${href({ view: r.view, id: r.id })}">${esc(r.title)}</a></td><td>${esc(home.views.find(v => v.id === r.view)?.label ?? r.view)}</td><td>${fmtDate(r.createdAt)}</td><td class="num">${r.costUsd ? `$${r.costUsd.toFixed(3)}` : 'Free'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nothing yet.</p>'}</div>`;
    const cards = [...root.querySelectorAll<HTMLElement>('.r-sect .r-card')], found = root.querySelector<HTMLElement>('#rFound')!, find = root.querySelector<HTMLInputElement>('#rFind')!;
    find.oninput = (): void => {
      const w = find.value.toLowerCase().split(/\s+/).filter(Boolean);
      for (const x of cards) { const all = `${x.textContent} ${x.closest('.r-sect')!.querySelector('h2')!.textContent}`.toLowerCase(); x.hidden = !w.every(y => all.includes(y)); }
      root.querySelectorAll<HTMLElement>('.r-sect').forEach(x => { x.hidden = !x.querySelector('.r-card:not([hidden])'); });
      const n = cards.filter(x => !x.hidden).length;
      found.textContent = w.length ? (n ? `${n} found` : 'No report by that name. Try another word.') : `${home.views.length} reports, ${home.views.filter(v => v.free).length} of them free`;
    };
    find.oninput(new Event('input'));
    root.querySelector('form')!.onsubmit = e => {
      e.preventDefault();
      const s = root.querySelector<HTMLInputElement>('.r-quick input')!.value.trim();
      if (s) go(/^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(s) ? link('domain', s) : link('keyword', s));
    };
  }
  function lists(): void {
    setTitle('Saved lists'); drawNav('lists');
    root.innerHTML = `<div class="chart-card"><h2>Saved lists</h2><div class="hint">Keywords you are working on, grouped so that each group has one page to answer it.</div>${listTable()}</div>
      <div class="chart-card"><h2>Start a list from your own keywords</h2><form class="sp-form"><div class="sp-grid"><div class="sp-field"><label for="nlName">Name</label><input class="field-in" id="nlName" required maxlength="100"></div>${siteField(false)}${countryField(site()?.locationCode ?? 2840)}
        <div class="sp-field r-wide"><label for="nlKw">Keywords, one per line</label><textarea class="field-in" id="nlKw" rows="6" required></textarea></div></div><div class="sp-foot"><button class="btn-primary">Save list</button><span class="set-error" role="alert"></span></div></form></div>`;
    const f = root.querySelector('form')!;
    f.onsubmit = e => {
      e.preventDefault();
      const get = (id: string): string => f.querySelector<HTMLInputElement>(`#${id}`)!.value;
      void call('research_list_add', { name: get('nlName'), siteUrl: get('rSite') || null, locationCode: Number(get('rCountry')), keywords: get('nlKw').split(/\n/).map(x => x.trim()).filter(Boolean) })
        .then(async r => { await refreshHome(); go(href({ list: r.listId })); }).catch(err => { f.querySelector('.set-error')!.textContent = errText(err); });
    };
  }

  // ── Outreach lists ──
  function outreach(): void {
    setTitle('Outreach lists'); drawNav('outreach');
    root.innerHTML = `<div class="chart-card"><h2>Outreach lists</h2><div class="hint">Sites, podcasts, channels and communities you may want to contact. Nothing is ever sent from here.</div>${home.outreach.length
      ? `<div class="findings-table"><table><thead><tr><th>List</th><th class="num">Contacts</th><th class="num">Still to contact</th><th>Changed</th></tr></thead><tbody>${home.outreach.map(l => `<tr><td><a class="r-link" href="${href({ outreach: l.id })}">${esc(l.name)}</a></td><td class="num">${fmtNum(l.contacts)}</td><td class="num">${fmtNum(l.toContact)}</td><td>${fmtDate(l.updatedAt)}</td></tr>`).join('')}</tbody></table></div>`
      : `<p class="muted">None yet. Open <a class="r-link" href="${href({ view: 'audience' })}">Audience</a>, study a topic, tick the rows you like and save them to a list.</p>`}</div>`;
  }
  async function openOutreach(id: number): Promise<void> {
    const my = ++turn;
    setTitle('Outreach list'); drawNav('outreach');
    root.innerHTML = '<div class="state">Loading...</div>';
    try { const d = await call('outreach_list', { id }); if (my === turn) drawOutreach(d); } catch (e) { if (my === turn) root.innerHTML = `<div class="state error-state">${esc(errText(e))}</div>`; }
  }
  function drawOutreach(d: { list: OutreachList; contacts: Contact[]; statuses: string[]; never: { key: string; name: string }[]; keepDays: number }): void {
    const my = turn, l = d.list, c = d.contacts;
    setTitle(l.name);
    const edit = async (e: object, redraw = true): Promise<void> => { try { const n = await call('outreach_edit', { id: l.id, edit: e }); await refreshHome(); if (my === turn && redraw) drawOutreach(n); } catch (err) { toast(errText(err), 'warn'); } };
    const url = (u: string | null, t: string): string => (u && /^https?:/.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a>` : '<span class="cell-null">-</span>');
    const next = c.filter(x => x.status === d.statuses[0]).slice(0, 5);
    root.innerHTML = `<div class="r-head"><div><h2>${esc(l.name)}</h2><span class="muted">${fmtNum(c.length)} ${c.length === 1 ? 'contact' : 'contacts'}, changed ${fmtDate(l.updatedAt)}</span></div><div class="r-go"><button type="button" class="btn" data-rename>Rename</button><button type="button" class="btn" data-del>Delete list</button></div></div>
      ${next.length ? `<div class="chart-card"><h2>Write to them</h2><div class="hint">Claude drafts, you check and send. Nothing is sent from here.</div>${askChip(`Draft a short, personal first message to each of these, one at a time, for me to check and send myself. Read their site first and say why it fits them. Do not guess an email address or a name. ${next.map(x => `${x.name} (${x.kind}${x.link ? `, ${x.link}` : ''}): ${x.why}`).join(' | ')}`, 'Ask Claude:')}</div>` : ''}
      <div class="chart-card">${c.length ? `<div class="rt-tools"><span class="rt-dl">${canExcel() ? '<button type="button" class="link-btn" data-xl>Download Excel</button>' : ''}<button type="button" class="link-btn rt-csv">Download CSV</button></span></div>` : ''}${c.length ? `<div class="findings-table r-groups"><table><thead><tr><th>Name</th><th>Kind</th><th>Status</th><th>Why</th><th>Contact page</th><th>Your note</th><th data-nosort></th></tr></thead><tbody>${c.map(x => `<tr data-c="${x.id}"><td>${x.link ? url(x.link, x.name) : esc(x.name)}</td><td>${esc(x.kind)}</td><td><select class="field-in" aria-label="Status of ${esc(x.name)}">${d.statuses.map(s => `<option${s === x.status ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select>${x.followUp ? '<div class="muted">A week has passed: one follow-up is fair</div>' : ''}</td><td class="rt-long">${esc(x.why)}</td><td>${url(x.contact, 'Open')}</td><td><input class="field-in" aria-label="Note on ${esc(x.name)}" maxlength="500" value="${esc(x.note)}"></td><td><button type="button" class="link-btn" data-rm aria-label="Remove ${esc(x.name)}">Remove</button> <button type="button" class="link-btn" data-never aria-label="Never contact ${esc(x.name)}">Never contact</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">This list is empty.</p>'}${c.some(x => x.kind === 'Writer') ? `<p class="muted">Writers you have not contacted are removed after ${d.keepDays} days.</p>` : ''}</div>
      ${d.never.length ? `<div class="chart-card"><h2>Never contact</h2><div class="hint">Kept off every list, for good.</div><ul class="r-never">${d.never.map(n => `<li>${esc(n.name)} <button type="button" class="link-btn" data-allow="${esc(n.key)}">Allow again</button></li>`).join('')}</ul></div>` : ''}`;
    root.querySelectorAll<HTMLElement>('tr[data-c]').forEach(tr => {
      const cid = Number(tr.dataset.c), who = c.find(x => x.id === cid)!;
      tr.querySelector('select')!.onchange = e => void edit({ status: { id: cid, to: (e.target as HTMLSelectElement).value } });
      tr.querySelector('input')!.onchange = e => { who.note = (e.target as HTMLInputElement).value; void edit({ note: { id: cid, to: who.note } }, false); };
      tr.querySelector<HTMLButtonElement>('[data-rm]')!.onclick = () => { if (window.confirm(`Remove ${who.name} from this list?`)) void edit({ remove: [cid] }); };
      tr.querySelector<HTMLButtonElement>('[data-never]')!.onclick = () => { if (window.confirm(`Never contact ${who.name}? They come off every list and can't be added again.`)) void edit({ never: cid }); };
    });
    root.querySelectorAll<HTMLButtonElement>('[data-allow]').forEach(b => { b.onclick = () => void edit({ allow: b.dataset.allow }); });
    root.querySelector<HTMLButtonElement>('[data-xl]')?.addEventListener('click', e => void excelStored(e.currentTarget as HTMLButtonElement, 'outreach', l.id));
    const csv = root.querySelector<HTMLButtonElement>('.rt-csv');
    if (csv) csv.onclick = () => void ctx.downloadCsv(`${l.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60) || 'outreach'}.csv`, [['Name', 'Kind', 'Status', 'Why', 'Link', 'Contact page', 'Your note', 'Added'], ...c.map(x => [x.name, x.kind, x.status, x.why, x.link, x.contact, x.note, x.addedAt.slice(0, 10)])]);
    root.querySelector<HTMLButtonElement>('[data-rename]')!.onclick = () => { const n = window.prompt('Name of the list', l.name); if (n?.trim()) void edit({ rename: n }); };
    root.querySelector<HTMLButtonElement>('[data-del]')!.onclick = () => { if (window.confirm(`Delete "${l.name}" and its ${c.length} contacts? This cannot be undone.`)) void call('outreach_delete', { id: l.id }).then(async () => { await refreshHome(); go(href({ view: 'outreach' })); }).catch(e => toast(errText(e), 'warn')); };
  }

  // ── A view: form, price, run, result ──
  const siteField = (needed: boolean, value = stored): string => (home.sites.length ? `<div class="sp-field"><label for="rSite">Your site</label><select class="field-in" id="rSite">${needed ? '' : '<option value="">None</option>'}${home.sites.map(s => `<option value="${esc(s.siteUrl)}"${s.siteUrl === value ? ' selected' : ''}>${esc(s.siteUrl.replace(/^sc-domain:/, ''))}</option>`).join('')}</select>${needed ? '' : '<span class="sp-help">Adds where you already rank.</span>'}</div>` : '<input type="hidden" id="rSite" value="">');
  const countryField = (code: number): string => `<div class="sp-field"><label for="rCountry">Country</label><select class="field-in" id="rCountry">${home.countries.map(c => `<option value="${c.code}"${c.code === code ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}</select></div>`;

  async function openView(v: ViewInfo, q: URLSearchParams): Promise<void> {
    const my = turn;
    setTitle(v.label); drawNav(v.id);
    let saved: Drawn | null = null;
    root.innerHTML = `<div class="chart-card" id="rForm"></div><div id="rOut"></div>`;
    const out = root.querySelector<HTMLElement>('#rOut')!;
    if (q.get('id')) {
      out.innerHTML = '<div class="state">Loading...</div>';
      try { saved = await call('research_result', { id: Number(q.get('id')) }); out.innerHTML = ''; } catch (e) { out.innerHTML = `<div class="state error-state">${esc(errText(e))}</div>`; }
      if (my !== turn) return;
    }
    const s = site();
    const start: Input = saved?.input ?? { siteUrl: stored || null, locationCode: s?.locationCode ?? 2840, domain: v.id === 'domain' ? '' : s?.domain ?? '', rivals: s?.competitors.slice(0, 4) ?? [], ...Object.fromEntries([...q].filter(([k]) => ['keyword', 'domain'].includes(k))), ...(q.get('rivals') ? { rivals: q.get('rivals')!.split(',') } : {}) };
    const form = root.querySelector<HTMLElement>('#rForm')!;
    const field = (f: Field): string => {
      const id = `rf-${f.id}`, val = start[f.id], help = f.kind !== 'text' && f.kind !== 'lines' && f.help ? `<span class="sp-help">${esc(f.help)}</span>` : '';
      if (f.kind === 'tick') return `<div class="sp-field r-tick"><label><input type="checkbox" id="${id}"${(val ?? f.on) ? ' checked' : ''}> ${esc(f.label)}</label>${help}</div>`;
      if (f.kind === 'file') return `<div class="sp-field r-file"><label for="${id}">${esc(f.label)}</label><input class="field-in" id="${id}" type="file" accept="${esc(f.accept)}" required>${help}</div>`;
      if (f.kind === 'choice') return `<div class="sp-field"><label for="${id}">${esc(f.label)}</label><select class="field-in" id="${id}">${f.options.map(o => `<option value="${o.value}"${String(val) === o.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>${help}</div>`;
      if (f.kind === 'lines') return `<div class="sp-field"><label for="${id}">${esc(f.label)}</label><textarea class="field-in" id="${id}" rows="4" placeholder="${esc(f.example)}">${esc((val ?? []).join('\n'))}</textarea>${f.suggest ? '<div class="r-suggest"><button type="button" class="btn" data-suggest>Suggest searches</button><div class="r-sq" aria-live="polite"></div></div>' : ''}</div>`;
      return `<div class="sp-field"><label for="${id}">${esc(f.label)}</label><input class="field-in" id="${id}" value="${esc(String(val ?? ''))}" placeholder="${esc(f.example)}" autocomplete="off"${f.what === 'domain' ? ' list="rDomains"' : ''}></div>`;
    };
    form.innerHTML = `<h2>${esc(v.question)}</h2><form class="sp-form"><div class="sp-grid r-form">${v.fields.map(field).join('')}${siteField(v.needsSite, start.siteUrl ?? '')}${v.free && !v.country ? '' : countryField(start.locationCode)}</div>
      <datalist id="rDomains">${[...new Set([...home.sites.flatMap(x => [x.domain, ...x.competitors]), ...home.watched])].map(d => `<option value="${esc(d)}">`).join('')}</datalist>
      <div class="sp-foot"><button class="btn-primary">${v.free ? 'Build it' : 'Check the price'}</button><span class="muted">${v.free ? 'Free.' : 'It buys data from DataForSEO. Nothing is spent until you agree to the price.'}</span></div></form><div class="r-quote" aria-live="polite"></div>`;
    const quoteEl = form.querySelector<HTMLElement>('.r-quote')!;
    /** Files go up first, by themselves: the form then carries only the name each was given. */
    const upload = async (i: Input): Promise<Input> => {
      for (const f of v.fields) if (f.kind === 'file') {
        const file = form.querySelector<HTMLInputElement>(`#rf-${f.id}`)!.files?.[0]; if (!file) throw new Error('Choose the file first.');
        quoteEl.innerHTML = '<p class="r-run"><span class="r-spin" aria-hidden="true"></span>Reading the file...</p>';
        const r = await fetch('/api/upload', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file }), d = await r.json().catch(() => ({})) as { id?: string; error?: string };
        if (!r.ok || !d.id) throw new Error(d.error ?? 'The file could not be read.');
        i[f.id] = d.id;
      }
      return i;
    };
    const read = (): Input => {
      const el = (id: string): HTMLInputElement => form.querySelector<HTMLInputElement>(`#${id}`)!;
      const i: Input = { siteUrl: el('rSite').value || null, ...(v.free && !v.country ? {} : { locationCode: Number(el('rCountry').value) }) };
      for (const f of v.fields) { const x = el(`rf-${f.id}`); i[f.id] = f.kind === 'tick' ? x.checked : f.kind === 'lines' ? x.value.split(/[\n,]/) : f.kind === 'file' ? '' : x.value; }
      return i;
    };
    form.querySelector<HTMLSelectElement>('select#rSite')?.addEventListener('change', e => {
      const before = site();
      stored = (e.target as HTMLSelectElement).value;
      try { localStorage.setItem(SITE_KEY, stored); } catch { /* private window */ }
      // The address and the sidebar name the same site, so a reload or a shared link opens it.
      const u = new URL(location.href); if (stored) u.searchParams.set('siteUrl', stored); else u.searchParams.delete('siteUrl'); history.replaceState(null, '', u);
      ctx.onSite?.(stored); drawNav(v.id);
      // Follow the site's own country, and its domain where the form still holds the last site's.
      const now = site(), c = form.querySelector<HTMLSelectElement>('#rCountry'), d = form.querySelector<HTMLInputElement>('#rf-domain'), r = form.querySelector<HTMLTextAreaElement>('#rf-rivals');
      if (!now) return;
      if (c) c.value = String(now.locationCode);
      if (d && v.id !== 'domain' && (!d.value || d.value === before?.domain)) d.value = now.domain;
      if (r && (!r.value.trim() || r.value.trim() === before?.competitors.slice(0, 4).join('\n'))) r.value = now.competitors.slice(0, 4).join('\n');
    });
    const sug = form.querySelector<HTMLButtonElement>('[data-suggest]');
    if (sug) {
      const box = sug.closest('.sp-field')!.querySelector('textarea')!, sq = sug.closest<HTMLElement>('.r-suggest')!.querySelector<HTMLElement>('.r-sq')!;
      const put = (l: string[]): number => { const had = box.value.split('\n').map(x => x.trim()).filter(Boolean), add = l.filter(x => !had.some(h => h.toLowerCase() === x.toLowerCase())).slice(0, Math.max(0, 40 - had.length)); box.value = [...had, ...add].join('\n'); quoteEl.innerHTML = ''; return add.length; };
      sug.onclick = async () => {
        sug.disabled = true; sq.innerHTML = '<p class="muted">Looking...</p>';
        try {
          const i = read(), r = await call('research_suggest', { input: i });
          if (my !== turn) return;
          const n = put(r.lines), told = document.createElement('p'), paid = document.createElement('div'); told.className = 'muted';
          told.textContent = `${n ? `${n} added from your own Search Console. ` : i.siteUrl ? 'Your Search Console has none about this yet. ' : ''}Take out any that are about something else.`;
          sq.replaceChildren(told, paid); sq.insertAdjacentHTML('beforeend', askChip(`List 25 different Google searches made by people interested in "${String(i.topic)}". One per line, no numbers, so I can paste them into Research.`, 'Or ask Claude:'));
          if (r.more.connected) showQuote(paid, r.more, async p => { const a = put((p as { lines?: string[] }).lines ?? []); paid.innerHTML = `<p class="muted">${a} more added.</p>`; }, () => my === turn);
        } catch (e) { sq.innerHTML = `<p class="set-error" role="alert">${esc(errText(e))}</p>`; } finally { sug.disabled = false; }
      };
    }
    form.querySelector('form')!.addEventListener('input', () => { quoteEl.innerHTML = ''; }); // a price for other settings is no price
    const ask = async (fresh: boolean): Promise<void> => {
      quoteEl.innerHTML = '<p class="muted">Working out the price...</p>';
      try {
        const r = await call('research_quote', { view: v.id, input: await upload(read()), fresh });
        if (my !== turn) return;
        if (r.saved) { quoteEl.innerHTML = ''; history.replaceState(null, '', href({ view: v.id, id: r.saved.id })); route(); return; } // replaced, or Back would land here and be sent forward again
        const done = async (run: { resultId?: number }): Promise<void> => { await refreshHome(); if (my === turn && run.resultId) { history.replaceState(null, '', href({ view: v.id, id: run.resultId })); route(); } };
        if (r.usd === 0 && !(v.free && (r.seconds ?? 0) > 60)) await runQuote(quoteEl, r, done, () => my === turn); else showQuote(quoteEl, r, done, () => my === turn);
      } catch (e) { if (my === turn) quoteEl.innerHTML = `<p class="set-error" role="alert">${esc(errText(e))}</p>`; }
    };
    form.querySelector('form')!.onsubmit = e => { e.preventDefault(); void ask(false); };
    if (saved) drawResult(out, v, saved, () => { window.scrollTo({ top: 0, behavior: 'smooth' }); void ask(true); });
    else if (!q.get('id')) form.querySelector<HTMLInputElement>('.r-form input')?.focus();
    if (q.get('from') === 'map' || (v.free && stored && !saved && !q.get('id') && v.id !== 'stories' && v.id !== 'merchant' && !v.fields.some(f => f.kind === 'file' || (f.kind === 'choice' && f.saved) || ('must' in f && f.must && !start[f.id])))) void ask(false);
  }

  /** The price, what it is for, and the one button that spends it. */
  function showQuote(el: HTMLElement, q: Quote, done: (r: any) => Promise<void>, here: () => boolean, over = false): void {
    const b = q.budget, left = b.cap != null ? `$${b.spent.toFixed(2)} of this month's $${b.cap.toFixed(2)} budget is spent.` : '';
    el.innerHTML = `<div class="r-price"><div><b>${q.usd ? `This costs up to ${upTo(q.usd)}.` : 'This is free.'}</b> ${q.usd ? 'DataForSEO charges it to your account there. The answer is saved, so opening it again is free. ' : ''}${q.seconds && q.seconds > 60 ? `It takes about ${Math.ceil(q.seconds / 60)} minutes. ` : ''}${q.usd ? esc(left) : ''}
      <ul>${q.lines.map(l => `<li>${esc(l.label)}${q.usd ? ` <span class="r-usd">$${l.usd.toFixed(4)}</span>` : ''}</li>`).join('')}</ul></div>
      ${over ? `<p class="set-error">That would go over the monthly budget.</p>` : ''}
      ${q.connected || !q.usd ? `<div class="r-go"><button type="button" class="btn-primary" data-run>${over ? 'Go over the budget'  : q.usd ? `Run it for up to ${upTo(q.usd)}` : 'Start'}</button><button type="button" class="btn" data-no>Cancel</button></div>` : `<p class="muted">DataForSEO is not connected, so this can't run yet. <a class="r-link" href="/settings">Open Settings</a></p>`}</div>`;
    el.querySelector<HTMLButtonElement>('[data-no]')?.addEventListener('click', () => { el.innerHTML = ''; });
    el.querySelector<HTMLButtonElement>('[data-run]')?.addEventListener('click', () => void runQuote(el, q, done, here, over));
  }
  async function runQuote(el: HTMLElement, q: Quote, done: (r: any) => Promise<void>, here: () => boolean, over = false): Promise<void> {
    const say = (t: string): void => { el.innerHTML = `<p class="r-run"><span class="r-spin" aria-hidden="true"></span>${esc(t)}</p>`; };
    say('Starting...'); let spent = '';
    try {
      const r = await call('research_run', { quoteId: q.quoteId, ...(over ? { overBudget: true } : {}) });
      if (r.overBudget) { showQuote(el, q, done, here, true); return; }
      for (;;) {
        await wait(700);
        const p = await call('research_progress', { runId: r.runId });
        if (p.state === 'failed') { spent = p.spentUsd ? `${usd(p.spentUsd)} was spent before it stopped.` : 'Nothing was spent.'; throw new Error(p.error); }
        if (p.state === 'done') { if (p.note) toast(p.note, 'warn'); el.innerHTML = ''; await done(p); return; }
        if (here()) say(`${p.step}...`);
      }
    } catch (e) { if (here()) el.innerHTML = failureHtml(errText(e), spent); else toast(errText(e), 'warn'); }
  }

  const fact = (f: Payload['facts'][number]): string => `<div class="metric-card"><div class="label">${esc(f.label)}</div><div class="value${typeof f.value === 'string' ? ' r-word' : ''}">${esc(f.value == null ? 'Not measured' : cellText(f.value, { key: '', label: '', kind: f.kind }))}</div>${f.note ? `<div class="metric-sub">${esc(f.note)}</div>` : ''}</div>`.replace('class="value">Not measured', 'class="value r-word">Not measured');
  const chart = (c: Payload['charts'][number]): string => {
    const has = c.points.filter((p): p is typeof p & { y: number } => p.y != null), gaps = c.points.length - has.length, week = c.points[0].x.length > 7;
    const max = Math.max(...has.map(p => p.hi ?? p.y), 1), a = c.points[0], b = c.points[c.points.length - 1], top = has.filter(p => p.hi == null).reduce((x, p) => (p.y > x.y ? p : x));
    const figure = (y: number | null): string => (y == null ? 'too few searches to measure' : fmtNum(y));
    const hour = c.points[0].x.length === 13, day = (x: string): string => (hour ? `${fmtDate(x.slice(0, 10))}, ${x.slice(11)}:00` : x.length === 7 ? fmtDate(`${x}-01`).replace(/^\d+ /, '') : fmtDate(x));
    return `<div class="chart-card r-chart"><h2>${esc(c.label)}</h2><div class="hint">Highest: ${fmtNum(top.y)}, ${hour ? 'at' : top.x.length === 7 ? 'in' : c.daily ? 'on' : 'in the week of'} ${esc(day(top.x))}.${c.points.some(p => p.mark) ? ' A dot marks something that happened then: point at it for its name.' : ''}${c.points.some(p => p.hi != null) ? ' The paler bars are the range expected.' : ''}${gaps ? ` A gap means too few searches to measure: ${fmtNum(gaps)} of ${fmtNum(c.points.length)} ${week ? 'weeks' : 'months'}.` : ''}</div><div class="r-bars${c.points.length > 150 ? ' r-many' : ''}" role="img" aria-label="${esc(`${c.label}: from ${figure(a.y)} in ${day(a.x)} to ${figure(b.y)} in ${day(b.x)}, highest ${fmtNum(top.y)} in ${day(top.x)}`)}">${c.points.map(p => `<i${p.mark ? ' class="r-ev"' : ''} title="${esc(day(p.x))}: ${p.hi == null ? figure(p.y) : `${fmtNum(p.lo!)} to ${fmtNum(p.hi)} expected`}${p.mark ? `. ${esc(p.mark)}` : ''}">${p.y == null ? '' : p.hi != null ? `<span class="r-range" style="height:${Math.max(1, (p.hi / max) * 100).toFixed(1)}%"><b style="height:${((p.lo! / Math.max(1, p.hi)) * 100).toFixed(1)}%"></b></span>` : `<span style="height:${Math.max(1, (p.y / max) * 100).toFixed(1)}%"></span>`}</i>`).join('')}</div><div class="r-axis"><span>${esc(day(a.x))}</span><span>${esc(day(b.x))}</span></div></div>`;
  };
  /** Each question under the one that opened it. */
  const tree = (list: NonNullable<Payload['tree']>): string => {
    const known = new Set(list.map(q => q.question)), seen = new Set<string>();
    const kids = (of: string | null): string => {
      const l = list.filter(q => !seen.has(q.question) && (of === null ? !q.after || !known.has(q.after) || q.after === q.question : q.after === of));
      l.forEach(q => seen.add(q.question));
      return l.length ? `<ul>${l.map(q => `<li><a class="r-link" href="${esc(link('keyword', q.question.replace(/\?+$/, '')))}">${esc(q.question)}</a>${kids(q.question)}</li>`).join('')}</ul>` : '';
    };
    return kids(null);
  };

  const MARKS: Record<string, string> = { Keep: 'ok', Improve: 'med', Merge: 'high', Split: 'high', Create: 'info', Decide: 'med' };
  const outline = (o: NonNullable<Payload['outline']>[number]): string => `<div><h3>${esc(o.label)}</h3>${o.nodes.map(n => {
    const work = new Map<string, number>(); for (const c of n.children) if (c.mark && c.mark !== 'Keep') work.set(c.mark, (work.get(c.mark) ?? 0) + 1);
    return `<details><summary><b>${esc(n.label)}</b> <span class="muted">${fmtNum(n.count)}${[...work].map(([m, c]) => `, ${fmtNum(c)} to ${m.toLowerCase()}`).join('')}</span></summary><ul>${n.children.map(c => `<li>${c.mark ? `<span class="r-mark r-m-${MARKS[c.mark] ?? 'ok'}">${esc(c.mark)}</span> ` : ''}${c.url && /^https?:/.test(c.url) ? `<a class="r-link" href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">${esc(c.label)}</a>` : esc(c.label)}</li>`).join('')}</ul></details>`;
  }).join('')}</div>`;

  function drawResult(out: HTMLElement, v: ViewInfo, r: Drawn, again: () => void): void {
    const p = r.payload;
    out.innerHTML = `<div class="r-head"><div><h2>${esc(r.title)}</h2><span class="muted">${v.free && !v.country ? '' : `${esc(home.countries.find(c => c.code === r.input.locationCode)?.label ?? '')}, `}${fmtDate(r.createdAt)}${v.free || !r.costUsd ? '' : `, cost $${r.costUsd.toFixed(3)}`}</span></div><div class="r-go">${v.id === 'domain' ? '<button type="button" class="btn" data-watch>Watch this site</button>' : ''}<button type="button" class="btn" data-again${v.fields.some(f => f.kind === 'file') ? ' hidden' : ''}>${v.free ? 'Build it again' : 'Get new figures'}</button>${canExcel() ? '<button type="button" class="btn" data-all title="One Excel workbook, a tab for each table">Download everything</button>' : ''}<button type="button" class="link-btn" data-del>Delete</button></div></div>
      ${p.verdict ? `<p class="r-verdict">${esc(p.verdict)}</p>` : ''}
      <div class="kpis r-facts">${p.facts.map(fact).join('')}</div>${p.charts.map(chart).join('')}
      ${p.outline?.length ? `<div class="chart-card"><h2>Your site now, and as proposed</h2><div class="hint">Open a group to see its pages. Each has the mark that says what to do with it.</div><div class="r-outline">${p.outline.map(outline).join('')}</div></div>` : ''}
      ${p.tree?.length ? `<div class="chart-card"><h2>People also ask</h2><div class="hint">Each question is under the one Google showed it after.</div><div class="r-tree">${tree(p.tree)}</div></div>` : ''}
      ${p.tables.length ? `<div class="chart-card">${p.tables.length > 1 ? `<div class="r-tabs" role="tablist">${p.tables.map(t => `<button type="button" role="tab" class="r-tab" data-t="${t.id}">${esc(t.label)} <span class="r-tabn">${fmtNum(t.rows.length)}</span></button>`).join('')}</div>` : `<h2>${esc(p.tables[0].label)}</h2>`}<div id="rTable" role="tabpanel"></div></div>` : ''}
      ${p.copy ? `<div class="chart-card"><h2>${esc(p.copy.label)}</h2><div class="hint">${esc(p.copy.about)}</div><pre class="r-copy" tabindex="0">${esc(p.copy.text)}</pre><div class="sp-foot"><button type="button" class="btn" data-copy>Copy</button></div></div>` : ''}${p.indexNow ? '<div id="rIndexNow"></div>' : ''}${p.register ? '<div id="rRegister"></div>' : ''}${p.notify ? '<div id="rNotify"></div>' : ''}${v.id === 'stories' ? '<div id="rAlert"></div>' : ''}${p.chartNotes ? '<div id="rNotes"></div>' : ''}${p.sections ? '<div id="rParts"></div>' : ''}${p.notes.length ? `<div class="r-notes">${p.notes.map(n => `<p>${esc(n)}</p>`).join('')}</div>` : ''}`;
    const parts = out.querySelector<HTMLElement>('#rParts');
    if (parts) {
      parts.innerHTML = `<form class="chart-card sp-form"><h2>${p.sections!.text ? 'Your sections' : 'Name your own sections'}</h2><div class="hint">One a line: a name, then the addresses in it, with commas between. A * stands for anything. They then work in Crawl, Issues and the tables here.</div><div class="sp-field"><label for="rPartsT">Sections</label><textarea class="field-in" id="rPartsT" rows="8" spellcheck="false">${esc(p.sections!.from)}</textarea></div><div class="sp-foot"><button class="btn-primary">Save sections</button>${p.sections!.text ? '<button type="button" class="btn" data-auto>Use my folders again</button>' : ''}<span class="set-error" role="alert"></span></div></form>`;
      const save = (text: string): void => { void call('sections_save', { siteUrl: r.input.siteUrl, text }).then(again).catch(e => { parts.querySelector('.set-error')!.textContent = errText(e); }); };
      parts.querySelector('form')!.onsubmit = e => { e.preventDefault(); save(parts.querySelector('textarea')!.value); };
      parts.querySelector<HTMLButtonElement>('[data-auto]')?.addEventListener('click', () => save(''));
    }
    const cn = out.querySelector<HTMLElement>('#rNotes');
    if (cn) {
      cn.innerHTML = `<div class="chart-card"><h2>Your notes</h2><div class="hint">Say what you changed and when. It is marked on the charts above.</div>${p.chartNotes!.length ? `<div class="findings-table"><table><thead><tr><th>Day</th><th>What happened</th><th data-nosort></th></tr></thead><tbody>${p.chartNotes!.map(n => `<tr><td>${fmtDate(n.date)}</td><td>${esc(n.text)}</td><td><button type="button" class="link-btn" data-note="${n.id}">Remove</button></td></tr>`).join('')}</tbody></table></div>` : ''}
        <form class="sp-form"><div class="sp-grid"><div class="sp-field"><label for="cnDay">Day</label><input class="field-in" id="cnDay" type="date" required></div><div class="sp-field"><label for="cnText">What happened</label><input class="field-in" id="cnText" maxlength="200" required placeholder="New titles on the guides" autocomplete="off"></div></div><div class="sp-foot"><button class="btn-primary">Add note</button><span class="set-error" role="alert"></span></div></form></div>`;
      const save = (x: Promise<unknown>): void => { void x.then(again).catch(e => { cn.querySelector('.set-error')!.textContent = errText(e); }); };
      cn.querySelector('form')!.onsubmit = e => { e.preventDefault(); save(call('note_add', { siteUrl: r.input.siteUrl, date: cn.querySelector<HTMLInputElement>('#cnDay')!.value, text: cn.querySelector<HTMLInputElement>('#cnText')!.value })); };
      cn.querySelectorAll<HTMLButtonElement>('[data-note]').forEach(b => { b.onclick = () => save(call('note_delete', { siteUrl: r.input.siteUrl, id: Number(b.dataset.note) })); });
    }
    const reg = out.querySelector<HTMLElement>('#rRegister');
    if (reg) {
      reg.innerHTML = `<form class="chart-card sp-form"><h2>Register the project with Google</h2><div class="hint">This sends the address below to Google as the contact for account ${esc(p.register!.account)}. It changes nothing in your feed.</div><div class="sp-field"><label for="rRegE">Address of an Admin of this Merchant Center</label><input class="field-in" id="rRegE" type="email" required autocomplete="off"></div><div class="sp-foot"><button class="btn-primary">Send it to Google</button></div><p class="set-error" role="alert" hidden></p></form>`;
      reg.querySelector('form')!.onsubmit = async e => {
        e.preventDefault(); const b = reg.querySelector('button')!, err = reg.querySelector<HTMLElement>('.set-error')!; b.disabled = true; err.hidden = true;
        try { await call('merchant_register', { account: p.register!.account, email: reg.querySelector('input')!.value }); reg.innerHTML = '<p class="r-verdict">Registered. Wait five minutes, then press "Build it again".</p>'; } catch (x) { err.textContent = errText(x); err.hidden = false; b.disabled = false; }
      };
    }
    out.querySelector<HTMLButtonElement>('[data-copy]')?.addEventListener('click', async e => { const b = e.currentTarget as HTMLButtonElement, done = await copyText(p.copy!.text); b.textContent = done ? 'Copied' : 'Select the text and copy it'; });
    const tell = out.querySelector<HTMLElement>('#rNotify');
    if (tell) {
      const w = p.notify!, n = Math.min(w.waiting, w.press, w.left);
      tell.innerHTML = n ? `<form class="chart-card sp-form"><h2>Tell Google about ${n === 1 ? 'this job page' : n < w.waiting ? `the first ${fmtNum(n)} of ${fmtNum(w.waiting)} job pages` : `${fmtNum(n)} job pages`}</h2><div class="hint">This sends the addresses under "To tell Google" to Google's Indexing API, which is only for job pages. Each is read again first, and any that has changed is skipped. Google takes 200 a day; you have ${fmtNum(w.left)} left. Your service account must be an Owner of the site in Search Console.</div><label class="r-tick"><input type="checkbox" required> These are pages about one job each, and I want Google told</label><div class="sp-foot"><button class="btn-primary">Send ${fmtNum(n)} to Google</button></div><p class="set-error" role="alert" hidden></p></form>` : '<p class="r-verdict">You have told Google about 200 pages today, which is its limit. Come back tomorrow.</p>';
      const f = tell.querySelector('form');
      if (f) f.onsubmit = async e => {
        e.preventDefault(); const b = f.querySelector('button')!, err = f.querySelector<HTMLElement>('.set-error')!; b.disabled = true; b.textContent = 'Checking and sending'; err.hidden = true;
        try {
          const d = await call('jobs_notify', { resultId: r.id, confirm: f.querySelector('input')!.checked }) as { sent: number; waiting: number; skipped: { url: string; why: string }[]; stopped: string | null };
          tell.innerHTML = `<div class="chart-card"><h2>${d.sent ? `Google was told about ${fmtNum(d.sent)} ${d.sent === 1 ? 'page' : 'pages'}` : 'Nothing was sent'}</h2>${d.stopped ? `<p class="set-error" role="alert">${esc(d.stopped)}</p>` : ''}${d.skipped.length ? `<div class="hint">Skipped:</div><ul>${d.skipped.map(s => `<li>${esc(s.url)}: ${esc(s.why)}</li>`).join('')}</ul>` : ''}<div class="hint">${d.waiting ? `${fmtNum(d.waiting)} still to send. Press "Build it again" to go on.` : 'That was all of them.'} Google decides when to look, and whether to show the page.</div></div>`;
        } catch (x) { err.textContent = errText(x); err.hidden = false; b.disabled = false; b.textContent = `Send ${fmtNum(n)} to Google`; }
      };
    }
    const bing = out.querySelector<HTMLElement>('#rIndexNow');
    if (bing) {
      const w = p.indexNow!, n = Math.min(w.pages, w.most), label = `Tell them about ${fmtNum(n)} ${n === 1 ? 'page' : 'pages'}`;
      bing.innerHTML = `<form class="chart-card sp-form"><h2>Tell Bing and the others</h2><div class="hint">First prove the site is yours, once. Put a text file at the top of your site, named and filled like this:</div><dl class="r-key"><dt>File name</dt><dd><code>${esc(w.key)}.txt</code></dd><dt>What is in it</dt><dd><code>${esc(w.key)}</code></dd></dl><div class="sp-foot"><button type="button" class="btn" data-file>Download the file</button></div><div class="hint">Then send. The file is checked first, each page is read again, and any that does not match is skipped.${n < w.pages ? ` The first ${fmtNum(n)} of ${fmtNum(w.pages)} go now.` : ''}</div><label class="r-tick"><input type="checkbox" required> These are my pages, and I want search engines told</label><div class="sp-foot"><button class="btn-primary">${label}</button></div><p class="set-error" role="alert" hidden></p></form>`;
      const f = bing.querySelector('form')!, b = f.querySelector<HTMLButtonElement>('.btn-primary')!, err = f.querySelector<HTMLElement>('.set-error')!;
      f.querySelector<HTMLButtonElement>('[data-file]')!.onclick = (): void => { const l = document.createElement('a'); l.href = URL.createObjectURL(new Blob([w.key], { type: 'text/plain' })); l.download = `${w.key}.txt`; l.click(); setTimeout(() => URL.revokeObjectURL(l.href), 1000); };
      f.onsubmit = async e => {
        e.preventDefault(); b.disabled = true; b.textContent = 'Checking and sending'; err.hidden = true;
        try {
          const d = await call('indexnow_send', { resultId: r.id, confirm: f.querySelector('input')!.checked }) as { sent: number; waiting: number; skipped: { url: string; why: string }[] };
          bing.innerHTML = `<div class="chart-card"><h2>${d.sent ? `They were told about ${fmtNum(d.sent)} ${d.sent === 1 ? 'page' : 'pages'}` : 'Nothing was sent'}</h2>${d.skipped.length ? `<div class="hint">Skipped:</div><ul>${d.skipped.map(s => `<li>${esc(s.url)}: ${esc(s.why)}</li>`).join('')}</ul>` : ''}<div class="hint">${d.waiting > d.skipped.length ? 'There are more to send: press "Build it again".' : ''} Each search engine decides when to look, and whether to list the page.</div></div>`;
        } catch (x) { err.textContent = errText(x); err.hidden = false; b.disabled = false; b.textContent = label; }
      };
    }
    const show = (id: string, facetValue?: string): void => {
      const t = p.tables.find(x => x.id === id)!;
      out.querySelectorAll<HTMLElement>('.r-tab').forEach(b => { const on = b.dataset.t === id; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); });
      drawTable(out.querySelector<HTMLElement>('#rTable')!, t, {
        href: link, facetValue, sections: r.siteSections, says: { title: `${v.label}: ${r.title}`, ...ORIGIN[v.id], read: r.createdAt, ...(v.free && !v.country ? {} : { place: home.countries.find(c => c.code === r.input.locationCode)?.label }) }, downloadCsv: ctx.downloadCsv, csvName: `${v.id}-${r.title}-${t.id}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 80),
        ...(t.opens ? { onOpen: (x: string) => show(t.opens!.table, x) } : {}),
        ...(t.keywords ? { bar: saveBar(t, r) } : t.domains ? { bar: rivalBar(t, r) } : t.contacts ? { bar: contactBar(t, r) } : {}),
      });
    };
    out.querySelectorAll<HTMLElement>('.r-tab').forEach(b => { b.onclick = () => show(b.dataset.t!); });
    const firstFull = p.tables.find(t => t.rows.length) ?? p.tables[0];
    if (firstFull) show(firstFull.id);
    out.querySelector<HTMLButtonElement>('[data-again]')!.onclick = again;
    out.querySelector<HTMLButtonElement>('[data-all]')?.addEventListener('click', e => void excelStored(e.currentTarget as HTMLButtonElement, 'result', r.id));
    out.querySelector<HTMLButtonElement>('[data-del]')!.onclick = () => {
      if (!window.confirm('Delete this saved result? Lists made from it stay.')) return;
      void call('research_delete', { id: r.id }).then(async () => { await refreshHome(); go(href({ view: v.id })); }).catch(e => toast(errText(e), 'warn'));
    };
    const al = out.querySelector<HTMLElement>('#rAlert'); if (al) drawAlerts(al, r);
    const watch = out.querySelector<HTMLButtonElement>('[data-watch]');
    if (watch) watch.onclick = () => { watch.disabled = true; void call('portfolio_add_domain', { domain: r.title, location: r.input.locationCode }).then(() => { watch.textContent = 'Watched'; toast(`${r.title} is in All domains. Its history starts with the next refresh.`); }).catch(e => { watch.disabled = false; toast(errText(e), 'warn'); }); };
  }

  /** Judging is Claude's part, in chat; sending new ones on a timer is off until an address is given. */
  function drawAlerts(el: HTMLElement, r: SavedResult & { payload: Payload }): void {
    const t = r.payload.tables.find(x => x.id === 'stories'), at = (k: string): number => t?.columns.findIndex(c => c.key === k) ?? -1, top = (t?.rows ?? []).slice(0, 12);
    el.innerHTML = `${top.length ? `<div class="chart-card"><h2>Which are worth it?</h2><div class="hint">Claude reads and judges, you decide.</div>${askChip(`Which of these stories could we add something real to? Read each one first. For the best three, say what we know that others do not, who would use it, and how long it stays news. Say so if none fits. ${top.map(x => `"${x[0]}" (${x[at('from')]}${String(x[at('link')]).length < 160 ? `, ${x[at('link')]}` : ''})`).join('; ')}`, 'Ask Claude:')}</div>` : ''}
      <div class="chart-card"><h2>Send me new ones</h2><div class="hint">Runs this search again on a timer and posts only new stories to an address of yours. Works with Slack, Discord and anything that accepts a webhook. Free. It reads your feeds and the official newsrooms, not Google News, and needs this computer to be on.</div>
      ${home.alerts.length ? `<div class="findings-table"><table><thead><tr><th>Search</th><th>How often</th><th>Goes to</th><th>Next</th><th>Last time</th><th data-nosort></th></tr></thead><tbody>${home.alerts.map(a => `<tr><td>${esc(a.title)}</td><td>Every ${esc(a.every)}</td><td>${esc(a.host)}</td><td>${fmtDate(a.nextAt)}</td><td>${a.lastAt ? `${fmtDate(a.lastAt)}. ${esc(a.lastResult ?? '')}` : 'Not yet'}</td><td><button type="button" class="link-btn" data-stop="${a.id}">Stop</button></td></tr>`).join('')}</tbody></table></div>` : ''}
      <form class="sp-form"><div class="sp-grid"><div class="sp-field"><label for="alHook">Webhook address</label><input class="field-in" id="alHook" type="url" placeholder="https://" autocomplete="off"></div><div class="sp-field"><label for="alEvery">How often</label><select class="field-in" id="alEvery"><option value="day">Every day</option><option value="week">Every week</option></select></div></div>
      <div class="sp-foot"><button class="btn-primary">Start</button><button type="button" class="btn" data-test>Send a test</button><span class="set-error" role="alert"></span></div></form></div>`;
    const f = el.querySelector('form')!, hook = f.querySelector('input')!, msg = f.querySelector<HTMLElement>('.set-error')!;
    const then = async (p: Promise<{ alerts?: Home['alerts'] }>, said: string): Promise<void> => { msg.textContent = ''; try { const x = await p; toast(said); if (x.alerts) { home.alerts = x.alerts; drawAlerts(el, r); } } catch (e) { msg.textContent = errText(e); } };
    f.onsubmit = e => { e.preventDefault(); void then(call('alert_save', { resultId: r.id, every: f.querySelector('select')!.value, webhook: hook.value }), 'Started.'); };
    f.querySelector<HTMLButtonElement>('[data-test]')!.onclick = () => void then(call('alert_test', { webhook: hook.value }), 'Test sent.');
    el.querySelectorAll<HTMLButtonElement>('[data-stop]').forEach(b => { b.onclick = () => void then(call('alert_delete', { id: Number(b.dataset.stop) }), 'Stopped.'); });
  }

  const saveBar = (t: ResultTable, r: SavedResult & { input: Input }): { html: string; wire: (b: HTMLElement, ticked: () => (string | number | null)[][]) => void } => ({
    html: `<select class="field-in" aria-label="Save to">${`<option value="">New list</option>`}${home.lists.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select><input class="field-in" aria-label="Name of the new list" maxlength="100" value="${esc(r.title.slice(0, 100))}"><button type="button" class="btn-primary">Save to a list</button>`,
    wire: (bar, ticked) => {
      const sel = bar.querySelector('select')!, name = bar.querySelector('input')!, b = bar.querySelector('button')!;
      sel.onchange = () => { name.hidden = !!sel.value; };
      b.onclick = () => {
        const k = t.columns.findIndex(c => c.key === 'keyword'), keywords = ticked().map(x => x[k]).filter(x => x != null);
        b.disabled = true;
        void call('research_list_add', { keywords, resultId: r.id, ...(sel.value ? { listId: Number(sel.value) } : { name: name.value, siteUrl: r.input.siteUrl ?? null, locationCode: r.input.locationCode }) })
          .then(async x => {
            const extra = [x.already ? `${x.already} were already there` : '', x.over ? `${x.over} did not fit: a list holds 2,000` : ''].filter(Boolean).join(', ');
            toast(`${fmtNum(x.added)} saved to ${x.name}${extra ? ` (${extra})` : ''}.`, x.over ? 'warn' : 'ok');
            await refreshHome();
            sel.innerHTML = `<option value="">New list</option>${home.lists.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}`;
            sel.value = String(x.listId); name.hidden = true; b.disabled = false;
            let open = bar.querySelector<HTMLAnchorElement>('.r-link');
            if (!open) { open = document.createElement('a'); open.className = 'r-link'; bar.appendChild(open); }
            open.href = href({ list: x.listId }); open.textContent = `Open ${x.name}`;
          }).catch(e => { b.disabled = false; toast(errText(e), 'warn'); });
      };
    },
  });
  const rivalBar = (t: ResultTable, r: SavedResult & { input: Input }): ReturnType<typeof saveBar> => ({
    html: `<button type="button" class="btn-primary" data-gap>Compare keywords</button>${home.sites.some(s => s.domain === r.title) ? '<button type="button" class="btn" data-keep>Add to the site profile</button>' : ''}`,
    wire: (bar, ticked) => {
      const picked = (): string[] => { const k = t.columns.findIndex(c => c.key === 'domain'); return ticked().map(x => String(x[k])); };
      bar.querySelector<HTMLButtonElement>('[data-gap]')!.onclick = () => { const p = picked(); if (p.length > 4) { toast('Choose up to 4 sites to compare.', 'warn'); return; } go(href({ view: 'gap', domain: r.title, rivals: p.join(',') })); };
      const keep = bar.querySelector<HTMLButtonElement>('[data-keep]'), s = home.sites.find(x => x.domain === r.title);
      if (keep && s) keep.onclick = () => void call('save_site_profile', { siteUrl: s.siteUrl, profile: { competitors: [...new Set([...s.competitors, ...picked()])] } }).then(async () => { await refreshHome(); toast(`Added to the profile of ${s.domain}.`); }).catch(e => toast(errText(e), 'warn'));
    },
  });

  let lastOutreach = 0; // the list saved to last, so the next table goes to the same one
  const contactBar = (t: ResultTable, r: SavedResult & { input: Input }): ReturnType<typeof saveBar> => ({
    html: `<select class="field-in" aria-label="Save to"><option value="">New outreach list</option>${home.outreach.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select><input class="field-in" aria-label="Name of the new list" maxlength="100" value="${esc(r.title.slice(0, 100))}"><button type="button" class="btn-primary">Save to outreach list</button>`,
    wire: (bar, ticked) => {
      const sel = bar.querySelector('select')!, name = bar.querySelector('input')!, b = bar.querySelector('button')!;
      sel.onchange = () => { name.hidden = !!sel.value; };
      if (home.outreach.some(l => l.id === lastOutreach)) { sel.value = String(lastOutreach); name.hidden = true; }
      b.onclick = () => {
        b.disabled = true;
        void call('outreach_add', { names: ticked().map(x => String(x[0])), resultId: r.id, table: t.id, ...(sel.value ? { listId: Number(sel.value) } : { name: name.value }) }).then(async x => {
          toast(`${fmtNum(x.added)} saved to ${x.name}${x.already ? ` (${x.already} were already there)` : ''}.${x.never ? ` ${x.never} left out: marked never contact.` : ''}`);
          await refreshHome();
          sel.innerHTML = `<option value="">New outreach list</option>${home.outreach.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}`;
          sel.value = String(lastOutreach = x.listId); name.hidden = true; b.disabled = false;
          let open = bar.querySelector<HTMLAnchorElement>('.r-link');
          if (!open) { open = document.createElement('a'); open.className = 'r-link'; bar.appendChild(open); }
          open.href = href({ outreach: x.listId }); open.textContent = `Open ${x.name}`;
        }).catch(e => { b.disabled = false; toast(errText(e), 'warn'); });
      };
    },
  });

  // ── A saved list ──
  async function openList(id: number, tab = 'groups'): Promise<void> {
    const my = ++turn;
    setTitle('Saved list'); drawNav('lists');
    if (!root.querySelector(`[data-list="${id}"]`)) root.innerHTML = '<div class="state">Loading...</div>';
    let d: ListView;
    try { d = await call('research_list', { id }); } catch (e) { if (my === turn) root.innerHTML = `<div class="state error-state">${esc(errText(e))}</div>`; return; }
    if (my === turn) drawList(d, d.clusters.length ? tab : 'keywords');
  }
  function drawList(d: ListView, tab: string): void {
    const my = turn, l = d.list, total = d.keywords.reduce((s, k) => s + (k.volume ?? 0), 0), measured = d.keywords.filter(k => k.volume != null).length;
    setTitle(l.name);
    const edit = async (e: object, to = tab): Promise<void> => { try { const n = await call('research_list_edit', { id: l.id, edit: e }); await refreshHome(); if (my === turn) drawList(n, n.clusters.length ? to : 'keywords'); } catch (err) { toast(errText(err), 'warn'); } };
    const how = !l.groupedBy ? '' : l.groupedBy === 'words' ? `Grouped by wording and your own ranking pages, ${fmtDate(l.groupedAt)}` : `Grouped by shared Google results (${l.groupedBy.slice(-1)} or more in common), ${fmtDate(l.groupedAt)}`;
    const loose = d.keywords.filter(k => k.clusterId == null).length;
    root.innerHTML = `<div data-list="${l.id}"><div class="r-head"><div><h2>${esc(l.name)}</h2><span class="muted">${esc(l.siteUrl?.replace(/^sc-domain:/, '') ?? 'No site')}, ${esc(home.countries.find(c => c.code === l.locationCode)?.label ?? '')}</span></div><div class="r-go"><button type="button" class="btn" data-rename>Rename</button>${canExcel() ? '<button type="button" class="btn" data-all title="One Excel workbook, a tab for each table">Download everything</button>' : ''}<button type="button" class="link-btn" data-del>Delete list</button></div></div>
      <div class="kpis r-facts">${[fact({ label: 'Keywords', value: d.keywords.length, kind: 'num' }), fact({ label: 'Searches a month, together', value: measured ? total : null, kind: 'num', note: measured && measured < d.keywords.length ? `${measured} of ${d.keywords.length} measured` : 'Similar searches are often counted in each other' }), fact({ label: 'Groups', value: d.clusters.length || 'Not grouped', kind: 'num' }), fact({ label: 'Groups that need a new page', value: d.clusters.length ? d.clusters.filter(c => !c.page).length : null, kind: 'num' })].join('')}</div>
      <div class="chart-card"><h2>Group these keywords</h2><div class="hint">A group is a set of searches one page can answer. ${esc(how)}${loose && d.clusters.length ? `. ${loose} ${loose === 1 ? 'keyword is' : 'keywords are'} not in a group: group again to place ${loose === 1 ? 'it' : 'them'}` : ''}${how ? '.' : ''}</div>
        <div class="r-ways"><div><b>By Google's results</b><span class="sp-help">Two searches go together when Google answers them with the same pages. The more reliable way.</span><div class="r-go"><select class="field-in" aria-label="How alike" data-strict><option value="3">3 results in common</option><option value="4"${l.groupedBy === 'google-4' ? ' selected' : ''}>4 results in common, smaller groups</option></select><button type="button" class="btn-primary" data-serp>Check the price</button></div></div>
        <div><b>By wording</b><span class="sp-help">Searches that share most of their words, or that your site already answers with one page.</span><div class="r-go"><button type="button" class="btn" data-words>Group for free</button></div></div>
        <div><b>New figures</b><span class="sp-help">Volume, difficulty and reason for searching, for every keyword in the list.</span><div class="r-go"><button type="button" class="btn" data-measure>Check the price</button></div></div></div><div class="r-quote" aria-live="polite"></div></div>
      <div class="chart-card"><div class="r-tabs" role="tablist">${d.clusters.length ? `<button type="button" role="tab" class="r-tab" data-t="groups">Groups and pages <span class="r-tabn">${d.clusters.length}</span></button>` : ''}<button type="button" role="tab" class="r-tab" data-t="keywords">Keywords <span class="r-tabn">${d.keywords.length}</span></button></div><div id="rTable" role="tabpanel"></div></div></div>`;
    const quoteEl = root.querySelector<HTMLElement>('.r-quote')!, $ = (s: string): HTMLButtonElement => root.querySelector<HTMLButtonElement>(s)!;
    const paid = async (args: object, to: string): Promise<void> => {
      quoteEl.innerHTML = '<p class="muted">Working out the price...</p>';
      const done = async (): Promise<void> => { await refreshHome(); if (my === turn) await openList(l.id, to); };
      try { const q = await call('research_list_quote', { id: l.id, ...args }); if (my !== turn) return; if (q.usd === 0) await runQuote(quoteEl, q, done, () => my === turn); else showQuote(quoteEl, q, done, () => my === turn); } catch (e) { quoteEl.innerHTML = `<p class="set-error" role="alert">${esc(errText(e))}</p>`; }
    };
    $('[data-serp]').onclick = () => void paid({ job: 'group', strict: root.querySelector<HTMLSelectElement>('[data-strict]')!.value === '4' }, 'groups');
    $('[data-measure]').onclick = () => void paid({ job: 'measure' }, tab);
    $('[data-words]').onclick = () => { $('[data-words]').disabled = true; void call('research_list_group', { id: l.id }).then(async n => { await refreshHome(); if (my === turn) drawList(n, 'groups'); }).catch(e => { toast(errText(e), 'warn'); $('[data-words]').disabled = false; }); };
    $('[data-rename]').onclick = () => { const n = window.prompt('Name of the list', l.name); if (n?.trim()) void edit({ rename: n }); };
    $('[data-del]').onclick = () => { if (window.confirm(`Delete "${l.name}" and its ${d.keywords.length} keywords? This cannot be undone.`)) void call('research_list_delete', { id: l.id }).then(async () => { await refreshHome(); go(href({ view: 'lists' })); }).catch(e => toast(errText(e), 'warn')); };
    root.querySelector<HTMLButtonElement>('[data-all]')?.addEventListener('click', e => void excelStored(e.currentTarget as HTMLButtonElement, 'list', l.id));
    const file = l.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60) || 'list';
    const show = (t: string): void => {
      tab = t;
      root.querySelectorAll<HTMLElement>('.r-tab').forEach(b => { const on = b.dataset.t === t; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); });
      const el = root.querySelector<HTMLElement>('#rTable')!;
      if (t === 'groups') groupsTable(el); else keywordsTable(el);
    };
    const groupName = new Map(d.clusters.map(c => [c.id, c.name]));
    const groupsTable = (el: HTMLElement): void => {
      const inGroup = (id: number): ListView['keywords'] => d.keywords.filter(k => k.clusterId === id);
      const sum = (ks: ListView['keywords']): number | null => (ks.some(k => k.volume != null) ? ks.reduce((s, k) => s + (k.volume ?? 0), 0) : null);
      const best = (ks: ListView['keywords']): number | null => { const p = ks.map(k => k.position).filter((x): x is number => x != null); return p.length ? Math.min(...p) : null; };
      const rows = d.clusters.map(c => ({ c, ks: inGroup(c.id) })).sort((a, b) => (sum(b.ks) ?? -1) - (sum(a.ks) ?? -1));
      const short = (u: string): string => { try { const x = new URL(u); return x.pathname === '/' ? x.hostname : x.pathname; } catch { return u; } };
      const target = l.siteUrl?.replace(/^sc-domain:/, '') ?? 'my site';
      // Every address offered: the page in use is always one of them.
      const options = (c: ListView['clusters'][number]): string => { const all = [...new Set([...(c.page ? [c.page] : []), ...c.choices.map(x => x.page)])]; return `<option value=""${c.page ? '' : ' selected'}>A new page</option>${all.map(u => `<option value="${esc(u)}"${u === c.page ? ' selected' : ''}>${esc(short(u))}</option>`).join('')}<option value="?">Another address...</option>`; };
      el.innerHTML = `<div class="rt-tools"><span class="rt-dl">${canExcel() ? '<button type="button" class="link-btn" data-xl>Download Excel</button>' : ''}<button type="button" class="link-btn rt-csv">Download CSV</button></span></div><div class="findings-table r-groups"><table><thead><tr><th>Group</th><th class="num">Keywords</th><th class="num">Searches a month</th>${d.ownData ? '<th class="num">Your best position</th>' : ''}<th>Page to answer it</th><th data-nosort>Outline</th></tr></thead><tbody>${rows.map(({ c, ks }) => `<tr data-c="${c.id}"><td><button type="button" class="link-btn r-open" aria-expanded="false">${esc(c.name)}</button></td><td class="num">${ks.length}</td><td class="num">${sum(ks) == null ? '-' : fmtNum(sum(ks)!)}</td>${d.ownData ? `<td class="num">${best(ks) ?? '-'}</td>` : ''}<td data-sort="${esc(c.page ?? '')}"><select class="field-in" aria-label="Page for ${esc(c.name)}">${options(c)}</select>${c.page ? `<span class="sp-help">${esc(BASIS_LABEL[c.basis] ?? '')}</span>` : ''}</td><td><button type="button" class="ask-copy" data-ask-copy="${esc(briefFor(c.name, ks, c.page, target))}">Copy for Claude</button></td></tr>
        <tr class="fi-detail-row" hidden><td colspan="${d.ownData ? 6 : 5}"><div class="r-in">${ks.map(k => `<a class="r-link" href="${esc(link('keyword', k.keyword))}">${esc(k.keyword)}</a>`).join('')}</div></td></tr>`).join('')}</tbody></table></div>`;
      el.querySelectorAll<HTMLButtonElement>('.r-open').forEach(b => { b.onclick = () => { const x = b.closest('tr')!.nextElementSibling as HTMLElement; x.hidden = !x.hidden; b.setAttribute('aria-expanded', String(!x.hidden)); }; });
      el.querySelectorAll<HTMLSelectElement>('tr[data-c] select').forEach(s => { s.onchange = () => {
        const clusterId = Number(s.closest('tr')!.dataset.c);
        let page: string | null = s.value || null;
        if (page === '?') { page = window.prompt('Page address', l.siteUrl?.startsWith('sc-domain:') ? `https://${target}/` : l.siteUrl ?? 'https://'); if (!page) { drawList(d, 'groups'); return; } }
        void edit({ assign: { clusterId, page } }, 'groups').then(() => { if (my === turn && !root.querySelector(`[data-c="${clusterId}"] option[selected]`)) drawList(d, 'groups'); });
      }; });
      const groupHead = ['Group', 'Keyword', 'Searches a month', 'Difficulty (0-100)', 'Your position', 'Page to answer it', 'Why this page'];
      const groupRows = (): unknown[][] => rows.flatMap(({ c, ks }) => ks.map(k => [c.name, k.keyword, k.volume, k.difficulty, k.position, c.page ?? 'A new page', BASIS_LABEL[c.basis] ?? '']));
      el.querySelector<HTMLButtonElement>('[data-xl]')?.addEventListener('click', e => void excelTable(e.currentTarget as HTMLButtonElement, () => ({ title: `${l.name}: groups`, ...LIST_SAYS, read: l.updatedAt, tables: [{ name: 'Groups', about: 'Every keyword under its group, with the page to answer it.', columns: groupHead.map((label, i) => ({ label, kind: [2, 3, 4].includes(i) ? 'num' : i === 5 ? 'url' : 'text' })), rows: groupRows() }] })));
      el.querySelector<HTMLButtonElement>('.rt-csv')!.onclick = () => void ctx.downloadCsv(`${file}-groups.csv`, [groupHead, ...groupRows()]);
    };
    const keywordsTable = (el: HTMLElement): void => {
      const t: ResultTable = { id: 'list', label: 'Keywords', keywords: true, facet: 'tags', empty: 'This list is empty.', columns: [{ key: 'keyword', label: 'Keyword', kind: 'keyword' }, { key: 'volume', label: 'Searches a month', kind: 'num' }, { key: 'difficulty', label: 'Difficulty (0-100)', kind: 'num' }, { key: 'intent', label: 'Reason for searching', kind: 'text' }, { key: 'cpc', label: 'Cost per click', kind: 'money' },
        ...(d.ownData ? [{ key: 'pos', label: 'Your position', kind: 'position' as const }, { key: 'page', label: 'Your page', kind: 'url' as const }] : []), { key: 'group', label: 'Group', kind: 'text' }, { key: 'tags', label: 'Tags', kind: 'text' }],
        rows: d.keywords.map(k => [k.keyword, k.volume, k.difficulty, k.intent, k.cpc, ...(d.ownData ? [k.position, k.page] : []), k.clusterId != null ? groupName.get(k.clusterId) ?? null : null, k.tags.join(', ') || null]) };
      drawTable(el, t, { href: link, csvName: file, downloadCsv: ctx.downloadCsv, says: { title: l.name, ...LIST_SAYS, read: l.updatedAt, place: home.countries.find(c => c.code === l.locationCode)?.label }, bar: {
        html: `<input class="field-in" aria-label="Tag" placeholder="Tag" maxlength="40"><button type="button" class="btn" data-tag>Add tag</button><button type="button" class="btn" data-untag>Remove tag</button>${d.clusters.length ? `<select class="field-in" aria-label="Move to group">${d.clusters.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select><button type="button" class="btn" data-move>Move to group</button>` : ''}<button type="button" class="btn" data-remove>Remove from list</button>`,
        wire: (bar, ticked) => {
          const ks = (): string[] => ticked().map(r => String(r[0])), tag = (): string => bar.querySelector('input')!.value;
          bar.querySelector<HTMLButtonElement>('[data-tag]')!.onclick = () => void edit({ tag: { keywords: ks(), tag: tag(), on: true } }, 'keywords');
          bar.querySelector<HTMLButtonElement>('[data-untag]')!.onclick = () => void edit({ tag: { keywords: ks(), tag: tag(), on: false } }, 'keywords');
          bar.querySelector<HTMLButtonElement>('[data-remove]')!.onclick = () => { if (window.confirm(`Remove ${ks().length} from this list?`)) void edit({ remove: ks() }, 'keywords'); };
          const mv = bar.querySelector<HTMLButtonElement>('[data-move]');
          if (mv) mv.onclick = () => void edit({ move: { keywords: ks(), clusterId: Number(bar.querySelector('select')!.value) } }, 'keywords');
        } } });
    };
    root.querySelectorAll<HTMLElement>('.r-tab').forEach(b => { b.onclick = () => show(b.dataset.t!); });
    show(tab);
  }
  const briefFor = (name: string, ks: ListView['keywords'], page: string | null, target: string): string => `${askClaudePrompt.articleBrief(name, target)} It must answer these searches: ${ks.slice(0, 15).map(k => k.keyword).join(', ')}${ks.length > 15 ? ` and ${ks.length - 15} more in my saved list` : ''}. ${page ? `It is for the existing page ${page}: say what to change.` : 'It is a new page: suggest an address and title.'}`;

  route();
}
