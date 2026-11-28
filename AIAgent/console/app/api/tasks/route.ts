import { NextResponse } from 'next/server';
import { listTaskFolders, readSummary } from '@/lib/hub';

export const dynamic = 'force-dynamic';

export async function GET() {
  const tasks = listTaskFolders().map((t) => readSummary(t.id, t.path));
  return NextResponse.json({ tasks });
}
