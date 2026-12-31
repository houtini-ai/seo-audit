/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * Structured-data validation. Neither Google nor validator.schema.org has a public API, so stored
 * JSON-LD and microdata are checked here against Google's own property tables (read again on
 * 30 December 2026). Deterministic by design: only properties Google documents as REQUIRED and values
 * that are plainly wrong are reported. Recommended properties, unknown properties and unknown types
 * are not: Google ignores them, and reporting them would be noise.
 *
 * What is read (`nodesToCheck`): each block's own items (@graph included) and the items they name as
 * theirs through OWN_EDGES, and the products in a list. Google does judge listed products: on the sites
 * whose URL Inspection results were compared (30 December 2026) it named 531 listed products with
 * no offer, review or rating, and called every one an error. Not every nested item: a review's itemReviewed or a page's `about`
 * and `mentions` only name a thing.
 * An `{"@id": ...}` reference is followed to the item it names, and two items with one @id are one item.
 *
 * `pages.json_ld` and `pages.microdata` are both JSON.stringify(arrayOfRawBlockStrings).
 */
import { LOCAL_BUSINESS_TYPES, typesOf } from './schemaTypes.js';

type Node = Record<string, unknown>;

/** Google's required properties by lower-case type. Article and Organization have none (their checks are elsewhere). */
const REQUIRED: Record<string, string[]> = {
  product: ['name'], productgroup: ['name'],
  breadcrumblist: ['itemListElement'],
  website: ['url'],
  event: ['name', 'startDate', 'location'],
  recipe: ['name', 'image'],
  videoobject: ['name', 'thumbnailUrl', 'uploadDate'],
  jobposting: ['title', 'description', 'datePosted', 'hiringOrganization'],
  localbusiness: ['name', 'address'],
  course: ['name', 'description'],
  faqpage: ['mainEntity'], qapage: ['mainEntity'], profilepage: ['mainEntity'],
  discussionforumposting: ['author', 'datePublished'],
  review: ['author', 'reviewRating'],
  aggregaterating: ['ratingValue'],
  movie: ['name', 'image'],
  book: ['name', 'author'],
  softwareapplication: ['name', 'offers'],
  dataset: ['name', 'description'],
  touristattraction: ['name'], touristdestination: ['name'], trip: ['name'], touristtrip: ['name'],
};
/** At least one of each group. A remote job has no jobLocation, and a product can qualify through its reviews. */
const ONE_OF: Record<string, string[][]> = {
  product: [['offers', 'review', 'aggregateRating']],
  softwareapplication: [['aggregateRating', 'review']],
  aggregaterating: [['ratingCount', 'reviewCount']],
  jobposting: [['jobLocation', 'jobLocationType', 'applicantLocationRequirements']],
};
/** Required inside a property, checked only where that property is present. */
const NESTED_REQUIRED: Record<string, { field: string; sub: string[] }> = {
  product: { field: 'offers', sub: ['price', 'priceCurrency'] },
  softwareapplication: { field: 'offers', sub: ['price'] }, // Google works the currency out when an app gives none
  review: { field: 'reviewRating', sub: ['ratingValue'] },
  jobposting: { field: 'jobLocation', sub: ['address'] },
};
/** Types whose Google result is gone: FAQ on 7 May 2026, How-to in September 2023 (developers.google.com/search/updates). */
const FORBIDDEN: Record<string, string> = { faqpage: 'FAQ', howto: 'How-to' };
/** Not something people attend: a broadcast, a delivery, an episode going out. */
const NOT_ATTENDED = new Set(['broadcastevent', 'ondemandevent', 'publicationevent', 'deliveryevent']);

/** The rule a type follows: its own, or the one of the type it belongs to (a Dentist is a LocalBusiness). */
function ruleOf(type: string): string {
  if (LOCAL_BUSINESS_TYPES.has(type)) return 'localbusiness';
  if (/(?:event|festival|hackathon)$/.test(type)) return NOT_ATTENDED.has(type) ? type : 'event';
  if (type === 'mobileapplication' || type === 'webapplication') return 'softwareapplication';
  return type;
}

const URL_FIELDS = /^(image|logo|thumbnailurl|contenturl|url)$/i;
const DATE_FIELDS = /^(datepublished|datemodified|startdate|enddate|uploaddate|dateposted|validfrom)$/i;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(T([01]\d|2[0-4]):[0-5]\d(:[0-5]\d)?(\.\d+)?(Z|[+-]\d{2}:\d{2})?)?$/;
const PRICE_FIELD = /^(price|lowprice|highprice)$/i;
const PLAIN_NUMBER = /^\d+(\.\d+)?$/;     // Google requires a bare number: no "$", commas, or "Free"
const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

