// Loaded before a program under test (node --import): nothing it does can leave this computer. Threads load it too.
import net from 'node:net';
import dns from 'node:dns';

const LOCAL = /^(localhost|127(\.\d+){3}|::1|::ffff:127(\.\d+){3}|0\.0\.0\.0|::)$/i;
const refuse = host => Object.assign(new Error(`tests make no outside requests: ${host}`), { code: 'ENOTFOUND' });
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...a) {
  const o = Array.isArray(a[0]) ? a[0][0] : a[0], host = typeof o === 'object' && o ? (o.path ? null : o.host ?? 'localhost') : typeof a[1] === 'string' ? a[1] : 'localhost';
  if (host && !LOCAL.test(String(host).replace(/^\[|\]$/g, ''))) { process.nextTick(() => this.destroy(refuse(host))); return this; }
  return connect.apply(this, a);
};
const lookup = dns.lookup;
dns.lookup = (host, o, cb) => { const done = cb ?? o; if (host && !LOCAL.test(host)) { process.nextTick(done, refuse(host)); return {}; } return cb ? lookup(host, o, cb) : lookup(host, o); };
