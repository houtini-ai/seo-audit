import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AuditDatabase } from '../../src/core/AuditDatabase.js';
import { shortAddress } from '../../src/core/issueText.js';
import { speedCauses } from '../../src/core/speedCauses.js';

const H = 'https://a.test';
function site() {
  const adb = new AuditDatabase(path.join(mkdtempSync(path.join(os.tmpdir(), 'speed-')), 'a.test.db')), db = adb.db;
  const add = (table: string, row: Record<string, unknown>) => { const k = Object.keys(row); db.prepare(`INSERT INTO ${table} (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...Object.values(row)); };
  add('crawl_metadata', { crawl_id: 'c', base_url: H, base_domain: 'a.test', status: 'completed' });
  for (const p of ['/a', '/b']) add('pages', { crawl_id: 'c', url: H + p, url_key: H + p, status_code: 200, content_type: 'text/html', response_time_ms: p === '/a' ? 1900 : 100, bytes: 40_000 });
  return { db, add, close: () => adb.close() };
}
describe('speedCauses', () => {
  it('shortens addresses without hiding whose they are', () => {
    expect(shortAddress('https://www.a.test/x/y.css?ver=3 (2 pages)', 'sc-domain:a.test')).toBe('/x/y.css (2 pages)');
    expect(shortAddress('https://fonts.test/css?family=Open+Sans:400&s=1 (1 page)', 'https://a.test/')).toBe('fonts.test/css (font: Open Sans) (1 page)');
    expect(shortAddress('other.test (4 pages)', 'sc-domain:a.test')).toBe('other.test (4 pages)');
  });
  it('says nothing without a list of the files pages load', () => {
    const s = site(); expect(speedCauses(s.db, null)).toBeNull(); s.close();
  });
  it('names the files, and does not count what the browser may skip', () => {
    const s = site(), res = (o: object) => s.add('page_resources', { crawl_id: 'c', page_key: `${H}/a`, party: 'first', position: 'head', ...o });
    for (const n of [1, 2, 3]) res({ resource_url: `${H}/${n}.css`, type: 'css' });
    res({ resource_url: `${H}/print.css`, type: 'css', media: 'print' });
    res({ resource_url: `${H}/late.js`, type: 'js', is_defer: 1 });
    res({ resource_url: 'https://other.test/x.js', type: 'js', party: 'third', is_async: 1 });
    res({ resource_url: 'https://fonts.test/declared.woff2', type: 'font', party: 'third' });
    const r = speedCauses(s.db, null)!, part = (n: string) => r.parts.find(p => p.part === n);
    expect(part('Files that hold up the first paint')?.found).toContain('waits for 3 stylesheets');
    expect(part('Code from other hosts')?.look).toEqual(['other.test (1 page)']);
    expect(part('Slow answers from the server')?.look).toEqual([`${H}/a (1,900 ms)`]);
    expect(r.pages.find(p => p.page === `${H}/a`)).toMatchObject({ blocking: 3, otherHosts: 1, imageKb: null });
    s.close();
  });
});
