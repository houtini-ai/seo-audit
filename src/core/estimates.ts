/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */
/** What each estimate means, in one place: the "i" beside a figure says the same thing wherever it stands. */
import type { ClickRates } from './clickRates.js';

type Rates = Pick<ClickRates, 'source' | 'from' | 'to' | 'points' | 'byAi'>;
const pct = (r: number): string => `${r * 100 < 1 ? (r * 100).toFixed(1) : Math.round(r * 1000) / 10}%`;
const day = (d: string | null): string => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '');

/** How the usual click rate was found on this site, with its own first-place figures as the example. */
export function usualRateText(r?: Rates | null): string {
  if (!r || r.source !== 'own') return 'An estimate: the share of people who usually click a result in this place, from older published studies. This site has too little search data of its own yet: it takes about 100 clicks over 90 days. Those figures are now often several times too high, because Google\'s own answers take many of the clicks.';
  const first = r.points[0], split = r.byAi.length > 1 ? [...r.byAi].filter(g => g.points[0].measured).sort((a, b) => a.group - b.group) : [];
  return `An estimate from your own results: the share of people who clicked in this place over 90 days (${day(r.from)} to ${day(r.to)}), without searches for your name. Your first place gets ${pct(first.rate)}. The older published figure, used for sites with too little data, is ${pct(first.published)}.`
    + (split.length > 1 ? ` Google's AI answers are taken into account. First place gets ${pct(split[0].points[0].rate)} on pages its AI rarely shows, and ${pct(split[split.length - 1].points[0].rate)} on pages it shows most.` : r.byAi.length ? ' Google\'s AI answers are taken into account: pages its AI shows often are held to a lower rate.' : ' Google\'s AI answers are in that figure, but there is too little data to split them out.');
}
export const gainText = (days: number): string => `An estimate, not a promise. Times shown, multiplied by the usual click rate, less the clicks you had. A search on page two is judged as if it reached 8th place. It covers the last ${days} days.`;
export const AI_TEXT = 'How often Google shows the pages this search lands on inside its AI answers, as a share of all the times it shows them. Measured by Google for each page, not for each search. "Seen" means an AI Overview was on the results page when it was last read here. The more often AI shows a page, the lower the click rate it is held to.';
export const WIKI_TEXT = {
  visits: 'Measured, not estimated: visits to the article from all search engines in one month, from Wikipedia\'s own published figures. They are real clicks on one result, so more people than this search for the subject. Every country is counted together, for one language.',
  next: 'Measured: how many times readers of the article opened this one next, in one month. Wikipedia leaves out pairs opened fewer than 10 times.',
  place3: 'An estimate: how often Google showed you for searches with all of these words, multiplied by the click rate your site usually gets in 3rd place, less the clicks you have now. For one month, from the last 90 days. A dash means you were not shown, or are already in the first three.',
};
