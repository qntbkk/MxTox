// Offline test of line-relay/worker.js with an in-memory KV. Usage: node test-worker.mjs <path to worker.js>
import { pathToFileURL } from 'node:url';
import { createHmac } from 'node:crypto';

const worker = (await import(pathToFileURL(process.argv[2]).href)).default;
const store = new Map();
const Q = {
  async put(k, v, o) { store.set(k, { v, meta: o && o.metadata }); },
  async get(k) { const e = store.get(k); return e ? e.v : null; },
  async getWithMetadata(k) { const e = store.get(k); return e ? { value: e.v, metadata: e.meta } : { value: null, metadata: null }; },
  async delete(k) { store.delete(k); },
  async list({ prefix }) { return { keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })) }; },
};
const env = { Q, RELAY_TOKEN: 'x'.repeat(32), LINE_CHANNEL_SECRET: 'secret' };
const ctx = { waitUntil() {} };
const call = (path, init = {}) => worker.fetch(new Request('https://relay.example' + path, init), env, ctx);
const auth = { authorization: 'Bearer ' + env.RELAY_TOKEN };
let fail = 0;
const check = (name, ok) => { if (!ok) { fail++; console.log('FAIL ' + name); } };

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
check('upload without token is forbidden', (await call('/upload', { method: 'POST', body: png, headers: { 'content-type': 'image/png' } })).status === 403);
check('non-image is rejected', (await call('/upload', { method: 'POST', body: 'x', headers: { ...auth, 'content-type': 'text/plain' } })).status === 415);
const up = await call('/upload', { method: 'POST', body: png, headers: { ...auth, 'content-type': 'image/png' } });
const { url } = await up.json();
check('upload returns https /img/ url', up.status === 200 && /^https:\/\/relay\.example\/img\/[0-9a-f]{32}\.png$/.test(url));
const img = await call(new URL(url).pathname);
const bytes = new Uint8Array(await img.arrayBuffer());
check('image served with type and same bytes', img.status === 200 && img.headers.get('content-type') === 'image/png' && bytes.length === png.length && bytes[0] === 137);
check('unknown or malformed image id is 404', (await call('/img/' + '0'.repeat(32) + '.png')).status === 404 && (await call('/img/../x')).status === 404);
const body = JSON.stringify({ events: [{ type: 'message', message: { id: '1', type: 'text', text: 'approve' }, source: { userId: 'Uabc' } }] });
const sig = createHmac('sha256', 'secret').update(body).digest('base64');
check('signed LINE webhook accepted', (await call('/line', { method: 'POST', body, headers: { 'x-line-signature': sig } })).status === 200);
const polled = await (await call('/poll', { headers: auth })).json();
check('poll returns the reply and no images', polled.length === 1 && polled[0].text === 'approve' && polled[0].from === 'line:Uabc');
check('image still stored after poll', [...store.keys()].some(k => k.startsWith('i:')));
if (fail) { console.log(`${fail} worker check(s) failed`); process.exit(1); }
console.log('8 worker checks passed');
