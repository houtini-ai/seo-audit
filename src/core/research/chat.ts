/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */
import { budgetLine, usd, type Budget } from '../paidGate.js';
import type { WebCallHandlers } from '../webServer.js';
import type { Field, PlanLine } from './base.js';
import type { Cell, Column, Payload } from './types.js';

/**
 * The Research reports in chat. The same handlers the dashboard uses price, run and keep them, so a report
 * run here is under Recent research there. What tells someone outside something (Google, Bing, a webhook)
 * and what needs a file from the user's computer stay on the dashboard.
 */
export interface ResearchArgs {
  action: 'list' | 'run' | 'status' | 'result';
  report?: string; siteUrl?: string; country?: number; input?: Record<string, unknown>; fresh?: boolean;
  quoteId?: string; confirm?: boolean; overBudget?: boolean; runId?: string; id?: number; table?: string; offset?: number; limit?: number;
}
export interface ResearchReply { text: string; data: Record<string, unknown> }
interface Listed { id: string; label: string; question: string; group: string; fields: Field[]; free?: boolean; needsSite?: boolean; country?: boolean }

const ROWS = 15, MOST_ROWS = 200, CELL = 220;
const needsFile = (v: Listed): boolean => v.fields.some(f => f.kind === 'file');
/** A run's place is held this long before the reply says to ask again. */
export const WAIT_MS = 40_000;

const fieldLine = (f: Field): string => {
  const help = 'help' in f && f.help ? ` ${f.help}` : '';
  if (f.kind === 'choice') return `- ${f.id}: ${f.label}. One of ${f.options.map(o => `"${o.value}" (${o.label})`).join(', ') || 'none yet: it needs a saved result first'}.${help}`;
  if (f.kind === 'tick') return `- ${f.id}: ${f.label}. true or false, normally ${f.on}.${help}`;
  if (f.kind === 'file') return `- ${f.id}: a file, which only the dashboard can take.`;
  return `- ${f.id}: ${f.label}. ${f.kind === 'lines' ? 'A list' : 'Text'}, such as ${JSON.stringify(f.kind === 'lines' ? f.example.split('\n') : f.example)}.${help}`;
};
const cell = (v: Cell, c: Column): string => {
  if (v == null || v === '') return '-';
  const s = typeof v === 'number' ? (c.kind === 'money' ? `$${v.toFixed(2)}` : c.kind === 'pct' || c.kind === 'change' ? `${v}%` : String(v)) : v;
  return s.replace(/\s+/g, ' ').replace(/[\\|]/g, '\\$&').slice(0, CELL);
};

export function resultText(r: { id: number; title: string; payload: Payload; createdAt?: string }, o: { table?: string; offset?: number; limit?: number }): ResearchReply {
  const p = r.payload, offset = Math.max(0, o.offset ?? 0), limit = Math.min(MOST_ROWS, Math.max(1, o.limit ?? ROWS));
  const chosen = o.table ? p.tables.filter(t => t.id === o.table) : p.tables;
  if (o.table && !chosen.length) throw new Error(`No table "${o.table}" in this result. It has ${p.tables.map(t => t.id).join(', ') || 'none'}.`);
  const out = [`# ${r.title}`, r.createdAt ? `Worked out ${r.createdAt.slice(0, 16).replace('T', ' ')} UTC. Result ${r.id}.` : `Result ${r.id}.`];
  if (!o.table) {
    if (p.verdict) out.push(`**${p.verdict}**`);
    if (p.facts.length) out.push(p.facts.map(f => `- ${f.label}: ${cell(f.value, { key: '', label: '', kind: f.kind })}${f.note ? ` (${f.note})` : ''}`).join('\n'));
  }
  for (const t of chosen) {
    const rows = t.rows.slice(offset, offset + limit), left = t.rows.length - offset - rows.length;
    out.push(`## ${t.label} (table "${t.id}", ${t.rows.length} rows)${t.about ? `\n${t.about}` : ''}`);
    out.push(rows.length ? [`| ${t.columns.map(c => c.label).join(' | ')} |`, `|${t.columns.map(() => '---').join('|')}|`, ...rows.map(x => `| ${x.map((v, i) => cell(v, t.columns[i])).join(' | ')} |`)].join('\n') : t.empty ?? 'Nothing here.');
    if (left > 0) out.push(`${left} more rows: action "result", id ${r.id}, table "${t.id}", offset ${offset + rows.length}.`);
    const how = t.columns.filter(c => c.explain).map(c => `- ${c.label}: ${c.explain}`);
    if (how.length) out.push(`How the estimates were worked out:\n${how.join('\n')}`);
  }
  if (!o.table) {
    if (p.copy) out.push(`## ${p.copy.label}\n${p.copy.about}\n\n${p.copy.text.slice(0, 6000)}`);
    if (p.notes.length) out.push(`Notes:\n${p.notes.map(n => `- ${n}`).join('\n')}`);
    if (p.indexNow || p.notify || p.register) out.push('Sending anything to Google or Bing is done by the user, with the button on this report in the dashboard.');
  }
  return { text: out.join('\n\n'), data: { id: r.id, verdict: p.verdict ?? null, facts: p.facts, tables: p.tables.map(t => ({ id: t.id, label: t.label, rows: t.rows.length })) } };
}

