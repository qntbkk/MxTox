import { NextResponse } from 'next/server';
import { readLog, resolveTask } from '@/lib/hub';
import { notFound } from '@/lib/guard';

export const dynamic = 'force-dynamic';

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const p = resolveTask(id);
  if (!p) return notFound();
  const offset = Number(new URL(req.url).searchParams.get('offset') ?? -1);
  return NextResponse.json(readLog(p, Number.isFinite(offset) ? offset : -1));
}
