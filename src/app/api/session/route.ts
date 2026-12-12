import type { SessionResponse } from '@/lib/api-types';
import { SessionSchema } from '@/lib/schemas';
import { apiRoute, json } from '@/server/http/api-route';
import { readJson } from '@/server/http/request';
import { clearReviewerCookie, readReviewer, setReviewerCookie } from '@/server/http/reviewer';

export const dynamic = 'force-dynamic';

export const GET = apiRoute({}, async (request) =>
  json<SessionResponse>({ reviewer: readReviewer(request) }),
);

export const POST = apiRoute({ mutating: true }, async (request) => {
  const { name } = await readJson(request, SessionSchema);
  const response = json<SessionResponse>({ reviewer: name });
  setReviewerCookie(response, name);
  return response;
});

export const DELETE = apiRoute({ mutating: true }, async () => {
  const response = json<SessionResponse>({ reviewer: null });
  clearReviewerCookie(response);
  return response;
});
