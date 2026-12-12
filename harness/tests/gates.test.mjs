import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { Ledger } from '../lib/ledger.mjs';
import { encodePng } from '../lib/png.mjs';
import { lintTree } from '../lib/lint.mjs';
import { checkMatrix, parseMatrix } from '../lib/matrix.mjs';
import { stampReview, checkReview, checkReviews } from '../lib/review.mjs';
import { lockTests, checkTestLock } from '../lib/testlock.mjs';
import { loadPolicy } from '../lib/policy.mjs';
import { runGate, renderFeedback, layout, blocksUserFlows } from '../lib/gate.mjs';
import { execModel } from '../lib/mdlexec.mjs';
import { updateMxcli, assetName } from '../lib/mxcli.mjs';
import { watchSources } from '../lib/watch.mjs';
import { syncHarness } from '../lib/sync.mjs';
import { LearnStore } from '../lib/learn.mjs';

const harnessDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `mxtox-${n}-`));
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
// A small screenshot: a flat ground colour with an accent bar on top (enough for the look measurements of the design gate).
const shot = (ground, accent, w = 600, h = 320) => { const px = new Uint8Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; let c = y < 12 ? accent : ground; if (y >= 40 && y < h - 20 && ((x >> 4) & 1) && ((y >> 4) & 1)) { const k = ground[0] + ground[1] + ground[2] > 384 ? -60 : 40; c = [Math.max(0, Math.min(255, ground[0] + k)), Math.max(0, Math.min(255, ground[1] + k)), Math.max(0, Math.min(255, ground[2] + k))]; } px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255; } return Buffer.from(encodePng(w, h, px)); };
const NAVY = [13, 16, 53], TEAL = [0, 224, 176], LIGHT = [246, 246, 243];
const PLAN = 'Plan: build the importer, test it with real CSV files, document it. '.repeat(8);
const traceRow = (id, acc, model, tst) => `| ${id} | text | ${acc} | ${model} | ${tst} |\n`;
const HEAD = '| Req | Requirement | Acceptance | Model | Test |\n|---|---|---|---|---|\n';
/** 0.7.0 stage 3 artefacts: design reference (prototype with theme tokens, screenshot, DESIGN.md) and a widget plan. */
const designReady = (d) => {
  put(path.join(d, 'docs/design/prototype/index.html'), '<style>:root{--mxt-brand:#0a6;--mxt-ground:#fff;--mxt-surface:#fafafa;--mxt-ink:#111;--mxt-line:#ddd;--mxt-font:Inter;--mxt-radius:6px}</style>');
  put(path.join(d, 'docs/design/screens/orders.png'), shot(NAVY, TEAL));
  put(path.join(d, 'docs/design/DESIGN.md'), '## Visual direction\nCalm.\n## Design tokens\n:root\n## Screens\n| orders.png | Orders.Order_Overview | User |\n');
  put(path.join(d, 'docs/progress/widget-plan.json'), JSON.stringify({ widgets: [{ need: 'Order list', screens: ['Orders'], widget: 'Data grid 2', widgetId: 'com.mendix.widget.web.datagrid.Datagrid', source: 'platform', status: 'installed' }] }));
  // the design specifications (stage 3 onwards): measured facts, one component section per screen, and the independent review of them
  put(path.join(d, 'docs/design/MEASURED.md'), '# Measured facts of the mockups\n');
  put(path.join(d, 'docs/design/COMPONENTS.md'), '# Component specification\n\n## Screen: orders.png -> Orders.Order_Overview\n| # | Region (position, size) | Component | Realised by | Data | States |\n|---|---|---|---|---|---|\n| 1 | top band, 64 px | Page title | layout header | session | - |\n| 2 | content, 900 x 390 px | Order list | Data grid 2 | Order | empty: no orders |\n| 3 | right column, 300 px | Status chips | theme class dw-chip | Order | open / closed |\n');
  specStamp(d);
};
// the review of the design specifications covers docs/design, the widget plan and the build plan: stamp again after one of them changed
const specStamp = (d) => { const L = layout(d, 'mendix'); stampReview({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix, reviewer: 'mxtox-mendix-spec-reviewer', verdict: 'PASS', role: 'specreview', model: 'claude-fable-5-2' }); };

const MODELS = { correctness: 'claude-opus-5-5', adversarial: 'claude-fable-5-2', security: 'claude-sonnet-5-5', design: 'claude-opus-5-5' };
const reviewAll = (d, type = 'generic', roles = ['correctness', 'adversarial', 'security']) => { const L = layout(d, type); for (const role of roles) stampReview({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix, reviewer: 'r-' + role, verdict: 'PASS', role, model: MODELS[role] }); };

function generic({ model = 'workspace/src/app.py', tst = 'workspace/tests/test_app.py::test_REQ_01' } = {}) {
  const d = tmp('gen');
  put(path.join(d, 'memory/PLAN.md'), PLAN);
  put(path.join(d, 'memory/TRACE.md'), HEAD + traceRow('REQ-01', 'Given 3 bad rows the report lists exactly 3 rejects', model, tst));
  put(path.join(d, 'workspace/src/app.py'), 'def run():\n    return 1\n');
  put(path.join(d, 'workspace/tests/test_app.py'), 'def test_REQ_01():\n    assert True\n');
  put(path.join(d, 'workspace/requirements.txt'), 'pytest==8.0.0\n');
  put(path.join(d, 'DELIVERY.md'), 'Delivery. '.repeat(40)); put(path.join(d, 'START.ps1'), '# start');
  return d;
}
const review = (d, over = {}) => { const L = layout(d, 'generic'); return stampReview({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix, reviewer: 'mxtox-delivery-reviewer', verdict: 'PASS', coverage: 'complete', blockers: 0, ...over }); };

