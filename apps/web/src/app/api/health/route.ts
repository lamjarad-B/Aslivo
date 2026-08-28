import { NextResponse } from 'next/server';

// Never cached: a health probe must reflect the current process, not a
// previously rendered response.
export const dynamic = 'force-dynamic';

export function GET() {
  return NextResponse.json({ status: 'ok' });
}
