import { describe, expect, it } from 'vitest';
import { LICENCE_LINE, licenceHtml } from '../../src/core/licenceLine.js';
import { buildPrintReport } from '../../src/core/printReport.js';

describe('the licence line', () => {
  it('says what was agreed, and links the licence and the address', () => {
    expect(LICENCE_LINE).toBe('Single user licence only, under the Houtini Single User Licence. For agency enquiries please contact hello@houtini.com');
    expect(licenceHtml().replace(/<[^>]+>/g, '')).toBe(LICENCE_LINE); expect(licenceHtml()).toContain('href="https://github.com/houtini-ai/seo-audit/blob/master/LICENSE"'); expect(licenceHtml()).toContain('href="mailto:hello@houtini.com"');
  });
  it('is in the report once, at 13px or larger', () => {
    const html = buildPrintReport({ data: { siteUrl: 'sc-domain:a.test' } as never, portfolio: null, domain: 'a.test', version: '1' });
    expect(html.split(licenceHtml())).toHaveLength(2); expect(Number(/p\.licence \{[^}]*font-size: ([\d.]+)pt/.exec(html)![1]) * 4 / 3).toBeGreaterThanOrEqual(13);
  });
});
