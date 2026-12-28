import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startRenderProxy, type RenderProxy } from '../../src/core/renderProxy.js';

// A site can answer with anything. Whatever it sends, the program carries on: an error thrown inside a reply
// handler would end the whole server, not just the page.
const REPLIES: Record<string, (s: net.Socket) => void> = {
  '/099': s => s.end('HTTP/1.1 099 Odd\r\nContent-Length: 2\r\n\r\nhi'),
  '/bytes': s => s.end(Buffer.concat([Buffer.from('HTTP/1.1 200 OK\r\nX-Odd: a'), Buffer.from([0x01, 0x7f, 0xe9]), Buffer.from('b\r\nContent-Length: 2\r\n\r\nhi')])),
  '/both': s => s.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nhi\r\n0\r\n\r\n'),
  '/reset': s => { s.write('HTTP/1.1 200 OK\r\nContent-Length: 900\r\n\r\nhi'); setTimeout(() => s.resetAndDestroy(), 30); },
  '/101': s => s.end('HTTP/1.1 101 Switching\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n'),
  '/noise': s => s.end('not http at all'),
  '/ok': s => s.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi'),
};
const site = net.createServer(s => { s.on('error', () => { /* it hung up */ }); s.once('data', d => REPLIES[d.toString().split(' ')[1].replace(/^http:\/\/[^/]+/, '')]?.(s)); });
let proxy: RenderProxy;
const thrown = vi.fn();
beforeAll(async () => { process.on('uncaughtException', thrown); await new Promise<void>(r => site.listen(0, '127.0.0.1', r)); proxy = await startRenderProxy('127.0.0.1'); });
afterAll(async () => { process.off('uncaughtException', thrown); await proxy.close(); site.close(); });

const through = (path: string): Promise<number | string> => new Promise(done => {
  const u = new URL(proxy.server), q = http.request({ host: u.hostname, port: u.port, path: `http://127.0.0.1:${(site.address() as AddressInfo).port}${path}`, agent: false }, r => { r.on('error', () => done('cut off')); r.on('end', () => done(r.statusCode!)); r.resume(); });
  q.on('error', () => done('cut off')); q.setTimeout(3000, () => { q.destroy(); done('cut off'); }); q.end();
});
const tunnel = (to: string): Promise<string> => new Promise(done => { const u = new URL(proxy.server), s = net.connect(Number(u.port), u.hostname, () => s.write(`CONNECT ${to} HTTP/1.1\r\nHost: ${to}\r\n\r\n`)); s.once('data', d => { s.destroy(); done(d.toString().split('\r\n')[0]); }); s.on('error', () => done('cut off')); });

describe('the way out for a rendered page', () => {
  it('a status no server may send becomes a 502', async () => { expect(await through('/099')).toBe(502); });
  it.each(['/bytes', '/both', '/reset', '/101', '/noise'])('%s ends that request and nothing else', async p => { await through(p); expect(await through('/ok')).toBe(200); });
  it.each(['127.0.0.1:99999', '127.0.0.1:0', 'nonsense'])('a tunnel to %s is refused', async to => { expect(await tunnel(to)).toMatch(/ (400|502) |cut off/); expect(await through('/ok')).toBe(200); });
  it('nothing was thrown where nobody could catch it', async () => { await new Promise(r => setTimeout(r, 100)); expect(thrown).not.toHaveBeenCalled(); });
});
