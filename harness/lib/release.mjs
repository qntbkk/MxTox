// Version flow for MxTox: every harness update = branch harness/vX.Y.Z -> VERSION + CHANGELOG -> commit -> merge to main (--no-ff) -> tag.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export function bump(version, kind) {
  const m = String(version).trim().match(/^(\d+)\.(\d+)\.(\d+)$/); if (!m) throw new Error(`Bad version ${version}`);
  let [a, b, c] = m.slice(1).map(Number);
  if (kind === 'major') { a++; b = 0; c = 0; } else if (kind === 'minor') { b++; c = 0; } else if (kind === 'patch') c++; else throw new Error('kind must be major, minor or patch');
  return `${a}.${b}.${c}`;
}
export function changelogEntry(text, version, notes, date = new Date().toISOString().slice(0, 10)) {
  const entry = `## ${version} - ${date}\n${notes.map(n => `- ${n}`).join('\n')}\n\n`;
  const i = text.indexOf('\n## ');
  return i < 0 ? `${text.trimEnd()}\n\n${entry}` : `${text.slice(0, i + 1)}${entry}${text.slice(i + 1)}`;
}
const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Run after the change is implemented in the working tree. dryRun only computes the next version. */
export function release(root, kind, notes, { dryRun = false, mainBranch = 'main' } = {}) {
  const vf = path.join(root, 'VERSION'); const cur = fs.readFileSync(vf, 'utf8').trim(); const next = bump(cur, kind);
  if (dryRun) return { from: cur, to: next };
  if (!notes?.length) throw new Error('Give at least one change note.');
  const branch = `harness/v${next}`;
  git(root, 'checkout', '-B', branch);
  fs.writeFileSync(vf, next + '\n');
  const cl = path.join(root, 'CHANGELOG.md'); fs.writeFileSync(cl, changelogEntry(fs.existsSync(cl) ? fs.readFileSync(cl, 'utf8') : '# Changelog\n', next, notes));
  git(root, 'add', '-A'); git(root, 'commit', '-m', `harness v${next}: ${notes[0]}`);
  git(root, 'checkout', mainBranch); git(root, 'merge', '--no-ff', branch, '-m', `Merge ${branch}`); git(root, 'tag', `v${next}`);
  return { from: cur, to: next, branch, merged: mainBranch, tag: `v${next}` };
}
/** Try to push; never throws: the harness works offline and the reason is reported. */
export function tryPush(root, mainBranch = 'main') {
  // never prompt: a hidden credential dialog would hang the caller; offline work is fine, the reason is returned
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
  try { execFileSync('git', ['-c', 'credential.interactive=never', 'push', 'origin', mainBranch, '--tags'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env, timeout: 60000 }); return { pushed: true }; }
  catch (e) { return { pushed: false, reason: String(e.stderr || e.message).split('\n').filter(Boolean).slice(-2).join(' ') }; }
}
