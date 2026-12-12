import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // DB-backed tests share one database; run files sequentially for deterministic setup/teardown.
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
