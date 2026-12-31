// fix_finding through the check registry (one case per Fix generator, plus hand-off, stale and Fix guidance), against a seeded temp DB.
// Run: node scripts/probe-fixfinding.mjs
import { tmpdir } from 'node:os';
import path from 'node:path';
import { rmSync } from 'node:fs';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { fixFinding } from '../dist/audit/engine.js';

const dbPath = path.join(tmpdir(), `sac-fixfinding-${process.pid}.db`);
rmSync(dbPath, { force: true });
const wrap = new AuditDatabase(dbPath);
const db = wrap.db;

// ── Seed ──────────────────────────────────────────────────────────────────
wrap.upsertProperty('sc-domain:example.com', 'https://www.example.com');

db.prepare(`INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status) VALUES ('c1','https://www.example.com','example.com','completed')`).run();

const insPage = db.prepare(`INSERT INTO pages (crawl_id,url,url_key,status_code,indexable,inlink_count,title,h1,meta_description,og_tags,json_ld,content_type,redirects)
  VALUES (@crawl_id,@url,@url_key,@status_code,@indexable,@inlink_count,@title,@h1,@meta_description,@og_tags,@json_ld,@content_type,@redirects)`);
const pages = [
  { url: 'https://www.example.com/', url_key: 'https://www.example.com/', status_code: 200, indexable: 1, inlink_count: 40, title: 'Example Co — Widgets', h1: 'Example Co', meta_description: 'We make widgets.', og_tags: '{"og:image":"https://www.example.com/logo.png"}', json_ld: null },
  { url: 'https://www.example.com/blog/best-widgets', url_key: 'https://www.example.com/blog/best-widgets', status_code: 200, indexable: 1, inlink_count: 0, title: 'Best Widgets 2026', h1: 'The Best Widgets of 2026', meta_description: 'Our pick of widgets.', og_tags: '{"og:image":"/widgets.jpg"}', json_ld: null },
  { url: 'https://www.example.com/products/blue-widget', url_key: 'https://www.example.com/products/blue-widget', status_code: 200, indexable: 1, inlink_count: 12, title: 'Blue Widget', h1: 'Blue Widget', meta_description: 'A blue widget.', og_tags: '{"og:image":"https://www.example.com/blue.jpg"}', json_ld: null },
  { url: 'https://www.example.com/products/blue-widgets', url_key: 'https://www.example.com/products/blue-widgets', status_code: 404, indexable: 0, inlink_count: 3, title: null, h1: null, meta_description: null, og_tags: null, json_ld: null },
  { url: 'https://www.example.com/widgets', url_key: 'https://www.example.com/widgets', status_code: 200, indexable: 1, inlink_count: 25, title: 'Widgets', h1: 'All Widgets', meta_description: 'Browse widgets.', og_tags: null, json_ld: null },
  // redirect-chain: the final page of a 2-hop chain, keyed by itself (pages.redirects).
  { url: 'https://www.example.com/new-widgets', url_key: 'https://www.example.com/new-widgets', status_code: 200, indexable: 1, inlink_count: 2, title: 'New Widgets', h1: 'New Widgets', meta_description: null, og_tags: null, json_ld: null,
    redirects: JSON.stringify([{ from: 'https://www.example.com/a', to: 'https://www.example.com/b', status: 301 }, { from: 'https://www.example.com/b', to: 'https://www.example.com/new-widgets', status: 301 }]) },
  // redirect-to-non-indexable: a canonical page crawled on the apex host, so its real URL differs from its (www-form) key.
  { url: 'https://example.com/widgets-canonical', url_key: 'https://www.example.com/widgets-canonical', status_code: 200, indexable: 1, inlink_count: 5, title: 'Widgets (canonical)', h1: 'Widgets', meta_description: null, og_tags: null, json_ld: null },
].map(p => ({ crawl_id: 'c1', redirects: null, ...p, content_type: p.status_code === 200 ? 'text/html; charset=utf-8' : null }));
const tx = db.transaction(rs => rs.forEach(r => insPage.run(r)));
tx(pages);

// links: home → products/blue-widget (so it's already linking — should be excluded as donor)
db.prepare(`INSERT INTO links (crawl_id,source_url,source_key,target_url,target_key,is_internal) VALUES ('c1','https://www.example.com/','https://www.example.com/','https://www.example.com/products/blue-widget','https://www.example.com/products/blue-widget',1)`).run();

