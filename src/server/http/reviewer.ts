import type { NextRequest, NextResponse } from 'next/server';
import { ReviewerNameSchema } from '@/lib/schemas';
import { getEnv } from '@/server/env';
import { ApiError } from './errors';

/*
 * Demo reviewer identity (DESIGN.md §9). The name is recorded on every decision for traceability.
 * It is NOT authentication and NOT a security boundary — production uses SSO + RBAC, with the
 * reviewer taken from the session server-side. The cookie is httpOnly + SameSite=Strict.
 */
export const REVIEWER_COOKIE = 'reviewer_name';
const ONE_WEEK_SECONDS = 7 * 24 * 60 * 60;

export function readReviewer(request: NextRequest): string | null {
  const raw = request.cookies.get(REVIEWER_COOKIE)?.value;
  if (!raw) return null;
  const parsed = ReviewerNameSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function requireReviewer(request: NextRequest): string {
  const reviewer = readReviewer(request);
  if (!reviewer)
    throw new ApiError(401, 'REVIEWER_REQUIRED', 'Choose a reviewer name before deciding');
  return reviewer;
}

export function setReviewerCookie(response: NextResponse, name: string): void {
  response.cookies.set(REVIEWER_COOKIE, name, {
    httpOnly: true,
    sameSite: 'strict',
    secure: getEnv().NODE_ENV === 'production',
    path: '/',
    maxAge: ONE_WEEK_SECONDS,
  });
}

export function clearReviewerCookie(response: NextResponse): void {
  response.cookies.delete(REVIEWER_COOKIE);
}
