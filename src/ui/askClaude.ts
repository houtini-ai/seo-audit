/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Rendering for the two kinds of "do this next" prompt (see src/core/prompts.ts):
//   - clickCta / clickText: point the user at an Actions-panel button by its label.
//   - askChip: hand the user a natural-language prompt for Claude, with one-click Copy.
// The copy and scroll-to-button behaviour is wired once in dashboard.ts (wireAskClaude).

import { ACTION_LABELS, ACTION_PROMPTS, askClaudePrompt, promptTarget, type ActionKey } from '../core/prompts.js';

export { ACTION_LABELS, askClaudePrompt, promptTarget };
export type { ActionKey };

/**
 * Where the page runs decides how a "do this next" for a free action reads:
 *   - 'actions': the browser dashboard with its Actions panel - name the button (it scrolls to it);
 *   - 'ask': no Actions panel but Claude is there (the in-chat widget, a read-only dashboard) - a
 *     prompt for Claude with one-click Copy;
 *   - 'none': an exported report - nothing can be run from it, so only the lead is shown.
 */
export type CtaMode = 'actions' | 'ask' | 'none';
let ctaMode: CtaMode = 'actions';
let ctaTarget = 'this site';
export function setCtaContext(mode: CtaMode, siteUrl?: string): void {
  ctaMode = mode;
  if (siteUrl) ctaTarget = promptTarget(siteUrl) || 'this site';
}
export const getCtaMode = (): CtaMode => ctaMode;

const escHtml = (s: string): string =>
  s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
const escAttr = (s: string): string => escHtml(s).replace(/'/g, '&#39;');

/** The button that does it, right here; where there is no Actions panel, what to ask Claude; in an export, nothing. */
export function ctaButton(key: ActionKey): string {
  if (ctaMode === 'none') return '';
  if (ctaMode === 'ask') { const prompt = ACTION_PROMPTS[key](ctaTarget); return `Ask Claude: <span class="ask-prompt">${escHtml(prompt)}</span> <button type="button" class="ask-copy" data-ask-copy="${escAttr(prompt)}">Copy for Claude</button>`; }
  return `<button type="button" class="btn cta-act" data-cta-act="${key}">${escHtml(ACTION_LABELS[key])}</button>`;
}
/** HTML: what is missing, and the button that fixes it, in one place. */
export const clickCta = (key: ActionKey, lead: string): string => `${escHtml(lead)} ${ctaButton(key)}`.trim();

const ACTION_VERB: Record<ActionKey, string> = { audit: 'run the audit', crawl: 'crawl the site', sync: 'sync Search Console', inspect: 'check indexing', readiness: 'check AI access' };
const ACTION_NEED: Record<ActionKey, string> = { audit: 'an audit', crawl: 'a crawl', sync: 'a Search Console sync', inspect: 'URL inspection', readiness: 'an agent-readiness check' };
/** Plain words, for a tooltip or the middle of a sentence. It names what to do, never a button somewhere else. */
export function actionPhrase(key: ActionKey): string {
  return ctaMode === 'none' ? `needs ${ACTION_NEED[key]}` : ctaMode === 'ask' ? `ask Claude to ${ACTION_VERB[key]}` : ACTION_VERB[key];
}
/** The same as a sentence with a purpose: "Crawl the site to map equity flow". */
export function actionTo(key: ActionKey, purpose: string): string {
  const p = actionPhrase(key);
  return `${p.charAt(0).toUpperCase()}${p.slice(1)} ${purpose}`;
}

/** HTML chip: a natural-language prompt for Claude with a one-click Copy. */
export function askChip(prompt: string, lead = ''): string {
  return (
    '<div class="ask-claude">'
    + (lead ? `<span class="ask-lead">${escHtml(lead)}</span>` : '')
    + `<span class="ask-prompt">${escHtml(prompt)}</span>`
    + `<button type="button" class="ask-copy" data-ask-copy="${escAttr(prompt)}">Copy for Claude</button>`
    + '</div>'
  );
}

/** Just the Copy button (no surrounding chip) - for placing a prompt inline, e.g. per table row. */
export function askButton(prompt: string, label = 'Copy for Claude'): string {
  return `<button type="button" class="ask-copy" data-ask-copy="${escAttr(prompt)}">${escHtml(label)}</button>`;
}
