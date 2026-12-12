import { asc } from 'drizzle-orm';
import type { CustomerDto } from '@/lib/api-types';
import type { Database } from '@/server/db/client';
import { customers } from '@/server/db/schema';

export async function listCustomers(db: Database): Promise<CustomerDto[]> {
  return db
    .select({ id: customers.id, name: customers.name, email: customers.email })
    .from(customers)
    .orderBy(asc(customers.name));
}
