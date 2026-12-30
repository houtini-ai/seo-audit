import { describe, expect, it } from 'vitest';
import { validateJsonLdColumn } from '../../src/audit/schema-validate.js';
import { extractPage } from '../../src/core/extract.js';
import { REGROUPED_CHECKS, regroupedNote } from '../../src/audit/history.js';

const col = (...o: unknown[]): string => JSON.stringify(o.map(x => JSON.stringify(x))), C = { '@context': 'https://schema.org' };
/** Every fault as "kind:fields". Each rule below is tried on markup that breaks it and on markup that does not. */
const wrong = (...o: object[]): string[] => validateJsonLdColumn(col(...o.map(x => ({ ...C, ...x })))).map(i => `${i.kind}:${i.fields?.join() ?? ''}`);
const offer = { '@type': 'Offer', price: '10.00', priceCurrency: 'GBP' }, product = { '@type': 'Product', name: 'A', offers: offer };
const step = (position: number | null, name: string | null, item?: unknown): object => ({ '@type': 'ListItem', ...(position == null ? {} : { position }), ...(name == null ? {} : { name }), ...(item == null ? {} : { item }) });
const crumbs = (...itemListElement: object[]): object => ({ '@type': 'BreadcrumbList', itemListElement });

describe('an item described in one place and named in another', () => {
  it('follows the name before it says anything is missing', () => {
    expect(wrong({ '@graph': [{ '@type': 'Product', name: 'A', offers: { '@id': '#o' }, image: { '@id': '#i' } }, { ...offer, '@id': '#o' }, { '@type': 'ImageObject', '@id': '#i', url: 'https://e.com/a.png' }] })).toEqual([]);
    expect(wrong({ '@graph': [{ '@type': 'Product', name: 'A', offers: { '@id': '#o' } }, { '@type': 'Offer', '@id': '#o', price: '10' }] })).toEqual(['required:offers.priceCurrency']);
    expect(wrong({ '@graph': [{ '@type': 'Article', image: { '@id': '#i' } }, { '@type': 'ImageObject', '@id': '#i', url: '/a.png' }] })).toContain('value:image');
  });
  it('says nothing about an item described on another page', () => expect(wrong({ '@type': 'Product', name: 'A', offers: { '@id': 'https://e.com/b#offer' }, image: { '@id': '#logo' } })).toEqual([]));
  it('reads two parts with one @id as one item, and leaves a page with the same @id alone', () => {
    expect(wrong({ '@type': 'Product', '@id': '#p', name: 'A' }, { '@type': 'Product', '@id': '#p', offers: offer })).toEqual([]);
    expect(wrong({ '@type': 'WebPage', '@id': '#p', name: 'Page' }, { '@type': 'Product', '@id': '#p', offers: offer })).toEqual(['required:name']);
  });
  it('knows a person who names the page as the page\'s subject', () => {
    const page = { '@type': 'ProfilePage', '@id': 'https://e.com/a' };
    expect(wrong({ '@graph': [page, { '@type': 'Person', name: 'Ann', mainEntityOfPage: { '@id': 'https://e.com/a' } }] })).toEqual([]);
    expect(wrong(page)).toEqual(['required:mainEntity']);
  });
});

