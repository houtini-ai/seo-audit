import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractPage, MAX_LINKS_PER_PAGE } from '../../src/core/extract.js';
import { loadHtml, withinLimits } from '../../src/core/safeHtml.js';

const root = path.resolve(import.meta.dirname, '../..'), N = 60_000;
const page = (b: string): string => `<!doctype html><html><head><title>A page</title></head><body>${b}</body></html>`;
const read = (b: string) => { const t = performance.now(), x = extractPage(page(b), 'https://e.test/', 'e.test', { hostForm: 'apex' }, null); return { x, ms: performance.now() - t }; };

describe('an ordinary page is not touched', () => {
  const same = (h: string): void => expect(withinLimits(h) === h).toBe(true);
  it('with long lists that have no end tags, drawings, code, comments and untidy tags', () => {
    same(page(`<ul>${'<li>one<p>two'.repeat(3000)}</ul><table>${'<tr><td>a<td>b'.repeat(3000)}</table>`)); same(page(`<svg>${'<path d="M0 0"/><g><circle r=1 /></g>'.repeat(3000)}</svg><p>after`));
    same(page(`<script>const a = '${'<div>'.repeat(2000)}';</script><style>a>b{}</style><!-- ${'<div>'.repeat(2000)} --><p title="a > b" data-x='<div>'>x</p><br/><img src=a>`)); same('a < b and <3 <'); same('');
  });
  it('nor is the dashboard itself, or the readme', () => { for (const f of ['src/ui/dashboard.html', 'README.md']) same(readFileSync(path.join(root, f), 'utf8')); });
});
describe('a page made to hold up the crawl', () => {
  const deep: Record<string, string> = {
    'boxes in boxes': '<div>', 'lists in lists': '<ul><li>', 'tables in tables': '<table><tr><td>', 'bold in bold': '<b><p>', 'drawings': '<svg><g>', 'tags that say they are closed': '<div/>', 'made-up tags': '<x-y>', 'sections, each with text': '<section><p>word</p>',
  };
  for (const [name, tag] of Object.entries(deep)) it(`${name}: read in seconds, and its text kept`, () => { const { x, ms } = read(`${tag.repeat(N)}<p>the end</p>`); expect(ms).toBeLessThan(9000); expect(x.title).toBe('A page'); expect(x.wordCount).toBeGreaterThanOrEqual(2); });
  it('closed properly or not, what comes after is still in place', () => { const $ = loadHtml(page(`${'<div>'.repeat(N)}x${'</div>'.repeat(N)}<main><h1>Here</h1></main>`)); expect($('body > main > h1').text()).toBe('Here'); });
  it('hiding places: comments, drawings, menus and quotes', () => {
    const d = '<div>'.repeat(N); for (const h of [`<!-->${d}-->`, `<!-- a --!>${d}`, `<svg><p>${'<g/>'.repeat(N)}`, `<select><title></select>${d}</title>`, `<select><style></select>${d}</style>`, `<svg><style>${'<g>'.repeat(N)}</style>`, `<select><svg></select>${'<path/>'.repeat(N)}`, `<p a='>${d}`, `<title>${d}`]) {
      const t = performance.now(); try { loadHtml(page(h)); } catch (e) { expect((e as Error).message).toMatch(/too deeply/); } expect(performance.now() - t, h.slice(0, 40)).toBeLessThan(9000);
    }
  });
  it('very wide: links, paragraphs and attributes', () => {
    const links = read(Array.from({ length: N }, (_, i) => `<a href=/p${i}>a</a>`).join('')).x; expect(links.internalLinks).toBe(N); expect(links.links).toHaveLength(MAX_LINKS_PER_PAGE); expect(read('<p>x</p>'.repeat(N)).x.wordCount).toBe(N);
    const { x, ms } = read(`<p ${Array.from({ length: N }, (_, i) => `a${i}="1"`).join(' ')}>kept</p>`); expect(x.wordCount).toBe(1); expect(ms).toBeLessThan(9000);
  });
});
it('every page is parsed through these limits', () => {
  const src = path.join(root, 'src'), bare = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.ts')).flatMap(f => [...readFileSync(path.join(src, f), 'utf8').matchAll(/cheerio\.load\((?!.*xmlMode)(?!'<p><\/p>')[^\r\n]*/g)].map(m => `${f.replace(/\\/g, '/')}: ${m[0]}`));
  expect(bare).toEqual(['core/safeHtml.ts: cheerio.load(withinLimits(html));']);
});