test('ledger: defect needs a regression test to close; summary counts rework', () => {
  const l = new Ledger(path.join(tmp('led'), 'l.jsonl'));
  const id = l.openDefect({ text: 'crash on empty file', severity: 'high' });
  assert.equal(l.openDefects().length, 1);
  assert.throws(() => l.closeDefect(id, { fix: 'x' }), /regression test/);
  l.closeDefect(id, { fix: 'guard', test: 'tests/t.py::test_empty' }); assert.equal(l.openDefects().length, 0);
  assert.throws(() => l.openDefect({ text: 'x', severity: 'nope' }), /severity/);
  l.add({ type: 'gate', stage: 'B', status: 'FAIL', rules: ['SEC001'] }); l.add({ type: 'gate', stage: 'B', status: 'PASS', rules: [] });
  const s = l.summary(); assert.equal(s.gateRuns, 2); assert.equal(s.reworkRate, 0.5); assert.equal(s.perStage.B.firstPass, false); assert.equal(s.defects.closed, 1);
});

test('matrix: plan/build/full levels, vague acceptance, missing files and names', () => {
  const d = generic(); const L = layout(d, 'generic');
  assert.equal(checkMatrix(L.trace, { level: 'full', roots: L.roots }).findings.length, 0);
  put(L.trace, HEAD + traceRow('REQ-01', 'works', '-', '-'));
  const plan = checkMatrix(L.trace, { level: 'plan', roots: L.roots }).findings; assert.deepEqual(plan.map(f => f.rule), ['TRACE006']);
  put(L.trace, HEAD + traceRow('REQ-01', 'Given 3 bad rows the report lists exactly 3 rejects', 'workspace/src/missing.py', 'workspace/tests/test_app.py::test_nope'));
  const full = checkMatrix(L.trace, { level: 'full', roots: L.roots }).findings; assert.deepEqual(full.map(f => f.rule), ['TRACE007', 'TRACE008']);
  assert.match(full[1].message, /not found in/);
  assert.equal(checkMatrix(path.join(d, 'nothing.md'), {}).findings[0].rule, 'TRACE000');
  assert.equal(parseMatrix('no table').hasHeader, false);
});

test('matrix: Mendix qualified element names resolve against model sources', () => {
  const d = tmp('mx'); put(path.join(d, 'docs/progress/TRACE.md'), HEAD + traceRow('REQ-01', 'Given a new order the status is Open', 'Orders.Order', 'tests/acc.mjs::AC-01'));
  put(path.join(d, 'mdl/orders.mdl'), 'create entity Orders.Order (Status: String);'); put(path.join(d, 'tests/acc.mjs'), '// AC-01');
  const L = layout(d, 'mendix'); assert.equal(checkMatrix(L.trace, { level: 'full', roots: L.roots, modelDirs: [d] }).findings.length, 0);
  put(path.join(d, 'mdl/orders.mdl'), 'nothing'); assert.equal(checkMatrix(L.trace, { level: 'full', roots: L.roots, modelDirs: [d] }).findings[0].rule, 'TRACE007');
});

test('lint: secrets, user paths, unpinned deps, delivered doc placeholders, Mendix user texts, ignore marker', () => {
  const d = tmp('lint');
  put(path.join(d, 'a.py'), `KEY = "sk-ant-${'a'.repeat(30)}"\nPATH = "C:\\Users\\bob\\data"\npassword = "changeme-now"\nx = 'password="Sup3rS3cret!"'  # mxtox-lint-ignore\n`);
  put(path.join(d, 'requirements.txt'), 'requests\npandas==2.0.0\n');
  put(path.join(d, 'DELIVERY.md'), 'See {{THING}} and TODO'); put(path.join(d, 'm.mdl'), "create page P (caption: 'Stage 3 - BR-10 orders', title: 'Due 12/10/2026');");
  const f = lintTree(d, { type: 'generic' }); const rules = f.map(x => x.rule).sort();
  assert.deepEqual(rules, ['DEP002', 'DOC001', 'DOC002', 'PATH001', 'SEC001', 'TXT001', 'TXT002']);
  assert.equal(lintTree(d, { type: 'mendix' }).some(x => x.rule === 'DEP002'), false);
  assert.equal(lintTree(d, { type: 'mendix', include: ['DELIVERY.md'] }).length, 2);
});

test('review: stamp passes, later change makes it stale, hand-written PASS is rejected', () => {
  const d = generic(); const L = layout(d, 'generic'); const chk = () => checkReview({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs });
  assert.equal(chk()[0].rule, 'REV000'); review(d); assert.equal(chk().length, 0);
  put(path.join(d, 'workspace/src/app.py'), 'def run():\n    return 2\n'); assert.deepEqual(chk().map(f => f.rule), ['REV006']);
  put(L.review, 'Reviewer: me\nVerdict: PASS\nCoverage: complete\nBlockers: 0\n'); assert.deepEqual(chk().map(f => f.rule), ['REV005', 'REV006']);
  review(d, { verdict: 'FAIL', blockers: 2 }); assert.deepEqual(chk().map(f => f.rule), ['REV002', 'REV004']);
  assert.throws(() => review(d, { reviewer: '' }), /reviewer/);
});

