// ICX LINE relay - Cloudflare Worker (paste this whole file into the Worker editor, then Deploy).
//
// LINE  --POST /line (webhook, signed)-->  this Worker  --stores reply in KV "Q"-->
// ICX   --GET  /poll (Bearer RELAY_TOKEN)-->  this Worker  --returns and deletes stored replies
//
// Settings of the Worker (Settings > Variables and Secrets / Bindings):
//   Secret LINE_CHANNEL_SECRET  : LINE Developers console > your channel > Basic settings > Channel secret
//   Secret RELAY_TOKEN          : a long random string; the SAME value you enter in .\ICX.ps1 -SetupLine
//   Secret LINE_CHANNEL_TOKEN   : (optional) channel access token; when set, the bot replies "Got it" at once
//   KV namespace binding  Q     : a KV namespace, e.g. "icx-line"
// Stored replies expire after 2 days. Nothing else is stored. No message is ever sent to anyone but the sender.

const enc = new TextEncoder();

async function lineSignature(secret, body) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body)));
  let bin = '';
  for (const b of sig) bin += String.fromCharCode(b);
  return btoa(bin);
}

function sameText(a, b) {            // constant-time compare
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/health') return new Response('ok');

    if (url.pathname === '/line' && request.method === 'POST') {
      const body = await request.text();
      const expected = await lineSignature(env.LINE_CHANNEL_SECRET || '', body);
      if (!sameText(request.headers.get('x-line-signature') || '', expected)) return new Response('bad signature', { status: 401 });
      let data;
      try { data = JSON.parse(body); } catch { return new Response('bad json', { status: 400 }); }
      for (const e of data.events || []) {
        if (e.type !== 'message' || !e.message || e.message.type !== 'text' || !e.source || !e.source.userId) continue;
        const at = Date.now();
        await env.Q.put(`r:${at}:${e.message.id}`, JSON.stringify({ from: 'line:' + e.source.userId, text: e.message.text, at }), { expirationTtl: 172800 });
        if (env.LINE_CHANNEL_TOKEN && e.replyToken) {
          ctx.waitUntil(fetch('https://api.line.me/v2/bot/message/reply', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.LINE_CHANNEL_TOKEN },
            body: JSON.stringify({ replyToken: e.replyToken, messages: [{ type: 'text', text: 'Got it. ICX picks this up within a minute.' }] }),
          }));
        }
      }
      return new Response('ok');   // LINE's "Verify" button sends an empty event list: also 200
    }

    if (url.pathname === '/poll' && request.method === 'GET') {
      const auth = request.headers.get('authorization') || '';
      if (!env.RELAY_TOKEN || env.RELAY_TOKEN.length < 20 || !sameText(auth, 'Bearer ' + env.RELAY_TOKEN)) return new Response('forbidden', { status: 403 });
      const list = await env.Q.list({ prefix: 'r:' });
      const out = [];
      for (const k of list.keys) {
        const v = await env.Q.get(k.name);
        if (v) out.push(JSON.parse(v));
        await env.Q.delete(k.name);
      }
      out.sort((a, b) => a.at - b.at);
      return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json' } });
    }

    return new Response('not found', { status: 404 });
  },
};
