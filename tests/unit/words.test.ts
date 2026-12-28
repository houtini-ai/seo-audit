import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { CHECKS } from '../../src/audit/checks.js';
import { AuditDatabase } from '../../src/core/AuditDatabase.js';
import { domainPickerOptions, pickerHref } from '../../src/core/domainPicker.js';
import { dbPathFor } from '../../src/core/paths.js';
import { VIEWS } from '../../src/core/research/views.js';
import { tmpDir } from './tmp.js';

describe('text people read', () => {
  it('has no em dash: checks, their fixes, and Research', () => { for (const c of CHECKS) expect(`${c.title} ${c.fix}`, c.id).not.toContain('\u2014'); expect(JSON.stringify(VIEWS)).not.toContain('\u2014'); });
  it('nor advice an older version stored, which is read again as it is written now', () => {
    const file = dbPathFor(tmpDir('words'), 'sc-domain:a.test'), old = [{ id: 'llms-txt', label: 'llms.txt', present: false, detail: 'not found', fix: 'Add /llms.txt \u2014 a plain-text reading list.' }, { id: 'gone', fix: 'One \u2014 two', present: true }];
    new AuditDatabase(file).close(); let db = new Database(file); db.prepare("INSERT INTO agent_readiness (origin, score, level, checks, by_category, checked_at) VALUES ('https://a.test', 1, 'x', ?, '[]', datetime('now'))").run(JSON.stringify(old)); db.close();
    new AuditDatabase(file).close(); db = new Database(file); const now = JSON.parse(db.prepare('SELECT checks FROM agent_readiness').pluck().get() as string); db.close();
    expect(now[0]).toMatchObject({ present: false, detail: 'not found' }); expect(now[0].fix).toMatch(/^Optional: \/llms\.txt/); expect(now[1].fix).toBe('One - two');
  });
});
describe('the domain box', () => {
  const lists = { properties: ['sc-domain:a.test', 'sc-domain:b.test'] }, chosen = (c: object) => domainPickerOptions({ siteUrl: '', ...c }, lists).filter(o => o.selected).map(o => o.label);
  it('names the site Research or Settings is open for', () => { for (const view of ['research', 'settings']) { expect(chosen({ view, forSite: 'sc-domain:b.test' })).toEqual(['sc-domain:b.test']); expect(chosen({ view })).toEqual(['Choose a domain']); } });
  it('stays on that screen when another is chosen', () => { expect(pickerHref('p:sc-domain:a.test', null, { view: 'research', screen: 'next' })).toBe('/research?siteUrl=sc-domain%3Aa.test&view=next'); expect(pickerHref('__all', null, { view: 'research' })).toBe('/?all=1'); });
});