export async function researchChat(h: WebCallHandlers, a: ResearchArgs, o: { waitMs?: number; pollMs?: number } = {}): Promise<ResearchReply> {
  const call = async <T>(name: string, args: Record<string, unknown> = {}): Promise<T> => await h[name](args) as T;
  const show = async (id: number): Promise<ResearchReply> => resultText(await call('research_result', { id }), a);
  const follow = async (runId: string): Promise<ResearchReply> => {
    const until = Date.now() + (o.waitMs ?? WAIT_MS);
    for (;;) {
      const p = await call<{ state: string; step: string; error?: string; note?: string; resultId?: number; spentUsd: number }>('research_progress', { runId });
      if (p.state === 'failed') throw new Error(`${p.error} ${p.spentUsd ? `${usd(p.spentUsd)} was spent before it stopped.` : 'Nothing was spent.'}`);
      if (p.state === 'done') { const r = p.resultId ? await show(p.resultId) : { text: p.note ?? 'Done.', data: {} }; return { text: `${r.text}\n\n${p.spentUsd ? `This cost ${usd(p.spentUsd)}.` : 'This was free.'}${p.note ? ` ${p.note}` : ''}`, data: { ...r.data, spentUsd: p.spentUsd } }; }
      if (Date.now() >= until) return { text: `Still working: ${p.step}. Ask again in a minute: action "status", runId "${runId}".`, data: { runId, state: 'running', step: p.step } };
      await new Promise(done => setTimeout(done, o.pollMs ?? 700));
    }
  };

  if (a.action === 'status') { if (!a.runId) throw new Error('status needs the runId that run gave.'); return follow(a.runId); }
  if (a.action === 'result') { if (!a.id) throw new Error('result needs an id: action "list" names the saved ones.'); return show(a.id); }

  const runQuote = async (quoteId: string): Promise<ResearchReply> => {
    const r = await call<{ runId?: string; overBudget?: boolean; cap?: number; spent?: number; usd?: number }>('research_run', { quoteId, ...(a.overBudget ? { overBudget: true } : {}) });
    if (r.overBudget) return { text: `Not started: ${usd(r.spent)} spent this month and ${usd(r.usd)} for this would pass the $${r.cap} monthly budget. Call action "run" with quoteId "${quoteId}" and overBudget:true only if the user agrees to go over it.`, data: { overBudget: true, quoteId } };
    return follow(r.runId!);
  };
  if (a.action === 'run' && a.quoteId) return runQuote(a.quoteId);

  const home = await call<{ views: Listed[]; recent: { id: number; view: string; title: string; createdAt: string }[]; connected: boolean }>('research_home');
  const v = a.report ? home.views.find(x => x.id === a.report) : undefined;
  if (a.report && !v) throw new Error(`No report "${a.report}". The reports are ${home.views.map(x => x.id).join(', ')}.`);
  if (!v) {
    if (a.action === 'run') throw new Error('run needs a report: action "list" names them.');
    const groups = [...new Set(home.views.map(x => x.group))];
    return {
      text: [...groups.map(g => `## ${g}\n${home.views.filter(x => x.group === g).map(x => `- **${x.id}** (${x.free ? 'free' : 'paid'}${needsFile(x) ? ', dashboard only: it takes a file' : ''}): ${x.question}`).join('\n')}`),
        home.recent.length ? `## Saved lately\n${home.recent.slice(0, 10).map(r => `- ${r.id}: ${r.view}, ${r.title} (${r.createdAt.slice(0, 10)})`).join('\n')}` : '',
        'Action "list" with a report shows what it needs.'].filter(Boolean).join('\n\n'),
      data: { reports: home.views.map(x => ({ id: x.id, group: x.group, question: x.question, free: !!x.free })), saved: home.recent.slice(0, 10) },
    };
  }
  if (a.action === 'list') return {
    text: `# ${v.label}\n${v.question}\n\n${v.free ? 'Free.' : `Paid: it buys data from DataForSEO when it runs, and says what that cost. confirm:false gives the price alone.${home.connected ? '' : ' DataForSEO is not connected, so it cannot run yet.'}`}\n${v.needsSite ? 'Needs siteUrl.' : 'siteUrl is optional.'}${v.free && !v.country ? '' : ' country is a location code, 2840 (United States) unless given.'}${v.fields.length ? `\n\ninput:\n${v.fields.map(fieldLine).join('\n')}` : '\n\nNo input needed.'}`,
    data: { report: v.id, free: !!v.free, needsSite: !!v.needsSite, fields: v.fields },
  };

  if (needsFile(v)) throw new Error(`"${v.label}" reads a file from the user's computer, so it runs on the dashboard, under Research.`);
  const known = new Set(v.fields.map(f => f.id)), odd = Object.keys(a.input ?? {}).filter(k => !known.has(k));
  if (odd.length) throw new Error(`"${v.label}" has no input called ${odd.join(', ')}. It takes ${[...known].join(', ') || 'none'}.`);
  for (const f of v.fields) {
    const x = a.input?.[f.id]; if (x == null || x === '') continue;
    // Read as the first choice, or cut short, it would buy something that was not asked for.
    if (f.kind === 'choice' && !f.options.some(o => o.value === String(x))) throw new Error(`"${v.label}" can't take ${JSON.stringify(x)} for input.${f.id}. Choose one of ${f.options.map(o => `"${o.value}"`).join(', ') || 'its saved results: there are none yet'}.`);
    const most = f.kind === 'lines' ? Math.max(50, f.max ?? 0) : 0, given = Array.isArray(x) ? x.length : String(x).split(/[\n,]/).filter(l => l.trim()).length;
    if (most && given > most) throw new Error(`"${v.label}" takes ${most} at most for input.${f.id}, and got ${given}.`);
  }
  const empty = v.fields.find(f => 'must' in f && f.must && !String(a.input?.[f.id] ?? '').trim());
  if (empty) throw new Error(`"${v.label}" needs input.${empty.id}: ${empty.label}.`);
  const q = await call<{ saved?: { id: number }; quoteId: string; usd: number; lines: PlanLine[]; budget: Budget; seconds?: number }>('research_quote', { view: v.id, input: { ...a.input, siteUrl: a.siteUrl, locationCode: a.country }, fresh: a.fresh === true });
  if (q.saved) { const r = await show(q.saved.id); return { ...r, text: `${r.text}\n\nThis was asked before, so the saved answer is shown and nothing was spent. fresh:true asks again.` }; }
  if (q.usd > 0 && a.confirm === false) return { // the price alone
    text: [`**${v.label}** would cost up to ${usd(q.usd)}.`, q.lines.map(l => `- ${l.label}: ${usd(l.usd)}`).join('\n'), budgetLine(q.budget), `This is the price only: nothing has been spent. To buy it, call action "run" with quoteId "${q.quoteId}" within 15 minutes.`].filter(Boolean).join('\n\n'),
    data: { quoteId: q.quoteId, usd: q.usd, lines: q.lines, confirmed: false },
  };
  return runQuote(q.quoteId);
}
