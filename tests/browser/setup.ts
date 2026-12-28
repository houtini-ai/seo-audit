import { serve } from './serve.js';

export default async (): Promise<() => Promise<void>> => {
  const s = await serve();
  process.env.DASH_URL = s.url; process.env.DASH_SITE = s.site;
  return s.stop;
};
