import { UuidSchema } from '@/lib/schemas';
import { getDb } from '@/server/db/client';
import { apiRoute, json } from '@/server/http/api-route';
import { ApiError } from '@/server/http/errors';
import { parseOrThrow } from '@/server/http/request';
import { getTicketDetail } from '@/server/queries/ticket-detail';

export const dynamic = 'force-dynamic';

export const GET = apiRoute<{ id: string }>({}, async (_request, params) => {
  const ticketId = parseOrThrow(UuidSchema, params.id);
  const detail = await getTicketDetail(getDb(), ticketId);
  if (!detail) throw new ApiError(404, 'NOT_FOUND', 'Ticket not found');
  return json(detail);
});