export type SchemaIssueKind = 'parse' | 'context' | 'type' | 'required' | 'value' | 'forbidden';
export interface SchemaIssue {
  kind: SchemaIssueKind;
  type?: string;          // the @type the issue relates to
  detail: string;         // human-readable
  fields?: string[];      // missing/offending field names
  format?: 'microdata';   // absent = JSON-LD
}

const isObj = (v: unknown): v is Node => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
/** Nothing there: absent, null, spaces, an empty list or an empty object. Zero is a value. */
const isEmpty = (v: unknown): boolean => v === undefined || v === null || (typeof v === 'string' && !v.trim())
  || (Array.isArray(v) ? v.every(isEmpty) : typeof v === 'object' && !Object.keys(v as object).length);
/** Only a pointer to an item described elsewhere. */
const isRef = (v: unknown): v is { '@id': string } => isObj(v) && typeof v['@id'] === 'string' && Object.keys(v).every(k => k === '@id' || k === '@type');
/** Every type a rule is written for. */
const RULES = new Set([...Object.keys(REQUIRED), ...Object.keys(FORBIDDEN)]);
/** The type as written, without its schema.org prefix: of several, the one the rule is about. */
const nameOf = (n: Node, rule?: string): string => {
  const written = list(n['@type']).map(t => String(t).trim().replace(/^(?:https?:\/\/(?:www\.)?schema\.org\/|schema:)/i, ''));
  return written.find(t => ruleOf(t.toLowerCase()) === rule) ?? written.find(t => RULES.has(ruleOf(t.toLowerCase()))) ?? written[0] ?? '';
};

type Lookup = (v: unknown) => unknown;

/** What an offer, rating or place lacks. A price can sit in priceSpecification, and a range has a lowPrice. */
function nestedMissing(o: Node, sub: string[], find: Lookup): string[] {
  const spec = list(o.priceSpecification).map(find);
  const range = typesOf(o).includes('aggregateoffer');
  return sub.map(f => (range && f === 'price' ? 'lowPrice' : f))
    .filter(f => isEmpty(o[f]) && !(f.startsWith('price') && spec.some(x => isObj(x) && !isEmpty(x[f]))));
}

/** How far lists in lists and links to links are followed. Two items can name each other as their address, and that has no end. */
const MOST_STEPS = 16;
function urlIsAbsolute(v: unknown, find: Lookup, steps = 0): boolean {
  if (steps > MOST_STEPS) return true;
  if (typeof v === 'string') return /^https?:\/\//i.test(v.trim());
  if (Array.isArray(v)) return v.every(x => urlIsAbsolute(x, find, steps + 1));
  const o = find(v);
  if (isObj(o)) { const u = o.url ?? o.contentUrl; return u === undefined || u === v || urlIsAbsolute(u, find, steps + 1); }
  return true; // an @id is a name, not an address
}

function badDate(v: string): string | null {
  const m = ISO_DATE.exec(v.trim());
  if (!m) return 'is not ISO-8601';
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])], t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? null : 'is not a real date';
}

/** Values that are plainly wrong, on an item or on one of its offers. */
function checkValues(obj: Node, type: string, issues: SchemaIssue[], find: Lookup): void {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    if (URL_FIELDS.test(k) && !urlIsAbsolute(v, find)) issues.push({ kind: 'value', type, detail: typeof v === 'string' && !v.trim() ? `${k} is there but empty.` : `${k} is not an absolute URL.`, fields: [k] });
    if (DATE_FIELDS.test(k) && typeof v === 'string' && v.trim()) { const bad = badDate(v); if (bad) issues.push({ kind: 'value', type, detail: `${k} ${bad} ("${v}").`, fields: [k] }); }
    if (/^pricecurrency$/i.test(k) && typeof v === 'string' && v.trim() && !CURRENCIES.has(v.trim())) issues.push({ kind: 'value', type, detail: `priceCurrency "${v}" is not a 3-letter ISO-4217 code (e.g. USD).`, fields: ['priceCurrency'] });
    if (PRICE_FIELD.test(k) && !isEmpty(v)) {
      const ok = typeof v === 'number' ? v >= 0 : typeof v === 'string' && PLAIN_NUMBER.test(v.trim());
      if (!ok) issues.push({ kind: 'value', type, detail: `${k} "${typeof v === 'object' ? 'an object' : String(v)}" is not a plain number (no currency symbols, thousands separators or minus sign).`, fields: [k] });
    }
  }
}

