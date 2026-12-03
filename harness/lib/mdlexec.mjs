// `mxtox exec`: the only sanctioned way to change a Mendix model. check (no write) -> exec -> lint -> ledger.
// Exit codes: 0 ok, 4 the script did not pass `mxcli check` (the model was not touched), 5 applied but `mxcli lint`
// reports errors (fix with a new script), 6 mxcli exec itself failed. Every call is recorded for the stage gate.
// After every successful write the modules the script touched are laid out (mxcli layout flows + domain model), so a
// flow patched by a later script never keeps crossing lines. A layout problem does not fail the write: the gate reports it.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Ledger } from './ledger.mjs';
import { toolkitCommand, toolkitGate, upstreamMode } from './mendix-toolkit.mjs';
import { applyLayout, modulesInScript, removeTransientRules, userModules } from './mendix-quality.mjs';

const defaultRun = (exe, args, cwd) => {
  try { return { code: 0, out: execFileSync(exe, args, { cwd, encoding: 'utf8', timeout: 600000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }) }; }
  catch (e) { return { code: e.status ?? 1, out: String(e.stdout || '') + String(e.stderr || e.message) }; }
};

export function findMpr(project) { try { const f = fs.readdirSync(project).find(x => x.endsWith('.mpr')); return f ? path.join(project, f) : ''; } catch { return ''; } }

export function execModel({ project, script, mxcli, ledgerFile, run = defaultRun, layout = true }) {
  const ledger = new Ledger(ledgerFile || path.join(project, '.icx/ledger.jsonl'));
  const mpr = findMpr(project); const name = path.basename(script);
  const done = (code, ok, reason, out) => { ledger.add({ type: 'exec', script: name, ok, reason, code }); return { code, ok, reason, out: out.slice(-4000) }; };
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
      const state = JSON.parse(fs.readFileSync(path.join(project, '.icx/state.json'), 'utf8').replace(/^\uFEFF/, ''));
      stage = state.stages?.find(s => s.status === 'running')?.id;
    } catch { /* No runnable lifecycle stage. */ }
    if (!['5', '6', 'D', 'E'].includes(String(stage))) return done(6, false, 'Model writes require a running build, test repair, defect or change stage.', '');
    if (!fs.existsSync(path.join(project, '.mpr-snapshots/.build-ready-pass'))) {
      const ready = toolkitGate(project, 'build-ready');
      if (ready.status !== 'PASS') return done(6, false, 'Upstream build-ready gate did not pass.', ready.detail);
    }
    removeTransientRules(project); // a left-over MxTox rule would look like a lint rise to the toolkit's ratchet
    const work = toolkitCommand(path.join(project, 'bin/exec.sh'), project, [relative.replaceAll('\\', '/')], 600000);
    const proof = work.text.match(/^MXTK-RESULT exec verdict=applied applied=yes verified=yes lint_new=0 exit=0\s*$/m);
    if (!(proof && work.code === 0)) return done(work.code || 6, false, 'Upstream model write did not produce a clean verified result. Check its verdict before retrying.', work.text);
    const laid = layoutAfter();
    return done(0, true, '', work.text + laid);
  }
  const chk = run(mxcli, ['check', script, '-p', mpr], project);
  if (chk.code !== 0) return done(4, false, 'check failed', chk.out);
  const ex = run(mxcli, ['exec', script, '-p', mpr], project);
  if (ex.code !== 0) return done(6, false, 'exec failed', ex.out);
  const lint = run(mxcli, ['lint', '-p', mpr], project);
  const errs = lint.out.split(/\r?\n/).filter(l => /\berror\b/i.test(l) && !/0 errors?/i.test(l));
  if (lint.code !== 0) return done(5, false, 'lint errors', `${ex.out}\n--- lint ---\n${errs.slice(0, 20).join('\n') || lint.out}`);
  const laid = layoutAfter();
  return done(0, true, '', ex.out + laid);
}
