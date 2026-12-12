import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { assetName, retryAtOf, latestRelease, downloadAsset, ensureMxcli, checkoutSourceAt, updateMxcli, exeOf, UpstreamError } from '../lib/mxcli.mjs';

// The pieces of the mxcli update that the MxAgentic tools updater composes (check -> staged fetch -> verify -> promote) and the exact-version
// install a project pin needs. Fake network and fake git: nothing here reaches GitHub.
const tmp = (p = 'mxcli') => fs.mkdtempSync(path.join(os.tmpdir(), `mxtox-${p}-`));
const sha = (b) => `sha256:${crypto.createHash('sha256').update(b).digest('hex')}`;
const release = (tag, bytes, over = {}) => ({ tag_name: tag, assets: [{ name: assetName(), browser_download_url: `https://example.invalid/${tag}`, digest: sha(bytes), ...over }] });
const reply = (body, status = 200, headers = {}) => ({ ok: status < 400, status, headers: new Headers(headers), json: async () => body, arrayBuffer: async () => Buffer.from(body) });
/** A fake GitHub: releases/latest and releases/tags/<tag> from `releases`, the binary of a tag at https://example.invalid/<tag>. */
const github = (releases, calls = []) => async (url, init) => {
  calls.push({ url, init });
  const tag = (/releases\/tags\/([^/?]+)/.exec(url) || [])[1] || (/releases\/latest/.test(url) ? Object.keys(releases).at(-1) : '');
  if (tag && releases[tag]) return reply(release(tag, releases[tag].bytes, releases[tag].over));
  const bin = (/example\.invalid\/(.+)$/.exec(url) || [])[1];
  if (bin && releases[bin]) return reply(releases[bin].downloadAs ?? releases[bin].bytes);
  return reply({}, 404);
};

test('retryAtOf: Retry-After seconds, else the X-RateLimit-Reset epoch, else an hour', () => {
  const now = Date.parse('2026-12-12T08:00:00Z');
  assert.equal(retryAtOf(reply({}, 429, { 'retry-after': '90' }), now), now + 90_000);
  assert.equal(retryAtOf(reply({}, 403, { 'x-ratelimit-reset': String((now + 600_000) / 1000) }), now), now + 600_000);
  assert.equal(retryAtOf(reply({}, 403, { 'x-ratelimit-reset': String((now - 600_000) / 1000) }), now), now + 3_600_000, 'a reset time in the past is no information');
  assert.equal(retryAtOf({ status: 403 }, now), now + 3_600_000, 'a response without headers');
});

test('latestRelease: one cheap call; a 403 or 429 is a rate limit with a retry time, other errors are plain upstream errors', async () => {
  const calls = []; const bytes = Buffer.from('v0.35.0');
  const r = await latestRelease({ fetchFn: github({ 'v0.35.0': { bytes } }, calls) });
  assert.equal(r.tag, 'v0.35.0'); assert.equal(r.asset.name, assetName()); assert.equal(r.asset.digest, sha(bytes));
  assert.equal(calls.length, 1); assert.ok(calls[0].init.signal, 'every request carries a timeout');
  assert.equal(calls[0].init.headers.Authorization, undefined, 'anonymous without a token');
  await latestRelease({ fetchFn: github({ 'v0.35.0': { bytes } }, calls), token: 'tok' }); assert.equal(calls[1].init.headers.Authorization, 'Bearer tok');
  const now = Date.parse('2026-12-12T08:00:00Z');
  await assert.rejects(latestRelease({ fetchFn: async () => reply({}, 403, { 'x-ratelimit-reset': String((now + 1_800_000) / 1000) }), now }), e => e instanceof UpstreamError && e.rateLimited === true && e.status === 403 && e.retryAt === now + 1_800_000);
  await assert.rejects(latestRelease({ fetchFn: async () => reply({}, 429), now }), e => e.rateLimited === true && e.retryAt === now + 3_600_000);
  await assert.rejects(latestRelease({ fetchFn: async () => reply({}, 500) }), e => e instanceof UpstreamError && !e.rateLimited && e.status === 500);
  await assert.rejects(latestRelease({ fetchFn: async () => reply({ tag_name: 'v1.0.0', assets: [] }) }), /no matching asset/);
  await assert.rejects(latestRelease({ fetchFn: async () => reply({ tag_name: 'nightly', assets: release('x', bytes).assets }) }), /no matching asset/);
  await assert.rejects(latestRelease({ fetchFn: async () => { throw new TypeError('fetch failed'); } }), /fetch failed/);
});

