import fs from 'node:fs';
import { resolveTask, taskFile } from '@/lib/hub';
import { notFound } from '@/lib/guard';

export const dynamic = 'force-dynamic';

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const p = resolveTask(id);
  if (!p) return notFound();
  const rel = new URL(req.url).searchParams.get('path') || '';
  const f = taskFile(p, rel);
  if (!f) return notFound('File not found.');
  const data = fs.readFileSync(f.file);
  return new Response(new Uint8Array(data), {
    headers: { 'Content-Type': f.type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}
