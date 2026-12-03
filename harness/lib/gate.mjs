// MxTox stage gates, run by the engine in code (never advice in a prompt). A stage cannot be approved until its gate is
// PASS. Verdicts: PASS | FAIL (something is wrong: the engine sends the findings back to the agent, up to 3 times) |
// PENDING (an open question: a person must answer). There is deliberately no waiver: a gate is only passed by fixing it.
// Same gates for every task type; `type: 'mendix'` adds the model rules (mxcli lint, exec ledger, acceptance run).
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Ledger } from './ledger.mjs';
import { lintTree } from './lint.mjs';
import { checkMatrix } from './matrix.mjs';
import { checkReviews } from './review.mjs';
import { loadPolicy, rolesFor } from './policy.mjs';
import { checkTestLock } from './testlock.mjs';
import { domainFindings, detectDomains } from './domain.mjs';
import { currentUserFlows, needsUserFlows, verifyUserFlows } from './user-flows.mjs';
import { planningFindings } from './planning.mjs';
import { toolkitGate, upstreamMode } from './mendix-toolkit.mjs';
import { layoutFindings, lintJson, qualityFromViolations, userModules, widgetUsage } from './mendix-quality.mjs';
import { designFindings, themeFindings, widgetBuildPlanFindings, widgetDeliveryFindings, widgetPlanFindings } from './design-plan.mjs';

export const MAX_ATTEMPTS = 3;
const BOM = String.fromCharCode(0xFEFF);
const read = (f) => { try { return fs.readFileSync(f, 'utf8').replace(BOM, ''); } catch { return ''; } };
const OPEN_Q = /\b(?:TBD|TODO|FIXME)\b|\?\?\?/;

export function layout(root, type) {
  if (type === 'mendix') {
    return { root, trace: path.join(root, 'docs/progress/TRACE.md'), review: path.join(root, 'docs/progress/REVIEW.md'), ledger: path.join(root, '.icx/ledger.jsonl'), gates: path.join(root, '.icx/gates'), lock: path.join(root, '.icx/tests.lock.json'), lockDir: root,
      work: root, treeDirs: [root], excludePrefix: ['docs/progress', '.icx', 'qa', 'tests/results', 'deployment/', 'theme-cache/', '.claude/agents/mxtox-', '.claude/skills/mxtox-', '.claude/mxtox.json'], roots: [root, path.join(root, 'tests')] };
  }
  const ws = path.join(root, 'workspace');
  return { root, trace: path.join(root, 'memory/TRACE.md'), review: path.join(root, 'memory/REVIEW.md'), ledger: path.join(root, '.agent/ledger.jsonl'), gates: path.join(root, '.agent/gates'), lock: path.join(root, '.agent/tests.lock.json'), lockDir: ws,
    work: ws, treeDirs: [ws], excludePrefix: [], roots: [root, ws] };
}

const F = (rule, message, file = '', severity = 'error') => ({ rule, severity, file, message });
/** User flows run once no ERROR is left (pending reviews REV005/REV006 excepted). Warnings never hold them back: a stage that
 *  passes with lint warnings must still produce its user-flow evidence, or its approval waits for ever. */
export const blocksUserFlows = f => Boolean(f) && f.severity === 'error' && f.rule !== 'REV005' && f.rule !== 'REV006';
function need(file, label, minChars = 1) {
  const t = read(file);
  if (!t) return [F('ART001', `${label} is missing (${path.basename(file)}).`, path.basename(file))];
  if (t.trim().length < minChars) return [F('ART002', `${label} is too short to be useful (${t.trim().length} < ${minChars} characters).`, path.basename(file))];
  return [];
}
function openQuestions(file, label) { return OPEN_Q.test(read(file)) ? [F('Q001', `${label} still has open TBD/TODO/??? items: a person must decide them.`, path.basename(file), 'pending')] : []; }

function latestRun(root) {
  let best = null; const dir = path.join(root, 'screens');
  try { for (const d of fs.readdirSync(dir)) { const m = d.match(/^run-(\d+)$/); if (m && (!best || +m[1] > best.n)) best = { n: +m[1], dir: path.join(dir, d) }; } } catch { /* none */ }
  return best;
}

