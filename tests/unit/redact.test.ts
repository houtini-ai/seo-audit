/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { describe, expect, it } from 'vitest';
import { isPlain, redactChart, siteName } from '../../src/ui/redact.js';

describe('a picture to share', () => {
  it('leaves our own labels readable', () => {
    for (const t of ['Clicks in 28 days', 'Page performance - last 28 days against the ones before', 'Internal links to 4xx/5xx', 'in the top 10', 'out of /100', 'Search data to 27 Dec. Crawled 28h ago.', 'Crawls of 14 Dec 2026 and 2026-12-28', 'robots.txt rules', 'Top query missing from the H1', 'title/H1']) expect(isPlain(t, ['shop']), t).toBe(true);
  });
  it('hides figures, addresses, searches and the name of the site', () => {
    for (const t of ['511 clicks', '3% up', '0', 'Audited: 14 issues', '/guides/tents', 'see /sale', 'https://shop.example/', 'shop.example', 'other-site.co.uk', '"best tent"', 'Queries that spell \u201cshop\u201d', 'Larchmere tents', 'LARCHMERE']) expect(isPlain(t, ['larchmere']), t).toBe(false);
  });
  it('knows a site by the word before its ending', () => {
    expect(['sc-domain:larchmere.example', 'https://www.larchmere.co.uk/shop/', 'larchmere.example', 'Last 28 days', ''].map(siteName)).toEqual(['larchmere', 'larchmere', 'larchmere', null, null]);
  });
  it('draws a chart with its shape and dates and nothing else to read', () => {
    const o = redactChart({
      title: { text: 'No data yet' }, tooltip: { trigger: 'axis' }, legend: {}, xAxis: { type: 'category', data: ['Sep 26', 'Oct 26'] }, yAxis: [{ type: 'value', name: 'health /100' }, { type: 'category', data: ['/a', '/b'] }],
      series: [{ name: 'Clicks', type: 'bar', data: [5, 6], label: { show: true }, markLine: { label: { formatter: '9' } } }, { name: '/guides/tents', type: 'graph', data: [{ name: 'x', label: { show: true } }], emphasis: { label: { show: true } } }],
    });
    expect(o.tooltip).toEqual({ show: false }); expect(o.legend[0].show).toBe(false); expect(o.title.show).toBeUndefined();
    expect(o.xAxis.axisLabel).toBeUndefined(); expect(o.yAxis.map((a: { axisLabel: { show: boolean } }) => a.axisLabel.show)).toEqual([false, false]);
    expect(JSON.stringify(o.series)).not.toContain('"show":true'); expect(o.series[0].data).toEqual([5, 6]); expect(o.series[0].markLine.label).toEqual({ show: false });
    expect(redactChart({ legend: {}, series: [{ name: 'Clicks' }, { name: 'Impressions' }] }).legend[0].show).toBeUndefined();
  });
});
