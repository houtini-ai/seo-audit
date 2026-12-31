import { describe, expect, it } from 'vitest';
import { CHECKS } from '../../src/audit/checks.js';
import { runAudit } from '../../src/audit/engine.js';
import { validateJsonLdColumn } from '../../src/audit/schema-validate.js';
import { AuditDatabase } from '../../src/core/AuditDatabase.js';
import { dbPathFor } from '../../src/core/paths.js';
import { tmpDir } from './tmp.js';

const page = (graph: unknown[]): string => JSON.stringify([JSON.stringify({ '@context': 'https://schema.org', '@graph': graph })]);
const quick = (col: string): number => { const t = performance.now(); validateJsonLdColumn(col); return performance.now() - t; };

describe('structured data that never ends', () => {
  it('two items that give each other as their address', () => {
    const col = page([{ '@type': 'Product', name: 'Lamp', image: { '@id': '#b' } }, { '@type': 'ImageObject', '@id': '#b', url: { '@id': '#c' } }, { '@type': 'ImageObject', '@id': '#c', url: { '@id': '#b' } }]);
    expect(validateJsonLdColumn(col).map(i => i.kind)).toContain('required'); // the product is still judged: it has no offer, review or rating
  });
  it('lists in lists, and items in items', () => { for (const raw of ['['.repeat(20_000) + ']'.repeat(20_000), '{"@type":"Thing","mainEntity":'.repeat(20_000) + '{}' + '}'.repeat(20_000)]) expect(() => validateJsonLdColumn(JSON.stringify([raw]))).not.toThrow(); });
  it('very long ones are read in moments', () => {
    expect(quick(page([{ '@type': 'BreadcrumbList', itemListElement: Array.from({ length: 60_000 }, () => ({ a: 1 })) }]))).toBeLessThan(2500);
    expect(quick(page(Array.from({ length: 30_000 }, (_, i) => (i % 2 ? { '@type': 'Event', name: `e${i}` } : { '@type': 'Event', name: `f${i}`, startDate: '2026-05-01', location: { '@type': 'Place', name: 'Hall', address: 'x' } }))))).toBeLessThan(2500);
  });
  it('a partial copy of a complete item is still no fault, and another item of that type is', () => {
    const whole = { '@type': 'Event', name: 'Fair', startDate: '2026-05-01', location: { '@type': 'Place', name: 'Hall', address: 'x' } }, faults = (n: string) => validateJsonLdColumn(page([whole, { '@type': 'Event', name: n }])).filter(i => i.kind === 'required').length;
    expect(faults('Fair')).toBe(0); expect(faults('Market')).toBeGreaterThan(0);
  });
});

describe('a check that throws', () => {
  const dir = tmpDir('check-throws'), siteUrl = 'sc-domain:c.test', chk = CHECKS.find(c => c.id === 'missing-title')!;
  const a = new AuditDatabase(dbPathFor(dir, siteUrl));
  a.db.prepare("INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status, started_at) VALUES ('c', 'https://c.test', 'c.test', 'completed', datetime('now'))").run();
  a.db.prepare("INSERT INTO pages (crawl_id, url, url_key, status_code, content_type, indexable, is_internal, word_count) VALUES ('c', 'https://c.test/', 'https://c.test/', 200, 'text/html', 1, 1, 500)").run(); a.close();
  const during = (e: unknown) => { const was = chk.run; chk.run = () => { throw e; }; try { return runAudit(dir, siteUrl); } finally { chk.run = was; } };
  it('is named, the rest still run, and it is not on the list of checks that ran', () => {
    const before = runAudit(dir, siteUrl); expect(before.byCheck.map(c => c.checkId)).toContain('missing-title');
    const r = during(new RangeError('too deep')); expect(r.total).toBeGreaterThan(0);
    expect(r.notCollected?.find(n => n.checkId === 'missing-title')?.note).toMatch(/stopped with an error.*too deep/);
    const d = new AuditDatabase(dbPathFor(dir, siteUrl)); try { const ran = d.db.prepare('SELECT check_ids FROM audit_runs WHERE run_id = ?').pluck().get(r.runId) as string; expect(ran).not.toContain('"missing-title"'); expect(JSON.parse(ran).length).toBeGreaterThan(50); } finally { d.close(); }
  });
  it('but a damaged database ends the audit', () => expect(() => during(Object.assign(new Error('database disk image is malformed'), { code: 'SQLITE_CORRUPT' }))).toThrow(/malformed/));
});
