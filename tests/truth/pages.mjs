/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */


// PAGE CHECK. A sample of crawled pages is fetched again and read by Chrome's own HTML reader with scripts off, and
// what Chrome finds is held against what the crawl stored.
//   node tests/truth/pages.mjs [--only houtini.com] [--sample 25] [--seed 1]
import { chromium } from 'playwright';
import { arg, open, properties, Report } from './lib.mjs';
import { extractPage } from '../../dist/core/extract.js'; // the value under test

const R = new Report('Pages against their own source'), N = Number(arg('sample') ?? 25); let seed = Number(arg('seed') ?? 1);
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const UA = 'Mozilla/5.0 (compatible; seo-audit-console/0.1; +https://github.com/houtini-ai/seo-audit)';
const squash = s => (s ?? '').replace(/\s+/g, ' ').trim() || null;
/** Everything asked of the page, asked of Chrome. */
const look = () => {
  const all = s => [...document.querySelectorAll(s)].filter(e => !e.parentElement?.closest('noscript')), // a browser with scripts on never draws these
    meta = n => all('meta').filter(m => (m.getAttribute('name') ?? m.getAttribute('property') ?? '').toLowerCase() === n).map(m => m.getAttribute('content'));
  // A block of its own starts a new word; <b> or <span> inside a word does not.
  const INLINE = /^(A|ABBR|B|BDI|BDO|CITE|CODE|DATA|DFN|EM|FONT|I|INS|DEL|KBD|LABEL|MARK|Q|S|SAMP|SMALL|SPAN|STRONG|SUB|SUP|TIME|U|VAR|WBR)$/; let words = '';
  const read = n => { if (n.nodeType === 3) words += n.nodeValue; else if (n.nodeType === 1 && !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/i.test(n.tagName)) { const b = !INLINE.test(n.tagName.toUpperCase()); if (b) words += ' '; for (const c of n.childNodes) read(c); if (b) words += ' '; } }; if (document.body) read(document.body);
  const types = [], blocks = all('script').filter(s => /^application\/ld\+json/i.test((s.type || '').trim())); let broken = 0;
  const walk = o => { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === 'object') { for (const t of [o['@type']].flat()) if (t) types.push(String(t)); Object.values(o).forEach(walk); } };
  for (const b of blocks) try { walk(JSON.parse(b.textContent)); } catch { broken++; }
  const head = s => all(s).filter(e => !e.closest('svg'));
  return {
    title: head('title')[0]?.textContent ?? null, desc: meta('description')[0] ?? null, robots: meta('robots'), viewport: meta('viewport')[0] ?? null, lang: document.documentElement.getAttribute('lang'),
    h1: all('h1')[0]?.textContent ?? null, h1s: all('h1').length, h2s: all('h2').length, canonical: all('link').filter(l => (l.rel || '').toLowerCase().split(/\s+/).includes('canonical')).map(l => l.href),
    hreflang: all('link[hreflang]').filter(l => (l.rel || '').toLowerCase().split(/\s+/).includes('alternate')).length, images: all('img').length, noAlt: all('img').filter(i => !i.hasAttribute('alt')).length, noSize: all('img').filter(i => !i.getAttribute('width')?.trim() || !i.getAttribute('height')?.trim()).length,
    links: all('a[href]').map(a => ({ url: a.href, raw: a.getAttribute('href') })).filter(l => /^https?:/i.test(l.url)), words: words.split(/\s+/).filter(Boolean).length, blocks: blocks.length, raw: blocks.map(b => b.textContent), broken, types: types.sort(), ogTitle: meta('og:title')[0] ?? null, ogImage: meta('og:image')[0] ?? null,
  };
};
const browser = await chromium.launch();
for (const p of properties()) {
  const db = open(p.file), rows = db.prepare("SELECT * FROM pages WHERE status_code IS NOT NULL").all(); if (!rows.length) { db.close(); continue; }
  // Some of every kind: busy and quiet, working and broken.
  const ok = rows.filter(r => r.status_code === 200 && /html/i.test(r.content_type ?? '')), rest = rows.filter(r => !ok.includes(r)), pick = (l, n) => { const c = [...l], o = []; while (c.length && o.length < n) o.push(c.splice(Math.floor(rnd() * c.length), 1)[0]); return o; };
  const sample = [...pick(ok, N), ...pick(rest, Math.ceil(N / 5))]; let read = 0, changed = 0;
  const cx = await browser.newContext({ javaScriptEnabled: false, userAgent: UA });
  const moved = new Set();
  for (let r of sample) {
    let res; try { res = await fetch(r.url, { redirect: 'manual', headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml' }, signal: AbortSignal.timeout(30000) }); } catch (e) { console.log(`${r.url}: could not be fetched (${e.message})`); continue; }
    const at = (w) => `${w}: ${r.url}`; await new Promise(x => setTimeout(x, 250));
    if (res.status === 429 || res.status === 403 || res.status >= 500) { changed++; continue; } // the host's mood, not our reading
    // A redirect is stored under the address it ends at.
    if (res.status >= 300 && res.status < 400) { if (r.status_code < 300) { try { res = await fetch(r.url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) }); } catch { continue; } } else { R.near(p.site, at('status'), r.status_code, res.status); continue; } }
    R.near(p.site, at('status'), r.status_code, res.status); if (res.status !== 200 || !/html/i.test(res.headers.get('content-type') ?? '')) continue;
    const body = Buffer.from(await res.arrayBuffer()), page = await cx.newPage();
    await page.route('**/*', rt => (rt.request().isNavigationRequest() && rt.request().frame() === page.mainFrame() ? rt.fulfill({ status: 200, contentType: res.headers.get('content-type'), body }) : rt.abort()));
    try { await page.goto(res.url || r.url, { waitUntil: 'commit' }); await page.waitForLoadState('domcontentloaded'); } catch { await page.close(); continue; }
    const t = await page.evaluate(look); await page.close(); read++;
    const x = extractPage(new TextDecoder(/charset=([\w-]+)/i.exec(res.headers.get('content-type') ?? '')?.[1] ?? 'utf-8').decode(body), res.url || r.url, new URL(res.url || r.url).hostname, { hostForm: 'asis' }, res.headers.get('x-robots-tag'), res.headers.get('link'));
    const stored = r; r = { url: stored.url, title: x.title, title_length: x.titleLength, meta_description: x.metaDescription, h1: x.h1, h1_count: x.h1Count, h2_count: x.h2Count, lang: x.lang, viewport: x.viewport, canonical_url: x.canonicalUrl, canonical_count: x.canonicalCount, noindex: x.noindex, image_count: x.imageCount, images_without_alt: x.imagesWithoutAlt, images_missing_dimensions: x.imagesMissingDimensions, internal_links: x.internalLinks, external_links: x.externalLinks, word_count: x.wordCount, json_ld: x.jsonLd, og_tags: x.ogTags, hreflang: x.hreflang };
    // What the crawl stored: the same, unless the page has changed since.
    const fresh = Date.now() - Date.parse(`${String(stored.crawled_at).replace(' ', 'T').replace(/Z?$/, 'Z')}`) < 864e5; for (const k of ['title', 'meta_description', 'h1', 'h1_count', 'canonical_url', 'image_count', 'word_count']) { const same = k === 'word_count' ? Math.abs((stored[k] ?? 0) - (r[k] ?? 0)) <= Math.max(10, (r[k] ?? 0) * 0.03) : (stored[k] ?? null) === (r[k] ?? null); if (fresh) R.near(p.site, at(`stored ${k}`), same ? 'same' : stored[k], same ? 'same' : r[k]); else if (!same) moved.add(stored.url); }
    const host = new URL(res.url || r.url).hostname.replace(/^www\./, ''), inside = t.links.filter(l => new URL(l.url).hostname.replace(/^www\./, '') === host);
    R.near(p.site, at('title'), squash(r.title), squash(t.title)); R.near(p.site, at('title length'), r.title_length ?? 0, (squash(t.title) ?? '').length);
    R.near(p.site, at('description'), squash(r.meta_description), squash(t.desc)); R.near(p.site, at('h1'), squash(r.h1), squash(t.h1)); R.near(p.site, at('h1 count'), r.h1_count, t.h1s); R.near(p.site, at('h2 count'), r.h2_count, t.h2s);
    R.near(p.site, at('language'), r.lang || null, t.lang || null); R.near(p.site, at('viewport'), !!r.viewport, !!t.viewport); R.near(p.site, at('canonical'), r.canonical_url || null, t.canonical[0] || null); R.near(p.site, at('canonical count'), r.canonical_count, t.canonical.length);
    R.near(p.site, at('noindex'), !!r.noindex, t.robots.some(x => /noindex|none/i.test(x ?? '')) || /noindex|none/i.test(res.headers.get('x-robots-tag') ?? ''));
    R.near(p.site, at('images'), r.image_count, t.images); R.near(p.site, at('images without alt'), r.images_without_alt, t.noAlt); R.near(p.site, at('images without size'), r.images_missing_dimensions, t.noSize);
    R.near(p.site, at('links inside'), r.internal_links, inside.length, { slack: 0.02, abs: 1 }); R.near(p.site, at('links out'), r.external_links, t.links.length - inside.length, { slack: 0.02, abs: 1 }); R.near(p.site, at('words'), r.word_count, t.words, { slack: 0.02, abs: 5 });
    const held = JSON.parse(r.json_ld || '[]'), ours = []; let bad = 0; const walk = o => { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === 'object') { for (const x of [o['@type']].flat()) if (x) ours.push(String(x)); Object.values(o).forEach(walk); } }; for (const b of held) try { walk(JSON.parse(b)); } catch { bad++; }
    R.near(p.site, at('schema blocks'), held.length, t.blocks); R.near(p.site, at('schema types'), ours.sort().join(','), t.types.join(',')); R.near(p.site, at('schema broken'), bad, t.broken);
    // The markup itself, not just its types; and every link, where it goes and what it says.
    const norm = l => JSON.stringify(l.flatMap(b => { try { return [JSON.parse(b)]; } catch { return []; } })); R.near(p.site, at('schema content'), norm(held), norm(t.raw));
    const keep = l => l.filter(u => !/\/cdn-cgi\//.test(u)).sort().join('\n'), a1 = keep(x.links.map(l => l.targetUrl)), a2 = keep(t.links.map(l => l.url)); R.near(p.site, at('link targets'), a1 === a2 ? 'same' : a1.split('\n').filter(u => !a2.includes(u)).slice(0, 2).join(' ') || 'fewer', a1 === a2 ? 'same' : a2.split('\n').filter(u => !a1.includes(u)).slice(0, 2).join(' ') || 'fewer');
    const og = JSON.parse(r.og_tags || '{}'); R.near(p.site, at('og title'), squash(og['og:title']), squash(t.ogTitle)); R.near(p.site, at('og image'), og['og:image'] || null, t.ogImage || null); R.near(p.site, at('hreflang'), JSON.parse(r.hreflang || '[]').length, t.hreflang);
  }
  await cx.close(); db.close(); console.log(`${p.site}: ${read} pages read, ${changed} refused${moved.size ? `, ${moved.size} have changed since the crawl` : ''}`);
}
await browser.close(); process.exit(R.end() ? 1 : 0);
