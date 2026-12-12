import { getDb } from '@/server/db/client';
import { apiRoute, json } from '@/server/http/api-route';
import { listCustomers } from '@/server/queries/customers';

export const dynamic = 'force-dynamic';

/** Demo-only: the "simulate customer" page picks who is writing in. */
export const GET = apiRoute({}, async () => json({ customers: await listCustomers(getDb()) }));
