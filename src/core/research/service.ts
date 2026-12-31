/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { googleFromEnv, type Google } from '../googleApi.js';
import { merchantGoogle } from '../keys.js';
import { probeUrls } from '../probeUrls.js';
import { notifyGoogle } from './jobs.js';
import { registerProject, stepFor } from '../MerchantClient.js';
import { randomBytes } from 'node:crypto';
import type { DataForSeoClient } from '../DataForSeoClient.js';
import { itemsOf } from '../dfsTypes.js';
import type { Reader } from '../factCheck.js';
import { suggestPaid, suggestPrice } from './audience.js';
import { corePhrases, suggestFree, varied } from './audienceTerms.js';
import { addContacts, deleteOutreach, editOutreach, outreachList, outreachLists, type ContactEdit, withoutNever } from './outreach.js';
import { decidePaid, readBudget, withLedger, type Budget } from '../paidGate.js';
import { UnansweredError } from '../spendGuard.js';
import { DEFAULT_LOCATION_CODE, LOCATION_LABEL, PortfolioStore } from '../PortfolioStore.js';
import { addNote, deleteNote } from './history.js';
import { saveSections, siteSections } from '../siteSections.js';
import { postIndexNow, readKeyFile, sendIndexNow } from './connections.js';
import { dropUpload, uploadPath } from '../uploads.js';
import { targetForProperty } from '../portfolioTarget.js';
import { getSiteProfile } from '../siteProfile.js';
import { listLocalProperties } from '../properties.js';
import type { WebCallHandlers } from '../webServer.js';
import { addKeywords, editList, groupBy, groupByWords, listKeywords, listView, saveGroups, withSite, type ListEdit } from './lists.js';
import { everywhere, likeness, topIds, type SerpPage } from './serp.js';
import { ResearchStore, type KeywordMetrics } from './store.js';
import { languageFor, type Payload } from './types.js';
import { fetchMetrics, getSerp, keywordData, metricsPrice, plainSerpPrice, type Ask, type PlanLine, type RunCtx, type View } from './base.js';
import { VIEWS } from './views.js';
import { paidOpts, realCtx, runView } from './viewRunner.js';
import { alerts, deleteAlert, saveAlert, send, webhookArg } from './alerts.js';

/**
 * Research from the browser. Nothing paid runs without a quote the user has seen: `research_quote`
 * prices the work and gives a one-use code, and `research_run` takes that code and nothing else, so
 * what runs is what was quoted. The same gate and ledger as the chat tools decide and record it.
 */
const QUOTE_MINUTES = 15;
const KEEP_RUNS = 50;
export const SERP_DAYS = 20;

interface Quote { usd: number; lines: PlanLine[]; note: string; expires: number; work: (ctx: RunCtx) => Promise<{ resultId?: number; listId?: number; lines?: string[]; note?: string }>; fresh: boolean; files?: string[]; after?: (id: number, spent: number) => void }
interface Run { state: 'running' | 'done' | 'failed'; step: string; startedAt: string; spentUsd: number; resultId?: number; listId?: number; lines?: string[]; note?: string; error?: string }

export interface ResearchDeps { dataDir: () => string; dfs?: () => DataForSeoClient | null; /** Stand-ins for tests. */ speed?: RunCtx['speed']; keyFile?: Parameters<typeof sendIndexNow>[0]['read']; indexNow?: Parameters<typeof sendIndexNow>[0]['post']; fetchOwn?: RunCtx['fetchOwn']; botList?: RunCtx['botList']; google?: () => Google | null; reader?: () => Reader | null; score?: RunCtx['score']; embed?: RunCtx['embed']; readPage?: RunCtx['readPage']; visit?: RunCtx['visit']; sources?: () => RunCtx['sources']; post?: typeof send; probe?: typeof probeUrls }