const required = (type: string, fields: string[], detail = `${type} missing required field(s): ${fields.join(', ')}.`): SchemaIssue => ({ kind: 'required', type, detail, fields });

/** Each step of a breadcrumb needs a position, a name (its own or its item's) and, except the last, a link. */
function breadcrumb(node: Node, type: string, find: Lookup): SchemaIssue[] {
  const steps = list(node.itemListElement).map(find), lack = new Map<string, number[]>();
  const miss = (f: string, i: number): void => { const l = lack.get(f); if (l) l.push(i + 1); else lack.set(f, [i + 1]); };
  steps.forEach((s, i) => {
    if (!isObj(s) || isRef(s)) return;
    const item = find(s.item);
    if (isEmpty(s.position)) miss('position', i);
    if (isEmpty(s.name) && !(isObj(item) && !isEmpty(item.name))) miss('name', i);
    if (i < steps.length - 1 && (isObj(item) ? isEmpty(item['@id']) && isEmpty(item.url) : isEmpty(item))) miss('item', i);
  });
  if (!lack.size) return [];
  const say = [...lack].map(([f, at]) => `${f} (step ${at.slice(0, 5).join(', ')}${at.length > 5 ? ` and ${at.length - 5} more` : ''})`).join('; ');
  return [required(type, [...lack.keys()].map(f => `itemListElement.${f}`), `${type} steps missing: ${say}.`)];
}

/** A question page's question needs a name, a count of answers and at least one answer. */
function question(node: Node, type: string, find: Lookup): SchemaIssue[] {
  const q = list(node.mainEntity).map(find).find(isObj);
  if (!q || isRef(q)) return [];
  const lack = ['name', 'answerCount'].filter(f => isEmpty(q[f])).map(f => `mainEntity.${f}`);
  if (isEmpty(q.acceptedAnswer) && isEmpty(q.suggestedAnswer)) lack.push('mainEntity.acceptedAnswer or suggestedAnswer');
  return lack.length ? [required(type, lack)] : [];
}

/** Coerce a schema numeric field (number or numeric string) to a number, else undefined. */
function asNum(v: unknown): number | undefined {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) return parseFloat(v);
  return undefined;
}

/** Everything Google requires that one item lacks. `standalone`: no other item claims it as its review or rating. */
function requiredIssues(node: Node, find: Lookup, standalone: boolean): SchemaIssue[] {
  const out: SchemaIssue[] = [];
  for (const rule of new Set(typesOf(node).map(ruleOf))) {
    const type = nameOf(node, rule);
    const missing = (REQUIRED[rule] ?? []).filter(f => isEmpty(node[f]));
    if (standalone && (rule === 'review' || rule === 'aggregaterating') && isEmpty(node.itemReviewed)) missing.push('itemReviewed');
    if (missing.length) out.push(required(type, missing));
    for (const group of ONE_OF[rule] ?? []) if (group.every(f => isEmpty(node[f]))) out.push(required(type, group, `${type} needs at least one of: ${group.join(', ')}.`));
    const nested = NESTED_REQUIRED[rule];
    for (const v of nested ? list(node[nested.field]) : []) {
      const o = find(v);
      if (!isObj(o) || isRef(o) || isEmpty(o)) continue; // text, or described on another page: nothing to judge
      const lack = nestedMissing(o, nested.sub, find);
      if (lack.length) out.push(required(type, lack.map(f => `${nested.field}.${f}`), `${type}.${nested.field} missing: ${lack.join(', ')}.`));
    }
    if (rule === 'breadcrumblist') out.push(...breadcrumb(node, type, find));
    if (rule === 'qapage') out.push(...question(node, type, find));
    if (rule === 'profilepage' || rule === 'discussionforumposting') {
      const f = rule === 'profilepage' ? 'mainEntity' : 'author', who = list(node[f]).map(find).find(isObj);
      if (who && !isRef(who) && isEmpty(who.name) && isEmpty(who.alternateName)) out.push(required(type, [`${f}.name`]));
    }
    // A post listed with a link to its own page needs none of these.
    if (rule === 'discussionforumposting' && isEmpty(node.url) && ['text', 'image', 'video'].every(f => isEmpty(node[f]))) out.push(required(type, ['text', 'image', 'video'], `${type} needs at least one of: text, image, video.`));
  }
  // Stars come from the rating inside the item, so a rating without a value or a count shows nothing.
  for (const v of list(node.aggregateRating)) {
    const r = find(v);
    if (!isObj(r) || isRef(r)) continue;
    const lack = [...(isEmpty(r.ratingValue) ? ['aggregateRating.ratingValue'] : []), ...(isEmpty(r.ratingCount) && isEmpty(r.reviewCount) ? ['aggregateRating.ratingCount or reviewCount'] : [])];
    if (lack.length) out.push(required(nameOf(node), lack));
  }
  return out;
}