test('Mendix review survives regenerated runtime output and expires after a model edit', () => {
  const d = tmp('mx-review');
  const L = layout(d, 'mendix');
  const reviewArgs = { file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix };
  const model = path.join(d, 'App.mpr');
  const runtimeFile = path.join(d, 'deployment/web/runtime.js');
  const themeCache = path.join(d, 'theme-cache/web/theme.compiled.css');
  const themeSource = path.join(d, 'theme/web/custom.css');
  put(L.trace, HEAD);
  put(model, Buffer.alloc(1_050_000, 1));
  put(runtimeFile, '// generated runtime output');
  put(themeCache, 'body{color:red}');
  put(themeSource, 'body{color:red}');
  stampReview({ ...reviewArgs, reviewer: 'delivery', verdict: 'PASS' });

  put(runtimeFile, 'const password = "fixture-secret-123";');
  put(themeCache, 'body{color:blue}');
  put(path.join(d, '.claude/agents/mxtox-delivery-reviewer.md'), '# New bundled harness reviewer');
  put(path.join(d, '.claude/skills/mxtox-mendix-stages/SKILL.md'), '# New bundled harness stage instructions');
  assert.deepEqual(checkReview(reviewArgs), []);
  assert.ok(lintTree(d, { type: 'mendix' }).some(f => f.rule === 'SEC001' && f.file === 'deployment/web/runtime.js'));

  put(themeSource, 'body{color:green}');
  assert.deepEqual(checkReview(reviewArgs).map(f => f.rule), ['REV006']);
  put(themeSource, 'body{color:red}');
  const setup = path.join(d, 'tests/start-app.mjs');
  put(setup, '// A real change to the test launcher');
  assert.deepEqual(checkReview(reviewArgs).map(f => f.rule), ['REV006']);
  fs.unlinkSync(setup);
  put(model, Buffer.alloc(1_050_000, 2));
  assert.deepEqual(checkReview(reviewArgs).map(f => f.rule), ['REV006']);
});

test('gate generic: P fails then passes, attempts are counted, TBD is PENDING', () => {
  const d = tmp('gp'); const r1 = runGate({ root: d, stage: 'P', type: 'generic' });
  assert.equal(r1.status, 'FAIL'); assert.equal(r1.attempt, 1); assert.ok(r1.findings.some(f => f.rule === 'ART001'));
  assert.equal(runGate({ root: d, stage: 'P', type: 'generic' }).attempt, 2);
  assert.match(renderFeedback(r1), /attempt 1 of 3/);
  put(path.join(d, 'memory/PLAN.md'), PLAN); put(path.join(d, 'memory/TRACE.md'), HEAD + traceRow('REQ-01', 'Given 3 bad rows the report lists exactly 3 rejects', '-', '-'));
  const ok = runGate({ root: d, stage: 'P', type: 'generic' }); assert.equal(ok.status, 'PASS'); assert.equal(ok.attempt, 0);
  put(path.join(d, 'memory/PLAN.md'), PLAN + ' Which format? TBD'); assert.equal(runGate({ root: d, stage: 'P', type: 'generic' }).status, 'PENDING');
  assert.ok(fs.existsSync(path.join(d, '.agent/gates/stage-P.json')));
  assert.equal(new Ledger(path.join(d, '.agent/ledger.jsonl')).summary().perStage.P.runs, 4);
});

test('gate generic: B and V need real model/test links, clean lint, fresh review, no open defect', () => {
  const d = generic(); assert.equal(runGate({ root: d, stage: 'B', type: 'generic' }).status, 'PASS');
  const v1 = runGate({ root: d, stage: 'V', type: 'generic' }); assert.equal(v1.status, 'FAIL'); assert.equal(v1.findings[0].rule, 'REV000');
  reviewAll(d); assert.equal(runGate({ root: d, stage: 'V', type: 'generic' }).status, 'PASS');
  const lg = new Ledger(path.join(d, '.agent/ledger.jsonl')); const id = lg.openDefect({ text: 'bad rounding', severity: 'blocker' });
  assert.ok(runGate({ root: d, stage: 'V', type: 'generic' }).findings.some(f => f.rule === 'DEF001'));
  lg.closeDefect(id, { test: 'workspace/tests/test_app.py' }); assert.equal(runGate({ root: d, stage: 'V', type: 'generic' }).status, 'PASS');
  put(path.join(d, 'workspace/leak.py'), `T = "ghp_${'b'.repeat(36)}"\n`);
  const lint = runGate({ root: d, stage: 'B', type: 'generic' }); assert.equal(lint.status, 'FAIL'); assert.equal(lint.findings[0].rule, 'SEC001');
  fs.rmSync(path.join(d, 'workspace/leak.py')); put(path.join(d, 'START.ps1'), '# start'); fs.rmSync(path.join(d, 'START.ps1'));
  assert.ok(runGate({ root: d, stage: 'V', type: 'generic' }).findings.some(f => f.rule === 'DLV001'));
});

test('web readiness rejects shallow standard plans across domains and needs a planned check per trace ID', () => {
  const d = generic();
  const stages = ['Outcome and scope', 'Inputs and dependencies', 'Implementation sequence', 'Risks', 'Verification plan', 'Domain checks'];
  const gate = () => runGate({ root: d, stage: 'P', type: 'generic', readiness: true });
  put(path.join(d, 'memory/PLAN.md'), PLAN);
  for (const domain of ['auto', 'webapp', 'altair', 'ml', 'dl', 'data', 'python', 'general']) {
    put(path.join(d, 'task.json'), JSON.stringify({ domain }));
    assert.equal(gate().findings.filter(f => f.rule === 'READY001').length, stages.length);
  }
  const text = stages.map(s => `## ${s}\nCheck recorded sample input against the documented result.\n`).join('\n');
  put(path.join(d, 'memory/PLAN.md'), text);
  assert.ok(gate().findings.some(f => f.rule === 'READY002' && f.req === 'REQ-01'));
  put(path.join(d, 'memory/PLAN.md'), text.replace('## Verification plan\n', '## Verification plan\n- REQ-01: Import 3 bad rows and confirm the report lists exactly 3 rejects.\n'));
  assert.equal(gate().status, 'PASS');
});

