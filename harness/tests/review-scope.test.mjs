// What a review covers, what makes it stale, and how the gate says so. These tests exist because a live Mendix task paid for 22
// review stamps (Opus + Fable subagents) in ONE defect round: reviews went stale by themselves (a user-flow run rewrote a
// cached .mpr copy and the toolkit's report), stamps were written into the wrong folder (no --type), and the reviewer
// agents were told to write "partial" coverage for work that was complete.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { stampReview, checkReviews, checkReview, reviewStatus, renderReviewStatus, diffFiles, describeDiff, treeManifest } from '../lib/review.mjs';
import { layout, detectType, designReviewDue } from '../lib/gate.mjs';
import { designFindings } from '../lib/design-plan.mjs';
import { walkFiles, TEXT_EXT } from '../lib/lint.mjs';

const harnessDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(harnessDir, 'bin/mxtox.mjs');
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `mxtox-${n}-`));
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const MODELS = { correctness: 'claude-opus-5-5', adversarial: 'claude-fable-5-2' };
const HEAD = '| Req | Requirement | Acceptance | Model | Test |\n|---|---|---|---|---|\n';

function mendixProject() {
  const d = tmp('scope'); const L = layout(d, 'mendix');
  put(path.join(d, 'App.mpr'), 'MPR-v1'); put(path.join(d, 'mdlsource/10-orders.mdl'), 'CREATE ENTITY Orders.Order;\n');
  put(path.join(d, 'tests/acceptance/a.spec.mjs'), 'test(1)\n'); put(path.join(d, 'docs/manual/user-manual.md'), '# Manual\n');
  put(path.join(d, 'theme/web/_polish.scss'), '$brand: #0b1f3a;\n'); put(path.join(d, '.claude/layout-config.yaml'), 'grid: 8\n');
  put(L.trace, HEAD);
  return { d, L, args: { file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix } };
}
const stampAll = (args, roles = ['correctness', 'adversarial']) => { for (const role of roles) stampReview({ ...args, reviewer: `r-${role}`, verdict: 'PASS', role, model: MODELS[role] }); };
const gate = (args, roles = ['correctness', 'adversarial']) => checkReviews({ ...args, roles, minModels: 2 });

// Everything below is written again by a gate run, a build, a journey, an engine sync or the toolkit, with nobody editing the delivery.
const GENERATED = ['.mendix-cache/base_data/App.mpr', '.mpr-snapshots/20261205-183728/App.mpr', '.mpr-snapshots/20261205-183728/mprcontents/mprname.json', 'analysis/source-sufficiency.html', 'analysis/source-sufficiency.json',
  '.mxtk/gate-cache.json', '.mxtk-backup/AGENTS.md.20261204', '.claude/loop/lint-last.json', '.claude/agents/icx-widget-builder.md', '.claude/skills/icx-marketplace/SKILL.md', '.claude/settings.local.json', '.claude/mxtox.json',
  '.ai-context/skills/x.md', '.vscode/settings.json', 'AGENTS.md', 'CLAUDE.md', 'CLAUDE.local.md', 'memory/RESUME.md', 'docs/APP-MEMORY.md', 'tests/results/acceptance.xml', 'tests/e2e/artifacts/shot.json', 'deployment/web/index.html', 'theme-cache/web/theme.css', 'qa/defects/round-1/RESULTS.md'];

test('a finished review survives everything a gate, build, journey or engine sync rewrites, and goes stale on a real change', () => {
  const { d, args } = mendixProject();
  for (const f of GENERATED) put(path.join(d, f), 'v1');
  stampAll(args);
  assert.deepEqual(gate(args).map(f => f.rule), []);
  for (const f of GENERATED) put(path.join(d, f), 'v2 rewritten by a run');
  put(path.join(d, '.mendix-cache/base_data/Other.mpr'), 'new copy'); put(path.join(d, '.mpr-snapshots/20261205-190000/App.mpr'), 'new snapshot'); fs.rmSync(path.join(d, '.claude/agents/icx-widget-builder.md')); fs.rmSync(path.join(d, '.claude/skills/icx-marketplace'), { recursive: true });
  assert.deepEqual(gate(args).map(f => f.rule), [], 'generated and tool-owned files must not make a finished review stale');
  put(path.join(d, 'mdlsource/10-orders.mdl'), 'CREATE ENTITY Orders.Order;\nCREATE ENTITY Orders.Line;\n');
  assert.deepEqual(gate(args).map(f => f.rule), ['REV006', 'REV006']);
});