/**
 * Rating scales. A value must sit within [worstRating, bestRating] (defaults 1 and 5), a count can't be
 * zero, and the ratings of ONE thing must share one scale: its AggregateRating from 0 to 5 beside its
 * Review from 1 to 5 reads as a contradiction. A shop's own scale beside its product's is not one.
 */
function checkRatings(nodes: Node[], issues: SchemaIssue[], find: Lookup): void {
  const all = new Map<unknown, { src: string; of: string }>();
  const about = (v: unknown): string => { const o = find(v); return isObj(o) ? String(o['@id'] ?? o.name ?? '') : typeof o === 'string' ? o : ''; };
  nodes.forEach((n, at) => {
    const types = typesOf(n), own = `item ${at}`;
    if (types.includes('aggregaterating')) all.set(n, { src: 'AggregateRating', of: about(n.itemReviewed) });
    const one = find(n.reviewRating);
    if (types.includes('review') && isObj(one)) all.set(one, { src: 'Review.reviewRating', of: about(n.itemReviewed) });
    for (const x of list(n.aggregateRating).map(find)) if (isObj(x) && !all.has(x)) all.set(x, { src: `${nameOf(n)}.aggregateRating`, of: own });
    for (const x of list(n.review).map(find)) { const y = isObj(x) ? find(x.reviewRating) : null; if (isObj(y) && !all.has(y)) all.set(y, { src: `${nameOf(n)}.review.reviewRating`, of: own }); }
  });
  const scales = new Map<string, Set<string>>();
  for (const [o, { src, of }] of all) {
    const r = o as Node, best = asNum(r.bestRating), worst = asNum(r.worstRating), value = asNum(r.ratingValue), hi = best ?? 5, lo = worst ?? 1;
    const say = (detail: string, fields: string[]): void => { issues.push({ kind: 'value', type: src, detail, fields }); };
    const counts = [asNum(r.ratingCount), asNum(r.reviewCount)].filter(x => x !== undefined);
    const none = counts.length > 0 && counts.every(x => x <= 0);
    if (none) say('the number of ratings is zero: leave the rating out until there is one.', ['ratingCount', 'reviewCount']);
    if (best !== undefined && worst !== undefined && worst > best) say(`worstRating (${worst}) is greater than bestRating (${best}).`, ['worstRating', 'bestRating']);
    if (value !== undefined && !none && (value < lo || value > hi)) say(`ratingValue ${value} is outside its ${lo}–${hi} scale.`, ['ratingValue']);
    if (best !== undefined || worst !== undefined) scales.set(of, (scales.get(of) ?? new Set()).add(`${lo}–${hi}`)); // an implicit 1–5 isn't a choice
  }
  for (const one of scales.values()) if (one.size > 1) issues.push({ kind: 'value', detail: `Inconsistent rating scales for one item (${[...one].join(', ')}): they must share the same worstRating/bestRating.`, fields: ['bestRating', 'worstRating'] });
}

/** Properties whose item belongs to the page itself. */
const OWN_EDGES = ['mainEntity', 'breadcrumb', 'hasVariant'];
/** What a product group can say once for all its variants. */
const SHARED = ['name', 'image', 'offers', 'review', 'aggregateRating'];

