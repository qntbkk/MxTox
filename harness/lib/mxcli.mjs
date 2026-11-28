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
    if (fs.existsSync(path.join(src, '.git'))) { gitFn(['pull', '--ff-only', '--quiet'], src); source = 'pulled'; }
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
  if (!exe) return { ok: false, version: '', exe: '', updated: false, source, notes: [...notes, 'No mxcli binary available. Connect to the internet once so MxTox can download it.'] };
  fs.writeFileSync(curFile, JSON.stringify({ version, exe, source, checkedAt: new Date(now).toISOString() }, null, 2));
  return { ok: true, version, exe, updated, source, notes };
}
export const defaultMxcliDir = (home = os.homedir()) => path.join(home, '.mxtox', 'mxcli');
