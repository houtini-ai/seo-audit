import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { guidanceReply, replyFor } from '../../src/audit/fixes.js';
import { collapseChainRules, generateJsonLd, redirectRule, suggestInternalLinks, suggestRedirect } from '../../src/generators/index.js';

/** What Apache would do with a generated rule. */
const apache = (rule: string, p: string): string | null => { const m = /^RedirectMatch 301 (\S+) (\S+)$/.exec(rule)!; return new RegExp(m[1]).test(p) ? m[2] : null; };

describe('redirect rules', () => {
  it('match the one path, not its neighbours', () => {
    const r = redirectRule('/a.b+(1)', '/new', 'htaccess');
    expect([apache(r, '/a.b+(1)'), apache(r, '/a.b+(1)/child'), apache(r, '/aXb+(1)'), apache(r, '/x/a.b+(1)')]).toEqual(['/new', null, null, null]);
  });
  it('are written for each server', () => { expect(redirectRule('/a', '/b', 'nginx')).toBe('rewrite ^/a$ /b permanent;'); expect(redirectRule('/a', '/b', 'nextjs')).toContain("source: '/a', destination: '/b', permanent: true"); });
  const live = [{ url: 'https://example.com/red-shoes-guide' }, { url: 'https://example.com/hats' }];
  it('use the destination the crawl recorded, however unlike it looks', () => expect(suggestRedirect('https://example.com/red-shoes', live, 'htaccess', 'https://example.com/hats')).toMatchObject({ suggested: 'https://example.com/hats', score: 1 }));
  it('take the page most like a dead one', () => expect(suggestRedirect('https://example.com/red-shoes', live).suggested).toBe('https://example.com/red-shoes-guide'));
  it('give no rule to paste when nothing is close', () => { const r = suggestRedirect('https://example.com/privacy', live); expect(r.suggested).toBeNull(); expect(r.rule).toMatch(/^# no confident match/); });
  it('send every hop of a chain straight to the end, and never the end to itself', () => {
    const { rules } = collapseChainRules('https://example.com/c', [{ from: 'https://example.com/a', to: 'https://example.com/b' }, { from: 'https://example.com/b', to: 'https://example.com/c' }, { from: 'http://example.com/c', to: 'https://example.com/c' }], 'htaccess');
    expect(rules.map(r => [apache(r, '/a'), apache(r, '/b')])).toEqual([['/c', null], [null, '/c']]);
  });
});
describe('structured data', () => {
  const page = { url: 'https://example.com/guides/a/', url_key: 'https://example.com/guides/a', title: 'A </script><b>', h1: 'A guide', meta_description: 'About A', og_tags: '{"og:image":"/i.png"}' };
  it('is written from what the page says, with a full image address', () => expect(generateJsonLd(page)).toMatchObject({ type: 'Article', jsonLd: { headline: 'A guide', image: 'https://example.com/i.png', description: 'About A' } }));
  it('says what it does not know, and never makes up a price or an author', () => {
    expect(generateJsonLd(page).todo).toEqual(expect.arrayContaining(['author.name', 'datePublished']));
    const p = generateJsonLd({ ...page, url_key: 'https://example.com/products/a', og_tags: 'not json' });
    expect(p.type).toBe('Product'); expect(p.jsonLd.offers).toMatchObject({ price: 'TODO', priceCurrency: 'TODO' }); expect(p.todo).toContain('image');
  });
  it('cannot close its own script tag', () => {
    const tag = generateJsonLd({ ...page, url_key: 'https://example.com/' }).scriptTag, body = tag.slice(tag.indexOf('>') + 1, tag.lastIndexOf('</script>'));
    expect(body).not.toMatch(/<|>/); expect(JSON.parse(body).name).toBe(page.title);
  });
});
describe('internal links', () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE pages (url TEXT, url_key TEXT, status_code INT, indexable INT, content_type TEXT, ipr REAL, inlink_count INT); CREATE TABLE links (source_key TEXT, target_key TEXT)');
  const add = (p: string, ipr: number, o: { type?: string; status?: number; indexable?: number } = {}): unknown => db.prepare('INSERT INTO pages VALUES (?,?,?,?,?,?,1)').run(`https://e.com${p}`, `https://e.com${p}`, o.status ?? 200, o.indexable ?? 1, o.type ?? 'text/html; charset=utf-8', ipr);
  add('/trail-shoes', 1); add('/trail-guide', 10); add('/home', 90); add('/trail-links-already', 95); add('/trail.pdf', 99, { type: 'application/pdf' }); add('/trail-gone', 99, { status: 404 }); add('/trail-hidden', 99, { indexable: 0 });
  db.prepare('INSERT INTO links VALUES (?,?)').run('https://e.com/trail-links-already', 'https://e.com/trail-shoes');
  it('come from live pages about the same thing that do not link yet', () => expect(suggestInternalLinks(db, 'https://e.com/trail-shoes', 'trail shoes').donors.map(d => d.donorUrl)).toEqual(['https://e.com/trail-guide', 'https://e.com/home']));
});
describe('a fix that cannot be written', () => {
  const def = { fix: 'Do this', fixType: 'automated', title: 'T' };
  it('keeps the advice and says why', () => { expect(replyFor(def, { outcome: 'stale', reason: 'gone' })).toMatchObject({ kind: 'explanation', fix: { explanation: 'Do this' }, stale: { reason: 'gone' } }); expect(replyFor(def, { outcome: 'hand-off', reason: 'choose' }).handOff).toEqual({ reason: 'choose' }); });
  it('is not a dead end for a check it does not know', () => expect((guidanceReply(undefined).fix as { explanation: string }).explanation).toMatch(/manually/));
});
