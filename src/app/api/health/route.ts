import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// Liveness probe. A database readiness check is added in Step 1.
export function GET() {
  return NextResponse.json({ status: 'ok' });
}