test('everything a reviewer can judge still makes the review stale: model, MDL, tests, documents, stylesheets, lint configuration', () => {
  for (const [file, text] of [['App.mpr', 'MPR-v2'], ['mdlsource/10-orders.mdl', 'x'], ['tests/acceptance/a.spec.mjs', 'test(2)'], ['docs/manual/user-manual.md', '# Changed'], ['theme/web/_polish.scss', '$brand: #fff;'], ['.claude/layout-config.yaml', 'grid: 4'], ['mdlsource/new.mdl', 'new'], ['docs/design/DESIGN.md', 'new']]) {
    const { d, args } = mendixProject(); stampAll(args);
    assert.deepEqual(gate(args).map(f => f.rule), [], file);
    put(path.join(d, file), text);
    assert.deepEqual(gate(args).map(f => f.rule), ['REV006', 'REV006'], `${file} is part of the delivery`);
  }
});

test('a stale review names what changed, so the re-review looks at the change and not at the whole project', () => {
  const { d, args } = mendixProject(); stampAll(args);
  put(path.join(d, 'mdlsource/10-orders.mdl'), 'changed'); put(path.join(d, 'theme/web/_polish.scss'), '$brand: red;'); put(path.join(d, 'mdlsource/80-new.mdl'), 'new'); fs.rmSync(path.join(d, 'docs/manual/user-manual.md'));
  const [first] = gate(args); assert.equal(first.rule, 'REV006');
  assert.match(first.message, /2 changed \(mdlsource\/10-orders\.mdl, theme\/web\/_polish\.scss\)/); assert.match(first.message, /1 added \(mdlsource\/80-new\.mdl\)/); assert.match(first.message, /1 removed \(docs\/manual\/user-manual\.md\)/);
  assert.match(first.message, /review-status/);
  // a long list is cut, the count stays
  for (let i = 0; i < 9; i++) put(path.join(d, `mdlsource/9${i}-more.mdl`), String(i));
  assert.match(gate(args)[0].message, /10 added \(.*\+5 more\)/);
  // without the list of that stamp the finding still stands, it only cannot name the files
  fs.rmSync(path.join(path.dirname(args.file), 'review-trees'), { recursive: true });
  const bare = checkReview({ ...args, role: 'correctness' })[0]; assert.equal(bare.rule, 'REV006'); assert.doesNotMatch(bare.message, /changed \(|added \(|removed \(/);
});

test('review-status says which stamps are still fresh (do not buy them again) and what changed since each stale one', () => {
  const { d, args } = mendixProject();
  assert.match(renderReviewStatus(reviewStatus(args)), /No review stamp yet/);
  stampAll(args, ['correctness']); put(path.join(d, 'theme/web/_polish.scss'), '$brand: red;'); stampAll(args, ['adversarial']);
  const rows = reviewStatus(args); const by = Object.fromEntries(rows.map(r => [r.role, r]));
  assert.equal(by.adversarial.fresh, true); assert.equal(by.correctness.fresh, false);
  assert.deepEqual(by.correctness.changes, { added: [], removed: [], changed: ['theme/web/_polish.scss'] });
  const text = renderReviewStatus(rows); assert.match(text, /correctness .*STALE .*1 changed \(theme\/web\/_polish\.scss\)/); assert.match(text, /adversarial .*FRESH/);
  put(args.traceFile, HEAD + '| REQ-01 | t | a | m | t |\n'); assert.equal(reviewStatus(args).every(r => !r.fresh && r.traceChanged), true);
  // the command itself, from inside the project, without any option
  const out = execFileSync('node', [cli, 'review-status'], { cwd: d, encoding: 'utf8' }); assert.match(out, /correctness .*STALE/); assert.match(out, /adversarial .*STALE/);
});

test('the lists behind old stamps are removed once nothing refers to them', () => {
  const { d, args } = mendixProject(); const dir = path.join(path.dirname(args.file), 'review-trees');
  stampAll(args); assert.equal(fs.readdirSync(dir).length, 1);                      // both roles reviewed the same tree: one list
  put(path.join(d, 'mdlsource/10-orders.mdl'), 'changed'); stampAll(args, ['correctness']); assert.equal(fs.readdirSync(dir).length, 2);   // adversarial still refers to the old tree
  stampAll(args, ['adversarial']); assert.equal(fs.readdirSync(dir).length, 1);
  assert.equal(fs.readdirSync(dir).some(n => n.endsWith('.tmp')), false);
});

test('no stamp for an empty folder: a wrong --root or --type must fail loudly instead of writing a review of nothing', () => {
  const empty = tmp('empty'); const L = layout(empty, 'generic'); fs.mkdirSync(L.work, { recursive: true });
  assert.throws(() => stampReview({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix, reviewer: 'r', verdict: 'PASS' }), /Nothing to review/);
  assert.equal(fs.existsSync(L.review), false);
});

test('without --type the command decides from the folder: a Mendix project never gets its review written into memory/', () => {
  const { d } = mendixProject(); assert.equal(detectType(d), 'mendix');
  const noMpr = tmp('docsonly'); put(path.join(noMpr, 'docs/progress/TRACE.md'), HEAD); put(path.join(noMpr, 'docs/a.md'), 'x'); assert.equal(detectType(noMpr), 'mendix');
  const generic = tmp('generic'); put(path.join(generic, 'memory/TRACE.md'), HEAD); put(path.join(generic, 'workspace/a.py'), 'x'); assert.equal(detectType(generic), 'generic'); assert.equal(detectType(path.join(generic, 'workspace')), 'generic');
  execFileSync('node', [cli, 'review-stamp', '--reviewer', 'mxtox-delivery-reviewer', '--verdict', 'PASS', '--model', 'claude-opus-5-5'], { cwd: d, encoding: 'utf8' });
  assert.equal(fs.existsSync(path.join(d, 'docs/progress/REVIEW.md')), true); assert.equal(fs.existsSync(path.join(d, 'memory/REVIEW.md')), false);
  // an explicit --type still wins
  execFileSync('node', [cli, 'review-stamp', '--type', 'generic', '--reviewer', 'x', '--verdict', 'PASS', '--root', generic], { encoding: 'utf8' });
  assert.equal(fs.existsSync(path.join(generic, 'memory/REVIEW.md')), true);
});

test('not entering excluded folders covers exactly the files that listing everything and filtering would', () => {
  const { d, L } = mendixProject(); for (const f of GENERATED) put(path.join(d, f), 'v1'); put(path.join(d, 'qa-notes/x.md'), 'x'); put(path.join(d, 'docs/progress-old/y.md'), 'y');
  const listed = [...walkFiles(d, { exts: new Set([...TEXT_EXT, '.scss', '.sass', '.less']), max: 20000 }), ...walkFiles(d, { exts: new Set(['.mpr']), max: 128, maxFileSize: Infinity })]
    .map(f => path.relative(d, f).split(path.sep).join('/')).filter(rel => !L.excludePrefix.some(x => rel.startsWith(x))).sort();
  assert.deepEqual(Object.keys(treeManifest(L.treeDirs, [], L.excludePrefix).files).sort(), listed);
  assert.ok(listed.includes('mdlsource/10-orders.mdl') && listed.includes('App.mpr') && listed.includes('theme/web/_polish.scss'));
  assert.ok(!listed.some(rel => /^(\.mendix-cache|\.mpr-snapshots|\.mxtk|memory|qa|docs\/progress)/.test(rel)));
});

test('a design plan that departs from the operator mockups waits for the operator; only their own recorded words settle it', () => {
  const d = tmp('depart');
  put(path.join(d, 'source/documents/04-mockups/PG-01-overview.png'), 'png'); put(path.join(d, 'source/documents/04-mockups/_HOW-TO.md'), 'x');
  const plan = (text) => put(path.join(d, 'docs/design/DESIGN.md'), `## Visual direction\n${text}\n\n## Design tokens\n| t | v |\n\n## Screens\n| Reference image | Mendix page | Role |\n|---|---|---|\n| PG-01-overview.png | Mod.Dashboard | all |\n`);
  const run = () => designFindings(d).filter(f => f.rule === 'DES020');
  plan('The mockups show a dark canvas; the pilot deliberately uses the light page and keeps the component hierarchy.');
  const [pending] = run(); assert.equal(pending.severity, 'pending'); assert.match(pending.message, /deliberately uses the light page/); assert.match(pending.message, /operator's decision/);
  plan('Purposeful differences from the mockups: separate pages instead of one scroll.'); assert.equal(run().length, 1);
  plan('Dark navy ground, teal accent, cards as in the mockups.'); assert.deepEqual(run(), [], 'a plan that follows the mockups raises nothing');
  plan('The pilot deliberately uses the light page.');
  // the agent writes the entry, but the operator never said it: still waiting
  put(path.join(d, 'docs/design/deviations.json'), JSON.stringify([{ page: '*', reason: 'light page', decision: 'Operator accepted the light page for the pilot' }]));
  assert.match(run()[0].message, /entry for page "\*" exists, but its decision text is not in the operator decisions/);
  // the engine recorded the operator's own answer: settled
  put(path.join(d, '.mxtox/decisions.md'), '- 2026-12-05 Stage 3 answers from operator Tony:\nOperator accepted the light page for the pilot\n');
  assert.deepEqual(run(), []);
  // without operator mockups (the agent's own prototype) there is nothing to depart from
  fs.rmSync(path.join(d, 'docs/design/deviations.json')); fs.rmSync(path.join(d, '.mxtox/decisions.md')); fs.rmSync(path.join(d, 'source/documents/04-mockups/PG-01-overview.png'));
  assert.deepEqual(run(), []);
});

test('a round needs the design reviewer only when it changed what shows on screen, and an unsettled design review stays owed', () => {
  const { d, L, args } = mendixProject(); put(path.join(d, 'docs/design/DESIGN.md'), '## Screens\n');
  assert.equal(designReviewDue(L), true, 'no design review yet');
  const stampDesign = (over = {}) => stampReview({ ...args, reviewer: 'mxtox-mendix-design-reviewer', verdict: 'PASS', role: 'design', model: 'claude-opus-5-5', ...over });
  stampDesign(); assert.equal(designReviewDue(L), true, 'fresh stamp: the gate simply finds it fresh');
  put(path.join(d, 'docs/manual/user-manual.md'), '# Manual, changed'); put(path.join(d, 'mdlsource/10-orders.mdl'), 'CREATE ENTITY Orders.Order;\nCREATE MICROFLOW Orders.ACT_Save;\n'); put(path.join(d, 'tests/acceptance/a.spec.mjs'), 'test(2)');
  assert.equal(designReviewDue(L), false, 'a manual, a microflow and a test do not change what the pages look like');
  put(path.join(d, 'theme/web/_polish.scss'), '$brand: #ffffff;'); assert.equal(designReviewDue(L), true, 'a stylesheet does');
  stampDesign(); assert.equal(designReviewDue(L), true);
  put(path.join(d, 'mdlsource/20-home.mdl'), 'CREATE PAGE Orders.Home (Title: \'Home\');\n'); assert.equal(designReviewDue(L), true, 'a script that creates a page does');
  stampDesign(); put(path.join(d, 'docs/manual/user-manual.md'), '# again'); assert.equal(designReviewDue(L), false);
  stampDesign({ verdict: 'FAIL', blockers: 3 }); put(path.join(d, 'docs/manual/user-manual.md'), '# and again'); assert.equal(designReviewDue(L), true, 'a failed design review is still owed after an unrelated change');
  stampDesign({ coverage: 'partial' }); put(path.join(d, 'docs/manual/user-manual.md'), '# once more'); assert.equal(designReviewDue(L), true);
  stampDesign(); put(path.join(d, 'docs/manual/user-manual.md'), '# last'); assert.equal(designReviewDue(L), false);
  fs.rmSync(path.join(path.dirname(args.file), 'review-trees'), { recursive: true }); assert.equal(designReviewDue(L), true, 'without the list of files nobody can say nothing visible changed');
});

test('diffFiles and describeDiff', () => {
  assert.equal(diffFiles(null, { a: '1' }), null); assert.equal(describeDiff(null), '');
  assert.deepEqual(diffFiles({ a: '1', b: '2', c: '3' }, { a: '1', b: 'x', d: '4' }), { added: ['d'], removed: ['c'], changed: ['b'] });
  assert.equal(describeDiff({ added: [], removed: [], changed: [] }), '');
});

test('the reviewer agents do not make "complete" depend on how many files were opened, and they check review-status first', () => {
  const dir = path.join(harnessDir, 'agents');
  for (const name of ['mxtox-delivery-reviewer', 'mxtox-adversarial-reviewer', 'mxtox-cross-reviewer', 'mxtox-mendix-model-reviewer']) {
    const text = fs.readFileSync(path.join(dir, `${name}.md`), 'utf8');
    assert.doesNotMatch(text, /only when you opened every row/i, `${name} must not force partial coverage`);
    assert.match(text, /--coverage/, name); assert.match(text, /every sentence of the task/i, name);
    assert.match(text, /\{\{MXTOX\}\} review-status/, `${name} looks at review-status before reviewing`);
  }
});
