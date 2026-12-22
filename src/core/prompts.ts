/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// One source of truth for how the dashboard asks the user to perform an action.
//
// Every "you need more data" dead-end in the dashboard is one of two things:
//   A) an action that has a button in the Actions panel (audit, crawl, GSC sync, URL
//      inspection, agent readiness) — tell the user which button to click, by its label;
//   B) an action that only Claude can do (paid DataForSEO, judgement, portfolio flows) —
//      hand the user a ready-to-paste, natural-language prompt, never an internal tool name.
//
// The UI renders these (src/ui/askClaude.ts); the strings live here so the wording never drifts
// and the server payload (dashboardData.ts) can reference the same labels.

/** The Actions-panel buttons, by their internal key, with the label the user actually sees. */
export const ACTION_LABELS = {
  audit: 'Run audit',
  crawl: 'Crawl',
  sync: 'Sync search data',
  inspect: 'Check indexing',
  readiness: 'Check AI access',
} as const;

export type ActionKey = keyof typeof ACTION_LABELS;

/**
 * The same actions as a request to Claude, for the views with no Actions panel (the in-chat
 * widget, a read-only dashboard). `p` is a property reference (promptTarget(siteUrl)).
 */
export const ACTION_PROMPTS: Record<ActionKey, (p: string) => string> = {
  audit: p => `Run the SEO audit for ${p}.`,
  crawl: p => `Crawl ${p}.`,
  sync: p => `Sync the Search Console data for ${p}.`,
  inspect: p => `Run URL inspection on the top pages of ${p}.`,
  readiness: p => `Check agent readiness for ${p}.`,
};

/** The nicest way to name a property inside a prompt: the bare host, no scheme/prefix/www. */
export function promptTarget(siteUrl: string): string {
  return siteUrl
    .replace(/^sc-domain:/i, '')
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/+$/, '');
}

/**
 * Natural-language prompts to paste into Claude for work the dashboard can't do itself.
 * No tool names: each reads like a request a person would type. `p` is a property reference
 * (pass promptTarget(siteUrl) for the bare host, which reads best).
 */
export const askClaudePrompt = {
  backlinks: (p: string) => `Pull the backlink profile for ${p} and flag any links pointing at dead pages.`,
  linkIntersect: (p: string) => `Find link prospects for ${p}: domains that link to my competitors but not to me.`,
  market: (p: string) => `Size the market for ${p}: total search demand and the share I hold.`,
  competitors: (p: string) => `Show what my competitors rank for that ${p} doesn't, and the nearest page to cover each gap.`,
  ranks: (p: string) => `Track rankings for ${p} and show the rank distribution over time.`,
  recon: (p: string) => `Find the best content opportunities for ${p} and the existing pages to improve.`,
  articleBrief: (topic: string, p: string) => `Research what a great article on "${topic}" should cover for ${p}: study the pages currently ranking for it and give me an outline - the subtopics, questions and entities to include, and how to beat them.`,
  crux: (p: string) => `Pull field Core Web Vitals (CrUX) for ${p}.`,
  relatedTerms: (kw: string) => `Pull related search terms and monthly search volumes for "${kw}".`,
  contentResearch: (kw: string) => `Research "${kw}" for me: the top-ranking videos, the recent news, and the Google Trends interest.`,
  segments: (p: string) => `Add device and country breakdowns to ${p}'s Search Console data.`,
  fix: (p: string) => `Give me a ready-to-apply fix for the top finding on ${p}.`,
  portfolioRefresh: () => `Refresh my portfolio - quote the cost first, then go ahead.`,
  portfolioSchedule: () => `Set up a monthly portfolio refresh on a schedule.`,
} as const;

/** What a finding's "Diagnose with Claude" button copies: the finding, what was measured, and what a useful answer holds. */
export function diagnosePrompt(p: string, f: { title: string; url: string | null; evidence: string[]; clicks?: number | null; impressions?: number | null }): string {
  const atStake = f.clicks != null || f.impressions != null
    ? ` At stake over the last 28 days: ${Math.round(f.clicks ?? 0).toLocaleString('en-GB')} clicks and ${Math.round(f.impressions ?? 0).toLocaleString('en-GB')} impressions.` : '';
  return `Diagnose this SEO finding on ${p} and recommend a fix.\n\n`
    + `Finding: ${f.title}${f.url ? ` - ${f.url}` : ' (site-wide)'}\n`
    + (f.evidence.length ? `What the audit measured: ${f.evidence.join('; ')}.${atStake}\n` : `${atStake.trim()}\n`)
    + `\nUse the data already stored first: the page as crawled, what changed on it between crawls, the searches it ranks for and how they moved, and its internal links and backlinks. Check the live page too. If a paid lookup would settle it, quote the cost and ask me first.\n\n`
    + `Then tell me: the most likely cause and the evidence for it; what you checked and ruled out; the exact change to make, ready to paste where possible; and how and when to check that it worked. Say so if the data can't settle it.`;
}

/** One issue across every page it was found on. */
export function issuePrompt(p: string, title: string, count: number, fix: string, examples: string[]): string {
  return `Fix this on ${p}: ${title} (${count.toLocaleString('en-GB')} found in the latest audit).\n`
    + (fix ? `The audit's advice: ${fix}\n` : '') + (examples.length ? `For example: ${examples.slice(0, 3).join(', ')}\n` : '')
    + `\nRead every finding for this issue from the stored audit. Work out whether they share one cause (a template, a plugin, a setting) or need fixing page by page. Then give me the change to make, ready to paste, for the ten with the most clicks at stake, and tell me which ones to leave alone.`;
}

/** One list from the Crawl tab. */
export function crawlViewPrompt(p: string, group: string, view: string, count: number, examples: string[]): string {
  return `The latest crawl of ${p} found ${count.toLocaleString('en-GB')} under "${group}: ${view}".`
    + (examples.length ? ` For example: ${examples.slice(0, 3).join(', ')}.` : '')
    + ` Read the stored crawl for the full list, tell me whether this is hurting search traffic and on which pages, and give me the fix, ready to paste, in the order to do it. Say so if some of these are fine as they are.`;
}

/** Links lost: which mattered, why they went, and how to win them back. */
export function lostLinksPrompt(p: string, lost: { domain: string; lostDate: string | null }[]): string {
  return `Review the backlinks ${p} has lost: ${lost.slice(0, 15).map(d => `${d.domain}${d.lostDate ? ` (lost ${d.lostDate})` : ''}`).join(', ')}. `
    + `Work out which were worth having, which pages they pointed to and whether those pages still work, and the likely reason each went. For the ones worth winning back, draft a short outreach email. Quote any paid lookup first.`;
}

/** One page as Google's AI features see it: why it is or isn't earning clicks there. */
export function aiPagePrompt(p: string, f: { url: string; aiImpressions: number; aiClicks: number; aiShare: string; ctrOutside: string; days: number }): string {
  return `Look at how ${f.url} on ${p} performs in Google's AI Overviews and AI Mode.\n\n`
    + `Search Console, last ${f.days} days: ${f.aiImpressions.toLocaleString('en-GB')} impressions and ${f.aiClicks.toLocaleString('en-GB')} clicks from AI features (${f.aiShare} of the page's impressions); click-through rate outside AI features ${f.ctrOutside}.\n\n`
    + `Use the stored data first: which searches the page ranks for, what it says and how it is structured. Then tell me whether the AI answer satisfies the reader without a click, what this page could offer that the answer can't, the specific changes to make, and how to check in four weeks whether they worked. Quote any paid lookup before running it.`;
}