export function researchHandlers(deps: ResearchDeps): WebCallHandlers {
  const { dataDir } = deps;
  /** Tests replace the outside world with functions, which can't be passed to another thread: their reports run on this one. */
  const standIns = (): Partial<RunCtx> | null => {
    const o: Partial<RunCtx> = {
      ...(deps.reader && { reader: deps.reader() }), ...(deps.google && { google: deps.google(), merchant: deps.google() }), ...(deps.sources && { sources: deps.sources() }), ...(deps.visit && { visit: deps.visit, visitOwn: deps.visit }),
      ...(deps.readPage && { readPage: deps.readPage }), ...(deps.score && { score: deps.score }), ...(deps.embed && { embed: deps.embed }), ...(deps.speed && { speed: deps.speed }), ...(deps.fetchOwn && { fetchOwn: deps.fetchOwn }), ...(deps.botList && { botList: deps.botList }),
    };
    return Object.keys(o).length ? o : null;
  };
  const quotes = new Map<string, Quote>(), runs = new Map<string, Run>();
  let store: ResearchStore | null = null, storeDir = '';
  const db = (): ResearchStore => { const d = dataDir(); if (!store || storeDir !== d) { store?.close(); store = new ResearchStore(d); storeDir = d; } return store; };
  const reply = (o: object): Record<string, unknown> => o as Record<string, unknown>;
  const id = (v: unknown): number => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new Error('Nothing chosen.'); return n; };
  const site = (v: unknown): string | null => {
    if (!v) return null;
    if (!listLocalProperties(dataDir()).some(p => p.siteUrl === v)) throw new Error('That site is not in the console.');
    return String(v);
  };
  const market = (v: unknown): { locationCode: number; country: string } => {
    const locationCode = v == null || v === '' ? DEFAULT_LOCATION_CODE : Number(v);
    if (!LOCATION_LABEL[locationCode]) throw new Error('Choose a country from the list.');
    return { locationCode, country: LOCATION_LABEL[locationCode] };
  };

  /** What the user asked, with every field checked against the view: nothing else reaches a paid call. */
  const readAsk = (v: View, a: Record<string, unknown>): Ask => {
    const input = (a.input ?? {}) as Record<string, unknown>;
    const ask: Ask = { siteUrl: site(input.siteUrl), ...market(input.locationCode) };
    if (v.needsSite && !ask.siteUrl) throw new Error('Choose one of your sites first.');
    for (const f of v.fields) {
      const x = input[f.id];
      if (f.kind === 'file') { ask[f.id] = String(x ?? ''); uploadPath(dataDir(), x); }
      else if (f.kind === 'tick') ask[f.id] = x === undefined ? f.on : x === true;
      else if (f.kind === 'choice' && f.saved) { const r = Number(x) > 0 ? db().result(Number(x)) : null, ok = r?.view === f.saved; ask[f.id] = ok ? String(x) : ''; if (ok) { ask[`${f.id}Label`] = r.title; ask[`${f.id}At`] = r.createdAt; } }
      else if (f.kind === 'choice') ask[f.id] = f.options.find(o => o.value === String(x))?.value ?? f.options[0].value;
      else if (f.kind === 'lines') {
        const l = [...new Set((Array.isArray(x) ? x : String(x ?? '').split(/[\n,]/)).map(s => String(s).trim()).filter(Boolean))], most = f.max ?? 50;
        if (f.whole && l.length > most) throw new Error(`"${f.label}" takes ${most.toLocaleString('en-GB')} at most, and this has ${l.length.toLocaleString('en-GB')}. ${f.whole}`);
        ask[f.id] = l.slice(0, v.free ? most : Math.max(50, most)); // a paid view refuses more than its limit itself, so it must see that there were more
        if (l.length > most) ask[`${f.id}Left`] = l.length - most;
      }
      else ask[f.id] = String(x ?? '').trim().slice(0, 200);
    }
    return ask;
  };
  const keyOf = (v: View, a: Ask): string => JSON.stringify([a.locationCode, a.siteUrl, ...v.fields.map(f => { const x = a[f.id]; return typeof x === 'string' ? x.toLowerCase() : x; }),
    // Built from a saved result: another reading of that one is another question.
    ...v.fields.flatMap(f => a[`${f.id}At`] ?? [])]);
  /** What did not fit is said in the report, above its other notes. */
  const leftOut = (v: View, a: Ask): string[] => v.fields.flatMap(f => { const n = a[`${f.id}Left`]; return f.kind === 'lines' && n ? [`${n.toLocaleString('en-GB')} ${n === 1 ? 'line' : 'lines'} of "${f.label}" ${n === 1 ? 'was' : 'were'} left out: this report takes ${(f.max ?? 50).toLocaleString('en-GB')} at most.`] : []; });
  const offer = (q: Omit<Quote, 'expires' | 'usd'>): Record<string, unknown> => {
    const now = Date.now();
    for (const [k, x] of quotes) if (x.expires < now) quotes.delete(k);
    // Rounded up: a quote is a ceiling, and rounding to nearest could put it below the real cost.
    const usd = Math.ceil(q.lines.reduce((s, l) => s + l.usd, 0) * 10000 - 1e-6) / 10000;
    const quoteId = randomBytes(16).toString('hex');
    quotes.set(quoteId, { ...q, usd, expires: now + QUOTE_MINUTES * 60000 });
    return reply({ quoteId, usd, lines: q.lines, budget: readBudget(dataDir()) as Budget, connected: !!deps.dfs?.() });
  };

  const start = (q: Quote, runId: string): void => {
    const run = runs.get(runId)!;
    const dfs = q.usd > 0 ? deps.dfs?.() ?? null : null;
    const go = async (spend: (cost: number, cached: boolean, guess?: boolean) => void): Promise<void> => {
      const paid: RunCtx['paid'] = async (step, call) => {
        // A lookup that wasn't in the quote is a fault in the view, never a silent charge.
        if (!dfs) throw new Error('This needed a paid lookup that was not in the quote, so it was stopped.');
        // A quote is the most a run should cost. A little over is rounding; more means the prices have changed.
        if (run.spentUsd > q.usd * 1.1 + 0.01) throw new Error('This cost more than its quote, so it was stopped. What was read is kept and is not paid for again.');
        run.step = step;
        const r = await call(dfs, paidOpts(q.fresh ? 0 : SERP_DAYS)).catch((e: unknown) => { if (e instanceof UnansweredError) { spend(e.usd ?? 0, false, true); run.spentUsd += e.usd ?? 0; } throw e; });
        spend(r.cost, r.cached); if (!r.cached) run.spentUsd += r.cost || 0;
        return r;
      };
      const say = (step: string): void => { run.step = step; };
      const ctx: RunCtx = {
        ...realCtx(dataDir(), db(), q.fresh ? 0 : SERP_DAYS, { say, paid }),
        ...standIns(),
      };
      Object.assign(run, await q.work(ctx));
    };
    void (async () => {
      try {
        if (q.usd > 0) {
          const portfolio = new PortfolioStore(dataDir());
          try { await withLedger(portfolio.db, { tier: 'research', quotedUsd: q.usd, note: q.note }, go); } finally { portfolio.close(); }
        } else await go(() => { /* free */ });
        if (run.resultId) q.after?.(run.resultId, run.spentUsd);
        run.state = 'done';
      } catch (e) { run.state = 'failed'; run.error = e instanceof Error ? e.message : String(e); }
      finally { q.files?.forEach(f => dropUpload(dataDir(), f)); } // gone whether or not it could be read: a server log holds visitors' addresses
    })();
  };

  return {
    /** Everything the landing page and the forms need. Free. */
    research_home: async () => {
      const store = new PortfolioStore(dataDir());
      let watched: string[];
      try { watched = [...new Set(store.list().filter(d => d.kind === 'watched').map(d => d.domain))]; } finally { store.close(); }
      return reply({
        views: VIEWS.map(({ id: vid, label, question, group, fields, free, needsSite, country }) => ({ id: vid, label, question, group, fields: fields.map(f => (f.kind === 'choice' && f.saved ? { ...f, options: [...f.options, ...db().ofView(f.saved).map(r => ({ value: String(r.id), label: `${r.title} (${r.createdAt.slice(0, 10)})` }))] } : f)), free: !!free, needsSite: !!needsSite, country: !!country })),
        countries: Object.entries(LOCATION_LABEL).map(([code, label]) => ({ code: Number(code), label })),
        sites: listLocalProperties(dataDir()).filter(p => p.gsc && !p.hidden).map(p => {
          const pr = withSite(dataDir(), p.siteUrl, adb => getSiteProfile(adb, p.siteUrl));
          return { siteUrl: p.siteUrl, domain: targetForProperty(p.siteUrl), locationCode: pr?.markets[0] ?? DEFAULT_LOCATION_CODE, competitors: pr?.competitors ?? [], topics: pr?.topics ?? [] };
        }),
        watched, recent: db().recent(), lists: db().lists(), outreach: outreachLists(db()), alerts: alerts(db()), connected: !!deps.dfs?.(), budget: readBudget(dataDir()),
      });
    },
    /** The price, and the saved answer when this was asked before. Spends nothing. */
    research_quote: async (a) => {
      const v = VIEWS.find(x => x.id === a.view);
      if (!v) throw new Error('No such view.');
      const ask = readAsk(v, a), title = v.title(ask), key = keyOf(v, ask), saved = db().findResult(v.id, key), fresh = a.fresh === true;
      if (saved && !fresh && !v.live && !v.fields.some(f => f.kind === 'file')) return reply({ saved });
      const lines = v.plan(ask, { store: db(), maxSerpAgeDays: fresh ? 0 : SERP_DAYS });
      const quoted = offer({
        lines, fresh, note: `${v.label}: ${title}`, files: v.fields.filter(f => f.kind === 'file').map(f => String(ask[f.id])),
        work: async ctx => { const p = await (standIns() ? v.run(ask, ctx) : runView(v.id, ask, ctx)); return { resultId: db().saveResult(v.id, key, title, ask, { ...p, notes: [...leftOut(v, ask), ...p.notes] }, 0) }; },
        after: (rid, spent) => { db().db.prepare('UPDATE research_result SET cost_usd = ? WHERE id = ?').run(spent, rid); },
      });
      return v.seconds ? { ...quoted, seconds: v.seconds(ask, { store: db(), maxSerpAgeDays: fresh ? 0 : SERP_DAYS }) } : quoted;
    },
    /** Searches to study for a topic: the site's own at once and free, and the price of more. */
    research_suggest: async (a) => {
      const input = (a.input ?? {}) as Record<string, unknown>, topic = String(input.topic ?? '').trim().slice(0, 200), siteUrl = site(input.siteUrl), m = market(input.locationCode);
      if (!topic) throw new Error('Type a topic first.');
      const lines = siteUrl ? varied(withSite(dataDir(), siteUrl, adb => suggestFree(adb, siteUrl, topic, corePhrases(topic, []), 300)) ?? [], 25) : [];
      const ask: Ask = { siteUrl, ...m, topic };
      return reply({ lines, more: { ...offer({ fresh: false, note: `Suggested searches: ${topic}`, lines: [{ label: `Searches people make about "${topic}" in ${m.country}`, usd: suggestPrice }], work: async ctx => { const l = varied(await suggestPaid(ask, ctx), 30); return { lines: l, ...(l.length ? {} : { note: 'DataForSEO holds no searches for this. Try a shorter or more common name for the topic.' }) }; } }) } });
    },

    // ── Outreach lists ──
    outreach_list: async (a) => reply(outreachList(db(), id(a.id))),
    outreach_add: async (a) => reply(addContacts(db(), { ...(a.listId ? { listId: id(a.listId) } : { name: String(a.name ?? '') }), resultId: id(a.resultId), table: String(a.table ?? ''), names: (Array.isArray(a.names) ? a.names : []).map(String) })),
    outreach_edit: async (a) => { editOutreach(db(), id(a.id), (a.edit ?? {}) as ContactEdit); return reply(outreachList(db(), id(a.id))); },
    outreach_delete: async (a) => reply({ deleted: deleteOutreach(db(), id(a.id)) }),

    // ── The site's sections ──
    sections_save: async (a) => { const s = site(a.siteUrl); if (!s) throw new Error('Choose one of your sites first.'); return reply({ saved: withSite(dataDir(), s, adb => saveSections(adb.db, String(a.text ?? ''))) }); },

    // ── Notes on the timeline ──
    note_add: async (a) => { const s = site(a.siteUrl); if (!s) throw new Error('Choose one of your sites first.'); addNote(db(), s, a.date, a.text); return reply({ added: true }); },
    note_delete: async (a) => reply({ deleted: deleteNote(db(), site(a.siteUrl) ?? '', id(a.id)) }),

    // ── Story alerts: off until the user makes one, to an address the user gives ──
    alert_save: async (a) => { saveAlert(db(), { resultId: id(a.resultId), every: String(a.every ?? ''), webhook: a.webhook }); return reply({ alerts: alerts(db()) }); },
    alert_test: async (a) => { await (deps.post ?? send)(webhookArg(a.webhook), 'A test from SEO Audit Console. New stories will arrive here.'); return reply({ sent: true }); },
    alert_delete: async (a) => { deleteAlert(db(), id(a.id)); return reply({ alerts: alerts(db()) }); },

    /** Google asks for a person to contact before Merchant Center answers. The user types the address and presses the button. */
    merchant_register: async (a) => {
      const g = deps.google ? deps.google() : merchantGoogle(), email = String(a.email ?? '').trim(), account = String(a.account ?? '');
      if (!g) throw new Error('No Google service account is connected.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.toLowerCase() === g.email.toLowerCase()) throw new Error("Type a person's address: Google does not accept the service account's own.");
      if (!/^\d+$/.test(account)) throw new Error('Nothing chosen.');
      try { await registerProject(g, account, email); } catch (e) { throw new Error(stepFor(e) === 'person' ? 'Google refused: the service account needs the Admin role in this Merchant Center for this one step.' : `Google refused: ${e instanceof Error ? e.message : String(e)}`); }
      return reply({ registered: true });
    },

    /** Tells Google about new and removed job pages: only from a saved result, only when the user has ticked and pressed. */
    jobs_notify: async (a) => {
      if (a.confirm !== true) throw new Error('Tick the box to say these are your job pages.');
      const g = deps.google ? deps.google() : googleFromEnv(), r = db().result(id(a.resultId));
      if (!g) throw new Error('No Google service account is connected.');
      if (!r || r.view !== 'jobs') throw new Error('That result is gone. Build it again.');
      const s = site(r.input.siteUrl)!, host = new URL(s.replace(/^sc-domain:/, 'https://')).hostname;
      return reply(await notifyGoogle({ store: db(), payload: r.payload, google: g, probe: urls => (deps.probe ?? probeUrls)(urls.map(url => ({ url })), host, { followRedirects: false, budgetMs: 90000, concurrency: 2 }) }));
    },

    /** Tells Bing and the others about changed pages: only from a saved result, only when the user has ticked and pressed. */
    indexnow_send: async (a) => {
      if (a.confirm !== true) throw new Error('Tick the box to say you want them told.');
      const r = db().result(id(a.resultId)); if (!r || r.view !== 'tell-bing') throw new Error('That result is gone. Build it again.');
      const s = site(r.input.siteUrl)!, host = new URL(s.replace(/^sc-domain:/, 'https://')).hostname;
      return reply(await sendIndexNow({ store: db(), siteUrl: s, payload: r.payload, read: deps.keyFile ?? readKeyFile, post: deps.indexNow ?? postIndexNow, probe: urls => (deps.probe ?? probeUrls)(urls.map(url => ({ url })), host, { followRedirects: false, budgetMs: 90000, concurrency: 2 }) }));
    },

    /** Runs a quote once. The page's own press of the button is the yes. */
    research_run: async (a) => {
      const qid = String(a.quoteId ?? ''), q = quotes.get(qid);
      if (!q || q.expires < Date.now()) { quotes.delete(qid); throw new Error('This price is out of date. Check the price again.'); }
      if (q.usd > 0) {
        if (!deps.dfs?.()) throw new Error('DataForSEO is not connected, so paid lookups are off. Settings says how to connect it.');
        const d = decidePaid({ quoteUsd: q.usd, confirm: true, overBudget: a.overBudget === true, budget: readBudget(dataDir()) });
        if (d.action === 'over-budget') return reply({ overBudget: true, cap: d.cap, spent: d.spent, usd: q.usd });
      }
      quotes.delete(qid); // used: a second click, or a replayed request, can't pay twice
      const runId = randomBytes(8).toString('hex');
      runs.set(runId, { state: 'running', step: 'Starting', startedAt: new Date().toISOString(), spentUsd: 0 });
      for (const [k, r] of runs) { if (runs.size <= KEEP_RUNS) break; if (r.state !== 'running') runs.delete(k); }
      start(q, runId);
      return reply({ runId });
    },
    research_progress: async (a) => { const r = runs.get(String(a.runId ?? '')); if (!r) throw new Error('That run is no longer known. If it finished, it is under Recent research.'); return reply({ ...r }); },
    research_result: async (a) => { const r = db().result(id(a.id)); if (!r) throw new Error('That result no longer exists.'); const s = site((r.input as Ask).siteUrl); return reply({ ...r, payload: withoutNever(db(), r.payload), siteSections: (s && withSite(dataDir(), s, adb => siteSections(adb.db).sections)) || [] }); },
    research_delete: async (a) => reply({ deleted: db().deleteResult(id(a.id)) }),

    // ── Lists ──
    research_list: async (a) => reply(listView(db(), dataDir(), id(a.id))),
    /** Add keywords to a list, or start one. Figures come from the saved result, not from the page. */
    research_list_add: async (a) => {
      const keywords = (Array.isArray(a.keywords) ? a.keywords : []).map(String);
      if (!keywords.length) throw new Error('Choose some keywords first.');
      const known = new Map<string, Partial<KeywordMetrics>>();
      const from = a.resultId ? db().result(id(a.resultId)) : null;
      for (const t of (from?.payload as Payload | undefined)?.tables ?? []) {
        const at = (k: string): number => t.columns.findIndex(c => c.key === k), k = at('keyword'), f = ['volume', 'difficulty', 'cpc', 'intent'] as const;
        if (k < 0) continue;
        for (const r of t.rows) if (r[k] != null) known.set(String(r[k]).toLowerCase(), Object.fromEntries(f.map(x => [x, at(x) < 0 ? null : r[at(x)]])) as Partial<KeywordMetrics>);
      }
      let listId: number;
      if (a.listId) listId = id(a.listId);
      else {
        const name = String(a.name ?? '').trim().slice(0, 100);
        if (!name) throw new Error('Give the list a name.');
        const m = market(a.locationCode);
        listId = db().createList(name, { siteUrl: site(a.siteUrl), locationCode: m.locationCode, languageCode: languageFor(m.locationCode) });
      }
      const r = addKeywords(db(), listId, keywords.map(k => ({ keyword: k, ...known.get(k.toLowerCase()) })));
      return reply({ listId, name: db().list(listId).name, ...r });
    },
    research_list_edit: async (a) => {
      const listId = id(a.id), edit = (a.edit ?? {}) as ListEdit;
      if (edit.siteUrl) site(edit.siteUrl);
      editList(db(), listId, edit);
      return reply(listView(db(), dataDir(), listId));
    },
    research_list_delete: async (a) => reply({ deleted: db().db.prepare('DELETE FROM research_list WHERE id = ?').run(id(a.id)).changes > 0 }),
    research_list_group: async (a) => { const l = db().list(id(a.id)); groupByWords(db(), dataDir(), l); return reply(listView(db(), dataDir(), l.id)); },
    /** The two paid jobs on a list: grouping by Google's own results, and new figures. */
    research_list_quote: async (a) => {
      const l = db().list(id(a.id)), keywords = listKeywords(db(), l.id).map(k => k.keyword), m = { locationCode: l.locationCode, country: LOCATION_LABEL[l.locationCode] };
      if (!keywords.length) throw new Error('This list is empty.');
      if (a.job === 'group') {
        const need = a.strict === true ? 4 : 3;
        const missing = keywords.filter(k => !db().serp({ keyword: k, locationCode: l.locationCode, languageCode: l.languageCode, depth: 10, complete: false }, SERP_DAYS)).length;
        return { ...offer({
          fresh: false, note: `Group list: ${l.name}`,
          lines: missing ? [{ label: `Google's first page for ${missing.toLocaleString('en-GB')} ${missing === 1 ? 'keyword' : 'keywords'}`, usd: missing * plainSerpPrice }] : [],
          work: async ctx => {
            const pages: { k: string; ids: string[][] }[] = []; let failed = 0, n = 0, last = '';
            for (const k of keywords) {
              n++;
              // One failed page leaves its keyword on its own; the pages already paid for still count.
              try { const s = await getSerp(ctx, m, k, { complete: false, step: `Reading Google's results: ${n} of ${keywords.length}` }); pages.push({ k, ids: topIds(s.page as SerpPage) }); } catch (e) { failed++; last = e instanceof Error ? e.message : String(e); pages.push({ k, ids: [] }); if (failed > 5 && failed === n) throw e; }
            }
            const skip = everywhere(pages.map(p => p.ids));
            const groups = groupBy(pages, (x, y) => likeness(x.ids, y.ids, need, skip));
            saveGroups(db(), dataDir(), l, groups.map(g => g.map(x => x.k)), `google-${need}`);
            return { listId: l.id, ...(failed ? { note: `${failed} of ${keywords.length} results pages could not be read, so those keywords are on their own (${last}).` } : {}) };
          },
        }), seconds: missing * 5 };
      }
      if (a.job === 'measure') {
        return offer({
          fresh: true, note: `New figures: ${l.name}`, lines: [{ label: `Volume and difficulty for ${keywords.length.toLocaleString('en-GB')} keywords`, usd: metricsPrice(keywords.length) }],
          work: async ctx => {
            const put = db().db.prepare('UPDATE research_keyword SET volume = ?, difficulty = ?, cpc = ?, intent = ?, measured_at = ? WHERE list_id = ? AND keyword = ?');
            let got = 0;
            for (let i = 0; i < keywords.length; i += 700) {
              const r = await fetchMetrics(ctx, m, keywords.slice(i, i + 700), 'Looking up volume and difficulty');
              for (const it of itemsOf(r) as any[]) { const k = keywordData(it); got += put.run(k.volume, k.difficulty, k.cpc, k.intent, new Date().toISOString(), l.id, k.keyword).changes; }
            }
            db().touch(l.id);
            return { listId: l.id, ...(got < keywords.length ? { note: `DataForSEO holds no figures for ${keywords.length - got} of these keywords. They keep what they had.` } : {}) };
          },
        });
      }
      throw new Error('No such job.');
    },
  };
}
