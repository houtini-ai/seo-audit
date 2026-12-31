/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// SSRF guard for fetches of URLs that come from third parties: competitor pages from a SERP, the
// outbound links a crawled page carries, and every redirect they answer with. Such a URL (or a
// redirect, or a DNS name) can point at 169.254.169.254, 10.x, 127.0.0.1 or ::1, and the response
// came back to the model (a competitor fetch returned instance-metadata text into the recon packet).
// The check runs where the socket is opened, on the address actually connected to, so it covers
// every redirect hop and a DNS name that resolves to a private address (rebinding included).
// The user's OWN site may be local or on an intranet, so it goes through ownSiteAgent, which refuses only
// link-local addresses. guardedFetch.ts picks between the two at every redirect hop.
import dns from 'node:dns';
import net from 'node:net';
import { Agent, buildConnector } from 'undici';

const blocked = new net.BlockList();
for (const [addr, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(addr, prefix, 'ipv4');
for (const [addr, prefix] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001:db8::', 32],
  // Translated inside a private network, and Teredo, which hides an IPv4 address.
  ['64:ff9b:1::', 48], ['2001::', 32]] as const) blocked.addSubnet(addr, prefix, 'ipv6');

let allowPrivate = false;
/** Test seam only: the probes stand local 127.0.0.1 servers in for third-party hosts. */
export function allowPrivateAddressesForTests(on: boolean): void { allowPrivate = on; }

/** The IPv4 address an IPv6 one stands for: mapped, translated (NAT64 64:ff9b::/96), 6to4 (2002::/16) or the old compatible form. */
function inside(v6: string): string | null {
  const [head, tail] = new URL(`http://[${v6}]`).hostname.slice(1, -1).split('::'), part = (s?: string): number[] => (s ? s.split(':').map(x => parseInt(x, 16)) : []); // the URL writes any dotted end in hex
  const a = part(head), b = part(tail), g = tail === undefined ? a : [...a, ...Array<number>(8 - a.length - b.length).fill(0), ...b];
  const v4 = (hi: number, lo: number): string => [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
  if (g[0] === 0x2002) return v4(g[1], g[2]);
  const before = g.slice(0, 6).join();
  return before === '0,0,0,0,0,65535' || before === '100,65435,0,0,0,0' || before === '0,0,0,0,0,0' ? v4(g[6], g[7]) : null;
}

/** Is this address, or the IPv4 one it stands for, on the list? Something that is not an address counts as listed. */
function listed(list: net.BlockList, ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, ''), v = net.isIP(bare);
  if (!v) return true;
  if (v === 4) return list.check(bare, 'ipv4');
  const [plain, zone] = bare.split('%'); // a zone (%eth0) belongs to this network
  if ((zone !== undefined && list === blocked) || list.check(plain, 'ipv6')) return true;
  const v4 = inside(plain);
  return v4 !== null && list.check(v4, 'ipv4');
}
/** True for an address a third-party URL may reach: not loopback, private, link-local, CGNAT, reserved or multicast. */
export const isPublicAddress = (ip: string): boolean => !listed(blocked, ip);

// Link-local addresses and the cloud metadata services on them. No website lives there, so they are
// refused even as the property's own host. Every other address the user asks for directly is theirs to crawl.
const never = new net.BlockList();
never.addSubnet('169.254.0.0', 16, 'ipv4'); never.addSubnet('fe80::', 10, 'ipv6'); never.addAddress('fd00:ec2::254', 'ipv6');

/** Who an address is judged for: the property's own site, or anybody else's. */
export type Whose = 'own' | 'other';
export const mayReach = (ip: string, whose: Whose): boolean => !listed(never, ip) && (whose === 'own' || allowPrivate || isPublicAddress(ip));

export class BlockedAddressError extends Error {
  readonly code = 'EBLOCKEDADDRESS';
  constructor(host: string, ip: string) { super(`refused: ${host} resolves to ${ip}, a private or local address`); }
}
/** Was a request refused here (undici puts the reason in `cause`)? Asking again would get the same answer. */
export const wasRefused = (e: unknown): boolean => [e, (e as { cause?: unknown } | null)?.cause].some(x => (x as { code?: string } | null)?.code === 'EBLOCKEDADDRESS');

// A site is on this computer or a private network, or it is on the open internet: the first answer to its name says
// which, for the whole crawl or render. A stranger's name server could otherwise answer with its own page first and
// with 192.168.1.1 next, and the page's scripts would then read the user's router as if it were part of the site.
const onTheInternet = new Map<string, boolean>();
const site = (host: string): string => host.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
/** Decide again: called when a crawl or a render of this site begins, because a site can really move. */
export const newVisit = (host: string): void => { onTheInternet.delete(site(host)); };

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;
/** dns.lookup that fails when any answer may not be reached. The socket opens to the very address judged. */
export const guardedLookup = (whose: Whose) => (hostname: string, options: dns.LookupOptions, callback: LookupCb): void => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, [] as dns.LookupAddress[]);
    let list = addresses as dns.LookupAddress[], as = whose;
    if (whose === 'own' && list.length) {
      const k = site(hostname), open = list.filter(a => isPublicAddress(a.address));
      if (!onTheInternet.has(k)) onTheInternet.set(k, open.length > 0);
      if (onTheInternet.get(k)) { as = 'other'; if (open.length) list = open; }
    }
    const bad = list.find(a => !mayReach(a.address, as));
    if (bad) return callback(new BlockedAddressError(hostname, bad.address), [] as dns.LookupAddress[]);
    if (options.all) return callback(null, list);
    const first = list[0];
    return first ? callback(null, first.address, first.family) : callback(Object.assign(new Error(`no address for ${hostname}`), { code: 'ENOTFOUND' }), [] as dns.LookupAddress[]);
  });
};
/** A host written as an address is never looked up, so it is judged here. Null: go ahead. */
export function refusal(hostname: string, whose: Whose): BlockedAddressError | null {
  const host = hostname.replace(/^\[|\]$/g, '');
  return net.isIP(host) && !mayReach(host, whose) ? new BlockedAddressError(host, host) : null;
}

type AgentOptions = NonNullable<ConstructorParameters<typeof Agent>[0]>;
function guardedAgent(whose: Whose, options: AgentOptions, tls: buildConnector.BuildOptions): Agent {
  const connector = buildConnector({ ...tls, lookup: guardedLookup(whose) } as buildConnector.BuildOptions);
  return new Agent({
    ...options,
    connect: (opts, callback) => {
      const no = refusal(String(opts.hostname ?? ''), whose);
      if (no) { callback(no, null); return; }
      connector(opts, callback);
    },
  });
}
/** An undici Agent that only connects to public addresses: the dispatcher for anybody else's site. */
export const publicOnlyAgent = (options: AgentOptions = {}): Agent => guardedAgent('other', options, {});
/** The one for the property's own site, which may be on this computer or a private network, but never link-local. */
export const ownSiteAgent = (options: AgentOptions = {}, tls: buildConnector.BuildOptions = {}): Agent => guardedAgent('own', options, { allowH2: options.allowH2, ...tls });