test('downloadAsset: no digest, no download; a mismatch is rejected and leaves nothing; a match is written whole', async () => {
  const d = tmp('dl'); const bytes = Buffer.from('binary-1'); const dest = path.join(d, 'x', 'mxcli.exe');
  const asset = (over = {}) => ({ name: 'a', url: 'https://example.invalid/v1.0.0', digest: sha(bytes), ...over });
  const fetchFn = github({ 'v1.0.0': { bytes } });
  await assert.rejects(downloadAsset({ asset: asset({ digest: '' }), dest, fetchFn }), /no SHA-256 digest/);
  await assert.rejects(downloadAsset({ asset: asset({ digest: sha(Buffer.from('other')) }), dest, fetchFn }), /SHA-256 mismatch/);
  assert.equal(fs.existsSync(dest), false); assert.equal(fs.existsSync(`${dest}.part`), false);
  await downloadAsset({ asset: asset(), dest, fetchFn });
  assert.equal(fs.readFileSync(dest, 'utf8'), 'binary-1'); assert.equal(fs.existsSync(`${dest}.part`), false);
  fs.rmSync(d, { recursive: true, force: true });
});

test('ensureMxcli: a pinned version that is installed needs no network; a missing one is fetched at exactly that tag and nothing else changes', async () => {
  const d = tmp('ensure'); const calls = [];
  const fetchFn = github({ 'v0.34.0': { bytes: Buffer.from('v0.34.0') }, 'v0.35.0': { bytes: Buffer.from('v0.35.0') } }, calls);
  fs.mkdirSync(path.dirname(exeOf(d, 'v0.35.0')), { recursive: true }); fs.writeFileSync(exeOf(d, 'v0.35.0'), 'v0.35.0');
  fs.writeFileSync(path.join(d, 'current.json'), JSON.stringify({ id: 'v0.35.0', version: 'v0.35.0', state: 'ready' }));
  const have = await ensureMxcli({ dir: d, tag: 'v0.35.0', fetchFn });
  assert.deepEqual({ ok: have.ok, installed: have.installed, version: have.version }, { ok: true, installed: false, version: 'v0.35.0' }); assert.equal(calls.length, 0, 'offline pins work');
  const got = await ensureMxcli({ dir: d, tag: 'v0.34.0', fetchFn });
  assert.equal(got.ok, true); assert.equal(got.installed, true); assert.equal(got.exe, exeOf(d, 'v0.34.0'));
  assert.equal(fs.readFileSync(got.exe, 'utf8'), 'v0.34.0');
  assert.match(calls[0].url, /releases\/tags\/v0\.34\.0$/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, 'current.json'), 'utf8')), { id: 'v0.35.0', version: 'v0.35.0', state: 'ready' }, 'a pin is not an update: current.json is untouched');
  assert.deepEqual(fs.readdirSync(path.join(d, 'bin')).sort(), ['v0.34.0', 'v0.35.0']);
  for (const bad of ['../evil', 'latest', 'v1.2', '']) assert.equal((await ensureMxcli({ dir: d, tag: bad, fetchFn })).ok, false, `"${bad}" is not a release tag`);
  const off = await ensureMxcli({ dir: d, tag: 'v0.1.0', fetchFn: async () => { throw new TypeError('fetch failed'); } });
  assert.equal(off.ok, false); assert.match(off.notes.join(' '), /could not install v0\.1\.0/);
  const wrong = await ensureMxcli({ dir: d, tag: 'v0.33.0', fetchFn: async () => reply(release('v0.99.0', Buffer.from('x'))) });
  assert.equal(wrong.ok, false); assert.equal(fs.existsSync(exeOf(d, 'v0.33.0')), false);
  fs.rmSync(d, { recursive: true, force: true });
});

test('checkoutSourceAt: the source clone is put on the tag of the binary (a shallow clone of the tag, or a checkout of it)', () => {
  const d = tmp('src'); const log = [];
  const gitFn = (args) => { log.push(args.join(' ')); if (args[0] === 'clone') fs.mkdirSync(path.join(args.at(-1), '.git'), { recursive: true }); if (args[0] === 'rev-parse') return args[1] === 'HEAD' ? 'aaa' : 'bbb'; return ''; };
  assert.equal(checkoutSourceAt({ dir: d, tag: 'v0.35.0', gitFn }), 'cloned');
  assert.match(log[0], /^clone --depth 1 --quiet --branch v0\.35\.0 https:\/\/github\.com\/mendixlabs\/mxcli\.git /);
  log.length = 0;
  assert.equal(checkoutSourceAt({ dir: d, tag: 'v0.36.0', gitFn }), 'tag');
  assert.deepEqual(log.map(l => l.split(' ')[0]), ['fetch', 'rev-parse', 'rev-parse', 'checkout']); assert.match(log.at(-1), /--detach refs\/tags\/v0\.36\.0$/);
  const same = (args) => (args[0] === 'rev-parse' ? 'same' : '');
  assert.equal(checkoutSourceAt({ dir: d, tag: 'v0.36.0', gitFn: same }), 'unchanged');
  assert.throws(() => checkoutSourceAt({ dir: d, tag: 'main', gitFn }), /not a release tag/);
  assert.throws(() => checkoutSourceAt({ dir: d, tag: 'v0.36.0', gitFn: (a) => { if (a[0] === 'fetch') throw new Error('offline'); return ''; } }), /offline/);
  fs.rmSync(d, { recursive: true, force: true });
});

