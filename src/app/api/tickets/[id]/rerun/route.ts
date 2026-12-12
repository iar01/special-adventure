import { UuidSchema } from '@/lib/schemas';
import { getDb } from '@/server/db/client';
import { apiRoute, json } from '@/server/http/api-route';
import { ApiError } from '@/server/http/errors';
import { parseOrThrow } from '@/server/http/request';
import { requireReviewer } from '@/server/http/reviewer';
import { tryEnqueueAgentRun } from '@/server/jobs/queue';
import { requestRerun } from '@/server/tickets/rerun-ticket';

export const dynamic = 'force-dynamic';

export const POST = apiRoute<{ id: string }>({ mutating: true }, async (request, params) => {
  const ticketId = parseOrThrow(UuidSchema, params.id);
  const reviewer = requireReviewer(request);
  const result = await requestRerun(getDb(), ticketId, reviewer);
  if (result.kind === 'not_found') throw new ApiError(404, 'NOT_FOUND', 'Ticket not found');
  if (result.kind === 'busy') throw new ApiError(409, 'TICKET_BUSY', result.reason);
  await tryEnqueueAgentRun(ticketId);
  return json({ status: 'queued' }, 202);
});