// audit run + findings
db.prepare(`INSERT INTO audit_runs (run_id, crawl_id, scope, started_at) VALUES ('r1','c1','core',datetime('now'))`).run();
const insF = db.prepare(`INSERT INTO findings (run_id,check_id,category,severity,url_key,evidence) VALUES (@run_id,@check_id,@category,@severity,@url_key,@evidence)`);
const findings = [
  { check_id: 'missing-structured-data', category: 'schema', severity: 'low', url_key: 'https://www.example.com/blog/best-widgets', evidence: '{}' },
  { check_id: 'broken-internal-links', category: 'crawlability', severity: 'crit', url_key: 'https://www.example.com/products/blue-widgets', evidence: '{"status":404,"linkingPages":3}' },
  { check_id: 'striking-distance', category: 'merged', severity: 'high', url_key: 'https://www.example.com/blog/best-widgets', evidence: '{"query":"best widgets","position":12.4,"impressions":340}' },
  { check_id: 'missing-title', category: 'onpage', severity: 'crit', url_key: 'https://www.example.com/products/blue-widgets', evidence: '{}' },
  // 5: redirect-chain on the chain's final page; 6: redirect-chain whose chain is gone (stale)
  { check_id: 'redirect-chain', category: 'crawlability', severity: 'med', url_key: 'https://www.example.com/new-widgets', evidence: '{"hops":2}' },
  { check_id: 'redirect-chain', category: 'crawlability', severity: 'med', url_key: 'https://www.example.com/gone-chain', evidence: '{"hops":2}' },
  // 7: internal-links-to-redirects on a hop source (/a, recorded on /new-widgets' chain); 8: one with no recorded destination
  { check_id: 'internal-links-to-redirects', category: 'crawlability', severity: 'med', url_key: 'https://www.example.com/a', evidence: '{"linkingPages":4}' },
  { check_id: 'internal-links-to-redirects', category: 'crawlability', severity: 'med', url_key: 'https://www.example.com/unrecorded', evidence: '{"linkingPages":1}' },
  // 9: invalid-schema on a page gone from the crawl (stale); 10: missing-required-fields on a crawled page
  { check_id: 'invalid-schema', category: 'schema', severity: 'high', url_key: 'https://www.example.com/not-crawled', evidence: '{"issues":[]}' },
  { check_id: 'missing-required-fields', category: 'schema', severity: 'med', url_key: 'https://www.example.com/products/blue-widget', evidence: '{"issues":[{"type":"Product","detail":"missing offers","fields":["offers"]}]}' },
  // 11: orphan-with-impressions whose query is boolean search syntax (unusable as anchor text)
  { check_id: 'orphan-with-impressions', category: 'merged', severity: 'high', url_key: 'https://www.example.com/products/blue-widget', evidence: JSON.stringify({ query: '"blue widget" OR (widget -red)', impressions: 90 }) },
  // 12: ipr-bleed-by-status on the same dead target broken-internal-links flags
  { check_id: 'ipr-bleed-by-status', category: 'crawlability', severity: 'high', url_key: 'https://www.example.com/products/blue-widgets', evidence: '{"status":404,"linkingPages":3,"wastedIpr":7.5}' },
  // 13: redirect-to-non-indexable landing on a canonicalised page; 14: landing on a 404; 15: canonical page not crawled (stale)
  { check_id: 'redirect-to-non-indexable', category: 'crawlability', severity: 'high', url_key: 'https://www.example.com/old-widgets', evidence: JSON.stringify({ source: 'https://www.example.com/old-widgets', finalUrl: 'https://www.example.com/widgets-variant', finalStatus: 200, finalReason: 'canonicalised', finalCanonicalisesTo: 'https://www.example.com/widgets-canonical' }) },
  { check_id: 'redirect-to-non-indexable', category: 'crawlability', severity: 'high', url_key: 'https://www.example.com/old-blue', evidence: JSON.stringify({ source: 'https://www.example.com/old-blue', finalUrl: 'https://www.example.com/products/blue-widgets', finalStatus: 404, finalReason: 'http-404' }) },
  { check_id: 'redirect-to-non-indexable', category: 'crawlability', severity: 'high', url_key: 'https://www.example.com/old-gone', evidence: JSON.stringify({ source: 'https://www.example.com/old-gone', finalUrl: 'https://www.example.com/variant-gone', finalStatus: 200, finalReason: 'canonicalised', finalCanonicalisesTo: 'https://www.example.com/not-crawled' }) },
  // 16: the final page canonicalises back to the redirecting URL (a loop); 17: the canonical page is itself a 404
  { check_id: 'redirect-to-non-indexable', category: 'crawlability', severity: 'high', url_key: 'https://www.example.com/old-loop', evidence: JSON.stringify({ source: 'https://www.example.com/old-loop', finalUrl: 'https://www.example.com/loop-variant', finalStatus: 200, finalReason: 'canonicalised', finalCanonicalisesTo: 'https://www.example.com/old-loop' }) },
  { check_id: 'redirect-to-non-indexable', category: 'crawlability', severity: 'high', url_key: 'https://www.example.com/old-dead-canonical', evidence: JSON.stringify({ source: 'https://www.example.com/old-dead-canonical', finalUrl: 'https://www.example.com/dead-variant', finalStatus: 200, finalReason: 'canonicalised', finalCanonicalisesTo: 'https://www.example.com/products/blue-widgets' }) },
].map(f => ({ run_id: 'r1', ...f }));
db.transaction(rs => rs.forEach(r => insF.run(r)))(findings);

