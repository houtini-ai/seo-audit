/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getDashboardDataAsync } from './dashboardAsync.js';
import { getPortfolioData } from './portfolioData.js';
import { targetForProperty } from './portfolioTarget.js';
import { dbPathFor, sanitizeProperty } from './paths.js';
import { AuditDatabase } from './AuditDatabase.js';
import { readCommentary, type Commentary } from './auditCommentary.js';
import { buildPrintReport } from './printReport.js';
import { generatorString } from './provenance.js';
import { sectionsView } from './research/crawlViews.js';
import type { Ask, RunCtx } from './research/base.js';
import type { ResultTable } from './research/types.js';
import { pdfFromHtml, RendererUnavailableError } from './render.js';

export interface A4Report { domain: string; htmlFile: string; pdfFile: string | null; note: string; findings: number }

/**
 * Write the A4 report for ONE property (HTML, and a PDF when a browser is installed) to the reports
 * folder. Null when the property holds no data. Shared by the export_report tool and the dashboard's
 * Download PDF button, so both give the same document.
 */
export async function writeA4Report(dataDir: string, siteUrl: string, apiKeys: { dataforseo: boolean; majestic: boolean }, version: string): Promise<A4Report | null> {
  const data = { ...(await getDashboardDataAsync(dataDir, siteUrl)), apiKeys };
  if (data.empty) return null;
  let portfolio: ReturnType<typeof getPortfolioData> | null = null;
  try { portfolio = getPortfolioData(dataDir); } catch (e) { console.error('[report] market section left out:', e instanceof Error ? e.message : String(e)); }
  const domain = targetForProperty(siteUrl);
  let sections: ResultTable | null = null;
  try { sections = (await sectionsView.run({ siteUrl } as Ask, { dataDir } as RunCtx)).tables[0]; } catch { /* no crawl yet: that part is left out */ }
  let commentary: Commentary | null = null;
  try { const adb = new AuditDatabase(dbPathFor(dataDir, siteUrl)); try { commentary = readCommentary(adb.db, data.findings?.runId); } finally { adb.close(); } } catch (e) { console.error('[report] commentary left out:', e instanceof Error ? e.message : String(e)); }
  const html = buildPrintReport({ data, portfolio, domain, sections, commentary, version });
  const dir = path.join(dataDir, 'reports');
  mkdirSync(dir, { recursive: true });
  const htmlFile = path.join(dir, `${sanitizeProperty(siteUrl)}-report-a4.html`);
  writeFileSync(htmlFile, html);
  const target = htmlFile.replace(/\.html$/, '.pdf');
  const findings = data.findings?.total ?? 0;
  try {
    await pdfFromHtml(html, target, `${domain} SEO report`, { Title: `${domain} SEO report`, Creator: generatorString(version) });
    return { domain, htmlFile, pdfFile: target, note: `PDF saved: ${target}`, findings };
  } catch (e) {
    const note = e instanceof RendererUnavailableError
      ? `No PDF: ${e.message} Until then, open the HTML in a browser and use Print > Save as PDF (it is laid out for A4).`
      : `No PDF (${e instanceof Error ? e.message.slice(0, 160) : String(e)}). Open the HTML and use Print > Save as PDF.`;
    return { domain, htmlFile, pdfFile: null, note, findings };
  }
}