/** The items Google would judge on this page, references followed, one entry per item. */
function nodesToCheck(roots: Node[], find: Lookup): Node[] {
  const out: Node[] = [], seen = new Set<unknown>();
  const visit = (v: unknown, group?: Node, steps = 0): void => {
    const n = find(v);
    if (steps > MOST_STEPS || !isObj(n) || seen.has(n) || isRef(n)) return;
    seen.add(n);
    // A variant sold on its own page is given here as a link and nothing else.
    if (group && (!typesOf(n).map(ruleOf).includes('product') || Object.keys(n).every(k => /^(?:@type|@id|url)$/.test(k)))) return;
    out.push(group ? { ...Object.fromEntries(SHARED.filter(k => !isEmpty(group[k])).map(k => [k, group[k]])), ...n } : n);
    // Google also judges a dataset the page says it is built on.
    for (const x of list(n.isBasedOn)) if (typesOf(find(x)).includes('dataset')) visit(x, undefined, steps + 1);
    for (const e of OWN_EDGES) for (const x of list(n[e])) if (typeof x === 'object') visit(x, e === 'hasVariant' ? n : undefined, steps + 1);
  };
  // Groups first: a variant also listed at the top level still takes what its group says.
  for (const r of [...roots].sort((a, b) => Number(typesOf(b).includes('productgroup')) - Number(typesOf(a).includes('productgroup')))) visit(r);
  return out;
}

/** The products a page lists: ItemList > ListItem > item, or the products directly in the list. */
function listedProducts(nodes: Node[], find: Lookup): Node[] {
  const own = new Set(nodes), out = new Set<Node>();
  for (const l of nodes) {
    if (!typesOf(l).some(t => t === 'itemlist' || t === 'offercatalog')) continue;
    for (const e of list(l.itemListElement).map(find)) {
      const p = isObj(e) && typesOf(e).includes('listitem') ? find(e.item) : e;
      if (isObj(p) && !isRef(p) && !own.has(p) && typesOf(p).map(ruleOf).includes('product')) out.add(p);
    }
  }
  return [...out];
}

/** What tells one item of a type from another. */
const IDENTITY = ['@id', 'name', 'headline', 'title', 'url', 'sku'];
const identity = (n: Node): string[] => IDENTITY.flatMap(k => (typeof n[k] === 'string' && (n[k] as string).trim() ? [`${k}:${(n[k] as string).trim().toLowerCase()}`] : []));

const parseColumn = (col: string | null | undefined): string[] | null => {
  if (!col) return [];
  try { const b = JSON.parse(col) as unknown; return Array.isArray(b) ? b.filter((x): x is string => typeof x === 'string') : []; } catch { return null; }
};