function acceptanceXml(file, minTests) {
  const t = read(file); if (!t) return [F('TEST001', `Acceptance test report missing (${path.relative('.', file)}). Run the real acceptance tests; never hand-write the report.`, 'tests/results/acceptance.xml')];
  const cases = (t.match(/<testcase\b/g) || []).length, skipped = (t.match(/<skipped\b/g) || []).length, failed = (t.match(/<(?:failure|error)\b/g) || []).length;
  const out = []; const ran = cases - skipped;
  if (failed) out.push(F('TEST002', `${failed} acceptance test(s) failed.`, 'tests/results/acceptance.xml'));
  if (ran < minTests) out.push(F('TEST003', `Only ${ran} non-skipped acceptance test(s); at least ${minTests} are required.`, 'tests/results/acceptance.xml'));
  return out;
}

function mxcliLint(L, opts) {
  if (!opts.mxcli) return [];
  const mpr = opts.mpr || (() => { try { return path.join(L.root, fs.readdirSync(L.root).find(f => f.endsWith('.mpr'))); } catch { return ''; } })();
  if (!mpr) return [F('MXL000', 'No .mpr file found for `mxcli lint`.', '')];
  // cwd = the project folder, so mxcli finds .claude/lint-rules and .claude/layout-config.yaml.
  const run = opts.run || ((exe, args) => { try { return { code: 0, out: execFileSync(exe, args, { cwd: path.dirname(mpr), encoding: 'utf8', timeout: 600000, maxBuffer: 32 * 1024 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }) }; } catch (e) { return { code: e.status ?? 1, out: String(e.stdout || '') + String(e.stderr || e.message) }; } });
  // One JSON lint run feeds both the classic error check and the model-quality rules (mendix-quality.mjs).
  const r = lintJson({ mxcli: opts.mxcli, mpr, run });
  if (!r.data) {
    const errs = r.out.split(/\r?\n/).filter(l => /\berror\b/i.test(l) && !/0 errors?/i.test(l));
    if (r.code !== 0) return [F('MXL001', `mxcli lint reports problems (exit ${r.code}): ${(errs.length ? errs : r.out.split(/\r?\n/).filter(Boolean)).slice(0, 5).join(' | ').slice(0, 600)}`, path.basename(mpr))];
    return [];
  }
  const out = [];
  const errors = (r.data.violations || []).filter(v => v.severity === 'error');
  if (errors.length) out.push(F('MXL001', `mxcli lint reports ${errors.length} error(s): ${errors.slice(0, 5).map(v => `${v.ruleId} ${[v.module, v.document].filter(Boolean).join('.')}: ${v.message}`).join(' | ').slice(0, 600)}`, path.basename(mpr)));
  if (opts.quality === false) return out;
  const modules = userModules({ mxcli: opts.mxcli, mpr, run });
  out.push(...qualityFromViolations(r.data.violations, modules));
  if (modules) out.push(...layoutFindings({ mxcli: opts.mxcli, mpr, modules, run }));
  out.push(...widgetDeliveryFindings(L.root, widgetUsage(L.root, modules)));
  out.push(...themeFindings(L.root));
  return out;
}

function lintAll(L, type, extra = []) {
  const docs = ['DELIVERY.md', 'USER-GUIDE.md', 'release'];
  const f = type === 'mendix' ? lintTree(L.root, { type }) : [...lintTree(L.work, { type }), ...lintTree(L.root, { type: 'mendix', include: docs })];
  return [...f, ...extra].filter(x => x.severity === 'error');
}

