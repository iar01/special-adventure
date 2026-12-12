import { defineConfig } from 'drizzle-kit';

// Used only for `drizzle-kit generate` (SQL migrations are generated from the schema and committed).
// Migrations are applied by our own script (`npm run db:migrate`), so no credentials are needed here.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/server/db/schema.ts',
  out: './drizzle',
  strict: true,
  verbose: true,
});
