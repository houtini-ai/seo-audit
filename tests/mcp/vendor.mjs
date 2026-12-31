// Stands in for DataForSEO inside the server under test (node --import): every purchase is written down, and nothing leaves this computer.
import { appendFileSync } from 'node:fs';
const real = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith('https://api.dataforseo.com/')) return real(url, init);
  if (/trends\/categories/.test(url)) return Response.json({ status_code: 20000, cost: 0, tasks: [{ status_code: 20000, result: [] }] });
  if (/fails\.example/.test(init?.body ?? '')) return Response.json({ status_code: 20000, cost: 0, tasks: [{ status_code: 40501, status_message: 'Invalid Field: target', result: null }] });
  appendFileSync(process.env.PURCHASES, `${new URL(url).pathname}\n`);
  return Response.json({ status_code: 20000, cost: Number(process.env.VENDOR_COST) || 0.01, tasks: [{ status_code: 20000, result: [{ items: [{ domain: 'rival.example', keyword: 'tents', ...(/\/serp\//.test(url) ? { type: 'organic', rank_group: 1, url: 'https://rival.example/' } : {}) }] }] }] });
};
