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
import { checkReviews, reviewStatus } from './review.mjs';
import { loadPolicy, rolesFor } from './policy.mjs';
import { checkTestLock } from './testlock.mjs';
import { domainFindings, detectDomains } from './domain.mjs';
import { currentUserFlows, needsUserFlows, verifyUserFlows } from './user-flows.mjs';
import { planningFindings } from './planning.mjs';
import { toolkitGate, upstreamMode } from './mendix-toolkit.mjs';
import { layoutFindings, lintJson, qualityFromViolations, userModules, widgetUsage } from './mendix-quality.mjs';
import { stateDirName, STATE_DIRS } from './paths.mjs';
import { designEvidenceFindings } from './design-compare.mjs';
import { designFindings, themeFindings, widgetBuildPlanFindings, widgetDeliveryFindings, widgetPlanFindings } from './design-plan.mjs';
import { designSpecFindings } from './design-spec.mjs';
import { harnessInfo, modelsFor, recordManifest, runManifest, taskDomainOf } from './provenance.mjs'; import { interviewFindings } from './interview.mjs';

export const MAX_ATTEMPTS = 3;
const BOM = String.fromCharCode(0xFEFF);
const read = (f) => { try { return fs.readFileSync(f, 'utf8').replace(BOM, ''); } catch { return ''; } };
const OPEN_Q = /\b(?:TBD|TODO|FIXME)\b|\?\?\?/;

/**
 * What a review does NOT cover in a Mendix project: nothing a reviewer can judge, and nothing that changes without anyone editing
 * the delivery. Every file in the review hash makes a finished review stale when it changes, and a stale review costs a new
 * Opus + Fable pass. The live task lost passes to exactly these: the user-flow run rewrites a cached copy of the .mpr
 * (.mendix-cache/), every toolkit gate run rewrites the sufficiency report, the toolkit keeps its loop state under .claude/loop/,
 * and each engine sync rewrites the agents/skills it installs. Model, MDL, widgets, theme, tests and documents stay covered.
 */
export const MENDIX_NOT_DELIVERABLE = [
  'docs/progress', 'qa', 'tests/results', 'deployment/', 'theme-cache/',                                   // evidence the engine produces, builds, results
  ...STATE_DIRS.map(d => `${d}/`),                                                                          // the engine's own state
  '.mendix-cache/', '.mpr-snapshots/', '.mxtk/', '.mxtk-backup/', '.playwright/',                           // caches, snapshots and backups of tools
  '.ai-context/', '.vscode/', '.continue/', '.github/copilot-instructions.md',                              // assistant and editor configuration the toolkit writes
  '.claude/agents/', '.claude/skills/', '.claude/loop/', '.claude/settings', '.claude/mxtox.json',          // agents, skills, loop state (rules and layout config stay covered)
  'analysis/source-sufficiency.',                                                                           // rewritten by every toolkit gate run
  'AGENTS.md', 'CLAUDE.md', 'CLAUDE.local.md', 'memory/', 'docs/APP-MEMORY.md',                             // instructions and notes for agents, not part of the delivery
  'tests/artifacts/', 'tests/e2e/artifacts/',                                                               // what a test run leaves behind
];

/**
 * Which kind of task a folder is, for commands that were given no --type: a wrong guess writes a review to the wrong place.
 * What the task itself declares (task.json "domain") decides first: only "mendix" is a Mendix task, every other declared domain
 * is a generic one, so a stray .mpr or TRACE.md in an Altair or web task folder never turns it into a Mendix project. Folders
 * that declare nothing (a Mendix project folder has no task.json of its own; "auto" is not a decision yet) are guessed from files.
 */
export function detectType(root) {
  try { const declared = String(JSON.parse(read(path.join(root, 'task.json'))).domain || '').toLowerCase(); if (declared && declared !== 'auto') return declared === 'mendix' ? 'mendix' : 'generic'; } catch { /* no task.json, or not readable: guess */ }
  try { if (fs.existsSync(path.join(root, 'docs/progress/TRACE.md')) && !fs.existsSync(path.join(root, 'memory/TRACE.md'))) return 'mendix'; } catch { /* not readable */ }
  try { if (fs.readdirSync(root).some(n => /\.mpr$/i.test(n))) return 'mendix'; } catch { /* not readable */ }
  return 'generic';
}