// ── Exercise ────────────────────────────────────────────────────────────────────────────────────────────────────
const getF = id => db.prepare('SELECT check_id, url_key, evidence FROM findings WHERE id = ?').get(id);
let pass = 0, fail = 0;
const check = (name, cond, detail) => { if (cond) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`FAIL  ${name} :: ${detail}`); } };

// ── Through the check registry (what fix_finding calls) ───────────────────────
// Mirrors fix_finding: the Finding row is looked up here, the Check writes the fix.
// The fixture keys are www-form, so the property is the www URL-prefix one (internal-links-to-redirects re-keys hops with its host form).
const SITE = 'https://www.example.com/';
const viaCheck = (id, redirectFormat = 'htaccess') => {
  const f = getF(id);
  return fixFinding(f.check_id, { urlKey: f.url_key, evidence: JSON.parse(f.evidence || '{}') }, { db, siteUrl: SITE }, { redirectFormat });
};

// 5) redirect-chain → collapse every hop straight to the final URL
{
  const r = viaCheck(5);
  console.log('\n[5] redirect-chain → registry', JSON.stringify(r));
  check('redirect-chain: kind redirect', r?.kind === 'redirect', r?.kind);
  check('redirect-chain: one rule per hop, to the final path', JSON.stringify(r?.fix?.rules) === JSON.stringify(['RedirectMatch 301 ^/a/?$ /new-widgets', 'RedirectMatch 301 ^/b/?$ /new-widgets']), JSON.stringify(r?.fix?.rules));
  check('redirect-chain: finalUrl and chain carried', r?.fix?.finalUrl === 'https://www.example.com/new-widgets' && r?.fix?.chain?.length === 2, JSON.stringify(r?.fix));
  check('redirect-chain: no handOff/stale on a generated fix', !r?.handOff && !r?.stale, JSON.stringify(r));
  const ng = viaCheck(5, 'nginx');
  check('redirect-chain: nginx format honoured', ng?.fix?.rules?.[0] === 'rewrite ^/a/?$ /new-widgets permanent;', JSON.stringify(ng?.fix?.rules));
}

// 6) redirect-chain whose chain is gone → Stale finding
{
  const r = viaCheck(6);
  console.log('\n[6] redirect-chain (chain gone) → registry', JSON.stringify(r));
  check('stale: kind explanation', r?.kind === 'explanation', r?.kind);
  check('stale: carries a stale reason', /no longer present/.test(r?.stale?.reason ?? ''), JSON.stringify(r?.stale));
  check('stale: carries the Fix guidance', r?.fix?.explanation === 'Collapse to a single hop to the final URL.' && r?.fix?.fixType === 'automated', JSON.stringify(r?.fix));
  check('stale: no handOff', !r?.handOff, JSON.stringify(r?.handOff));
}

