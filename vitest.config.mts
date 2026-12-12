import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

// Load .env for tests and point DATABASE_URL at the dedicated test database,
// so no test can ever touch the development data.
const fileEnv = loadEnv('test', process.cwd(), '');

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    env: { ...fileEnv, DATABASE_URL: fileEnv.TEST_DATABASE_URL ?? '' },
    // DB-backed tests share one database; run files sequentially for deterministic setup/teardown.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
