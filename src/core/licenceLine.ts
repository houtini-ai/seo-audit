/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// The line about the licence at the foot of every dashboard page, and once in every report. One source for both.
export const LICENCE_NAME = 'Houtini Single User Licence', LICENCE_URL = 'https://github.com/houtini-ai/seo-audit/blob/master/LICENSE', AGENCY_EMAIL = 'hello@houtini.com';
export const LICENCE_LINE = `Single user licence only, under the ${LICENCE_NAME}. For agency enquiries please contact ${AGENCY_EMAIL}`;
export const licenceHtml = (): string => LICENCE_LINE
  .replace(LICENCE_NAME, `<a href="${LICENCE_URL}" target="_blank" rel="noopener noreferrer">${LICENCE_NAME}</a>`)
  .replace(AGENCY_EMAIL, `<a href="mailto:${AGENCY_EMAIL}">${AGENCY_EMAIL}</a>`);