// 2b) broken-internal-links → fuzzy 301 to the closest live, indexable page
{
  const r = viaCheck(2);
  console.log('\n[2b] broken-internal-links → registry', JSON.stringify(r));
  check('broken-internal-links: kind redirect', r?.kind === 'redirect', r?.kind);
  const lines = r?.fix?.rule?.split('\n') ?? [];
  check('broken-internal-links: a guess, with its rule commented out', r?.fix?.suggested === 'https://www.example.com/products/blue-widget' && r?.fix?.score >= 0.6 && lines.every(l => l.startsWith('# ')) && lines.at(-1) === '# RedirectMatch 301 ^/products/blue-widgets/?$ /products/blue-widget', JSON.stringify(r?.fix));
  const ng = viaCheck(2, 'nginx');
  check('broken-internal-links: nginx format honoured', ng?.fix?.rule?.endsWith('# rewrite ^/products/blue-widgets/?$ /products/blue-widget permanent;'), ng?.fix?.rule);
}

// 4) a Check with no Fix generator → its Fix guidance, no hand-off, not stale
{
  const r = viaCheck(4);
  console.log('\n[4] missing-title (no generator) → registry', JSON.stringify(r));
  check('no generator: kind explanation', r?.kind === 'explanation', r?.kind);
  check('no generator: the Check\'s Fix guidance', typeof r?.fix?.explanation === 'string' && r?.fix?.title && r?.fix?.fixType, JSON.stringify(r?.fix));
  check('no generator: no hand-off, not stale', !r?.handOff && !r?.stale, JSON.stringify(r));
}

// 12) ipr-bleed-by-status → the broken-internal-links generator: fuzzy 301 off the dead target
{
  const r = viaCheck(12);
  console.log('\n[12] ipr-bleed-by-status → registry', JSON.stringify(r));
  check('ipr-bleed: kind redirect', r?.kind === 'redirect', r?.kind);
  check('ipr-bleed: fuzzy 301 to the closest live, indexable page', r?.fix?.suggested === 'https://www.example.com/products/blue-widget' && r?.fix?.rule?.endsWith('# RedirectMatch 301 ^/products/blue-widgets/?$ /products/blue-widget'), JSON.stringify(r?.fix));
}

// 13-15) redirect-to-non-indexable: direct 301 to the canonical's real URL, hand-off on a 404, stale when the canonical isn't crawled
{
  const r = viaCheck(13);
  console.log('\n[13] redirect-to-non-indexable (canonicalised) → registry', JSON.stringify(r));
  check('non-indexable canonicalised: kind redirect', r?.kind === 'redirect', r?.kind);
  check('non-indexable canonicalised: 301 to the canonical page\'s real URL, not its key', r?.fix?.suggested === 'https://example.com/widgets-canonical' && r?.fix?.rule === 'RedirectMatch 301 ^/old-widgets/?$ /widgets-canonical', JSON.stringify(r?.fix));
  const h = viaCheck(14);
  console.log('[14] redirect-to-non-indexable (404) → registry', JSON.stringify(h));
  check('non-indexable 404: hand-off, kind explanation', h?.kind === 'explanation' && typeof h?.handOff?.reason === 'string' && !h?.stale, JSON.stringify(h));
  check('non-indexable 404: carries the Fix guidance, no fuzzy guess', h?.fix?.title === 'Redirect lands on a non-indexable page' && h?.fix?.fixType === 'per-page' && !h?.fix?.rule, JSON.stringify(h?.fix));
  const s = viaCheck(15);
  console.log('[15] redirect-to-non-indexable (canonical not crawled) → registry', JSON.stringify(s));
  check('non-indexable canonical missing: stale, kind explanation', s?.kind === 'explanation' && typeof s?.stale?.reason === 'string' && !s?.handOff, JSON.stringify(s));
  const l = viaCheck(16);
  console.log('[16] redirect-to-non-indexable (canonical is the redirecting URL) -> registry', JSON.stringify(l));
  check('non-indexable canonical loop: hand-off, no self-redirect rule', l?.kind === 'explanation' && typeof l?.handOff?.reason === 'string' && !l?.stale && !l?.fix?.rule, JSON.stringify(l));
  const d = viaCheck(17);
  console.log('[17] redirect-to-non-indexable (canonical page is a 404) -> registry', JSON.stringify(d));
  check('non-indexable dead canonical: hand-off, no rule to a dead page', d?.kind === 'explanation' && typeof d?.handOff?.reason === 'string' && !d?.stale && !d?.fix?.rule, JSON.stringify(d));
}

