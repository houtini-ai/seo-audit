// DataForSeoClient's handling of the vendor's reply and of its own cache, with a fake vendor: no
// network, no cost. A paid answer is never lost, and a gateway error page is reported by its status.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

const { DataForSeoClient } = await import(new URL(`${process.env.DIST ?? '../dist'}/core/DataForSeoClient.js`, import.meta.url));

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m}`); } };
const dir = mkdtempSync(path.join(os.tmpdir(), 'dfs-client-'));
const reply = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const good = { status_code: 20000, cost: 0.05, tasks: [{ status_code: 20000, result: [{ x: 1 }] }] };

{
  const file = path.join(dir, 'locked.db');
  let paid = 0, spent = 0;
  const c = new DataForSeoClient('u', 'p', file, 20, { fetchImpl: async () => { paid++; return reply(good); }, onCost: (_e, usd) => { spent += usd; } });
  // Shorten the wait for the lock, so the probe doesn't sit out better-sqlite3's five seconds.
  c.cache.pragma('busy_timeout = 50');
  const lock = new Database(file);
  lock.exec('BEGIN IMMEDIATE');
  const r = await c.call('/v3/x', [{ a: 1 }]).catch(e => e);
  ok(r?.tasks?.[0]?.result?.[0]?.x === 1 && r.cost === 0.05, `a locked cache still returns the paid answer (${r?.message ?? 'returned'})`);
  ok(paid === 1 && spent === 0.05, `it was paid for and counted once (${paid} call, $${spent})`);
  lock.exec('ROLLBACK');
  lock.close();
  await c.call('/v3/y', [{ a: 1 }]);
  const again = await c.call('/v3/y', [{ a: 1 }]);
  ok(again.cached && paid === 2, 'once the lock is gone, answers are cached as before');
  c.close();
}
{
  const fetchImpl = async (u) => {
    if (String(u).includes('html')) return reply('<html>502 Bad Gateway</html>', 502);
    if (String(u).includes('odd')) return reply('not json');
    return reply({ status_code: 40100, status_message: 'You are not Authorized.' }, 401);
  };
  const c = new DataForSeoClient('u', 'p', path.join(dir, 'errors.db'), 20, { fetchImpl });
  const msg = async p => (await c.call(p, [{}]).catch(e => e)).message;
  const html = await msg('/v3/html');
  ok(/failed: 502/.test(html) && !/Unexpected token/.test(html), `an HTML error page is reported by its status (${html})`);
  ok(/failed: 200 the reply was not JSON/.test(await msg('/v3/odd')), 'a 200 that is not JSON is an error, not an empty result');
  ok(/401 You are not Authorized/.test(await msg('/v3/auth')), "the vendor's own message is kept");
  c.close();
}
rmSync(dir, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
