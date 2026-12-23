/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// One audit issue as a GitHub issue. Nothing is sent: it opens GitHub's own "new issue" page with the text
// filled in, for the user to read and submit, or copies the text for any other tracker.
import { esc } from './lib/index.js';
import { copyText, openExternal, toast } from './lib/host-io.js';
import { issueLink, issueText, repoName, type IssueParts } from '../core/issueText.js';

const KEY = (site: string): string => `sac-repo:${site}`;
const stored = (site: string): string => { try { return localStorage.getItem(KEY(site)) ?? ''; } catch { return ''; } };
export async function githubForm(box: HTMLElement, o: Omit<IssueParts, 'site' | 'urls' | 'total'> & { siteUrl: string; pages: () => Promise<{ total: number; urls: (string | null)[] }> }): Promise<void> {
  box.innerHTML = '<p class="muted">Writing it...</p>';
  let p: { total: number; urls: (string | null)[] }; try { p = await o.pages(); } catch (e) { box.innerHTML = `<p class="set-error" role="alert">Couldn't read the pages: ${esc(e instanceof Error ? e.message : String(e))}</p>`; return; }
  const parts: IssueParts = { ...o, site: o.siteUrl.replace(/^sc-domain:|^https?:\/\/|\/$/g, ''), total: p.total, urls: p.urls.filter((u): u is string => !!u) }, uid = `gh${Math.random().toString(36).slice(2, 8)}`;
  box.innerHTML = `<form class="sp-form gh-form"><div class="sp-field"><label for="${uid}t">Issue text</label><textarea class="field-in" id="${uid}t" rows="10" spellcheck="false">${esc(issueText(parts))}</textarea></div>
    <div class="sp-field"><label for="${uid}r">GitHub repository</label><input class="field-in" id="${uid}r" placeholder="owner/name" value="${esc(stored(o.siteUrl))}" autocomplete="off"><span class="sp-help">Opens GitHub with this filled in. You read it and submit it there. If the repository is public, so is the issue.</span></div>
    <div class="sp-foot"><button class="btn-primary">Open in GitHub</button><button type="button" class="btn" data-copy>Copy the text</button><span class="set-error" role="alert"></span></div></form>`;
  const text = box.querySelector('textarea')!, repo = box.querySelector('input')!, err = box.querySelector('.set-error')!;
  box.querySelector<HTMLButtonElement>('[data-copy]')!.onclick = (): void => { void copyText(text.value).then(() => toast('Copied', 'ok')); };
  box.querySelector('form')!.onsubmit = e => {
    e.preventDefault(); const r = repoName(repo.value);
    if (!r) { err.textContent = 'Type it as owner/name, or paste the repository\'s address.'; repo.focus(); return; }
    err.textContent = ''; try { localStorage.setItem(KEY(o.siteUrl), r); } catch { /* asked again next time */ }
    const l = issueLink(r, parts.title, text.value); if (l.cut) { void copyText(text.value); toast('Too long for a link, so the whole text is copied: paste it over what GitHub shows', 'warn'); }
    openExternal(null, l.url);
  };
}
