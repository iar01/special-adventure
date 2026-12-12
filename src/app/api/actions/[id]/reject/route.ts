import { RejectSchema, UuidSchema } from '@/lib/schemas';
import { getDomainDeps } from '@/server/composition';
import { rejectAction } from '@/server/domain/decisions';
import { apiRoute } from '@/server/http/api-route';
import { decisionResponse } from '@/server/http/decision-response';
import { parseOrThrow, readJson } from '@/server/http/request';
import { requireReviewer } from '@/server/http/reviewer';

export const dynamic = 'force-dynamic';

export const POST = apiRoute<{ id: string }>({ mutating: true }, async (request, params) => {
  const actionId = parseOrThrow(UuidSchema, params.id);
  const reviewer = requireReviewer(request);
  const { expectedVersion, note } = await readJson(request, RejectSchema);
  return decisionResponse(
    await rejectAction(getDomainDeps(), { actionId, reviewer, expectedVersion, note }),
  );
});