/** Validate a page's stored JSON-LD, and its microdata where the crawl kept it. */
export function validateJsonLdColumn(col: string | null, microdata?: string | null): SchemaIssue[] {
  const issues: SchemaIssue[] = [];
  const blocks = parseColumn(col);
  if (!blocks) return [{ kind: 'parse', detail: 'json_ld column is not valid JSON.' }];

  const roots: Node[] = [], fromMicrodata = new Set<unknown>();
  const take = (raw: string, micro: boolean): void => {
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { issues.push({ kind: 'parse', detail: 'A JSON-LD block does not parse (check trailing commas / escaped quotes).' }); return; }
    let noContext = false;
    const add = (v: unknown, inherits: boolean, steps = 0): void => {
      if (steps > MOST_STEPS) return;
      if (Array.isArray(v)) { v.forEach(x => add(x, inherits, steps + 1)); return; }
      if (!isObj(v)) return;
      const ctx = v['@context'];
      const ok = typeof ctx === 'string' ? /schema\.org/i.test(ctx) : Array.isArray(ctx) ? ctx.some(c => typeof c === 'string' && /schema\.org/i.test(c)) : isObj(ctx);
      if (ctx === undefined) noContext ||= !inherits; else if (!ok) issues.push({ kind: 'context', detail: '@context is not https://schema.org.' });
      if (v['@graph'] && typeof v['@graph'] === 'object') { add(v['@graph'], true, steps + 1); if (!typesOf(v).length) return; }
      roots.push(v); if (micro) fromMicrodata.add(v);
    };
    add(parsed, micro);
    if (noContext) issues.push({ kind: 'context', detail: 'JSON-LD block has no @context.' });
  };
  for (const b of blocks) take(b, false);
  for (const b of parseColumn(microdata) ?? []) take(b, true);

  // Items by @id, wherever on the page they are described, and which of them another item owns as its review or rating.
  const byId = new Map<string, Node>(), owned = new Set<unknown>(), mainOf = new Map<string, Node>();
  const walked = new Set<unknown>();
  const index = (v: unknown, depth: number): void => {
    if (typeof v !== 'object' || v === null || depth > 16 || walked.has(v)) return;
    walked.add(v);
    if (Array.isArray(v)) { v.forEach(x => index(x, depth)); return; }
    const o = v as Node, id = o['@id'], pointer: boolean = isRef(o);
    if (typeof id === 'string' && !pointer) {
      const first = byId.get(id);
      if (!first) byId.set(id, o);
      else if (first !== o && typesOf(first).some(t => typesOf(o).includes(t))) for (const [k, x] of Object.entries(o)) if (isEmpty(first[k])) first[k] = x;
    }
    // `mainEntityOfPage` says from the other side what `mainEntity` says: SEO plugins link an author page this way.
    for (const x of list(o.mainEntityOfPage)) if (isObj(x) && typeof x['@id'] === 'string') mainOf.set(x['@id'], o);
    for (const [k, x] of Object.entries(o)) {
      if (/^(?:reviews?|aggregateRating)$/.test(k)) for (const y of list(x)) owned.add(isRef(y) ? y['@id'] : y);
      index(x, depth + 1);
    }
  };
  for (const r of roots) index(r, 0);
  for (const r of roots) { const m = typesOf(r).includes('profilepage') && typeof r['@id'] === 'string' ? mainOf.get(r['@id']) : undefined; if (m && isEmpty(r.mainEntity)) r.mainEntity = m; }
  const find: Lookup = v => {
    if (!isObj(v) || typeof v['@id'] !== 'string') return v;
    const o = byId.get(v['@id']);
    return o && (isRef(v) || typesOf(o).some(t => typesOf(v).includes(t))) ? o : v;
  };

  const nodes = nodesToCheck(roots, find);
  const checked = nodes.map(n => {
    const own: SchemaIssue[] = [], type = nameOf(n);
    if (!typesOf(n).length) { own.push({ kind: 'type', detail: 'Node has no @type.' }); return { n, own, lack: [] as SchemaIssue[] }; }
    for (const t of typesOf(n)) if (FORBIDDEN[t]) own.push({ kind: 'forbidden', type: nameOf(n, t), detail: `Google no longer shows ${FORBIDDEN[t]} results.` });
    checkValues(n, type, own, find);
    for (const v of list(n.offers)) {
      const o = find(v); if (!isObj(o)) continue;
      checkValues(o, type, own, find);
      for (const s of list(o.priceSpecification).map(find)) if (isObj(s)) checkValues(s, type, own, find);
    }
    return { n, own, lack: requiredIssues(n, find, !owned.has(n) && !owned.has(n['@id'])) };
  });
  // A partial copy of a complete item is not a fault: Google uses the complete one (SEO plugins often
  // write both). It is a copy when it shares a name, link, @id or SKU, or carries nothing to tell them
  // apart. A different item of the same type stands on its own. A breadcrumb trail always does.
  // Kept by type, so that a long list is not compared item by item with itself.
  const complete = new Map<string, Set<string>>();
  for (const c of checked) if (!c.lack.length) for (const r of typesOf(c.n).map(ruleOf)) if (REQUIRED[r]) { const s = complete.get(r) ?? new Set<string>(); for (const k of identity(c.n)) s.add(k); complete.set(r, s); }
  for (const c of checked) {
    const rules = typesOf(c.n).map(ruleOf), id = identity(c.n);
    const copy = c.lack.length > 0 && !rules.includes('breadcrumblist') && rules.some(r => { const s = complete.get(r); return !!s && (!id.length || id.some(k => s.has(k))); });
    const mark = fromMicrodata.has(c.n) ? { format: 'microdata' as const } : {};
    for (const i of [...c.own, ...(copy ? [] : c.lack)]) issues.push({ ...i, ...mark });
  }
  // One line per fault for a whole list, with how many of its products have it.
  const listed = listedProducts(nodes, find), faults = new Map<string, { issue: SchemaIssue; names: string[] }>();
  for (const p of listed) {
    const own = requiredIssues(p, find, false);
    for (const v of list(p.offers).map(find)) if (isObj(v)) checkValues(v, nameOf(p), own, find);
    for (const i of own) { const f = faults.get(i.detail) ?? { issue: i, names: [] }; f.names.push(String(p.name ?? p.url ?? 'unnamed').slice(0, 80)); faults.set(i.detail, f); }
  }
  for (const { issue, names } of faults.values()) issues.push({ ...issue, detail: `${issue.detail} ${names.length} of the ${listed.length} products listed on this page: ${names.slice(0, 3).join(', ')}${names.length > 3 ? '...' : '.'}` });
  checkRatings(nodes, issues, find);
  // One theme fault repeated by thirty variants is one line, not thirty.
  const said = new Set<string>();
  return issues.filter(i => { const k = `${i.kind}|${i.type}|${i.detail}|${i.format ?? ''}`; return !said.has(k) && !!said.add(k); });
}