describe('which items are checked', () => {
  it('a type with a prefix, in lower case or second in a list', () => { for (const t of ['schema:Product', 'https://schema.org/Product', 'product', ['Thing', 'Product']]) { expect(wrong({ ...product, '@type': t }), String(t)).toEqual([]); expect(wrong({ '@type': t, name: 'A' }), String(t)).toEqual(['required:offers,review,aggregateRating']); } });
  it('a kind of local business, event or app, not a product model, and what a dataset is built on', () => {
    // A model is not for sale: Google stopped reporting a site's lists the day it marked them up as ProductModel.
    expect(wrong({ '@type': 'ProductModel', name: 'M' })).toEqual([]);
    expect(wrong({ '@type': 'Dataset', name: 'D', description: 'E', isBasedOn: [{ '@type': 'Dataset', name: 'F' }] })).toEqual(['required:description']);
    expect([wrong({ '@type': 'Dentist', name: 'D' }), wrong({ '@type': 'MusicEvent', name: 'M' })]).toEqual([['required:address'], ['required:startDate,location']]);
    expect(wrong({ '@type': 'Dentist', name: 'D', address: 'High St' }, { '@type': 'BroadcastEvent' }, { '@type': 'OnlineStore', name: 'S' })).toEqual([]);
  });
  it('the products a page lists, as Google does, in one line however many there are', () => {
    const items = (...l: object[]): object => ({ '@type': 'ItemList', itemListElement: l.map((item, i) => ({ '@type': 'ListItem', position: i + 1, item })) });
    const said = validateJsonLdColumn(col({ ...C, '@type': 'CollectionPage', mainEntity: items(product, { '@type': 'Product', name: 'B' }, { '@type': 'Product', name: 'C' }) }));
    expect(said.map(i => i.detail)).toEqual(['Product needs at least one of: offers, review, aggregateRating. 2 of the 3 products listed on this page: B, C.']);
    expect(wrong(items(product, product), items({ '@type': 'WebPage', name: 'W' }), { '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', position: 1, url: 'https://e.com/a' }] })).toEqual([]);
  });
  it('the item a page is about, but not the products it mentions', () => {
    const bare = { '@type': 'Product', name: 'B' };
    expect(wrong({ '@type': 'WebPage', mainEntity: bare })).toEqual(['required:offers,review,aggregateRating']);
    expect(wrong({ '@type': 'Article', about: bare, mentions: [bare] })).toEqual([]);
  });
  it('each variant, with what its group says for all of them', () => {
    const group = (...hasVariant: object[]): object => ({ '@type': 'ProductGroup', name: 'G', hasVariant });
    expect(wrong(group({ '@type': 'Product', sku: '1', offers: offer }, { '@type': 'Product', url: 'https://e.com/red' }))).toEqual([]);
    expect(wrong(group({ '@type': 'Product', sku: '1', offers: { '@type': 'Offer', price: '£5' } }))).toEqual(['value:price', 'required:offers.priceCurrency']);
  });
  it('a second product that is not a copy of the good one', () => {
    expect(wrong(product, { '@type': 'Product', name: 'B', offers: { '@type': 'Offer' } })).toEqual(['required:offers.price,offers.priceCurrency']);
    expect(wrong(product, { '@type': 'Product', name: 'a ' }, { '@type': 'Product', description: 'no name' })).toEqual([]);
  });
});

