// Where a Mendix task project keeps the engine's own state (state.json, ledger, gates, prompts, logs, reports).
// The folder was called .icx while the stage engine still carried the name of the first project it was built for;
// it is .mxtox now. Existing projects keep working: every reader goes through stateDir(), which uses .mxtox when it
// exists and falls back to .icx, and migrateStateDir() renames the old folder when nothing is running.
import fs from 'node:fs';
import path from 'node:path';

export const STATE_DIR = '.mxtox';
export const LEGACY_STATE_DIR = '.icx';
/** Both names, for ignore lists and exclusion prefixes. */
export const STATE_DIRS = [STATE_DIR, LEGACY_STATE_DIR];

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

/** The folder name in use for this project root: .mxtox, else an existing .icx, else .mxtox (new project). */
export function stateDirName(root) {
  if (isDir(path.join(root, STATE_DIR))) return STATE_DIR;
  if (isDir(path.join(root, LEGACY_STATE_DIR))) return LEGACY_STATE_DIR;
  return STATE_DIR;
}
export const stateDir = (root) => path.join(root, stateDirName(root));
export const statePath = (root, ...parts) => path.join(stateDir(root), ...parts);

/** Renames .icx to .mxtox. Only when .mxtox does not exist yet; never merges two folders. Returns what happened. */
export function migrateStateDir(root) {
  const from = path.join(root, LEGACY_STATE_DIR), to = path.join(root, STATE_DIR);
  if (!isDir(from)) return { migrated: false, reason: 'no legacy folder' };
  if (isDir(to)) return { migrated: false, reason: '.mxtox already exists' };
  try { fs.renameSync(from, to); }
  catch (e) { return { migrated: false, reason: `rename failed: ${e.code || e.message}` }; }
  // the project's .gitignore keeps ignoring the logs and sessions under the new name
  try { const gi = path.join(root, '.gitignore'); const text = fs.readFileSync(gi, 'utf8'); if (/^\.icx\//m.test(text)) fs.writeFileSync(gi, text.replace(/^\.icx\//gm, '.mxtox/')); } catch { /* no .gitignore */ }
  return { migrated: true };
}