function taskDomain(L) {
  let d = ''; try { d = String(JSON.parse(read(path.join(L.root, 'task.json'))).domain || '').toLowerCase(); } catch { /* none */ }
  if (['altair', 'ml', 'dl', 'data', 'webapp'].includes(d)) return d;
  const s = detectDomains(L.root, L.work); return ['altair', 'dl', 'ml', 'webapp'].find(x => s.has(x)) || d; // auto/general: decided by the files
}
/** Cross-review: every role the policy names for this stage must have a fresh PASS stamp, from enough different models. */
function reviewFindings(L, type, key) {
  const pol = loadPolicy(L.root); const roles = rolesFor(pol, type, key, taskDomain(L));
  // Design-first delivery: with a design reference, stage 6 also needs the design-fidelity reviewer (app screens vs reference).
  if (type === 'mendix' && key === '6' && pol.designReview !== false && fs.existsSync(path.join(L.root, 'docs/design/DESIGN.md')) && !roles.includes('design')) roles.push('design');
  const modules = type === 'mendix' && key === '5' && pol.perModuleReview ? [...read(path.join(L.root, 'docs/progress/build-plan.md')).matchAll(/^#+\s*Module:\s*([A-Za-z0-9_]+)/gmi)].map(m => m[1]) : [];
  return checkReviews({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix, roles: roles.length ? (roles.includes('correctness') ? roles : ['correctness', ...roles]) : ['correctness'], minModels: Math.min(pol.minDistinctModels || 1, roles.length), modules });
}
/** Spec-first tests: a locked test may not be weakened or removed. */
function lockFindings(L) { const pol = loadPolicy(L.root); return pol.specFirstTests ? checkTestLock({ dir: L.lockDir, lockFile: L.lock }) : []; }
function defectFindings(ledger) {
  return ledger.openDefects().map(d => F('DEF001', `Open ${d.severity} defect ${d.id}: ${d.text}. Fix it and close it with a regression test (mxtox defect-close ${d.id} --test <test>).`, 'ledger'));
}

const matrix = (L, level, type) => checkMatrix(L.trace, type === 'mendix' ? { level, roots: L.roots, mendixRoot: L.root } : { level, roots: L.roots, modelDirs: [L.work] }).findings;

const GENERIC = {
  P: (L, o) => [...need(path.join(L.root, 'memory/PLAN.md'), 'The plan', 300), ...openQuestions(path.join(L.root, 'memory/PLAN.md'), 'The plan'), ...matrix(L, 'plan', 'generic')],
  B: (L, o) => [...(fs.existsSync(L.work) && lintFileCount(L.work) ? [] : [F('BUILD001', 'workspace/ is empty: nothing was built.', 'workspace')]), ...matrix(L, 'build', 'generic'), ...lintAll(L, 'generic'), ...domainFindings(L.root, L.work, 'B')],
  V: (L, o, ledger) => [...matrix(L, 'full', 'generic'), ...lintAll(L, 'generic'), ...need(path.join(L.root, 'DELIVERY.md'), 'DELIVERY.md', 200), ...startFindings(L), ...domainFindings(L.root, L.work, 'V'), ...reviewFindings(L, 'generic', 'V'), ...lockFindings(L), ...defectFindings(ledger)],
  U: (L) => { const r = latestRun(L.root); if (!r) return [F('UI001', 'No screens/run-N folder with the UI test result.', 'screens')]; const out = []; try { JSON.parse(read(path.join(r.dir, 'manifest.json')) || 'x'); } catch { out.push(F('UI002', `screens/run-${r.n}/manifest.json is missing or not valid JSON.`, 'manifest.json')); } if (!fs.readdirSync(r.dir).some(f => /\.(png|jpe?g)$/i.test(f))) out.push(F('UI003', `screens/run-${r.n} has no screenshots.`, 'screens')); return out; },
  G: (L, o, ledger) => [...need(path.join(L.root, 'USER-GUIDE.md'), 'USER-GUIDE.md', 500), ...finalTest(L), ...need(path.join(L.root, 'release/RELEASE-NOTES.md'), 'release/RELEASE-NOTES.md', 50), ...lintAll(L, 'generic'), ...reviewFindings(L, 'generic', 'G'), ...lockFindings(L), ...defectFindings(ledger)],
  round: (L, o, ledger) => [...matrix(L, 'full', 'generic'), ...lintAll(L, 'generic'), ...domainFindings(L.root, L.work, 'round'), ...reviewFindings(L, 'generic', 'round'), ...lockFindings(L), ...defectFindings(ledger)],
};
function lintFileCount(dir) { let n = 0; (function rec(d) { try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (['node_modules', '.git', '.venv', '.run'].includes(e.name)) continue; if (e.isDirectory()) rec(path.join(d, e.name)); else n++; } } catch { /* ignore */ } })(dir); return n; }
function startFindings(L) {
  let wrapper = true; try { wrapper = JSON.parse(read(path.join(L.root, 'task.json'))).app_wrapper !== 'none'; } catch { /* default */ }
  return wrapper && !fs.existsSync(path.join(L.root, 'START.ps1')) ? [F('DLV001', 'START.ps1 is missing in the task root (one-command launcher).', 'START.ps1')] : [];
}
function finalTest(L) {
  const f = path.join(L.root, 'release/FINAL-TEST.md'); const t = read(f);
  if (!t) return [F('FT001', 'release/FINAL-TEST.md is missing (the user guide followed step by step).', 'FINAL-TEST.md')];
  const out = []; if (!/\bPASS\b/.test(t)) out.push(F('FT002', 'FINAL-TEST.md has no PASS result.', 'FINAL-TEST.md'));
  if (/\|\s*FAIL\s*\||\bFAIL(?:ED)?\b\s*[:|-]/i.test(t) && !/0 FAIL/i.test(t)) out.push(F('FT003', 'FINAL-TEST.md contains a FAIL step.', 'FINAL-TEST.md'));
  return out;
}