test('web Mendix readiness checks the evidence specific to each early stage', () => {
  const d = tmp('readiness-mendix');
  put(path.join(d, 'source/requirements.md'), 'Orders brief');
  put(path.join(d, 'docs/progress/TRACE.md'), HEAD + traceRow('REQ-01', 'Given a new order the status is Open', '-', '-'));
  put(path.join(d, 'docs/progress/build-plan.md'), '## Module: Orders\n');
  designReady(d);
  const sections = {
    P: ['Outcome', 'Scope', 'Source documents'], '0': ['Priorities', 'Dependencies', 'Operator decisions'],
    '1': ['User workflows', 'Data and integrations', 'Risks'], '2': ['Requirement coverage', 'Acceptance scenarios'],
    '3': ['Design coverage', 'Roles and permissions', 'Failure handling', 'Visual design', 'Widgets'],
    '4': ['Build sequence', 'Dependencies and ownership', 'Verification plan'],
  };
  for (const [stage, headings] of Object.entries(sections)) {
    const file = path.join(d, `docs/progress/stage-${stage}.md`);
    const gate = () => runGate({ root: d, stage, type: 'mendix', readiness: true });
    put(file, PLAN);
    assert.ok(gate().findings.some(f => f.rule === 'READY001'));
    put(file, headings.map(h => `## ${h}\n- REQ-01: Submit an order and check the status in the Orders view for this role.\n`).join('\n'));
    if (stage === '4') {
      assert.ok(gate().findings.some(f => f.rule === 'READY003'));
      put(path.join(d, 'docs/progress/build-plan.md'), '## Module: Orders\nCreate order flow after identity setup and run the status acceptance check.'); specStamp(d);
    }
    assert.equal(gate().status, 'PASS', stage);
  }
});

test('only engine checks affect the no-progress retry decision', () => {
  const d = tmp('retry-gate');
  const gate = (engine = true) => runGate({ root: d, stage: 'P', type: 'generic', engine });
  assert.equal(gate().retry.allowed, true);
  gate(false);
  assert.equal(gate().retry.allowed, false);
  put(path.join(d, 'memory/PLAN.md'), PLAN);
  assert.equal(gate().retry.allowed, true);
  assert.equal(gate().retry.allowed, false);
});

test('gate generic: rounds (E4) need trace, fresh review; U and G artefacts', () => {
  const d = generic(); const r = runGate({ root: d, stage: 'E4', type: 'generic' }); assert.equal(r.status, 'FAIL'); assert.equal(r.findings[0].rule, 'REV000');
  reviewAll(d, 'generic', ['correctness', 'adversarial']); assert.equal(runGate({ root: d, stage: 'E4', type: 'generic' }).status, 'PASS');
  assert.equal(runGate({ root: d, stage: 'U', type: 'generic' }).findings[0].rule, 'UI001');
  put(path.join(d, 'screens/run-1/manifest.json'), '{}'); put(path.join(d, 'screens/run-1/a.png'), 'x'); assert.equal(runGate({ root: d, stage: 'U', type: 'generic' }).status, 'PASS');
  assert.equal(runGate({ root: d, stage: 'G', type: 'generic' }).status, 'FAIL');
  put(path.join(d, 'USER-GUIDE.md'), 'Guide. '.repeat(100)); put(path.join(d, 'release/FINAL-TEST.md'), '# Final\nResult: 5 PASS, 0 FAIL\n'); put(path.join(d, 'release/RELEASE-NOTES.md'), 'Release notes for this version of the product.' + ' x'.repeat(20));
  assert.equal(runGate({ root: d, stage: 'G', type: 'generic' }).status, 'PASS');
  assert.equal(runGate({ root: d, stage: 'G', type: 'generic', userFlows: true }).findings[0].rule, 'FLOW001');
  assert.equal(runGate({ root: d, stage: 'E4', type: 'generic', userFlows: true }).findings[0].rule, 'FLOW001');
  assert.equal(runGate({ root: d, stage: 'ZZ', type: 'generic' }).findings[0].rule, 'GATE000');
});

