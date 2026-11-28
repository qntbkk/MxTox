import { NextResponse } from 'next/server';
import { resolveTask, stopAction } from '@/lib/hub';
import { notFound, refuseForeign } from '@/lib/guard';

export const dynamic = 'force-dynamic';

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const bad = refuseForeign(req);
  if (bad) return bad;
  const { id } = await ctx.params;
  const p = resolveTask(id);
  if (!p) return notFound();
  return NextResponse.json(await stopAction(p));
}