const handover = (L, id, min = 200) => { const f = path.join(L.root, `docs/progress/stage-${id}.md`); return [...need(f, `The stage ${id} handover note`, min), ...openQuestions(f, `The stage ${id} handover note`)]; };
const execFindings = (L, ledger) => {
  const ex = ledger.all().filter(e => e.type === 'exec');
  if (!ex.length) return [F('EXEC001', 'No model write was recorded. Model changes must go through `mxtox exec` (check, apply, lint, record).', 'ledger')];
  // An applied write (also one whose lint rose) is ok here: lintAll/mxcliLint judge the findings. Only a write that is
  // not in the model, or whose state is uncertain, blocks; its reason says whether running the script again is safe.
  const last = ex[ex.length - 1]; return last.ok ? [] : [F('EXEC002', `The last model write (${last.script || 'script'}) did not complete: ${last.reason || 'see the ledger'}`, 'ledger')];
};
const MENDIX = {
  P: (L) => [...need(path.join(L.root, 'source/requirements.md'), 'source/requirements.md'), ...handover(L, 'P')],
  '0': (L) => handover(L, '0'), '1': (L) => handover(L, '1'),
  '2': (L) => [...handover(L, '2'), ...matrix(L, 'plan', 'mendix')],
  '3': (L) => [...handover(L, '3'), ...matrix(L, 'plan', 'mendix'), ...designFindings(L.root), ...widgetPlanFindings(L.root)],
  '4': (L) => [...handover(L, '4'), ...matrix(L, 'plan', 'mendix'), ...widgetBuildPlanFindings(L.root),...(/^#+\s*Module:\s*\S+/mi.test(read(path.join(L.root, 'docs/progress/build-plan.md'))) ? [] : [F('PLAN001', 'docs/progress/build-plan.md must list the modules, one "## Module: <Name>" heading each.', 'build-plan.md')])],
  '5': (L, o, ledger) => [...handover(L, '5'), ...matrix(L, 'build', 'mendix'), ...lintAll(L, 'mendix'), ...execFindings(L, ledger), ...mxcliLint(L, o), ...reviewFindings(L, 'mendix', '5'), ...lockFindings(L)],
  '6': (L, o, ledger) => [...handover(L, '6'), ...matrix(L, 'full', 'mendix'), ...lintAll(L, 'mendix'), ...(o.userFlows ? [] : acceptanceXml(path.join(L.root, 'tests/results/acceptance.xml'), o.minTests ?? 10)), ...mxcliLint(L, o), ...reviewFindings(L, 'mendix', '6'), ...lockFindings(L), ...defectFindings(ledger)],
  U: (L) => { const has = (() => { try { return fs.readdirSync(path.join(L.root, 'docs')).some(f => /user.?manual/i.test(f)); } catch { return false; } })(); return has ? [] : [F('MAN001', 'No user manual found in docs/ (file name containing "user-manual").', 'docs')]; },
  M: (L) => need(path.join(L.root, 'docs/progress/RESUME.md'), 'docs/progress/RESUME.md', 100),
  round: (L, o, ledger) => [...matrix(L, 'full', 'mendix'), ...lintAll(L, 'mendix'), ...execFindings(L, ledger), ...mxcliLint(L, o), ...reviewFindings(L, 'mendix', 'round'), ...lockFindings(L), ...defectFindings(ledger)],
};
MENDIX.D = MENDIX.round; MENDIX.E = MENDIX.round;

export function stageKey(stage) { return /^[DE]\d+$/.test(stage) ? 'round' : stage; }

/** Run the gate for a stage. opts: {root, stage, type, mxcli, mpr, minTests, run, record} */
export function runGate(opts) {
  const type = opts.type === 'mendix' ? 'mendix' : 'generic'; const L = layout(path.resolve(opts.root), type);
  const table = type === 'mendix' ? MENDIX : GENERIC; const key = stageKey(String(opts.stage));
  const rule = table[key] || table[String(opts.stage).replace(/\d+$/, '')];
  const ledger = new Ledger(L.ledger);
  let findings, toolkit;
  if (!rule) findings = [F('GATE000', `No gate is defined for stage ${opts.stage} (${type}).`)];
  else {
    try {
      findings = rule(L, opts, ledger);
      if (opts.readiness) findings.push(...planningFindings(L, type, String(opts.stage)));
      if (opts.userFlows && needsUserFlows(type, String(opts.stage)) && !findings.some(blocksUserFlows)) {
        const minTests = type === 'mendix' ? opts.minTests ?? 10 : 1;
        const current = currentUserFlows(L.root, type, String(opts.stage));
        const verification = current.status === 'passed' && current.count >= minTests ? current : verifyUserFlows(L.root, type, String(opts.stage), { minTests });
        if (verification.status !== 'passed') findings.push(F('FLOW001', `Awaiting verification. ${verification.reason} See the user-flow contract in the MxTox harness README.`, 'user-flows.json'));
      }
      if (type === 'mendix' && upstreamMode() && /^(?:P|[0-6]|[DE]\d*)$/.test(String(opts.stage))) {
        toolkit = toolkitGate(L.root, String(opts.stage));
        if (!['PASS', 'MANUAL'].includes(toolkit.status)) findings.push(F(toolkit.status === 'ERROR' ? 'MXTK000' : 'MXTK001', `Upstream toolkit ${toolkit.status}. ${toolkit.detail}`, 'PROJECT.md'));
      }
    } catch (e) { findings = [F('GATE999', `The gate crashed: ${e.message}`)]; }
  }
  findings = findings.filter(Boolean);
  const errors = findings.filter(f => f.severity === 'error'), pending = findings.filter(f => f.severity === 'pending');
  const status = errors.length ? 'FAIL' : pending.length ? 'PENDING' : 'PASS';
  const prev = ledger.all().filter(e => e.type === 'gate' && e.stage === String(opts.stage));
  const signature = createHash('sha256').update(JSON.stringify(errors.map(f => JSON.stringify([f.rule, f.file, f.req, f.line, ['FLOW001', 'MXTK001'].includes(f.rule) ? f.message : ''])).sort())).digest('hex');
  const lastEngine = prev.filter(e => e.engine).at(-1);
  const externalBlock = errors.some(f => /^(?:GATE99[89]|MXL000|MXTK000)$/.test(f.rule) || (f.rule === 'FLOW001' && /timed out|could not start|postgresql settings|first browser navigation was not/i.test(f.message)));
  const repeated = lastEngine?.status === 'FAIL' && lastEngine.signature === signature;
  const retry = opts.engine && status === 'FAIL' ? {
    allowed: !externalBlock && !repeated,
    reason: externalBlock ? 'Check the local runtime and test setup before paying for another repair.' : repeated ? 'The same checks still fail. Review the findings before requesting another paid repair.' : '',
  } : undefined;
  let streak = 0; for (let i = prev.length - 1; i >= 0 && prev[i].status !== 'PASS'; i--) streak++;
  const result = { status, stage: String(opts.stage), type, attempt: status === 'PASS' ? 0 : streak + 1, maxAttempts: MAX_ATTEMPTS,
    summary: status === 'PASS' ? `Gate ${opts.stage}: PASS` : `Gate ${opts.stage}: ${status} (${errors.length} error(s), ${pending.length} open question(s))`, findings, retry, toolkit, at: new Date().toISOString() };
  if (opts.record !== false) {
    ledger.add({ type: 'gate', stage: result.stage, status, rules: [...new Set(findings.map(f => f.rule))], errors: errors.length, engine: opts.engine || undefined, signature: opts.engine ? signature : undefined });
    try { fs.mkdirSync(L.gates, { recursive: true }); fs.writeFileSync(path.join(L.gates, `stage-${result.stage}.json`), JSON.stringify(result, null, 2)); } catch { /* read-only */ }
  }
  return result;
}

export function renderGate(r) {
  const lines = [r.summary, ''];
  for (const f of r.findings) lines.push(`- [${f.severity.toUpperCase()}] ${f.rule}${f.file ? ' ' + f.file + (f.line ? ':' + f.line : '') : ''}: ${f.message}`);
  return lines.join('\n') + '\n';
}
/** The text the engine sends back to the agent after a failed gate. */
export function renderFeedback(r) {
  return `The MxTox gate for stage ${r.stage} did not pass (attempt ${r.attempt} of ${r.maxAttempts}). Repair exactly these findings, then write the result file again. Never edit the gate, the ledger or the review hashes to make it pass.\n\n${renderGate(r)}`;
}