test('gate generic stage U/G: more screenshots than ui_max_screens fails (UI004), a mobile shot on a desktop task warns (UI005)', () => {
  const run = (d, stage = 'U') => runGate({ root: d, stage, type: 'generic' });
  const shots = (d, dir, names) => { for (const n of names) put(path.join(d, dir, n), 'x'); put(path.join(d, dir, 'manifest.json'), JSON.stringify(names.map(n => ({ file: n, title: n.replace(/\.png$/, '') })))); };
  const six = ['home.png', 'list.png', 'detail.png', 'edit.png', 'report.png', 'admin.png'];
  const d = generic(); reviewAll(d, 'generic', ['correctness', 'adversarial']);

  // no task.json at all: the engine default of 10 applies, 6 shots are fine
  shots(d, 'screens/run-1', six); assert.equal(run(d).status, 'PASS');
  // the operator set "Maximum screenshots" to 5: the sixth shot is an error that says how many to drop
  put(path.join(d, 'task.json'), JSON.stringify({ ui_max_screens: 5, ui_viewports: 'desktop' }));
  let r = run(d); assert.equal(r.status, 'FAIL');
  const f4 = r.findings.find(f => f.rule === 'UI004'); assert.ok(f4 && f4.severity === 'error' && /6 screenshots/.test(f4.message) && /is 5\b/.test(f4.message) && /drop 1\b/.test(f4.message), JSON.stringify(f4));
  // exactly the limit passes; the limit is read from the latest run only
  shots(d, 'screens/run-2', six.slice(0, 5)); assert.equal(run(d).status, 'PASS');
  // a task.json without the key or with a nonsense value falls back to 10
  put(path.join(d, 'task.json'), JSON.stringify({ ui_max_screens: 0 })); shots(d, 'screens/run-3', [...six, 'a1.png', 'a2.png', 'a3.png', 'a4.png']); assert.equal(run(d).status, 'PASS');
  shots(d, 'screens/run-4', [...six, 'a1.png', 'a2.png', 'a3.png', 'a4.png', 'a5.png']); assert.ok(run(d).findings.some(f => f.rule === 'UI004' && /is 10\b/.test(f.message)));
  // a manifest entry whose file is missing is not a screenshot (the engine does not count it either)
  put(path.join(d, 'task.json'), JSON.stringify({ ui_max_screens: 2 }));
  put(path.join(d, 'screens/run-5/a.png'), 'x'); put(path.join(d, 'screens/run-5/manifest.json'), JSON.stringify([{ file: 'a.png' }, { file: 'gone-1.png' }, { file: 'gone-2.png' }])); assert.equal(run(d).status, 'PASS');

  // UI005: a mobile shot when the task asks for desktop only is a warning, never a failure
  put(path.join(d, 'task.json'), JSON.stringify({ ui_max_screens: 10, ui_viewports: 'desktop' }));
  shots(d, 'screens/run-6', ['home.png', 'home-mobile.png']);
  r = run(d); assert.equal(r.status, 'PASS'); const f5 = r.findings.find(f => f.rule === 'UI005'); assert.ok(f5 && f5.severity === 'warning' && /home-mobile\.png/.test(f5.message), JSON.stringify(r.findings));
  put(path.join(d, 'task.json'), JSON.stringify({ ui_max_screens: 10, ui_viewports: 'desktop,mobile' })); assert.ok(!run(d).findings.some(f => f.rule === 'UI005'));
  put(path.join(d, 'task.json'), JSON.stringify({ ui_max_screens: 10, ui_viewports: 'mobile' })); assert.ok(!run(d).findings.some(f => f.rule === 'UI005'));
  put(path.join(d, 'task.json'), JSON.stringify({ ui_max_screens: 10 })); shots(d, 'screens/run-7', ['home.png', 'summary.png']); assert.ok(!run(d).findings.some(f => f.rule === 'UI005'), 'a page named summary is not a mobile shot');

  // stage G: the release screenshots follow the same limit (only when release/screens exists)
  put(path.join(d, 'USER-GUIDE.md'), 'Guide. '.repeat(100)); put(path.join(d, 'release/FINAL-TEST.md'), '# Final\nResult: 5 PASS, 0 FAIL\n'); put(path.join(d, 'release/RELEASE-NOTES.md'), 'Release notes for this version of the product.' + ' x'.repeat(20));
  put(path.join(d, 'task.json'), JSON.stringify({ ui_max_screens: 3 }));
  assert.equal(run(d, 'G').status, 'PASS');
  shots(d, 'release/screens', six.slice(0, 4)); r = run(d, 'G'); assert.equal(r.status, 'FAIL'); assert.ok(r.findings.some(f => f.rule === 'UI004' && /release\/screens\/manifest\.json lists 4 /.test(f.message)), JSON.stringify(r.findings));
  shots(d, 'release/screens', six.slice(0, 3)); assert.equal(run(d, 'G').status, 'PASS');
});

