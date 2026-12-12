// mxcli updater. Before every Mendix task the engine runs `mxtox mxcli-update`: it clones or fast-forwards the mxcli
// source into <dir>/source (reference for the agent) and installs the newest release binary into <dir>/bin/<tag>/
// (SHA-256 verified against the release digest; unverified downloads are rejected). Offline or rate limited: the last
// good binary keeps working and the reason is reported. mxcli is open source (mendixlabs/mxcli), so it is used as is.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const REPO = 'mendixlabs/mxcli';
const jread = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };

export function assetName(platform = process.platform, arch = process.arch) {
  if (platform === 'win32') return arch === 'arm64' ? 'mxcli-windows-arm64.exe' : 'mxcli-windows-amd64.exe';
  if (platform === 'darwin') return arch === 'arm64' ? 'mxcli-darwin-arm64' : 'mxcli-darwin-amd64';
  return arch === 'arm64' ? 'mxcli-linux-arm64' : 'mxcli-linux-amd64';
}
export const cmpVersion = (a, b) => { const pa = a.replace(/^v/, '').split('.').map(Number), pb = b.replace(/^v/, '').split('.').map(Number); for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); } return 0; };

function git(args, cwd) { return execFileSync('git', ['-c', 'credential.interactive=never', ...args], { cwd, env: GIT_ENV, encoding: 'utf8', timeout: 60000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); }

/** Returns {ok, version, exe, updated, source, notes[]}. opts: {dir, force, throttleHours, fetchFn, gitFn, now} */
export async function updateMxcli({ dir, force = false, throttleHours = 6, fetchFn = fetch, gitFn = git, now = Date.now() }) {
  fs.mkdirSync(dir, { recursive: true });
  const curFile = path.join(dir, 'current.json'); const cur = jread(curFile, null); const notes = [];
  const curExe = cur && cur.exe && fs.existsSync(cur.exe) ? cur.exe : '';
  if (!force && curExe && cur.checkedAt && now - Date.parse(cur.checkedAt) < throttleHours * 3600e3) return { ok: true, version: cur.version, exe: curExe, updated: false, source: cur.source || 'n/a', notes: ['checked less than ' + throttleHours + ' h ago'] };
  // 1) source: clone or fast-forward (never prompts, 60 s limit)
  const src = path.join(dir, 'source'); let source = 'unchanged';
  try {
    if (fs.existsSync(path.join(src, '.git'))) {
      // A clone a tools updater put on the tag of the binary has a detached HEAD: there is no branch to pull (git says so with exit 1 and no message).
      let detached = false; try { gitFn(['symbolic-ref', '-q', 'HEAD'], src); } catch (e) { detached = e.status === 1 && !String(e.stderr || '').trim(); }
      if (detached) source = 'tag'; else { gitFn(['pull', '--ff-only', '--quiet'], src); source = 'pulled'; }
    }
    else { gitFn(['clone', '--depth', '1', '--quiet', `https://github.com/${REPO}.git`, src], dir); source = 'cloned'; }
  } catch (e) { source = 'failed'; notes.push('source update failed: ' + String(e.stderr || e.message).split('\n')[0].slice(0, 160)); }
  // 2) newest release binary
  let version = cur?.version || '', exe = curExe, updated = false;
  try {
    const res = await fetchFn(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'MxTox' } });
    if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
    const rel = await res.json(); const tag = String(rel.tag_name || '');
    const asset = (rel.assets || []).find(a => a.name === assetName());
    if (!/^v?\d+\.\d+\.\d+$/.test(tag) || !asset) throw new Error('latest release has no matching asset');
    const target = path.join(dir, 'bin', tag, process.platform === 'win32' ? 'mxcli.exe' : 'mxcli');
    if (fs.existsSync(target)) { version = tag; exe = target; }
    else {
      const m = /^sha256:([a-f0-9]{64})$/i.exec(asset.digest || ''); if (!m) throw new Error('release has no SHA-256 digest; download refused');
      const dl = await fetchFn(asset.browser_download_url, { headers: { 'User-Agent': 'MxTox' } }); if (!dl.ok) throw new Error(`download HTTP ${dl.status}`);
      const buf = Buffer.from(await dl.arrayBuffer());
      if (crypto.createHash('sha256').update(buf).digest('hex') !== m[1].toLowerCase()) throw new Error('SHA-256 mismatch; download rejected');
      fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target + '.part', buf); fs.renameSync(target + '.part', target); if (process.platform !== 'win32') fs.chmodSync(target, 0o755);
      version = tag; exe = target; updated = true; notes.push(`installed ${tag}`);
    }
  } catch (e) { notes.push('release check failed: ' + e.message + (exe ? ' (using the last good binary)' : '')); }
  // A tag checkout follows the binary: a newer release moves the source to its tag (the agents read the skills in it).
  if (source === 'tag' && exe && version) { try { checkoutSourceAt({ dir, tag: version, gitFn }); } catch (e) { source = 'failed'; notes.push('source could not follow ' + version + ': ' + String(e.stderr || e.message).split('\n')[0].slice(0, 160)); } }
  if (!exe) return { ok: false, version: '', exe: '', updated: false, source, notes: [...notes, 'No mxcli binary available. Connect to the internet once so MxTox can download it.'] };
  // The pointer may also hold what a tools updater keeps in it (previous, lastGood, state, the list of rejected versions): keep it, and move id/previous with the version.
  const keep = cur && typeof cur === 'object' ? cur : {};
  const moved = version !== keep.version ? { id: version, previous: keep.version || keep.previous || '', lastGood: version } : {};
  fs.writeFileSync(curFile, JSON.stringify({ ...keep, ...moved, version, exe, source, checkedAt: new Date(now).toISOString() }, null, 2));
  return { ok: true, version, exe, updated, source, notes };
}
export const defaultMxcliDir = (home = os.homedir()) => path.join(home, '.mxtox', 'mxcli');

