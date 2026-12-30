/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type Database from 'better-sqlite3';
import { PortfolioStore } from './PortfolioStore.js';
import { readSchedule } from './portfolioData.js';
import { agreed, fromStored } from './spendGuard.js';

/**
 * The one gate every quoted DataForSEO operation passes. It takes a quote and what the user has
 * agreed to, and answers: ask first, refuse as over the monthly budget, or run. The chat tools and
 * the dashboard's Research section both use it, so a paid run is never decided in two ways.
 *
 * In the chat, asking for a lookup is the yes: it runs and says what it cost. confirm:false gives the price alone.
 * What still stops one is the monthly budget, where the user has set it.
 *
 * Order matters: without a yes the answer is always "ask", whatever the budget says, so a quote is
 * shown even when the budget is used up. The budget is the portfolio's monthly cap, checked against
 * the ledger (portfolio_run), which records what each run really cost.
 */

export interface Budget { cap: number | null; spent: number; /** Agreed for runs still going, beyond what they have spent so far. */ promised?: number }
export interface GateInput { quoteUsd: number; confirm?: boolean; overBudget?: boolean; budget: Budget }
export type GateDecision =
  | { action: 'ask' }
  | { action: 'over-budget'; cap: number; spent: number }
  /** `budgetUsd`: the cap the run itself must keep to; null = none, or the user agreed to go over it. */
  | { action: 'run'; budgetUsd: number | null };

export function decidePaid(q: GateInput): GateDecision {
  // A price that can't be read must never pass as free.
  if (!Number.isFinite(q.quoteUsd) || q.quoteUsd < 0) throw new Error('No price could be worked out for this, so it was not run.');
  if (q.confirm !== true) return { action: 'ask' };
  const { cap } = q.budget, spent = q.budget.spent + (q.budget.promised ?? 0);
  if (cap != null && !q.overBudget && spent + q.quoteUsd > cap + 1e-9) return { action: 'over-budget', cap, spent };
  return { action: 'run', budgetUsd: q.overBudget ? null : cap };
}

export const usd = (v: number | null | undefined): string => (v == null ? '-' : `$${v < 0.1 ? v.toFixed(4) : v.toFixed(2)}`);
export const budgetLine = (b: Budget): string => (b.cap != null ? `Budget: $${b.cap}/month, ${usd(b.spent)} spent so far this month.` : '');

/** A run counts at its quote until it ends, or several started together would each see the same money. A row two hours old belongs to a program that was closed. */
const promised = (db: Database.Database): number => (db.prepare("SELECT COALESCE(SUM(MAX(COALESCE(quoted_usd, 0) - COALESCE(spent_usd, 0), 0)), 0) FROM portfolio_run WHERE status = 'running' AND started_at >= ?").pluck().get(new Date(Date.now() - 2 * 3600000).toISOString()) as number);
/** The monthly cap (null = no schedule, or it is off) and this month's recorded spend. */
export function readBudget(dataDir: string): Budget {
  const st = PortfolioStore.openReadonly(dataDir);
  if (!st) return { cap: null, spent: 0 };
  try { const s = readSchedule(st.db); return { cap: s?.enabled ? s.budgetUsd : null, spent: st.spentThisMonth(), promised: promised(st.db) }; } finally { st.close(); }
}

type ToolReply = { content: { type: 'text'; text: string }[]; structuredContent: Record<string, unknown> };
export const KEPT_NOTE = 'DataForSEO charges it to your own account there. The answer is kept for 20 days, and asking again in that time is free.';

/**
 * The gate for a chat tool: a reply to send back (the quote, or the refusal), or null with the cap
 * to run under. `repeat` names the call that buys it; `cheaper` says how to spend less.
 */
export function gateTool(o: {
  dataDir: string; quoteMd: string; quote: { usd: number }; confirm?: boolean; overBudget?: boolean;
  repeat: string; cheaper: string; structured?: Record<string, unknown>;
}): { reply: ToolReply } | { reply: null; budgetUsd: number | null } {
  const budget = readBudget(o.dataDir);
  const d = decidePaid({ quoteUsd: o.quote.usd, confirm: o.confirm !== false, overBudget: o.overBudget, budget });
  if (d.action === 'run') return { reply: null, budgetUsd: d.budgetUsd };
  const line = budgetLine(budget);
  const head = `${o.quoteMd}${line ? `\n${line}` : ''}`;
  const quote = { ...o.quote, ...o.structured };
  if (d.action === 'ask') {
    return { reply: { content: [{ type: 'text', text: `${head}\n\nThis is the price only: nothing has been spent. To buy it, call ${o.repeat} again without confirm:false.` }], structuredContent: { quote, confirmed: false } } };
  }
  return { reply: {
    content: [{ type: 'text', text: `${head}\n\nNot started: ${usd(d.spent)} spent + ${usd(o.quote.usd)} would exceed the $${d.cap} monthly budget. ${o.cheaper}, or pass overBudget:true only if the user explicitly agrees.` }],
    structuredContent: { quote, confirmed: false, overBudget: true },
  } };
}


