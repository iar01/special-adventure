import { ApproveSchema, UuidSchema } from '@/lib/schemas';
import { getDomainDeps } from '@/server/composition';
import { approveAction } from '@/server/domain/decisions';
import { apiRoute } from '@/server/http/api-route';
import { decisionResponse } from '@/server/http/decision-response';
import { parseOrThrow, readJson } from '@/server/http/request';
import { requireReviewer } from '@/server/http/reviewer';

export const dynamic = 'force-dynamic';

/** Approval is what actually executes a guarded action. 200 | 409 | 422 | 502 | 404. */
export const POST = apiRoute<{ id: string }>({ mutating: true }, async (request, params) => {
  const actionId = parseOrThrow(UuidSchema, params.id);
  const reviewer = requireReviewer(request);
  const { expectedVersion } = await readJson(request, ApproveSchema);
  return decisionResponse(
    await approveAction(getDomainDeps(), { actionId, reviewer, expectedVersion }),
  );
});
