import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import { getEnv } from '@/server/env';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;
/** A transaction handle; domain functions accept `Database | Transaction` so callers choose the boundary. */
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export type DbExecutor = Database | Transaction;

export function createPool(connectionString: string, overrides: PoolConfig = {}): Pool {
  return new Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000, ...overrides });
}

export function createDatabase(pool: Pool): Database {
  return drizzle(pool, { schema });
}

/*
 * Process-wide singletons for the web app and the worker.
 * Cached on globalThis so Next.js dev hot-reload does not open a new pool on every change.
 * Tests never use these — they build their own pool against the test database (dependency injection).
 */
type DbGlobals = { __supportPool?: Pool; __supportDb?: Database };
const globals = globalThis as typeof globalThis & DbGlobals;

export function getPool(): Pool {
  globals.__supportPool ??= createPool(getEnv().DATABASE_URL);
  return globals.__supportPool;
}

export function getDb(): Database {
  globals.__supportDb ??= createDatabase(getPool());
  return globals.__supportDb;
}