describe('what Google asks for', () => {
  it('a breadcrumb: a place, a name and a link for every step but the last', () => {
    expect(wrong(crumbs(step(1, 'Home', 'https://e.com/'), step(2, 'Here')))).toEqual([]);
    expect(wrong(crumbs(step(1, null, { '@id': 'https://e.com/', name: 'Home' }), step(2, 'Here')))).toEqual([]);
    expect(wrong(crumbs())).toEqual(['required:itemListElement']);
    expect(wrong(crumbs(step(null, 'Home', 'https://e.com/'), step(2, null, 'https://e.com/b'), step(3, 'C'), step(4, 'D')))).toEqual(['required:itemListElement.position,itemListElement.name,itemListElement.item']);
    // A good trail does not excuse a bad one.
    expect(wrong(crumbs(step(1, 'Home', 'https://e.com/'), step(2, 'Here')), crumbs())).toEqual(['required:itemListElement']);
  });
  it('stars: a value and a count, inside the scale', () => {
    const rated = (r: object): string[] => wrong({ ...product, aggregateRating: { '@type': 'AggregateRating', ...r } });
    expect([rated({ ratingValue: 4.5, reviewCount: 3 }), rated({ ratingValue: '88', bestRating: 100, ratingCount: 20 }), rated({ ratingValue: '60%', ratingCount: 2 })]).toEqual([[], [], []]);
    expect(rated({})).toEqual(['required:aggregateRating.ratingValue,aggregateRating.ratingCount or reviewCount']);
    expect(rated({ ratingValue: 9, reviewCount: 3 })).toEqual(['value:ratingValue']);
    expect(rated({ ratingValue: 0, reviewCount: 0 })).toEqual(['value:ratingCount,reviewCount']);
  });
  it('one scale for one thing, and a shop may use another than its product', () => {
    const r = (worstRating: number): object => ({ ratingValue: 4, reviewCount: 2, bestRating: 5, worstRating });
    expect(wrong({ ...product, aggregateRating: r(0), review: { '@type': 'Review', author: 'A', reviewRating: r(1) } })).toEqual(['value:bestRating,worstRating']);
    expect(wrong({ ...product, aggregateRating: r(0) }, { '@type': 'Organization', name: 'Shop', aggregateRating: r(1) })).toEqual([]);
  });
  it('a review on its own says what it reviews; one that belongs to a product need not', () => {
    const review = { '@type': 'Review', author: 'Ann', reviewRating: { ratingValue: 4 } };
    expect(wrong(review)).toEqual(['required:itemReviewed']);
    expect(wrong({ ...review, itemReviewed: { '@type': 'Product', name: 'A' } })).toEqual([]);
    expect(wrong({ '@graph': [{ ...product, review: { '@id': '#r' } }, { ...review, '@id': '#r' }] })).toEqual([]);
  });
  it('a course needs no provider, and an app needs a price and a rating but no currency', () => {
    expect(wrong({ '@type': 'Course', name: 'A', description: 'B' })).toEqual([]);
    expect(wrong({ '@type': 'WebApplication', name: 'A', offers: { price: 0 }, aggregateRating: { ratingValue: 4, ratingCount: 2 } })).toEqual([]);
    expect(wrong({ '@type': 'SoftwareApplication', name: 'A' })).toEqual(['required:offers', 'required:aggregateRating,review']);
  });
  it('a question page and a forum post', () => {
    expect(wrong({ '@type': 'QAPage', mainEntity: { '@type': 'Question', name: 'Q', answerCount: 0 } })).toEqual(['required:mainEntity.acceptedAnswer or suggestedAnswer']);
    expect(wrong({ '@type': 'QAPage', mainEntity: { '@type': 'Question', name: 'Q', answerCount: 1, suggestedAnswer: { text: 'A' } } })).toEqual([]);
    const post = { '@type': 'DiscussionForumPosting', author: { name: 'Ann' }, datePublished: '2026-01-02' };
    expect([wrong({ ...post, text: 'Hi' }), wrong({ ...post, url: 'https://e.com/t' }), wrong(post)]).toEqual([[], [], ['required:text,image,video']]);
  });
  it('spaces and an empty list are not an answer; zero is', () => {
    expect(wrong({ '@type': 'Product', name: '  ', offers: [] })).toEqual(['required:name', 'required:offers,review,aggregateRating']);
    expect(wrong({ ...product, offers: { ...offer, price: 0 } })).toEqual([]);
  });
});

describe('values that can\'t be right', () => {
  it('a day that never was, a currency that is not one, a price below nothing', () => {
    const event = { '@type': 'Event', name: 'E', location: 'Hall' };
    for (const d of ['2026-13-45', '2026-02-30', 'March 5 2026']) expect(wrong({ ...event, startDate: d }), d).toEqual(['value:startDate']);
    for (const d of ['2028-02-29', '2026-01-02T10:00-05:00', '2026-01-02T10:00:00.000Z']) expect(wrong({ ...event, startDate: d }), d).toEqual([]);
    expect(wrong({ ...product, offers: { price: -5, priceCurrency: 'XXQ' } }).sort()).toEqual(['value:price', 'value:priceCurrency']);
    expect(wrong({ ...product, offers: { priceSpecification: { price: '1,299', priceCurrency: 'GBP' } } })).toEqual(['value:price']);
  });
  it('an address that is there but empty', () => expect(validateJsonLdColumn(col({ ...C, '@type': 'BlogPosting', image: '' })).map(i => i.detail)).toEqual(['image is there but empty.']));
  it('a missing @context, in a list too, and a graph that is one item', () => {
    expect(validateJsonLdColumn(col([product])).map(i => i.kind)).toEqual(['context']);
    expect(wrong({ '@graph': { ...product } })).toEqual([]);
  });
});

