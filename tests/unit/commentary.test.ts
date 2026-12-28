import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { auditBrief, contentFacts, nextStep, readCommentary, saveCommentary } from '../../src/core/auditCommentary.js';
import { buildPrintReport } from '../../src/core/printReport.js';

const page = (o: object) => buildPrintReport({ data: { siteUrl: 'sc-domain:a.test' } as never, portfolio: null, domain: 'a.test', version: '1', ...o });
const gap = (topic: string, impressions: number) => ({ topic, impressions, nearestPage: 'https://a.test/near' });
const data = {
  siteUrl: 'sc-domain:a.test', brandedSplit: { brand: 'acme', branded: { clicks: 5 }, nonBranded: { clicks: 80 }, priorNonBrandedClicks: null },
  topicClusters: { clusters: [{ pillar: { label: 'x' }, gaps: [gap('seo server', 90), gap('server seo', 80), gap('seo servers', 75), gap('blue widgets', 70)] }] },
  cannibalisationTable: [{ query: 'acme login', verdict: 'split', urls: [], totalImpressions: 9 }, { query: 'widget size', verdict: 'split', urls: [{ url: 'https://a.test/a' }, { url: 'https://a.test/b' }], totalImpressions: 9 }],
} as never;

describe('audit commentary', () => {
  it('is kept with its own audit and replaced when written again', () => {
    const db = new Database(':memory:');
    saveCommentary(db, 'one', [{ heading: 'Search', text: 'Down.' }]);
    saveCommentary(db, 'one', [{ heading: 'Search', text: 'Clicks fell.' }]);
    expect(readCommentary(db, 'one')?.parts).toEqual([{ heading: 'Search', text: 'Clicks fell.' }]);
    expect(readCommentary(db, 'two')).toBeNull();
  });
  it('refuses empty and over-long commentary', () => {
    const db = new Database(':memory:');
    expect(() => saveCommentary(db, 'one', [{ heading: ' ', text: 'x' }])).toThrow(/empty/);
    expect(() => saveCommentary(db, 'one', [{ heading: 'Long', text: 'x'.repeat(5001) }])).toThrow(/too long/);
  });
  it('prints as text, with bullets, and says who wrote it', () => {
    const html = page({ commentary: { runId: 'one', writtenAt: '2026-12-28T10:00:00Z', parts: [{ heading: 'Search', text: 'Clicks **fell**.\n- First <script>x</script>\n- Second' }] } });
    expect(html).toContain('<b>fell</b>');
    expect(html).toContain('<li>First &lt;script&gt;x&lt;/script&gt;</li><li>Second</li>');
    expect(html).toContain('Written by Claude on 28 Dec 2026');
    expect(page({})).not.toContain('Written by Claude');
  });
  it('gives one line per subject, leaves the brand out, and never lets hidden searches pass for brand clicks', () => {
    const c = contentFacts(data);
    expect(c.missing.map(g => g.topic)).toEqual(['seo server', 'blue widgets']);
    expect(c.competing.map(x => x.query)).toEqual(['widget size']);
    expect(auditBrief(data)).toContain('they are not brand clicks');
  });
  it('puts the next step in the data of a finished audit, and nowhere else', () => {
    const done = { state: 'completed', result: { dashboard: 'http://127.0.0.1:1/dashboard', audit: { brief: 'FACTS' } } };
    expect(nextStep(done)).toMatch(/open that address.*result\.audit\.brief.*Would you like this as a PDF\?/s);
    expect(nextStep({ ...done, state: 'running' })).toBeNull();
    expect(nextStep({ state: 'completed', result: { crawl: {} } })).toBeNull();
  });
  it('says so when there is nothing to judge content by', () => {
    expect(auditBrief({ siteUrl: 'sc-domain:a.test' } as never)).toContain('Nothing stood out');
  });
});
