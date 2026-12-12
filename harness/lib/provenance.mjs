// Provenance: WHICH harness (version, commit, uncommitted changes), WHICH task domain and WHICH tools and models judged a
// stage. A gate result, a ledger row and a stage report without this cannot say which rules were applied, so a verdict from
// last week cannot be compared with today's and a bad harness release cannot be found. Cheap on purpose: one `git status`
// per process, and everything degrades to empty fields (never an error) when git or a file is missing.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { ROLES } from './roles.mjs';

const HARNESS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');   // the MxTox folder (VERSION lives here)
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')); } catch { return null; } };
const defaultGit = (args, cwd) => execFileSync('git', ['-c', 'core.quotepath=off', ...args], { cwd, encoding: 'utf8', timeout: 6000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });

let memo = new Map();

/**
 * { version, sha, dirty }: the VERSION file, the full commit id of the harness repository and whether the working tree differs
 * from it (changed or new files). sha is '' and dirty is null when the harness folder is not a git repository of its own (a
 * copy, a download): a parent repository must never be reported as the harness. One git process per harness folder and run.
 */
export function harnessInfo({ dir = HARNESS_ROOT, git = defaultGit, fresh = false } = {}) {
  const key = path.resolve(dir);
  if (!fresh && memo.has(key)) return memo.get(key);
  let version = ''; try { version = fs.readFileSync(path.join(key, 'VERSION'), 'utf8').trim(); } catch { /* none */ }
  let sha = '', dirty = null;
  if (fs.existsSync(path.join(key, '.git'))) {
    try {
      const out = String(git(['status', '--porcelain=v2', '--branch'], key));
      sha = (out.match(/^# branch\.oid ([0-9a-f]{7,64})$/m) || [])[1] || '';
      dirty = out.split(/\r?\n/).some(l => l && !l.startsWith('#'));
    } catch { /* git missing or too slow: version only */ }
  }
  const info = { version, sha, dirty };
  memo.set(key, info);
  return info;
}
export const resetProvenance = () => { memo = new Map(); };

/** The one-line form for reports: "0.9.0 (commit 1a2b3c4, uncommitted changes)". */
export function describeHarness(h) {
  if (!h) return 'unknown';
  const parts = [h.sha ? `commit ${h.sha.slice(0, 7)}` : '', h.dirty ? 'uncommitted changes' : ''].filter(Boolean);
  return `${h.version || 'unknown'}${parts.length ? ` (${parts.join(', ')})` : ''}`;
}

/** The task's domain: Mendix by type, else what task.json declares; 'general' when it declares nothing yet ('auto'). */
export function taskDomainOf(root, type) {
  if (type === 'mendix') return 'mendix';
  const d = String(readJson(path.join(root, 'task.json'))?.domain || '').toLowerCase();
  return !d || d === 'auto' ? 'general' : d;
}

/** The tag of an mxcli executable path (.../bin/v0.35.0/mxcli.exe), '' when it does not say. */
export const mxcliVersionOf = (exe) => (String(exe || '').replace(/\\/g, '/').match(/\/bin\/(v?\d+\.\d+\.\d+)\/[^/]*$/) || [])[1] || '';

/** { role: model id } of the roles that exist for this task type (a generic task lists no Mendix-only role). */
export const modelsFor = (type, policy) => Object.fromEntries(ROLES.filter(r => r.types.includes(type === 'mendix' ? 'mendix' : 'generic')).map(r => [r.key, String(policy?.models?.[r.key] || '')]));

/**
 * The tools and models behind a run, for a ledger row. Tools are listed ONLY for the domain that declares them: a task of any
 * other domain records neither mxcli nor the toolkit, so nothing Mendix shows up in its evidence.
 */
export function runManifest({ type, domain, harness, mxcli = '', env = process.env, models = {} }) {
  const tools = {};
  if (type === 'mendix') {
    const version = env.MXA_MXCLI_VERSION || mxcliVersionOf(mxcli || env.MXCLI);
    if (version) tools.mxcli = version;
    const toolkit = String(env.MXA_MENDIX_TOOLKIT || '').replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop();
    if (/^[0-9a-f]{40}$/.test(toolkit)) tools.toolkit = toolkit;
  }
  const row = { type: 'run-manifest', harness: { version: harness?.version || '', sha: harness?.sha || '', dirty: harness?.dirty ?? null }, domain, tools, models: { ...models } };
  return { ...row, hash: crypto.createHash('sha256').update(JSON.stringify([row.harness, row.domain, row.tools, row.models])).digest('hex').slice(0, 16) };
}

/** Appends the manifest only when it differs from the last one in the ledger: one row per change of harness, tools or models. */
export function recordManifest(ledger, manifest) {
  const last = ledger.all().filter(e => e.type === 'run-manifest').at(-1);
  if (last?.hash === manifest.hash) return null;
  return ledger.add(manifest);
}