describe('the page\'s own HTML', () => {
  const page = (body: string, head = ''): ReturnType<typeof extractPage> => extractPage(`<html><head><title>T</title>${head}</head><body>${body}</body></html>`, 'https://e.com/p', 'e.com', {});
  it('reads JSON-LD whose type names a character set, and no other script', () => {
    const ld = (type: string): boolean => page('', `<script type="${type}">{"@type":"Product"}</script>`).jsonLd !== null;
    expect(['application/ld+json; charset=utf-8', ' Application/LD+JSON ', 'application/json', 'text/javascript'].map(ld)).toEqual([true, true, false, false]);
  });
  const good = '<div itemscope itemtype="https://schema.org/Product"><h1 itemprop="name">Anvil</h1><img itemprop="image" src="/a.jpg"><div itemprop="offers" itemscope itemtype="http://schema.org/Offer"><span itemprop="price" content="119.99">£119.99</span><meta itemprop="priceCurrency" content="GBP"></div></div>';
  it('reads microdata as it reads JSON-LD, and holds it to the same rules', () => {
    const p = page(good);
    expect(JSON.parse(JSON.parse(p.microdata!)[0])).toEqual({ ...C, '@type': 'Product', name: 'Anvil', image: 'https://e.com/a.jpg', offers: { '@type': 'Offer', price: '119.99', priceCurrency: 'GBP' } });
    expect([p.jsonLd, validateJsonLdColumn(p.jsonLd, p.microdata)]).toEqual([null, []]);
    const bad = page(good.replace(/<meta[^>]*>/, ''));
    expect(validateJsonLdColumn(null, bad.microdata)).toEqual([{ kind: 'required', type: 'Product', detail: 'Product.offers missing: priceCurrency.', fields: ['offers.priceCurrency'], format: 'microdata' }]);
  });
  it('follows itemref and a breadcrumb\'s link, and leaves other vocabularies alone', () => {
    const trail = '<ol itemscope itemtype="https://schema.org/BreadcrumbList"><li itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem"><a itemprop="item" href="/"><span itemprop="name">Home</span></a><meta itemprop="position" content="1"></li><li itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem"><span itemprop="name">Here</span><meta itemprop="position" content="2"></li></ol>';
    expect(validateJsonLdColumn(null, page(trail).microdata)).toEqual([]);
    expect(validateJsonLdColumn(null, page(trail.replace(' href="/"', '').replace('content="1"', '')).microdata).map(i => i.fields)).toEqual([['itemListElement.position', 'itemListElement.item']]);
    const split = page('<div itemscope itemtype="https://schema.org/Dataset" itemref="d x"><b itemprop="name">N</b></div><p id="d" itemprop="description">About it</p>');
    expect(JSON.parse(JSON.parse(split.microdata!)[0]).description).toBe('About it');
    expect(page('<div itemscope itemtype="http://data-vocabulary.org/Product"></div><div itemscope></div>').microdata).toBeNull();
  });
  it('ends on markup that refers to itself', () => expect(page('<div id="a" itemscope itemtype="https://schema.org/Thing" itemref="a b"><div id="b" itemprop="about" itemscope itemref="a b"></div></div>').microdata).toBeTruthy());
});

it('the first audit with these rules is not compared with the one before', () => {
  expect(REGROUPED_CHECKS['missing-required-fields'].basis).toBe('rules');
  expect(regroupedNote(['missing-required-fields', 'schema-value-errors'])).toMatch(/^structured data findings regrouped in 1\.7\.0/);
});
