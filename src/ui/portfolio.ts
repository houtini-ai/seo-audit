/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// SEO Console - the in-chat portfolio widget (get_portfolio). The table and overview live in
// portfolio-view.ts, shared with the browser dashboard's "All domains" view.
import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';
import { hostDownload, routeLinksThroughHost } from './lib/host-io.js';
import { sortableTables } from './lib/data-grid.js';
import { chartFonts } from './lib/echart.js';
import { mountPortfolio, loadPortfolio, openDomain, refreshPortfolioView, backToTable } from './portfolio-view.js';

const app = new App({ name: 'SEO Console - Portfolio', version: '0.1.0' });
sortableTables();
const fixture = (window as any).__PORTFOLIO_FIXTURE__ as unknown;
const overviewFixture = (window as any).__DOMAIN_FIXTURE__ as unknown;

function applyHostContext(ctx: any): void {
  if (!ctx) return;
  if (ctx.theme) { applyDocumentTheme(ctx.theme); document.documentElement.classList.toggle('dark', ctx.theme === 'dark'); }
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

async function init(): Promise<void> {
  const root = document.getElementById('app')!;
  const host = {
    root, web: false,
    // A tool that throws comes back as a result marked isError, not as a rejection: make it one.
    callServer: async (name: string, args: Record<string, unknown>) => {
      const res = await app.callServerTool({ name, arguments: args });
      if (res?.isError) {
        const c = Array.isArray(res.content) ? res.content.find((x: any) => x?.type === 'text' && typeof x.text === 'string') as { text: string } | undefined : undefined;
        throw new Error(c?.text?.trim().slice(0, 300) || 'the server returned an error');
      }
      return res;
    },
    canRefresh: !fixture,
    ...(fixture ? {} : { saveCsv: (filename: string, csv: string) => hostDownload(app, filename, csv) }),
    canMessage: () => !fixture && !!(app.getHostCapabilities?.() as any)?.message,
    sendMessage: (text: string) => app.sendMessage({ role: 'user', content: [{ type: 'text', text }] }) as Promise<{ isError?: boolean } | undefined>,
  };
  if (fixture) {
    if ((window as any).__PORTFOLIO_THEME__ === 'dark') document.documentElement.classList.add('dark');
    mountPortfolio(host, { fixture, overviewFixture });
    return;
  }
  routeLinksThroughHost(app);
  mountPortfolio(host, { defer: true });
  document.getElementById('nav-domains')?.addEventListener('click', () => backToTable());
  // get_portfolio's result names an optional domain to open.
  app.ontoolresult = (r: { structuredContent?: { domain?: string | null } }) => {
    const d = r.structuredContent?.domain;
    void loadPortfolio().then(() => { if (d) void openDomain(d); });
  };
  app.onhostcontextchanged = (ctx: any) => { applyHostContext(ctx); refreshPortfolioView(); };
  try {
    await app.connect();
    applyHostContext(app.getHostContext());
  } catch (e) {
    root.innerHTML = `<div class="state error-state">${String(e instanceof Error ? e.message : e).replace(/</g, '&lt;')}</div>`;
  }
}

void chartFonts().then(init);
