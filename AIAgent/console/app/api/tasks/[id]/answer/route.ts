import { NextResponse } from 'next/server';
import { resolveTask, writeAnswer } from '@/lib/hub';
import { notFound, refuseForeign } from '@/lib/guard';

export const dynamic = 'force-dynamic';

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const bad = refuseForeign(req);
  if (bad) return bad;
  const { id } = await ctx.params;
  const p = resolveTask(id);
  if (!p) return notFound();
  const body = await req.json().catch(() => ({}));
  const r = writeAnswer(p, String(body?.askId || ''), String(body?.text || ''));
  return NextResponse.json(r, { status: r.ok ? 200 : 409 });
}
