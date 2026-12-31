/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type Database from 'better-sqlite3';
import type { RedirectFormat } from '../generators/index.js';

/**
 * Fix generators (GLOSSARY.md): a Check's Fix generator writes a Generated fix for one of its
 * Findings, hands the Finding off to a human, or reports it stale. The generator sits on the check
 * definition next to `run` (CheckDef.generateFix); fix_finding asks the Finding's Check for a fix
 * and formats the reply. A generator never deals with MCP and never looks the Finding up itself.
 */

/** The Finding a Fix generator is asked about: its page key and evidence. */
export interface FixFinding { urlKey: string | null; evidence: Record<string, unknown> }
/** Read-only access to the property's data. */
export interface FixData { db: Database.Database; siteUrl: string }
/** Fix options. Generators ignore options they don't use. */
export interface FixOptions { redirectFormat: RedirectFormat }
export type GeneratedFixKind = 'redirect' | 'link-edits' | 'json-ld' | 'internal-links';
/** Exactly one of three outcomes. */
export type FixOutcome =
  /** A Generated fix, labelled with its kind. */
  | { outcome: 'generated'; kind: GeneratedFixKind; fix: unknown }
  /** Hand-off to a human: the data is present but no safe fix exists. */
  | { outcome: 'hand-off'; reason: string }
  /** Stale finding: the data is missing or has changed; re-crawl and re-audit. */
  | { outcome: 'stale'; reason: string };
export type FixGenerator = (finding: FixFinding, data: FixData, options: FixOptions) => FixOutcome;

/** fix_finding's reply (its structuredContent, less checkId and urlKey). */
export interface FixReply {
  kind: GeneratedFixKind | 'explanation';
  fix: unknown;
  handOff?: { reason: string };
  stale?: { reason: string };
}
interface GuidanceSource { fix: string; fixType: string; title: string }

/** A Check's Fix guidance as a reply (a generic line when the check is unknown). */
export function guidanceReply(def: GuidanceSource | undefined): FixReply {
  return { kind: 'explanation', fix: { explanation: def?.fix ?? 'No automated generator for this check — apply the recommendation manually.', fixType: def?.fixType, title: def?.title } };
}

/**
 * A generator's outcome as a reply. Generated fixes keep `{ kind, fix }`; a hand-off or a stale
 * finding is `kind: 'explanation'` with the Fix guidance plus a `handOff` or `stale` reason, so
 * callers that read `kind` keep working.
 */
export function replyFor(def: GuidanceSource | undefined, outcome: FixOutcome): FixReply {
  if (outcome.outcome === 'generated') return { kind: outcome.kind, fix: outcome.fix };
  const g = guidanceReply(def);
  return outcome.outcome === 'hand-off' ? { ...g, handOff: { reason: outcome.reason } } : { ...g, stale: { reason: outcome.reason } };
}
