/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { expect, it } from 'vitest';
import { tipFigure } from '../../src/ui/lib/echart.js';

it('a tooltip rounds a figure to what matters, and says when there is none', () => {
  expect([6.856117994163222, 0.05149, 1234.56, 68375, 0, -12.34, null, undefined, '-', 'Unknown'].map(tipFigure)).toEqual(['6.9', '0.051', '1,235', '68,375', '0', '-12.3', '-', '-', '-', 'Unknown']);
});
