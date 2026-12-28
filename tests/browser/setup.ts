import { serve } from './serve.js';

export default async (): Promise<() => Promise<void>> => {
  const s = await serve();
  process.env.DASH_URL = s.url; process.env.DASH_SITE = s.site;
  // The first look at a site works everything out, then keeps it: done once here, not while four pages wait for it.
  const r = await fetch(`${s.url}/api/call`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'get_dashboard_data', arguments: { siteUrl: s.site } }) });
  if (!r.ok) throw new Error(`the dashboard has no data to show: ${await r.text()}`);
  return s.stop;
};
