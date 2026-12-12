// `mxtox exec`: the only sanctioned way to change a Mendix model. check (no write) -> exec -> lint -> ledger.
// Exit codes: 0 ok, 4 the script did not pass `mxcli check` (the model was not touched), 5 applied but lint rose
// (the write counts as applied; fix blocking findings with a new script), 6 mxcli exec itself failed. Every call is
// recorded for the stage gate.
// After every successful write the modules the script touched are laid out (mxcli layout flows + domain model), so a
// flow patched by a later script never keeps crossing lines. A layout problem does not fail the write: the gate reports it.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Ledger } from './ledger.mjs';
import { toolkitCommand, toolkitGate, upstreamMode } from './mendix-toolkit.mjs';
import { applyLayout, modulesInScript, removeTransientRules, userModules } from './mendix-quality.mjs';
import { statePath } from './paths.mjs';

const defaultRun = (exe, args, cwd) => {
  try { return { code: 0, out: execFileSync(exe, args, { cwd, encoding: 'utf8', timeout: 600000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }) }; }
  catch (e) { return { code: e.status ?? 1, out: String(e.stdout || '') + String(e.stderr || e.message) }; }
};

/** Reads the toolkit's `MXTK-RESULT exec verdict=... applied=... verified=... lint_new=... exit=...` line (bin/exec.sh).
 *  Whether the write is IN the model decides what the agent must do next, so every verdict gets its own instruction:
 *  re-running an applied CREATE script fails or duplicates, while a restored write must be fixed and run again.
 *  `applied-lint` (kept, build gate passed, lint rose) is an applied write: the stage gate's own lint decides which of
 *  the new findings block. A live pilot recorded four such writes as failed, so its gate could never pass. */
export function interpretExecResult(text, exitCode) {
  const m = String(text || '').match(/^MXTK-RESULT exec verdict=(\S+) applied=(\S+) verified=(\S+) lint_new=(\S+) exit=(\S+)\s*$/m);
  if (!m) return { code: exitCode || 6, ok: false, applied: 'unknown', verdict: 'none', reason: 'The toolkit reached no verdict (no MXTK-RESULT line): read its output; the model may be unchanged. Fix the cause and run the script again only if the model did not change.' };
  const [, verdict, applied, verified, lintNew] = m;
  const base = { verdict, applied, lintNew };
  if (verdict === 'applied' && verified === 'yes' && lintNew === '0' && exitCode === 0) return { ...base, code: 0, ok: true, reason: '' };
  if ((verdict === 'applied' || verdict === 'applied-lint') && applied === 'yes' && verified === 'yes')
    return { ...base, code: 5, ok: true, reason: `Applied and verified; lint rose (${lintNew} new finding(s) vs the baseline). The write is in the model: do NOT run this script again. The stage gate's lint shows which findings block; fix those with a NEW script.` };
  const why = {
    'applied-unverified': 'Applied but NOT verified (the build check could not run). Run ./bin/verify-model.sh before any other write; do not run this script again.',
    partial: 'Partly applied: the statements before the failure ARE in the model. Do NOT run this script again; write a follow-up script for the rest.',
    restored: 'Not applied: the toolkit rolled the model back, the model is unchanged. Fix the script and run it again.',
    refused: 'Refused before anything was written: the model is unchanged. Fix what the guard reported and run the script again.',
    failed: 'Failed and the rollback did not run: the model state is unknown. Restore it (.mpr-snapshots or git) before any other write.',
  }[verdict] || `Toolkit verdict "${verdict}" (applied=${applied}, verified=${verified}): read its output before retrying.`;
  return { ...base, code: exitCode || 6, ok: false, reason: why };
}

export function findMpr(project) { try { const f = fs.readdirSync(project).find(x => x.endsWith('.mpr')); return f ? path.join(project, f) : ''; } catch { return ''; } }

