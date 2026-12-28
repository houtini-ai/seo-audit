import { describe, expect, it } from 'vitest';
import { AuditDatabase } from '../../src/core/AuditDatabase.js';
import { dbPathFor } from '../../src/core/paths.js';
import { addKeywords, cleanKeyword, editList, groupBy, groupByWords, listView, MAX_LIST, wordOverlap, words } from '../../src/core/research/lists.js';
import { ResearchStore } from '../../src/core/research/store.js';
import { tmpDir } from './tmp.js';

const alike = (a: string, b: string): number => { const o = wordOverlap(words(a), words(b)); return o >= 0.5 ? o : 0; };
describe('grouping', () => {
  it('reads plurals, order and small words as the same search', () => { expect(words('The Shoes for running')).toEqual(new Set(['shoe', 'running'])); expect(words('glass')).toEqual(new Set(['glass'])); expect(wordOverlap(words('running shoes'), words('shoe for running'))).toBe(1); expect(wordOverlap(new Set(), words('a b'))).toBe(0); });
  it('never chains: everything in a group is like everything else in it', () => {
    const g = groupBy(['red shoes', 'red shoes sale', 'shoes sale', 'blue hats'], alike);
    for (const x of g) for (const a of x) for (const b of x) expect(alike(a, b)).toBeGreaterThan(0);
    expect(g.flat().sort()).toEqual(['blue hats', 'red shoes', 'red shoes sale', 'shoes sale']); expect(g.at(-1)).toEqual(['blue hats']);
  });
  it('loses nothing, and needs nothing', () => { expect(groupBy([], alike)).toEqual([]); expect(groupBy(['a', 'b'], () => 0)).toEqual([['a'], ['b']]); });
});
describe('a keyword list', () => {
  const dir = tmpDir('lists'), siteUrl = 'sc-domain:shoes.test', db = new AuditDatabase(dbPathFor(dir, siteUrl));
  db.db.prepare("INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status) VALUES ('c', 'https://shoes.test', 'shoes.test', 'completed')").run();
  db.db.prepare("INSERT INTO pages (crawl_id, url, url_key, status_code, indexable, is_internal, title) VALUES ('c', 'https://shoes.test/running', 'https://shoes.test/running', 200, 1, 1, 'Running shoes | Shop')").run(); db.close();
  const withStore = <T>(f: (s: ResearchStore, id: number) => T): T => { const s = new ResearchStore(dir), id = s.createList('L', { siteUrl, locationCode: 2840, languageCode: 'en' }); try { return f(s, id); } finally { s.close(); } };
  it('keeps one of each, however it is typed, and never a fake zero', () => withStore((s, id) => {
    expect(addKeywords(s, id, [{ keyword: ' Running  Shoes ', volume: 90 }, { keyword: 'running shoes' }, { keyword: '  ' }, { keyword: 'trail shoes' }])).toEqual({ added: 2, already: 1, over: 0 });
    const k = listView(s, dir, id).keywords; expect(k.map(x => [x.keyword, x.volume])).toEqual([['running shoes', 90], ['trail shoes', null]]); expect(k[1].measuredAt).toBeNull(); expect(cleanKeyword(null)).toBe('');
  }));
  it('says how many did not fit', () => withStore((s, id) => expect(addKeywords(s, id, Array.from({ length: MAX_LIST + 5 }, (_, i) => ({ keyword: `k${i}` })))).toEqual({ added: MAX_LIST, already: 0, over: 5 })));
  it('gives each group the page that should answer it, and keeps the page the user chose', () => withStore((s, id) => {
    addKeywords(s, id, ['running shoes', 'best running shoes', 'wool hats'].map((keyword, i) => ({ keyword, volume: 100 - i })));
    expect(groupByWords(s, dir, s.list(id))).toBe(2); const c = listView(s, dir, id).clusters;
    expect(c.map(x => [x.name, x.page, x.basis])).toEqual([['running shoes', 'https://shoes.test/running', 'closest'], ['wool hats', null, 'new']]);
    editList(s, id, { assign: { clusterId: c[1].id, page: 'https://shoes.test/hats' } }); groupByWords(s, dir, s.list(id));
    expect(listView(s, dir, id).clusters[1]).toMatchObject({ page: 'https://shoes.test/hats', basis: 'yours' });
  }));
  it('will not touch another list\'s groups', () => withStore((s, id) => { addKeywords(s, id, [{ keyword: 'a b' }]); groupByWords(s, dir, s.list(id)); const c = listView(s, dir, id).clusters[0].id, other = s.createList('M', { siteUrl: null, locationCode: 2840, languageCode: 'en' }); expect(() => editList(s, other, { assign: { clusterId: c, page: null } })).toThrow(/no longer exists/); }));
});
