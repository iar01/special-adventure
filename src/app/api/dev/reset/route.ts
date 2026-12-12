import { getDb } from '@/server/db/client';
import { recreateSchema } from '@/server/db/maintenance';
import { seedDatabase } from '@/server/db/seed';
import { getEnv } from '@/server/env';
import { apiRoute, json } from '@/server/http/api-route';
import { ApiError } from '@/server/http/errors';

export const dynamic = 'force-dynamic';

/** Restores demo data for reviewers. Disabled (404) unless ENABLE_DEV_RESET=true. */
export const POST = apiRoute({ mutating: true }, async () => {
  if (!getEnv().ENABLE_DEV_RESET) throw new ApiError(404, 'NOT_FOUND', 'Not found');
  const db = getDb();
  await recreateSchema(db);
  await seedDatabase(db);
  return json({ status: 'reset' });
});
