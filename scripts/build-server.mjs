/*
 * Compiles the worker and the DB CLI to plain JavaScript for production images (no tsx at runtime).
 * Our own code (incl. `@/` imports) is bundled; every runtime dependency from package.json stays
 * external and is loaded from node_modules — native/dynamic packages (pg, pg-boss, pino) work unchanged.
 */
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

await build({
  entryPoints: { worker: 'src/worker.ts', 'db-cli': 'scripts/db-cli.ts' },
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  tsconfig: 'tsconfig.json',
  external: Object.keys(pkg.dependencies ?? {}),
  logLevel: 'info',
});