test('gate mendix: handover, build plan, exec ledger, acceptance report, review', () => {
  const d = tmp('gm'); const stage = (id) => runGate({ root: d, stage: id, type: 'mendix' });
  assert.equal(stage('P').status, 'FAIL'); put(path.join(d, 'source/requirements.md'), 'x'); put(path.join(d, 'docs/progress/stage-P.md'), 'Kickoff notes. '.repeat(20)); assert.equal(stage('P').status, 'PASS');
  put(path.join(d, 'docs/progress/stage-1.md'), 'Analysis. '.repeat(30) + 'Open: ???'); assert.equal(stage('1').status, 'PENDING');
  put(path.join(d, 'docs/progress/TRACE.md'), HEAD + traceRow('REQ-01', 'Given a new order the status is Open', 'Orders.Order', 'tests/acc.mjs::AC-01'));
  put(path.join(d, 'docs/progress/stage-4.md'), 'Plan. '.repeat(50)); assert.ok(stage('4').findings.some(f => f.rule === 'PLAN001'));
  put(path.join(d, 'docs/progress/build-plan.md'), '## Module: Orders\n'); assert.ok(stage('4').findings.some(f => f.rule === 'WGT001'));
  designReady(d); assert.equal(stage('4').status, 'PASS');
  put(path.join(d, 'mdl/o.mdl'), 'create entity Orders.Order;'); put(path.join(d, 'tests/acc.mjs'), '// AC-01'); put(path.join(d, 'docs/progress/stage-5.md'), 'Build. '.repeat(50));
  const s5 = stage('5'); assert.deepEqual(s5.findings.map(f => f.rule), ['EXEC001', 'DSG001', 'REV000', 'REV000', 'REV000', 'REV007', 'REV008']);
  new Ledger(path.join(d, '.mxtox/ledger.jsonl')).add({ type: 'exec', ok: true, script: 'a.mdl' });
  // a built page that still wears the default light look does not follow the dark design, and says why
  put(path.join(d, 'docs/design/built/Order_Overview-1440.png'), shot(LIGHT, [38, 74, 229]));
  const off = stage('5').findings.find(f => f.rule === 'DSG003'); assert.ok(off && /ground colour/.test(off.message) && off.message.includes('Orders.Order_Overview'));
  put(path.join(d, 'docs/design/built/Order_Overview-1440.png'), shot([17, 20, 58], [0, 215, 170]));
  assert.ok(!stage('5').findings.some(f => /^DSG/.test(f.rule)));
  reviewAll(d, 'mendix', ['correctness', 'adversarial', 'design', 'module-Orders']); { const L = layout(d, 'mendix'); stampReview({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix, reviewer: 'r', verdict: 'PASS', role: 'module-Orders', model: 'claude-opus-5-5' }); }
  assert.equal(stage('5').status, 'PASS');
  put(path.join(d, 'docs/progress/stage-6.md'), 'Test. '.repeat(50));
  assert.equal(stage('6').findings[0].rule, 'TEST001');
  put(path.join(d, 'tests/results/acceptance.xml'), '<testsuite>' + '<testcase name="AC-01"/>'.repeat(3) + '<testcase name="x"><skipped/></testcase></testsuite>');
  assert.equal(runGate({ root: d, stage: '6', type: 'mendix', minTests: 5 }).findings[0].rule, 'TEST003');
  // the design stamp given at stage 5 is still fresh (nothing built changed), so stage 6 asks only for what is missing
  assert.ok(!runGate({ root: d, stage: '6', type: 'mendix', minTests: 3 }).findings.some(f => f.message.includes('[design]')));
  assert.ok(runGate({ root: d, stage: '6', type: 'mendix', minTests: 3 }).findings.some(f => f.message.includes('[security]')));
  reviewAll(d, 'mendix', ['security', 'design']);
  assert.equal(runGate({ root: d, stage: '6', type: 'mendix', minTests: 3 }).status, 'PASS');
  const engineTest = () => runGate({ root: d, stage: '6', type: 'mendix', minTests: 3, engine: true });
  const testSetup = path.join(d, 'tests/start-app.mjs');
  put(testSetup, '// Changed setup makes the reviews stale');
  assert.ok(engineTest().retry.allowed);
  const repeat = engineTest();
  assert.equal(repeat.retry.allowed, false);
  assert.ok(repeat.findings.every(f => f.rule === 'REV006'));
  fs.unlinkSync(testSetup);
  assert.equal(runGate({ root: d, stage: '6', type: 'mendix', minTests: 3, userFlows: true }).findings[0].rule, 'FLOW001');
  put(path.join(d, 'tests/results/acceptance.xml'), '<testsuite><testcase name="a"><failure/></testcase></testsuite>');
  assert.ok(runGate({ root: d, stage: '6', type: 'mendix', minTests: 1 }).findings.some(f => f.rule === 'TEST002'));
});

test('gate mendix: mxcli lint problems fail the gate (injected runner)', () => {
  const d = tmp('gl'); put(path.join(d, 'a.mpr'), 'x'); put(path.join(d, 'docs/progress/stage-M.md'), 'x'); put(path.join(d, 'docs/progress/TRACE.md'), HEAD + traceRow('REQ-01', 'Given a new order the status is Open', 'x', 'y'));
  put(path.join(d, 'docs/progress/stage-5.md'), 'Build. '.repeat(50)); new Ledger(path.join(d, '.mxtox/ledger.jsonl')).add({ type: 'exec', ok: true });
  const bad = runGate({ root: d, stage: '5', type: 'mendix', mxcli: 'mxcli', run: () => ({ code: 1, out: 'SEC001 error: entity without access rule' }) });
  assert.ok(bad.findings.some(f => f.rule === 'MXL001' && /SEC001/.test(f.message)));
});

test('exec: check failure exit 4 leaves the model alone, lint rise exit 5 (applied), success 0; all recorded', () => {
  const d = tmp('ex'); put(path.join(d, 'app.mpr'), 'x'); put(path.join(d, 's.mdl'), 'create entity A.B;'); const fakeExe = path.join(d, 'mxcli.exe'); put(fakeExe, 'x');
  const calls = []; const mk = (map) => (exe, args) => { calls.push(args[0]); return map[args[0]] || { code: 0, out: '' }; };
  let r = execModel({ project: d, script: path.join(d, 's.mdl'), mxcli: fakeExe, run: mk({ check: { code: 1, out: 'syntax error' } }) });
  assert.equal(r.code, 4); assert.deepEqual(calls, ['check']);
  calls.length = 0; r = execModel({ project: d, script: path.join(d, 's.mdl'), mxcli: fakeExe, run: mk({ lint: { code: 1, out: 'MPR001 error: bad name' } }) });
  assert.equal(r.code, 5); assert.deepEqual(calls.slice(0, 3), ['check', 'exec', 'lint']); assert.ok(calls.includes('layout'), 'an applied write is laid out even when lint rose');
  r = execModel({ project: d, script: path.join(d, 's.mdl'), mxcli: fakeExe, run: mk({}) }); assert.equal(r.code, 0);
  assert.equal(execModel({ project: d, script: path.join(d, 'nope.mdl'), mxcli: fakeExe, run: mk({}) }).code, 6);
  const ev = new Ledger(path.join(d, '.mxtox/ledger.jsonl')).all().filter(e => e.type === 'exec'); assert.deepEqual(ev.map(e => e.ok), [false, true, true, false]);   // a lint rise is an applied write: the gate's lint judges it
  assert.match(ev[1].reason, /do NOT run this script again/i);
});

