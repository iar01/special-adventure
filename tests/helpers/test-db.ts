import type { Pool } from 'pg';
import { createDatabase, createPool, type Database } from '@/server/db/client';
import { recreateSchema } from '@/server/db/maintenance';
import { seedDatabase } from '@/server/db/seed';

export type TestDb = {
  pool: Pool;
  db: Database;
  reset: () => Promise<void>;
  close: () => Promise<void>;
};

/**
 * Connects to TEST_DATABASE_URL only. Refuses to run against any database whose name
 * does not end in `_test`, because `reset()` drops every table.
 */
export function createTestDb(): TestDb {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is not set (see .env.example).');
  const databaseName = new URL(url).pathname.replace(/^\//, '');
  if (!databaseName.endsWith('_test')) {
    throw new Error(`Refusing to run destructive tests against "${databaseName}".`);
  }

  const pool = createPool(url, { max: 25 });
  const db = createDatabase(pool);
  return {
    pool,
    db,
    reset: async () => {
      await recreateSchema(db);
      await seedDatabase(db);
    },
    close: () => pool.end(),
  };
}

/** Runs `fn` and returns the PostgreSQL error code it fails with (or undefined if it succeeds). */
export async function pgCodeOf(fn: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await fn();
    return undefined;
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : 'non-pg-error';
  }
}
