import { defineConfig } from 'vitest/config';

// The built server, started as Claude starts it: over stdio, with a copy of the demo property, no keys and no network.
export default defineConfig({ test: { root: import.meta.dirname, include: ['*.test.ts'], fileParallelism: false, testTimeout: 30_000, hookTimeout: 120_000 } });