test('mxcli update: verified install, hash mismatch rejected, throttle, offline fallback', async () => {
  const bin = Buffer.from('fake-mxcli-binary'); const digest = 'sha256:' + crypto.createHash('sha256').update(bin).digest('hex');
  const mkFetch = (d) => async (url) => url.includes('/releases/latest')
    ? { ok: true, json: async () => ({ tag_name: 'v9.1.0', assets: [{ name: assetName(), digest: d, browser_download_url: 'https://dl/x' }] }) }
    : { ok: true, arrayBuffer: async () => bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length) };
  const gitFn = () => '';
  const dir = tmp('mxu'); let r = await updateMxcli({ dir, fetchFn: mkFetch(digest), gitFn });
  assert.equal(r.ok, true); assert.equal(r.updated, true); assert.equal(r.version, 'v9.1.0'); assert.ok(fs.existsSync(r.exe)); assert.equal(r.source, 'cloned');
  const again = await updateMxcli({ dir, fetchFn: mkFetch(digest), gitFn }); assert.match(again.notes[0], /checked less than/);
  const off = await updateMxcli({ dir, force: true, fetchFn: async () => { throw new Error('offline'); }, gitFn: () => { throw new Error('no net'); } });
  assert.equal(off.ok, true); assert.equal(off.exe, r.exe); assert.ok(off.notes.some(n => /offline/.test(n)));
  const dir2 = tmp('mxu2'); const bad = await updateMxcli({ dir: dir2, fetchFn: mkFetch('sha256:' + '0'.repeat(64)), gitFn });
  assert.equal(bad.ok, false); assert.ok(bad.notes.some(n => /mismatch/.test(n)));
  const nodig = await updateMxcli({ dir: tmp('mxu3'), fetchFn: mkFetch(''), gitFn }); assert.equal(nodig.ok, false); assert.ok(nodig.notes.some(n => /digest/.test(n)));
});

test('watch: first run stores a baseline, a new upstream commit becomes a pending proposal', async () => {
  const store = new LearnStore(tmp('wt')); let sha = 'a'.repeat(40);
  const fetchFn = async (url) => url.includes('/compare/') ? { ok: true, json: async () => ({ total_commits: 3, files: [{ filename: 'bin/new-gate.sh' }, { filename: 'skills/x.md' }] }) } : { ok: true, json: async () => ({ sha }) };
  const src = [{ id: 'tk', repo: 'o/tk', branch: 'main', why: 'why', licence: 'none' }];
  let r = await watchSources({ store, sources: src, fetchFn }); assert.equal(r.proposals.length, 0); assert.equal(r.changed, 1);
  r = await watchSources({ store, sources: src, fetchFn }); assert.equal(r.changed, 0);
  sha = 'b'.repeat(40); r = await watchSources({ store, sources: src, fetchFn });
  assert.equal(r.proposals.length, 1); const p = store.proposals()[0]; assert.equal(p.status, 'pending'); assert.match(p.summary, /3 new commit/); assert.match(p.excerpt, /new-gate\.sh/);
  r = await watchSources({ store, sources: src, fetchFn: async () => ({ ok: false, status: 403 }) }); assert.match(r.errors[0], /403/);
});