export function layout(root, type) {
  if (type === 'mendix') {
    const sd = stateDirName(root);
    return { root, trace: path.join(root, 'docs/progress/TRACE.md'), review: path.join(root, 'docs/progress/REVIEW.md'), ledger: path.join(root, sd, 'ledger.jsonl'), gates: path.join(root, sd, 'gates'), lock: path.join(root, sd, 'tests.lock.json'), lockDir: root,
      work: root, treeDirs: [root], excludePrefix: MENDIX_NOT_DELIVERABLE, roots: [root, path.join(root, 'tests')] };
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

/**
 * What the operator set in the task's settings (task.json in the task root) and the stage-U prompt repeats: "Maximum screenshots"
 * is a ceiling the agent must keep (UI004), and the viewports say which shots are wanted (UI005). Defaults are the engine's.
 */
function uiSettings(L) {
  let t = {}; try { t = JSON.parse(read(path.join(L.root, 'task.json'))) || {}; } catch { /* defaults */ }
  const max = Number(t.ui_max_screens);
  return { max: Number.isInteger(max) && max > 0 ? max : 10, viewports: String(t.ui_viewports || 'desktop').toLowerCase() };
}
/** The screenshots of a folder as the engine counts them: the manifest entries whose file exists, else every image in the folder. */
function shotsOf(dir) {
  let manifest = []; try { const m = JSON.parse(read(path.join(dir, 'manifest.json'))); if (Array.isArray(m)) manifest = m; } catch { /* UI002 reports it */ }
  const listed = manifest.filter(e => e && e.file && fs.existsSync(path.join(dir, String(e.file))));
  if (listed.length) return listed.map(e => ({ file: String(e.file), title: String(e.title || '') }));
  try { return fs.readdirSync(dir).filter(f => /\.(png|jpe?g)$/i.test(f)).sort().map(f => ({ file: f, title: '' })); } catch { return []; }
}
/** UI004: more screenshots than ui_max_screens. UI005 (warning): a mobile shot although the task asks for desktop only. */
function screenLimitFindings(L, dir, where) {
  const { max, viewports } = uiSettings(L); const shots = shotsOf(dir); const out = [];
  if (shots.length > max) out.push(F('UI004', `${where}manifest.json lists ${shots.length} screenshots but the task setting "Maximum screenshots" (ui_max_screens) is ${max}. Merge or drop ${shots.length - max}, keep the pages that show the design and the main flows best, name the pages you left out in the summary, and write the manifest again.`, 'manifest.json'));
  if (!viewports.includes('mobile')) {
    const mobile = shots.filter(s => /mobile|(?:^|[-_.\s])m(?=[-_.])|\b390\s*x\s*844\b/i.test(`${s.file} ${s.title}`));
    if (mobile.length) out.push(F('UI005', `${mobile.length} of the screenshots in ${where}manifest.json look like mobile shots (${mobile.slice(0, 3).map(s => s.file).join(', ')}) but the task setting "Viewports" (ui_viewports) is "${viewports}": take desktop screenshots only.`, 'manifest.json', 'warning'));
  }
  return out;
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
// What shows on screen: stylesheets, theme, widgets, the design documents, and MDL scripts that define pages, layouts or snippets.
const LOOKS = /^(?:theme\/|themesource\/|widgets(?:-src)?\/|docs\/design\/|.*\.(?:scss|sass|less|css)$)/i;
const SCREEN_MDL = /\b(?:create|alter|drop)\s+(?:or\s+(?:modify|replace)\s+)?(?:page|layout|snippet|building\s+block)\b/i;
/**
 * A defect or enhancement round needs the design reviewer only when it changed how something looks. The design stamp says which
 * files it covered; if nothing that shows on screen differs since then, the stamp still holds and a paid review is not bought again.
 * A project that never had a design review, or whose stamp predates the file list, is reviewed once.
 */
export function designReviewDue(L) {
  const row = reviewStatus({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix }).find(r => r.role === 'design');
  if (!row || row.fresh || !row.changes || row.verdict !== 'PASS' || row.coverage !== 'complete' || row.blockers) return true;   // an unsettled design review stays owed
  const touched = [...row.changes.changed, ...row.changes.added, ...row.changes.removed];
  return touched.some(rel => LOOKS.test(rel) || (/^mdlsource\/.*\.mdl$/i.test(rel) && SCREEN_MDL.test(read(path.join(L.root, rel)))));
}

/** Cross-review: every role the policy names for this stage must have a fresh PASS stamp, from enough different models. */
function reviewFindings(L, type, key) {
  const pol = loadPolicy(L.root); const roles = rolesFor(pol, type, key, taskDomain(L));
  // Design-first delivery: with a design reference, stages 5 and 6 also need the design-fidelity reviewer (app screens vs reference).
  // A round needs it when the round changed what shows on screen: the round that is meant to make the app look like the mockups is
  // exactly where nobody used to look at the result.
  const designPlanned = type === 'mendix' && pol.designReview !== false && fs.existsSync(path.join(L.root, 'docs/design/DESIGN.md')) && !roles.includes('design');
  if (designPlanned && (key === '5' || key === '6' || (key === 'round' && designReviewDue(L)))) roles.push('design');
  const modules = type === 'mendix' && key === '5' && pol.perModuleReview ? [...read(path.join(L.root, 'docs/progress/build-plan.md')).matchAll(/^#+\s*Module:\s*([A-Za-z0-9_]+)/gmi)].map(m => m[1]) : [];
  return checkReviews({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix, roles: roles.length ? (roles.includes('correctness') ? roles : ['correctness', ...roles]) : ['correctness'], minModels: Math.min(pol.minDistinctModels || 1, roles.length), modules });
}
/** Spec-first tests: a locked test may not be weakened or removed. */
function lockFindings(L) { const pol = loadPolicy(L.root); return pol.specFirstTests ? checkTestLock({ dir: L.lockDir, lockFile: L.lock }) : []; }
function defectFindings(ledger) {
  return ledger.openDefects().map(d => F('DEF001', `Open ${d.severity} defect ${d.id}: ${d.text}. Fix it and close it with a regression test (mxtox defect-close ${d.id} --test <test>).`, 'ledger'));
}

const matrix = (L, level, type) => checkMatrix(L.trace, type === 'mendix' ? { level, roots: L.roots, mendixRoot: L.root } : { level, roots: L.roots, modelDirs: [L.work] }).findings;

const GENERIC = { I: () => [],   // stage I (interview): its rules are the MyMxTox ones, added in runGate only when MyMxTox/manifest.json exists
  P: (L, o) => [...need(path.join(L.root, 'memory/PLAN.md'), 'The plan', 300), ...openQuestions(path.join(L.root, 'memory/PLAN.md'), 'The plan'), ...matrix(L, 'plan', 'generic')],
  B: (L, o) => [...(fs.existsSync(L.work) && lintFileCount(L.work) ? [] : [F('BUILD001', 'workspace/ is empty: nothing was built.', 'workspace')]), ...matrix(L, 'build', 'generic'), ...lintAll(L, 'generic'), ...domainFindings(L.root, L.work, 'B')],
  V: (L, o, ledger) => [...matrix(L, 'full', 'generic'), ...lintAll(L, 'generic'), ...need(path.join(L.root, 'DELIVERY.md'), 'DELIVERY.md', 200), ...startFindings(L), ...domainFindings(L.root, L.work, 'V'), ...reviewFindings(L, 'generic', 'V'), ...lockFindings(L), ...defectFindings(ledger)],
  U: (L) => { const r = latestRun(L.root); if (!r) return [F('UI001', 'No screens/run-N folder with the UI test result.', 'screens')]; const out = []; try { JSON.parse(read(path.join(r.dir, 'manifest.json')) || 'x'); } catch { out.push(F('UI002', `screens/run-${r.n}/manifest.json is missing or not valid JSON.`, 'manifest.json')); } if (!fs.readdirSync(r.dir).some(f => /\.(png|jpe?g)$/i.test(f))) out.push(F('UI003', `screens/run-${r.n} has no screenshots.`, 'screens')); out.push(...screenLimitFindings(L, r.dir, `screens/run-${r.n}/`)); return out; },
  G: (L, o, ledger) => [...need(path.join(L.root, 'USER-GUIDE.md'), 'USER-GUIDE.md', 500), ...finalTest(L), ...(fs.existsSync(path.join(L.root, 'release/screens')) ? screenLimitFindings(L, path.join(L.root, 'release/screens'), 'release/screens/') : []), ...need(path.join(L.root, 'release/RELEASE-NOTES.md'), 'release/RELEASE-NOTES.md', 50), ...lintAll(L, 'generic'), ...reviewFindings(L, 'generic', 'G'), ...lockFindings(L), ...defectFindings(ledger)],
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
  '3': (L) => [...handover(L, '3'), ...matrix(L, 'plan', 'mendix'), ...designFindings(L.root), ...widgetPlanFindings(L.root), ...designSpecFindings(L, '3')],
  '4': (L) => [...handover(L, '4'), ...matrix(L, 'plan', 'mendix'), ...widgetBuildPlanFindings(L.root), ...designSpecFindings(L, '4'),...(/^#+\s*Module:\s*\S+/mi.test(read(path.join(L.root, 'docs/progress/build-plan.md'))) ? [] : [F('PLAN001', 'docs/progress/build-plan.md must list the modules, one "## Module: <Name>" heading each.', 'build-plan.md')])],
  '5': (L, o, ledger) => [...handover(L, '5'), ...matrix(L, 'build', 'mendix'), ...lintAll(L, 'mendix'), ...execFindings(L, ledger), ...mxcliLint(L, o), ...designSpecFindings(L, '5'), ...designEvidenceFindings(L.root, ledger), ...reviewFindings(L, 'mendix', '5'), ...lockFindings(L)],
  '6': (L, o, ledger) => [...handover(L, '6'), ...matrix(L, 'full', 'mendix'), ...lintAll(L, 'mendix'), ...(o.userFlows ? [] : acceptanceXml(path.join(L.root, 'tests/results/acceptance.xml'), o.minTests ?? 10)), ...mxcliLint(L, o), ...designEvidenceFindings(L.root, ledger), ...reviewFindings(L, 'mendix', '6'), ...lockFindings(L), ...defectFindings(ledger)],
  U: (L) => { const has = (() => { try { return fs.readdirSync(path.join(L.root, 'docs')).some(f => /user.?manual/i.test(f)); } catch { return false; } })(); return has ? [] : [F('MAN001', 'No user manual found in docs/ (file name containing "user-manual").', 'docs')]; },
  M: (L) => need(path.join(L.root, 'docs/progress/RESUME.md'), 'docs/progress/RESUME.md', 100),
  round: (L, o, ledger) => [...matrix(L, 'full', 'mendix'), ...lintAll(L, 'mendix'), ...execFindings(L, ledger), ...mxcliLint(L, o), ...designEvidenceFindings(L.root, ledger), ...reviewFindings(L, 'mendix', 'round'), ...lockFindings(L), ...defectFindings(ledger)],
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
      findings.push(...interviewFindings(L, type, key));   // MyMxTox (IV001-IV013, BP001): only for a task that has MyMxTox/manifest.json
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
  try { knownFixes(findings, opts.lessons ?? process.env.MXTOX_LESSONS_DIR, type); } catch { /* a hint never breaks a gate */ }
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
  const harness = harnessInfo(), domain = taskDomainOf(L.root, type);   // provenance: which harness release and task domain judged this stage
  const result = { status, stage: String(opts.stage), type, domain, harness, attempt: status === 'PASS' ? 0 : streak + 1, maxAttempts: MAX_ATTEMPTS,
    summary: status === 'PASS' ? `Gate ${opts.stage}: PASS` : `Gate ${opts.stage}: ${status} (${errors.length} error(s), ${pending.length} open question(s))`, findings, retry, toolkit, at: new Date().toISOString() };
  if (opts.record !== false) {
    ledger.add({ type: 'gate', stage: result.stage, status, rules: [...new Set(findings.map(f => f.rule))], errors: errors.length, engine: opts.engine || undefined, signature: opts.engine ? signature : undefined, domain, harness });
    try { recordManifest(ledger, runManifest({ type, domain, harness, mxcli: opts.mxcli, models: modelsFor(type, loadPolicy(L.root)) })); } catch { /* provenance never breaks a gate */ }
    try { fs.mkdirSync(L.gates, { recursive: true }); fs.writeFileSync(path.join(L.gates, `stage-${result.stage}.json`), JSON.stringify(result, null, 2)); } catch { /* read-only */ }
  }
  return result;
}

// Known fixes: lessons that agents wrote on other tasks (a shared knowledge base: <dir>/lessons and <dir>/inbox, markdown notes with front matter)
// and that are tagged with the id of a rule that failed. The gate prints them under the finding, so the fix arrives at the step that needs it
// and nobody has to search for it. A Mendix lesson is shown for Mendix tasks only. The tag is the rule id, or the id without its "MXQ-" prefix.
const tagOf = (t) => String(t || '').toLowerCase();
const clipText = (s, n) => (s.length > n ? `${s.slice(0, n - 3).trimEnd()}...` : s);
function lessonHint(text, active) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text); if (!m) return null;
  const meta = {}; for (const line of m[1].split(/\r?\n/)) { const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line); if (kv) meta[kv[1]] = kv[2].trim(); }
  const tags = (/^\[(.*)\]$/.exec(meta.tags || '')?.[1] || '').split(',').map(t => tagOf(t.trim().replace(/^["']|["']$/g, ''))).filter(Boolean);
  const doInstead = (/\*\*Do instead:\*\*\s*([\s\S]*?)(?=\n\*\*[A-Z][\w ]+:\*\*|$)/.exec(text.slice(m[0].length)) || [])[1]?.trim().replace(/\s+/g, ' ');
  return meta.id && tags.length && doInstead ? { id: meta.id, domain: tagOf(meta.domain) || 'general', active, tags, doInstead } : null;
}
function readLessonHints(dir) {
  const out = [];
  for (const [sub, active] of [['lessons', true], ['inbox', false]]) {
    (function walk(d) {
      let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of es) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.md$/i.test(e.name)) { const h = lessonHint(read(p), active); if (h) out.push(h); } }
    })(path.join(dir, sub));
  }
  return out.sort((a, b) => Number(b.active) - Number(a.active) || a.id.localeCompare(b.id));
}
/** Adds finding.known = [{ id, doInstead }] (at most two, confirmed lessons first, each at most 300 characters) to every error finding a lesson is tagged for. */
export function knownFixes(findings, dir, type = 'generic') {
  if (!dir || !fs.existsSync(dir)) return findings;
  const lessons = readLessonHints(dir).filter(l => l.domain === 'general' || (l.domain === 'mendix') === (type === 'mendix'));
  if (!lessons.length) return findings;
  for (const f of findings) {
    if (!f || f.severity !== 'error' || !f.rule) continue;
    const want = [tagOf(f.rule), tagOf(f.rule).replace(/^mxq-/, '')];
    const hits = lessons.filter(l => l.tags.some(t => want.includes(t))).slice(0, 2);
    if (hits.length) f.known = hits.map(l => ({ id: l.id, doInstead: clipText(l.doInstead, 300) }));
  }
  return findings;
}

export function renderGate(r) {
  const lines = [r.summary, ''];
  for (const f of r.findings) {
    lines.push(`- [${f.severity.toUpperCase()}] ${f.rule}${f.file ? ' ' + f.file + (f.line ? ':' + f.line : '') : ''}: ${f.message}`);
    for (const k of f.known || []) lines.push(`  Known fix: ${k.id}: ${k.doInstead}`);
  }
  return lines.join('\n') + '\n';
}
/** The text the engine sends back to the agent after a failed gate. */
export function renderFeedback(r) {
  return `The MxTox gate for stage ${r.stage} did not pass (attempt ${r.attempt} of ${r.maxAttempts}). Repair exactly these findings, then write the result file again. Never edit the gate, the ledger or the review hashes to make it pass.\n\n${renderGate(r)}`;
}
