import '../shared/no-network.mjs';
import { vi } from 'vitest';

// No unit test may reach the network, and none may find a real key. A request is a failure that names itself.
vi.stubGlobal('fetch', (u: unknown) => Promise.reject(new Error(`unit tests make no requests: ${String(u)}`)));
for (const k of Object.keys(process.env)) if (/^(SAC_|DATAFORSEO_|MAJESTIC_|CRUX_|GEMINI_|MERCHANT_|GOOGLE_)/.test(k)) delete process.env[k];