// 7) internal-links-to-redirects → 301 to the recorded real destination (never fuzzy)
{
  const r = viaCheck(7);
  console.log('\n[7] internal-links-to-redirects → registry', JSON.stringify(r));
  check('links-to-redirects: links to edit, not a rule', r?.kind === 'link-edits' && !r?.fix?.rule, r?.kind);
  check('links-to-redirects: recorded destination used verbatim', r?.fix?.changeLinkTo === 'https://www.example.com/new-widgets' && Array.isArray(r?.fix?.on), JSON.stringify(r?.fix));
  const none = viaCheck(8);
  check('links-to-redirects: no recorded destination → no guessed target', none?.kind === 'explanation' && !!none?.stale, JSON.stringify(none));
}

// 1b) missing-structured-data → JSON-LD filled from the crawled page
{
  const r = viaCheck(1);
  console.log('\n[1b] missing-structured-data → registry', r?.kind, r?.fix?.type);
  check('json-ld: kind json-ld', r?.kind === 'json-ld', r?.kind);
  check('json-ld: Article, headline from h1', r?.fix?.type === 'Article' && r?.fix?.jsonLd?.headline === 'The Best Widgets of 2026', JSON.stringify(r?.fix?.jsonLd));
  check('json-ld: relative og:image absolutised', r?.fix?.jsonLd?.image === 'https://www.example.com/widgets.jpg', r?.fix?.jsonLd?.image);
  check('json-ld: todo lists datePublished', r?.fix?.todo?.includes('datePublished'), JSON.stringify(r?.fix?.todo));
  check('json-ld: paste-ready script tag', r?.fix?.scriptTag?.startsWith('<script type="application/ld+json">'), r?.fix?.scriptTag?.slice(0, 40));
}

// 10) missing-required-fields → handed to a person, with the missing fields named
{
  const r = viaCheck(10);
  console.log('\n[10] missing-required-fields → registry', r?.kind, r?.fix?.type);
  check('missing-required-fields: names what to add, and writes no second block', r?.kind === 'explanation' && /Product: add offers/.test(r?.handOff?.reason ?? ''), JSON.stringify(r));
}

// 9) invalid-schema on a page no longer crawled → Stale finding (was an ad-hoc no_page error)
{
  const r = viaCheck(9);
  console.log('\n[9] invalid-schema (page gone) → registry', JSON.stringify(r));
  check('json-ld stale: kind explanation + stale reason', r?.kind === 'explanation' && /holds no such fault for https:\/\/www\.example\.com\/not-crawled/.test(r?.stale?.reason ?? ''), JSON.stringify(r));
  check('json-ld stale: carries the Fix guidance', r?.fix?.title === 'Invalid structured data' && !r?.handOff, JSON.stringify(r?.fix));
}

// 3b) striking-distance with a usable query → the query is the anchor
{
  const r = viaCheck(3);
  console.log('\n[3b] striking-distance → registry', JSON.stringify(r));
  check('striking-distance: kind internal-links', r?.kind === 'internal-links', r?.kind);
  check('striking-distance: anchor is the query', r?.fix?.anchor === 'best widgets', r?.fix?.anchor);
  check('striking-distance: donors, never the receiver', r?.fix?.donors?.length > 0 && !r.fix.donors.some(d => d.donorUrl === 'https://www.example.com/blog/best-widgets'), JSON.stringify(r?.fix?.donors));
}

// 11) orphan-with-impressions with an unusable (boolean) query → H1 as the anchor, never the raw query
{
  const r = viaCheck(11);
  console.log('\n[11] orphan-with-impressions (boolean query) → registry', JSON.stringify(r));
  check('orphan: kind internal-links', r?.kind === 'internal-links', r?.kind);
  check('orphan: unusable query falls back to the H1', r?.fix?.anchor === 'Blue Widget', r?.fix?.anchor);
  check('orphan: a page already linking in is not a donor', !r?.fix?.donors?.some(d => d.donorUrl === 'https://www.example.com/'), JSON.stringify(r?.fix?.donors));
}

wrap.close();
rmSync(dbPath, { force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