/**
 * Run a paid operation with its ledger row: opened before the first call, closed with what was
 * really spent, also when it fails. `spend` is how the operation reports each paid response as it
 * arrives, so money spent before a failure is still recorded.
 */
export async function withLedger<T>(
  db: Database.Database, o: { tier: string; quotedUsd: number; note: string },
  run: (spend: (cost: number, cached: boolean) => void) => Promise<T>,
): Promise<{ value: T; spentUsd: number; cacheHits: number }> {
  const id = db.prepare(`INSERT INTO portfolio_run (started_at, tier, trigger, quoted_usd, status) VALUES (?, ?, 'manual', ?, 'running')`)
    .run(new Date().toISOString(), o.tier, o.quotedUsd).lastInsertRowid;
  let spent = 0, calls = 0, hits = 0;
  const close = (status: string, note: string): void => {
    db.prepare(`UPDATE portfolio_run SET finished_at = ?, status = ?, spent_usd = ?, calls = ?, cache_hits = ?, note = ? WHERE id = ?`)
      .run(new Date().toISOString(), status, spent, calls, hits, note, id);
  };
  try {
    const value = await agreed(() => run((cost, cached) => {
      calls++; if (cached) hits++; else spent += cost || 0;
      db.prepare('UPDATE portfolio_run SET spent_usd = ?, calls = ?, cache_hits = ? WHERE id = ?').run(spent, calls, hits, id);
    }));
    close('completed', o.note);
    return { value, spentUsd: spent, cacheHits: hits };
  } catch (e) {
    close('failed', `${o.note}: ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}`);
    throw e;
  }
}

/** Work the user agreed to, with its row in the ledger. */
export async function buy<T>(dataDir: string, o: { quotedUsd: number; note: string }, work: () => Promise<T>, tell?: (spentUsd: number) => void): Promise<T> {
  const st = new PortfolioStore(dataDir);
  try { const r = await withLedger(st.db, { tier: 'chat', ...o }, spend => agreed(work, spend)); tell?.(r.spentUsd); return r.value; } finally { st.close(); }
}

type Answer = { content: { type: 'text'; text: string }[]; structuredContent?: Record<string, unknown>; [k: string]: unknown };
/**
 * A chat tool that may buy something. From stored answers it just replies. Otherwise it buys what is missing, within
 * the monthly budget, and says what it cost; with confirm:false it gives the price alone. `price` is for tools that make several calls, where the first one missing
 * is not the whole cost. `job` is for tools that hand the work to a job: what to look for among the stored answers,
 * as the job keeps its own row in the ledger.
 */
export function askFirst<A extends object>(o: {
  dataDir: () => string; tool: string; what: (a: A) => string; price?: (a: A) => number; cheaper?: string;
  job?: (a: A) => Promise<unknown>;
}, handler: (a: A) => Promise<Answer>): (a: A) => Promise<any> {
  return async a => {
    const { confirm, overBudget } = a as { confirm?: boolean; overBudget?: boolean };
    const tried = await fromStored<unknown>(() => (o.job ? o.job(a) : handler(a)));
    if (tried.wanted === null) return o.job ? handler(a) : tried.value;
    const first = tried.wanted.reduce((s, w) => s + w.usd, 0), most = Math.ceil(Math.max(first, o.price?.(a) ?? 0) * 10000 - 1e-6) / 10000;
    const gate = gateTool({ dataDir: o.dataDir(), quoteMd: `${o.what(a)} costs up to ${usd(most)}. ${KEPT_NOTE}`, quote: { usd: most }, confirm, overBudget, repeat: o.tool, cheaper: o.cheaper ?? 'Ask for less' });
    if (gate.reply) return gate.reply;
    if (o.job) return handler(a);
    let spentUsd = 0;
    const r = await buy(o.dataDir(), { quotedUsd: most, note: o.tool }, () => handler(a), v => { spentUsd = v; });
    return { ...r, content: [...r.content, { type: 'text' as const, text: `This cost ${usd(spentUsd)}.` }], ...(r.structuredContent ? { structuredContent: { ...r.structuredContent, spentUsd } } : {}) };
  };
}
