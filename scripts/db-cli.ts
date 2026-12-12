/*
 * Database CLI: `npm run db:migrate | db:seed | db:reset`, and `setup` (migrate + seed) for deploy hooks —
 * one command, because some hosts run the pre-deploy command without a shell (so `a && b` would not chain).
 * Thin wrapper — the logic lives in src/server/db/* and is shared with tests and the dev-reset endpoint.
 */
import { createDatabase, createPool } from '@/server/db/client';
import { recreateSchema, runMigrations } from '@/server/db/maintenance';
import { seedDatabase } from '@/server/db/seed';
import { getEnv } from '@/server/env';

type Command = 'migrate' | 'seed' | 'setup' | 'reset';
const COMMANDS: readonly Command[] = ['migrate', 'seed', 'setup', 'reset'];

function parseCommand(value: string | undefined): Command {
  if (value && (COMMANDS as readonly string[]).includes(value)) return value as Command;
  throw new Error(`Usage: db-cli <${COMMANDS.join('|')}>`);
}

async function main(): Promise<void> {
  const command = parseCommand(process.argv[2]);
  const env = getEnv();

  if (command === 'reset' && env.NODE_ENV === 'production' && !env.ENABLE_DEV_RESET) {
    throw new Error(
      'Refusing to reset a production database (set ENABLE_DEV_RESET=true to allow).',
    );
  }

  const pool = createPool(env.DATABASE_URL, { max: 1 });
  const db = createDatabase(pool);
  try {
    if (command === 'migrate') {
      await runMigrations(db);
      console.info('Migrations applied.');
    } else if (command === 'seed' || command === 'setup') {
      if (command === 'setup') {
        await runMigrations(db);
        console.info('Migrations applied.');
      }
      // Idempotent: never touches a database that already has data.
      const { seeded } = await seedDatabase(db);
      console.info(seeded ? 'Seed data inserted.' : 'Database already has data — seed skipped.');
    } else {
      await recreateSchema(db);
      await seedDatabase(db);
      console.info('Database recreated and seeded.');
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