// ---- the pieces of an update, one by one (check -> fetch -> verify -> promote is the caller's business: the MxAgentic tools updater) ----------------

/** An upstream problem with what the caller needs to schedule its retry: { rateLimited, retryAt (epoch ms), status }. */
export class UpstreamError extends Error { constructor(message, extra = {}) { super(message); this.name = 'UpstreamError'; Object.assign(this, extra); } }
const headerOf = (res, name) => { try { return res.headers?.get?.(name) ?? null; } catch { return null; } };
/** When GitHub says the unauthenticated limit is used up: Retry-After (seconds) or X-RateLimit-Reset (epoch seconds), else one hour. */
export function retryAtOf(res, now = Date.now()) {
  const after = Number(headerOf(res, 'retry-after')), reset = Number(headerOf(res, 'x-ratelimit-reset'));
  if (Number.isFinite(after) && after > 0) return now + after * 1000;
  if (Number.isFinite(reset) && reset * 1000 > now) return reset * 1000;
  return now + 3600e3;
}
/** The newest release (or the release of one tag) with the asset of this platform. Cheap (one API call, 8 s deadline); throws UpstreamError. */
export async function latestRelease({ fetchFn = fetch, tag = '', timeoutMs = 8000, now = Date.now(), token = '' } = {}) {
  const url = tag ? `https://api.github.com/repos/${REPO}/releases/tags/${tag}` : `https://api.github.com/repos/${REPO}/releases/latest`;
  const res = await fetchFn(url, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'MxTox', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(timeoutMs) });
  if (res.status === 403 || res.status === 429) throw new UpstreamError(`GitHub HTTP ${res.status} (rate limit)`, { rateLimited: true, status: res.status, retryAt: retryAtOf(res, now) });
  if (!res.ok) throw new UpstreamError(`GitHub HTTP ${res.status}`, { status: res.status });
  const rel = await res.json(); const found = String(rel.tag_name || '');
  const asset = (rel.assets || []).find(a => a.name === assetName());
  if (!/^v?\d+\.\d+\.\d+$/.test(found) || !asset) throw new UpstreamError('the release has no matching asset');
  return { tag: found, asset: { name: asset.name, url: asset.browser_download_url, digest: String(asset.digest || '') } };
}
/** Downloads a release asset to `dest` (written under a .part name first). A download without a SHA-256 digest is refused, a mismatch is rejected. */
export async function downloadAsset({ asset, dest, fetchFn = fetch, timeoutMs = 120000 }) {
  const m = /^sha256:([a-f0-9]{64})$/i.exec(asset.digest || ''); if (!m) throw new Error('release has no SHA-256 digest; download refused');
  const dl = await fetchFn(asset.url, { headers: { 'User-Agent': 'MxTox' }, signal: AbortSignal.timeout(timeoutMs) }); if (!dl.ok) throw new Error(`download HTTP ${dl.status}`);
  const buf = Buffer.from(await dl.arrayBuffer());
  if (crypto.createHash('sha256').update(buf).digest('hex') !== m[1].toLowerCase()) throw new Error('SHA-256 mismatch; download rejected');
  fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest + '.part', buf); fs.renameSync(dest + '.part', dest);
  if (process.platform !== 'win32') fs.chmodSync(dest, 0o755);
  return dest;
}
export const exeName = () => (process.platform === 'win32' ? 'mxcli.exe' : 'mxcli');
export const exeOf = (dir, tag) => path.join(dir, 'bin', tag, exeName());
/**
 * Puts the source clone on the tag of the binary: agents read the skills in this folder, so they must describe the commands of the
 * binary that runs, not those of an unreleased main. Returns 'cloned' | 'tag' | 'unchanged'; throws when git cannot do it.
 */
