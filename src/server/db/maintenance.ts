import path from 'node:path';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Database } from './client';

const MIGRATIONS_FOLDER = path.join(process.cwd(), 'drizzle');

export async function runMigrations(db: Database): Promise<void> {
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
}

/**
 * Drops every table, type and the migration history, then re-applies migrations.
 * Destructive by design — callers must gate it (dev reset flag, `_test` database name).
 * DROP SCHEMA is used instead of TRUNCATE because audit_events rejects TRUNCATE.
 */
export async function recreateSchema(db: Database): Promise<void> {
  await db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
  await db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
  await db.execute(sql`CREATE SCHEMA public`);
  await runMigrations(db);
}