test('the legacy updateMxcli keeps the fields a tools updater keeps in the same pointer (previous, lastGood, rejected versions)', async () => {
  const d = tmp('legacy'); const gitFn = () => '';
  fs.mkdirSync(path.dirname(exeOf(d, 'v0.34.0')), { recursive: true }); fs.writeFileSync(exeOf(d, 'v0.34.0'), 'v0.34.0');
  fs.writeFileSync(path.join(d, 'current.json'), JSON.stringify({ id: 'v0.34.0', version: 'v0.34.0', exe: exeOf(d, 'v0.34.0'), previous: 'v0.33.0', lastGood: 'v0.34.0', state: 'ready', skip: { 'v0.99.0': { reason: 'bad' } }, checkedAt: '2020-01-01T00:00:00Z' }));
  const r = await updateMxcli({ dir: d, force: true, gitFn, fetchFn: github({ 'v0.35.0': { bytes: Buffer.from('v0.35.0') } }) });
  assert.equal(r.ok, true); assert.equal(r.version, 'v0.35.0'); assert.equal(r.updated, true);
  const cur = JSON.parse(fs.readFileSync(path.join(d, 'current.json'), 'utf8'));
  assert.equal(cur.version, 'v0.35.0'); assert.equal(cur.id, 'v0.35.0'); assert.equal(cur.previous, 'v0.34.0'); assert.equal(cur.lastGood, 'v0.35.0');
  assert.deepEqual(cur.skip, { 'v0.99.0': { reason: 'bad' } }); assert.equal(cur.state, 'ready');
  fs.rmSync(d, { recursive: true, force: true });
});

test('the legacy updateMxcli does not try to pull a source clone that sits on a tag (detached HEAD); it moves the clone to the tag of the new binary', async () => {
  const dir = tmp('detached'); fs.mkdirSync(path.join(dir, 'source/.git'), { recursive: true }); const log = [];
  const detachedHead = (args) => {
    log.push(args.join(' '));
    if (args[0] === 'symbolic-ref') throw Object.assign(new Error('Command failed: git symbolic-ref -q HEAD'), { status: 1, stderr: '' });   // git: "not on a branch" = exit 1, no message
    if (args[0] === 'rev-parse') return args[1] === 'HEAD' ? 'old' : 'new';
    return '';
  };
  const r = await updateMxcli({ dir, force: true, gitFn: detachedHead, fetchFn: github({ 'v0.36.0': { bytes: Buffer.from('v0.36.0') } }) });
  assert.equal(r.ok, true); assert.equal(r.version, 'v0.36.0'); assert.equal(r.source, 'tag');
  assert.equal(log.some(l => l.startsWith('pull')), false, 'a detached HEAD has no branch to pull');
  assert.match(log.at(-1), /^checkout --quiet --force --detach refs\/tags\/v0\.36\.0$/);
  assert.deepEqual(r.notes.filter(n => /source/.test(n)), []);
  // a clone on a branch is still pulled
  const onBranch = []; fs.mkdirSync(path.join(dir, 'source/.git'), { recursive: true });
  const r2 = await updateMxcli({ dir, force: true, gitFn: (args) => { onBranch.push(args[0]); return ''; }, fetchFn: github({ 'v0.36.0': { bytes: Buffer.from('v0.36.0') } }) });
  assert.equal(r2.source, 'pulled'); assert.ok(onBranch.includes('pull'));
  // a git that fails for another reason is a failure, not "detached"
  const broken = await updateMxcli({ dir, force: true, gitFn: (args) => { throw Object.assign(new Error('boom'), { status: 128, stderr: 'fatal: not a git repository' }); }, fetchFn: github({ 'v0.36.0': { bytes: Buffer.from('v0.36.0') } }) });
  assert.equal(broken.source, 'failed'); assert.ok(broken.notes.some(n => /source update failed: fatal: not a git repository/.test(n)));
  fs.rmSync(dir, { recursive: true, force: true });
});
