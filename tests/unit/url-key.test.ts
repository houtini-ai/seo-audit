import { describe, expect, it } from 'vitest';
import { assertPropertyId, brandToken, hostFormForProperty, urlKey } from '../../src/core/url-key.js';

describe('urlKey: one page has one key, however it is written', () => {
  const apex = { hostForm: 'apex' } as const;
  it.each([
    ['http://example.com/a'], ['https://example.com/a/'], ['https://www.example.com/a'], ['https://EXAMPLE.com/a'], ['https://example.com:443/a'],
    ['http://example.com:80/a'], ['https://example.com/a#part'], ['https://example.com/a?utm_source=x&gclid=1'], ['  https://example.com/a  '],
  ])('%s', u => expect(urlKey(u, apex)).toBe('https://example.com/a'));
  it('keeps what makes a different page', () => {
    const keys = ['https://example.com/a', 'https://example.com/A', 'https://example.com/a?colour=red', 'https://example.com/a/b', 'https://shop.example.com/a', 'https://example.com:8443/a'].map(u => urlKey(u, apex));
    expect(new Set(keys).size).toBe(6);
  });
  it('puts parameters in one order, and drops only the tracking ones', () =>
    expect(urlKey('https://example.com/a?b=2&utm_medium=mail&a=1&a=0')).toBe(urlKey('https://example.com/a?a=0&a=1&b=2')));
  it('is the same when keyed again', () => { const k = urlKey('http://www.example.com/a%20b/?q=a+b&z=%26', apex); expect(urlKey(k, apex)).toBe(k); });
  it('keeps the root slash, and unifies www the way the property asks', () => {
    expect(urlKey('https://example.com')).toBe('https://example.com/');
    expect(urlKey('https://example.com/a', { hostForm: 'www' })).toBe('https://www.example.com/a');
    expect(urlKey('https://www.example.com/a')).toBe('https://www.example.com/a');
  });
  it('never throws on something that is not a web address', () => expect(['', 'not a url', 'mailto:a@example.com', 'tel:123'].map(u => urlKey(u, apex))).toEqual(['', 'not a url', 'mailto:a@example.com', 'tel:123']));
});
describe('properties', () => {
  it('a domain property covers both hosts, a prefix property its own', () => expect(['sc-domain:example.com', 'https://www.example.com/', 'https://example.com/', 'nonsense'].map(hostFormForProperty)).toEqual(['apex', 'www', 'apex', 'asis']));
  it('refuses what is not a property before anything is stored for it', () => {
    for (const s of ['sc-domain:example.com', 'https://example.com/', 'example.co.uk']) expect(assertPropertyId(s)).toBe(s);
    for (const s of ['', 'example', 'file:///etc/passwd', 'javascript:alert(1)', 'sc-domain:', 'sc-domain:../../x', 'https://']) expect(() => assertPropertyId(s), s).toThrow(/not a website property/);
  });
  it('reads the brand from the name, or none when it is too short', () => expect(['sc-domain:example.co.uk', 'https://www.my-brand.com/', 'sc-domain:ab.com'].map(brandToken)).toEqual(['example', 'mybrand', null]));
});
