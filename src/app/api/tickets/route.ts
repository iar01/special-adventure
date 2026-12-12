import { CreateTicketSchema, QueueViewSchema } from '@/lib/schemas';
import { getDb } from '@/server/db/client';
import { apiRoute, json } from '@/server/http/api-route';
import { ApiError } from '@/server/http/errors';
import { createRateLimiter } from '@/server/http/rate-limit';
import { clientAddress, parseOrThrow, readJson } from '@/server/http/request';
import { tryEnqueueAgentRun } from '@/server/jobs/queue';
import { listQueue } from '@/server/queries/queue';
import { createTicket } from '@/server/tickets/create-ticket';

export const dynamic = 'force-dynamic';

// Each ticket triggers paid LLM calls: cap submissions per client.
const ticketLimiter = createRateLimiter(10, 60_000);

export const GET = apiRoute({}, async (request) => {
  const view = parseOrThrow(QueueViewSchema, request.nextUrl.searchParams.get('view') ?? undefined);
  return json(await listQueue(getDb(), view));
});

export const POST = apiRoute({ mutating: true }, async (request) => {
  ticketLimiter.consume(clientAddress(request));
  const input = await readJson(request, CreateTicketSchema);
  const result = await createTicket(getDb(), input);
  if (result.kind === 'unknown_customer')
    throw new ApiError(422, 'UNKNOWN_CUSTOMER', 'Customer not found');
  // After commit. If this fails the ticket stays `new` and the worker's sweep picks it up.
  await tryEnqueueAgentRun(result.ticket.id);
  return json({ ticket: { id: result.ticket.id, status: result.ticket.status } }, 202);
});
