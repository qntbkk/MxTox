// `mxtox exec`: the only sanctioned way to change a Mendix model. check (no write) -> exec -> lint -> ledger.
// Exit codes: 0 ok, 4 the script did not pass `mxcli check` (the model was not touched), 5 applied but `mxcli lint`
// reports errors (fix with a new script), 6 mxcli exec itself failed. Every call is recorded for the stage gate.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Ledger } from './ledger.mjs';

const defaultRun = (exe, args, cwd) => {
  try { return { code: 0, out: execFileSync(exe, args, { cwd, encoding: 'utf8', timeout: 600000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }) }; }
  catch (e) { return { code: e.status ?? 1, out: String(e.stdout || '') + String(e.stderr || e.message) }; }
};

export function findMpr(project) { try { const f = fs.readdirSync(project).find(x => x.endsWith('.mpr')); return f ? path.join(project, f) : ''; } catch { return ''; } }

export function execModel({ project, script, mxcli, ledgerFile, run = defaultRun }) {
  const ledger = new Ledger(ledgerFile || path.join(project, '.icx/ledger.jsonl'));
  const mpr = findMpr(project); const name = path.basename(script);
  const done = (code, ok, reason, out) => { ledger.add({ type: 'exec', script: name, ok, reason, code }); return { code, ok, reason, out: out.slice(-4000) }; };
  if (!mxcli || !fs.existsSync(mxcli)) return done(6, false, 'mxcli not found', '');
  if (!mpr) return done(6, false, 'no .mpr in the project', '');
  if (!fs.existsSync(script)) return done(6, false, 'script not found', '');
  const chk = run(mxcli, ['check', script, '-p', mpr], project);
  if (chk.code !== 0) return done(4, false, 'check failed', chk.out);
  const ex = run(mxcli, ['exec', script, '-p', mpr], project);
  if (ex.code !== 0) return done(6, false, 'exec failed', ex.out);
  const lint = run(mxcli, ['lint', '-p', mpr], project);
  const errs = lint.out.split(/\r?\n/).filter(l => /\berror\b/i.test(l) && !/0 errors?/i.test(l));
  if (lint.code !== 0) return done(5, false, 'lint errors', `${ex.out}\n--- lint ---\n${errs.slice(0, 20).join('\n') || lint.out}`);
  return done(0, true, '', ex.out);
}
