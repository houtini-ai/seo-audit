import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { guidanceReply, replyFor } from '../../src/audit/fixes.js';
import { fixFinding } from '../../src/audit/engine.js';
import { collapseChainRules, generateJsonLd, redirectRule, ruleBetween, suggestInternalLinks, suggestRedirect } from '../../src/generators/index.js';

/** What Apache would do with a generated rule. */
const apache = (rule: string, p: string): string | null => { const m = /^RedirectMatch 301 (\S+) (\S+)$/.exec(rule)!; return new RegExp(m[1]).test(p) ? m[2] : null; };

describe('redirect rules', () => {
  it('match the one path, not its neighbours', () => {
    const r = redirectRule('/a.b+(1)', '/new', 'htaccess');
    expect([apache(r, '/a.b+(1)'), apache(r, '/a.b+(1)/child'), apache(r, '/aXb+(1)'), apache(r, '/x/a.b+(1)')]).toEqual(['/new', null, null, null]);
  });
  it('are written for each server', () => { expect(redirectRule('/a', '/b', 'nginx')).toBe('rewrite ^/a/?$ /b permanent;'); expect(redirectRule('/a', '/b', 'nextjs')).toBe('{ source: "/a", destination: "/b", permanent: true },'); });
  const live = [{ url: 'https://example.com/red-shoes-guide' }, { url: 'https://example.com/hats' }];
  it('use the destination the crawl recorded, however unlike it looks', () => expect(suggestRedirect('https://example.com/red-shoes', live, 'htaccess', 'https://example.com/hats')).toMatchObject({ suggested: 'https://example.com/hats', score: 1 }));
  it('take the page most like a dead one', () => expect(suggestRedirect('https://example.com/red-shoes', live).suggested).toBe('https://example.com/red-shoes-guide'));
  it('give no rule to paste when nothing is close', () => { const r = suggestRedirect('https://example.com/privacy', live); expect(r.suggested).toBeNull(); expect(r.rule).toMatch(/^# no confident match/); });
  const none = (from: string, to: string): string => ruleBetween(from, to, 'htaccess').note ?? 'A RULE';
  it('never redirect the page an address with a query sits on', () => {
    expect(none('https://e.com/?p=123', 'https://e.com/new-post/')).toMatch(/has a query/);
    expect(none('https://e.com/shop?product=old', 'https://e.com/shop/widgets')).toMatch(/every address at \/shop/);
    expect(none('https://e.com/index.php', 'https://e.com/a')).toMatch(/whole site/); expect(none('https://e.com/', 'https://e.com/a')).toMatch(/whole site/);
    const c = collapseChainRules('https://e.com/new-post/', [{ from: 'https://e.com/?p=123', to: 'https://e.com/old-post/' }, { from: 'https://e.com/old-post/', to: 'https://e.com/new-post/' }], 'htaccess');
    expect(c.rules.map(r => [apache(r, '/'), apache(r, '/old-post/'), apache(r, '/old-post')])).toEqual([[null, '/new-post/', '/new-post/']]); expect(c.skipped).toHaveLength(1);
  });
  it('never go round in a circle', () => { for (const [a, b] of [['http://e.com/pricing', 'https://e.com/pricing'], ['https://www.e.com/a', 'https://e.com/a'], ['https://e.com/a/', 'https://e.com/a'], ['https://e.com/caf%C3%A9', 'https://e.com/café']]) expect(none(a, b)).toMatch(/loop/); });
  it('keep the site and the query of the destination', () => { expect(ruleBetween('https://e.com/a', 'https://shop.e.com/b?x=1', 'nginx').rule).toBe('rewrite ^/a/?$ https://shop.e.com/b?x=1 permanent;'); expect(none('https://e.com/a', 'https://e.com/b?x=1&y=2')).toMatch(/"&"/); });
  it('survive odd characters on each server', () => {
    const odd = "https://e.com/it's;a:(b) c";
    expect(ruleBetween(odd, 'https://e.com/x;y$1', 'nginx').rule).toBe(`rewrite "^/it's;a:\\(b\\) c/?$" /x%3By%241 permanent;`);
    const js = ruleBetween(odd, 'https://e.com/d:e', 'nextjs').rule!; expect(new Function(`return ${js.replace(/,$/, '')}`)()).toEqual({ source: "/it's;a\\:\\(b\\) c", destination: '/d%3Ae', permanent: true });
    expect(ruleBetween('https://e.com/caf%C3%A9', 'https://e.com/tea', 'htaccess').rule).toBe('RedirectMatch 301 ^/café/?$ /tea');
  });
  it('are only a commented guess when nobody recorded the destination', () => {
    const r = suggestRedirect('https://example.com/red-shoes', live); expect(r.rule.split('\n').every(l => l.startsWith('# '))).toBe(true); expect(r.note).toMatch(/guess/);
    const other = (a: string, b: string[]): string | null => suggestRedirect(`https://e.com${a}`, [...b, '/about', '/contact', '/blog'].map(p => ({ url: `https://e.com${p}` }))).suggested;
    expect(other('/blog/2019/05/how-to-train-a-puppy', ['/blog/2019/05/tax-return-deadlines'])).toBeNull();
    expect(other('/product/widget-1234', ['/product/widget-1235'])).toBeNull();
    expect(other('/best-laptops-2025', ['/best-laptops-2026'])).toBe('https://e.com/best-laptops-2026');
  });
  it('are not given for a page that may come back', () => {
    const db = new Database(':memory:'); db.exec("CREATE TABLE pages (url TEXT, url_key TEXT, status_code INT, indexable INT); INSERT INTO pages VALUES ('https://e.com/account-help','https://e.com/account-help',200,1)");
    const ask = (s: number) => { db.prepare('INSERT INTO pages VALUES (?,?,?,0)').run(`https://e.com/account-helps${s}`, `https://e.com/account-helps${s}`, s); return fixFinding('broken-internal-links', { urlKey: `https://e.com/account-helps${s}`, evidence: { status: s } }, { db, siteUrl: 'https://e.com/' }, { redirectFormat: 'htaccess' }); };
    expect(ask(500).handOff?.reason).toMatch(/Don't redirect/); expect(ask(403).handOff?.reason).toMatch(/doesn't mean the page has gone/); expect(ask(404).kind).toBe('redirect');
  });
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
    const p = generateJsonLd({ ...page, url_key: 'https://example.com/products/a', og_tags: '{"og:type":"product"}' });
    expect(p.type).toBe('Product'); expect(p.jsonLd.offers).toEqual({ '@type': 'Offer', price: 'TODO', priceCurrency: 'TODO' }); expect(p.todo).toEqual(expect.arrayContaining(['image', 'offers.availability']));
    expect(generateJsonLd({ ...page, url_key: 'https://example.com/shop/mens-shoes', og_tags: 'not json' }).type).toBe('WebPage');
    const o = generateJsonLd({ ...page, url_key: 'https://example.com/' }); expect(o.jsonLd.logo).toBeUndefined(); expect(o.todo).toContain('logo');
  });
  it('is not written over markup that needs correcting', () => {
    const r = fixFinding('missing-required-fields', { urlKey: 'https://e.com/a', evidence: { issues: [{ type: 'Event', detail: 'x', fields: ['location'] }] } }, { db: new Database(':memory:'), siteUrl: 'https://e.com/' }, { redirectFormat: 'htaccess' });
    expect(r.handOff?.reason).toMatch(/Event: add location/);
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
it('an Apache rule is not written for a destination it would encode twice', () => { expect(suggestRedirect('https://example.com/a', [], 'htaccess', 'https://example.com/caf%C3%A9').rule).toMatch(/^# /); expect(suggestRedirect('https://example.com/a', [], 'nginx', 'https://example.com/caf%C3%A9').rule).toMatch(/^rewrite /); });