test('sync: installs only mxtox-* agents and skills, resolves every placeholder, Mendix-only files stay out of generic', () => {
  const t = tmp('sy'); put(path.join(t, '.claude/agents/own.md'), 'mine');
  const files = syncHarness({ harnessDir, target: t, type: 'generic', version: '9.9.9' });
  assert.ok(files.includes('.claude/agents/mxtox-delivery-reviewer.md')); assert.ok(files.includes('.claude/skills/mxtox-stage-plan/SKILL.md'));
  assert.ok(!files.some(f => /mendix/.test(f))); assert.equal(fs.readFileSync(path.join(t, '.claude/agents/own.md'), 'utf8'), 'mine');
  const txt = fs.readFileSync(path.join(t, '.claude/agents/mxtox-delivery-reviewer.md'), 'utf8'); assert.ok(!/\{\{/.test(txt)); assert.match(txt, /memory\/TRACE\.md/); assert.match(txt, /node ".*mxtox\.mjs"/);
  const m = tmp('sym'); const mf = syncHarness({ harnessDir, target: m, type: 'mendix' }); assert.ok(mf.includes('.claude/agents/mxtox-mendix-model-reviewer.md'));
  assert.match(fs.readFileSync(path.join(m, '.claude/agents/mxtox-delivery-reviewer.md'), 'utf8'), /docs\/progress\/TRACE\.md/);
  const bad = tmp('syb'); const hd = tmp('hd'); put(path.join(hd, 'agents/mxtox-x.md'), 'hello {{NOPE}}');
  assert.throws(() => syncHarness({ harnessDir: hd, target: bad }), /unresolved placeholders/);
});

test('CLI: gate exit codes and feedback text; defect-close refuses without a test', () => {
  const cli = path.join(harnessDir, 'bin/mxtox.mjs'); const d = generic();
  const run = (...a) => { try { return { code: 0, out: execFileSync('node', [cli, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }; } catch (e) { return { code: e.status, out: String(e.stdout) + String(e.stderr) }; } };
  assert.equal(run('gate', 'B', '--root', d).code, 0);
  const f = run('gate', 'V', '--root', d, '--feedback'); assert.equal(f.code, 1); assert.match(f.out, /did not pass \(attempt 1 of 3\)/);
  const o = run('defect-open', '--root', d, '--text', 'boom', '--severity', 'high'); assert.match(o.out, /DEF-001/);
  assert.equal(run('defect-close', 'DEF-001', '--root', d).code, 64); assert.equal(run('defect-close', 'DEF-001', '--root', d, '--test', 'workspace/tests/test_app.py').code, 0);
  for (const [role, m] of Object.entries(MODELS)) assert.equal(run('review-stamp', '--root', d, '--reviewer', 'r', '--verdict', 'PASS', '--role', role, '--model', m).code, 0);
  assert.equal(run('gate', 'V', '--root', d).code, 0);
  assert.equal(run('trace-matrix', '--root', d).code, 0); assert.match(run('ledger', '--root', d).out, /reworkRate/);
});

test('BOM: files written by Windows PowerShell (UTF-8 with BOM) are read correctly', () => {
  const BOM = String.fromCharCode(0xFEFF); const d = generic(); const L = layout(d, 'generic');
  put(L.trace, BOM + HEAD + traceRow('REQ-01', 'Given 3 bad rows the report lists exactly 3 rejects', 'workspace/src/app.py', 'workspace/tests/test_app.py::test_REQ_01'));
  assert.equal(checkMatrix(L.trace, { level: 'full', roots: L.roots }).findings.length, 0);
  put(path.join(d, 'screens/run-1/manifest.json'), BOM + '[{"file":"a.png"}]'); put(path.join(d, 'screens/run-1/a.png'), 'x');
  assert.equal(runGate({ root: d, stage: 'U', type: 'generic' }).status, 'PASS');
});

test('cross-review: every role needs its own fresh stamp and at least 2 different models', () => {
  const d = generic(); const L = layout(d, 'generic'); const chk = (roles, minModels = 2) => checkReviews({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, roles, minModels }).map(f => f.rule);
  assert.deepEqual(chk(['correctness', 'adversarial']), ['REV000', 'REV000', 'REV007']);
  const st = (role, model, extra = {}) => stampReview({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, reviewer: 'x', verdict: 'PASS', role, model, ...extra });
  st('correctness', 'claude-opus-5-5'); st('adversarial', 'claude-opus-5-5'); assert.deepEqual(chk(['correctness', 'adversarial']), ['REV007']);
  st('adversarial', 'claude-fable-5-2'); assert.deepEqual(chk(['correctness', 'adversarial']), []);
  st('adversarial', 'claude-fable-5-2', { verdict: 'FAIL', blockers: 1 }); assert.ok(chk(['correctness', 'adversarial']).includes('REV002'));
  st('adversarial', 'claude-fable-5-2'); put(path.join(d, 'workspace/src/app.py'), 'changed'); assert.deepEqual(chk(['correctness', 'adversarial']), ['REV006', 'REV006']);
  assert.equal(loadPolicy(d).models.adversarial !== loadPolicy(d).models.correctness, true);
});

test('per-module review (Mendix stage 5): a module without a clean PASS stamp blocks the gate', () => {
  const d = tmp('pm'); const L = layout(d, 'mendix'); put(L.trace, HEAD); put(path.join(d, 'mdlsource/10-orders.mdl'), 'CREATE ENTITY Orders.Order;\n');
  const chk = () => checkReviews({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix, roles: [], modules: ['Orders'] }).map(f => f.rule);
  assert.deepEqual(chk(), ['REV008']);
  stampReview({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix, reviewer: 'm', verdict: 'FAIL', blockers: 1, role: 'module-Orders', model: 'claude-opus-5-5' }); assert.deepEqual(chk(), ['REV009']);
  stampReview({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix, reviewer: 'm', verdict: 'PASS', role: 'module-Orders', model: 'claude-opus-5-5' }); assert.deepEqual(chk(), []);
});

test('spec-first tests: a locked test cannot be weakened or deleted without a recorded reason', () => {
  const d = generic(); const L = layout(d, 'generic'); const tf = path.join(d, 'workspace/tests/test_app.py');
  put(tf, 'def test_REQ_01():\n    assert report(3) == 3\n'); assert.equal(lockTests({ dir: L.lockDir, lockFile: L.lock }), 1);
  assert.deepEqual(checkTestLock({ dir: L.lockDir, lockFile: L.lock }), []);
  put(path.join(d, 'workspace/tests/test_new.py'), 'def test_new(): pass\n'); assert.deepEqual(checkTestLock({ dir: L.lockDir, lockFile: L.lock }), []);
  put(tf, 'def test_REQ_01():\n    assert True\n'); assert.equal(checkTestLock({ dir: L.lockDir, lockFile: L.lock })[0].rule, 'TST002');
  reviewAll(d); assert.ok(runGate({ root: d, stage: 'V', type: 'generic' }).findings.some(f => f.rule === 'TST002'));
  fs.rmSync(tf); assert.equal(checkTestLock({ dir: L.lockDir, lockFile: L.lock })[0].rule, 'TST001');
  const cli = path.join(harnessDir, 'bin/mxtox.mjs'); const run = (...a) => { try { execFileSync('node', [cli, ...a], { stdio: 'pipe' }); return 0; } catch (e) { return e.status; } };
  assert.equal(run('tests-unlock', '--root', d), 64); assert.equal(run('tests-unlock', '--root', d, '--reason', 'requirement 1 changed'), 0);
  assert.deepEqual(checkTestLock({ dir: L.lockDir, lockFile: L.lock }), []);
});

test('user flows: lint warnings do not hold them back, errors do, pending reviews do not', () => {
  // DelayWarningPilot stage D: gate PASS with four mxcli lint warnings never ran its user flows, so approval waited for ever.
  assert.equal([{ rule: 'MXQ-CONV009', severity: 'warn' }, { rule: 'MXQ-CONV021', severity: 'warning' }].some(blocksUserFlows), false);
  assert.equal([{ rule: 'REV005', severity: 'error' }, { rule: 'REV006', severity: 'error' }, null].some(blocksUserFlows), false);
  assert.equal([{ rule: 'MXL001', severity: 'error' }].some(blocksUserFlows), true);
});
