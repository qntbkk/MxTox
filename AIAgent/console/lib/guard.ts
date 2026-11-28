import { NextResponse } from 'next/server';

/**
 * The console only serves this PC. Refuse write requests coming from other web pages
 * (a browser tab on another site could otherwise POST to localhost).
 */
export function refuseForeign(req: Request): NextResponse | null {
  const origin = req.headers.get('origin');
  const host = req.headers.get('host') || '';
  if (origin) {
    try {
      const o = new URL(origin);
      if (o.host !== host || !['127.0.0.1', 'localhost'].includes(o.hostname)) {
        return NextResponse.json({ ok: false, message: 'Forbidden origin.' }, { status: 403 });
      }
    } catch {
      return NextResponse.json({ ok: false, message: 'Forbidden origin.' }, { status: 403 });
    }
  }
  if (req.headers.get('sec-fetch-site') === 'cross-site') {
    return NextResponse.json({ ok: false, message: 'Forbidden.' }, { status: 403 });
  }
  return null;
}

export function notFound(message = 'Task not found.') {
  return NextResponse.json({ ok: false, message }, { status: 404 });
}
