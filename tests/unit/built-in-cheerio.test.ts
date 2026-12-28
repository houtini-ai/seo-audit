import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as domhandler from 'domhandler';
import { describe, expect, it } from 'vitest';
import * as adapter from '../../vendor/cheerio/domutils.mjs';
import { load } from '../../src/vendor/cheerio.js';

const root = path.resolve(import.meta.dirname, '../..');
describe('the six helpers cheerio still asks domutils for', () => {
  const el = new domhandler.Element('p', {}, [new domhandler.Text('a')]), text = new domhandler.Text('b'), note = new domhandler.Comment('c'), doc = new domhandler.Document([el]), cdata = new domhandler.CDATA([text]);
  const nodes = { el, text, note, doc, cdata };
  it.each([['isTag', ['el']], ['isText', ['text']], ['isComment', ['note']], ['isDocument', ['doc']], ['isCDATA', ['cdata']], ['hasChildren', ['el', 'doc', 'cdata']]] as const)('%s', (name, yes) => { const f = adapter[name] as (n: unknown) => boolean; expect(Object.entries(nodes).filter(([, n]) => f(n)).map(([k]) => k)).toEqual(yes); });
  it('and domutils itself is all still there', () => { for (const f of ['textContent', 'removeElement', 'uniqueSort', 'existsOne', 'getSiblings', 'isTag']) expect(typeof (adapter as Record<string, unknown>)[f], f).toBe('function'); expect(adapter.textContent(el)).toBe('a'); });
  it('are still needed: when domutils passes them on again, the adapter can go', async () => expect('isTag' in await import('domutils')).toBe(false));
});
describe('the built-in copy', () => {
  it('needs nothing beside it', () => { const js = readFileSync(path.join(root, 'src/vendor/cheerio.js'), 'utf8'); expect([...js.matchAll(/^import .* from ["']([^"']+)["']/gm)].map(m => m[1]).filter(m => !/^node:/.test(m))).toEqual([]); expect(js).not.toMatch(/\brequire\(["'](?!node:)/); });
  it('finds what a selector asks for', () => {
    const $ = load('<!doctype html><html><head><title>T &amp; é</title><meta name=Robots content=noindex></head><body><main><div class="a b"><a href=/1>x</a></div><p>one<p>two<table><tr><td>c</table><select><option selected>o</select></main></body></html>');
    const n = (s: string): number => $(s).length; expect([n('p'), n('div.a > a[href^="/"]'), n('meta[name="robots" i]'), n('p:nth-child(2n)'), n('div:has(a)'), n('p:first-of-type'), n('tbody > tr'), n('main *:not(a):not(p)'), n('a:contains("x")')]).toEqual([2, 1, 1, 1, 1, 1, 1, 7, 1]);
    expect($('title').text()).toBe('T & é'); expect($('a').closest('main').length).toBe(1); expect($('p').map((_, e) => $(e).text()).get()).toEqual(['one', 'two']); expect(() => $('p[')).toThrow();
    $('a').remove(); expect($('div').html()).toBe('');
  });
  it('reads a feed as a feed', () => { const $ = load('<rss><channel><link>https://a.test/</link><item><title><![CDATA[A & B]]></title><pubDate>x</pubDate></item><item><title>C &amp; D</title></item></channel></rss>', { xmlMode: true }); expect($('channel > link').text()).toBe('https://a.test/'); expect($('item > title').map((_, e) => $(e).text()).get()).toEqual(['A & B', 'C & D']); expect($('pubDate').length).toBe(1); });
  it('is quick on what the older parts were slow on', () => { const t = performance.now(), $ = load(`${'<div>'.repeat(20_000)}x`); expect($('p').length).toBe(0); expect($.root().text()).toBe('x'); load(`<p>${'\ud800'.repeat(500_000)}`); expect(performance.now() - t).toBeLessThan(3000); });
});