export function execModel({ project, script, mxcli, ledgerFile, run = defaultRun, layout = true }) {
  const ledger = new Ledger(ledgerFile || statePath(project, 'ledger.jsonl'));
  const mpr = findMpr(project); const name = path.basename(script);
  const done = (code, ok, reason, out, extra = {}) => { ledger.add({ type: 'exec', script: name, ok, reason, code, ...extra }); return { code, ok, reason, out: out.slice(-4000), ...extra }; };
  const layoutAfter = () => {
    if (!layout) return '';
    let text = ''; try { text = fs.readFileSync(script, 'utf8'); } catch { return ''; }
    const known = userModules({ mxcli, mpr, run });
    const modules = modulesInScript(text, known || undefined);
    if (!modules.length) return '';
    const r = applyLayout({ project, mxcli, modules, run });
    ledger.add({ type: 'layout', ok: r.ok, modules: r.modules, notes: r.notes?.length ? r.notes : undefined });
    return `\n--- layout ---\n${r.ok ? 'Laid out' : 'Layout problem in'} ${modules.join(', ')}${r.notes?.length ? ': ' + r.notes.join('; ') : ''}\n`;
  };
  if (!mxcli || !fs.existsSync(mxcli)) return done(6, false, 'mxcli not found', '');
  if (!mpr) return done(6, false, 'no .mpr in the project', '');
  if (!fs.existsSync(script)) return done(6, false, 'script not found', '');
  if (upstreamMode()) {
    const relative = path.relative(fs.realpathSync(project), fs.realpathSync(script));
    if (relative.startsWith('..') || path.isAbsolute(relative) || !/\.mdl$/i.test(relative)) return done(6, false, 'Use an MDL script inside this project.', '');
    let stage;
    try {
      const state = JSON.parse(fs.readFileSync(statePath(project, 'state.json'), 'utf8').replace(/^\uFEFF/, ''));
      stage = state.stages?.find(s => s.status === 'running')?.id;
    } catch { /* No runnable lifecycle stage. */ }
    if (!['5', '6', 'D', 'E'].includes(String(stage))) return done(6, false, 'Model writes require a running build, test repair, defect or change stage.', '');
    if (!fs.existsSync(path.join(project, '.mpr-snapshots/.build-ready-pass'))) {
      const ready = toolkitGate(project, 'build-ready');
      if (ready.status !== 'PASS') return done(6, false, 'Upstream build-ready gate did not pass.', ready.detail);
    }
    removeTransientRules(project); // a left-over MxTox rule would look like a lint rise to the toolkit's ratchet
    const work = toolkitCommand(path.join(project, 'bin/exec.sh'), project, [relative.replaceAll('\\', '/')], 600000);
    const v = interpretExecResult(work.text, work.code);
    const extra = { verdict: v.verdict, applied: v.applied, lintNew: v.lintNew };
    if (!v.ok) return done(v.code, false, v.reason, work.text, extra);
    const laid = layoutAfter();
    return done(v.code, true, v.reason, work.text + laid, extra);
  }
  const chk = run(mxcli, ['check', script, '-p', mpr], project);
  if (chk.code !== 0) return done(4, false, 'check failed', chk.out);
  const ex = run(mxcli, ['exec', script, '-p', mpr], project);
  if (ex.code !== 0) return done(6, false, 'exec failed', ex.out);
  const lint = run(mxcli, ['lint', '-p', mpr], project);
  const errs = lint.out.split(/\r?\n/).filter(l => /\berror\b/i.test(l) && !/0 errors?/i.test(l));
  const laid = layoutAfter();
  // The write is in the model either way; the stage gate's lint decides which findings block (as with the toolkit).
  if (lint.code !== 0) return done(5, true, 'Applied; lint reports findings. Do NOT run this script again: the stage gate shows which findings block; fix those with a NEW script.', `${ex.out}\n--- lint ---\n${errs.slice(0, 20).join('\n') || lint.out}${laid}`, { applied: 'yes', lintNew: 'rose' });
  return done(0, true, '', ex.out + laid, { applied: 'yes' });
}
