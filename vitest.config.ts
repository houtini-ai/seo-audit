import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// Unit tests: one module at a time, no network, no keys, a temporary folder each. They read src/ directly, so no build is needed.
export default defineConfig({
  test: { include: ['tests/unit/**/*.test.ts'], setupFiles: [fileURLToPath(new URL('tests/unit/setup.ts', import.meta.url))], testTimeout: 10000, environment: 'node' },
});