export function checkoutSourceAt({ dir, tag, gitFn = git }) {
  if (!/^v?\d+\.\d+\.\d+$/.test(tag)) throw new Error('not a release tag');
  const src = path.join(dir, 'source');
  if (!fs.existsSync(path.join(src, '.git'))) { gitFn(['clone', '--depth', '1', '--quiet', '--branch', tag, `https://github.com/${REPO}.git`, src], dir); return 'cloned'; }
  gitFn(['fetch', '--depth', '1', '--quiet', 'origin', 'tag', tag], src);
  const head = String(gitFn(['rev-parse', 'HEAD'], src)).trim(), want = String(gitFn(['rev-parse', `refs/tags/${tag}^{commit}`], src)).trim();
  if (head && head === want) return 'unchanged';
  gitFn(['checkout', '--quiet', '--force', '--detach', `refs/tags/${tag}`], src);
  return 'tag';
}
/**
 * "Ensure this exact version is present": the binary of `tag` in <dir>/bin/<tag>/ (nothing to do when it is there, so a pinned project
 * works offline). Never touches current.json: a pin is not an update. Returns { ok, exe, version, installed, notes }.
 */
export async function ensureMxcli({ dir, tag, fetchFn = fetch, timeoutMs = 120000 }) {
  if (!/^v?\d+\.\d+\.\d+$/.test(String(tag))) return { ok: false, exe: '', version: '', installed: false, notes: [`"${tag}" is not a release tag`] };
  const exe = exeOf(dir, tag);
  if (fs.existsSync(exe)) return { ok: true, exe, version: tag, installed: false, notes: [] };
  try {
    const rel = await latestRelease({ fetchFn, tag, timeoutMs: 8000 });
    if (rel.tag !== tag) throw new Error(`upstream answered ${rel.tag}`);
    const stage = path.join(dir, 'bin', `.download-${crypto.randomUUID()}`); const staged = path.join(stage, exeName());
    try { await downloadAsset({ asset: rel.asset, dest: staged, fetchFn, timeoutMs }); fs.rmSync(path.dirname(exe), { recursive: true, force: true }); fs.mkdirSync(path.dirname(path.dirname(exe)), { recursive: true }); fs.renameSync(stage, path.dirname(exe)); }
    finally { fs.rmSync(stage, { recursive: true, force: true }); }
    return { ok: fs.existsSync(exe), exe, version: tag, installed: true, notes: [`installed ${tag}`] };
  } catch (e) { return { ok: false, exe: '', version: tag, installed: false, notes: [`could not install ${tag}: ${e.message}`] }; }
}
