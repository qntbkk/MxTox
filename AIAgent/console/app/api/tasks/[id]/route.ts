import { NextResponse } from 'next/server';
import { readDetail, resolveTask } from '@/lib/hub';
import { notFound } from '@/lib/guard';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const p = resolveTask(id);
  if (!p) return notFound();
  return NextResponse.json(readDetail(id, p));
}
