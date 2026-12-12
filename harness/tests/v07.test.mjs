// 0.7.0: Mendix model quality (gating lint rules, layout), design-first (reference, tokens, theme) and widget plan.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { qualityFromViolations, layoutFindings, modulesInScript, applyLayout, installQualityFiles, userModules, removeTransientRules } from '../lib/mendix-quality.mjs';
import { designFindings, widgetPlanFindings, widgetBuildPlanFindings, widgetDeliveryFindings, themeFindings, REQUIRED_TOKENS } from '../lib/design-plan.mjs';
import { runGate } from '../lib/gate.mjs';
import { execModel } from '../lib/mdlexec.mjs';
import { syncHarness } from '../lib/sync.mjs';
import { Ledger } from '../lib/ledger.mjs';

const harnessDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `mxtox7-${n}-`));
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const rules = (fs_) => fs_.map(f => f.rule);
const MODULES = JSON.stringify([{ Module: 'Shop', Source: '' }, { Module: 'Atlas_Core', Source: 'Marketplace v4.1.3' }, { Module: 'System', Source: '' }]);

/** Fake mxcli: answers by sub-command. */
const fakeMxcli = ({ lint = { violations: [] }, flows = 'Dry run: 0 flows would change, 3 already laid out, 0 skipped.', entities = 'Dry run: 0 entities would move.' } = {}) => {
  const calls = [];
  const run = (exe, args) => {
    calls.push(args.join(' '));
    if (args[0] === 'show') return { code: 0, out: 'WARNING: banner\n' + MODULES };
    if (args[0] === 'lint') return { code: 0, out: JSON.stringify(lint) };
    if (args[0] === 'layout' && args[1] === 'flows') return { code: 0, out: args.includes('--dry-run') ? flows : 'laid out' };
    if (args[0] === 'layout') return { code: 0, out: args.includes('--dry-run') ? entities : 'laid out' };
    return { code: 0, out: '' };
  };
  return { run, calls };
};

test('quality: gate rules are errors, advice rules warnings, marketplace modules ignored, seed loaders may commit in a loop', () => {
  const v = [
    { ruleId: 'MXTOX001', severity: 'warning', module: 'Shop', document: 'DS_Kpis', message: 'retrieves in a loop' },
    { ruleId: 'MXTOX001', severity: 'warning', module: 'Shop', document: 'DS_Kpis', message: 'retrieves in a loop' },
    { ruleId: 'CONV021', severity: 'warning', module: 'Shop', document: 'ACT_Save', message: 'create then commit' },
    { ruleId: 'CONV011', severity: 'warning', module: 'Shop', document: 'SUB_Seed_Orders', message: 'commit in loop' },
    { ruleId: 'CONV011', severity: 'warning', module: 'Atlas_Core', document: 'X', message: 'commit in loop' },
    { ruleId: 'MPR019', severity: 'info', module: 'Shop', document: 'Y', message: 'not interesting' },
  ];
  const f = qualityFromViolations(v, ['Shop']);
  assert.deepEqual(f.map(x => [x.rule, x.severity]), [['MXQ-MXTOX001', 'error'], ['MXQ-CONV021', 'warn'], ['MXQ-CONV011', 'warn']]);
  assert.match(f[0].message, /Fix: Retrieve the list once/);
  assert.equal(f[0].file, 'Shop.DS_Kpis');
});

test('userModules skips System and Marketplace modules and tolerates a banner before the JSON', () => {
  const { run } = fakeMxcli();
  assert.deepEqual(userModules({ mxcli: 'mx', mpr: 'a.mpr', run }), ['Shop']);
  assert.equal(userModules({ mxcli: 'mx', mpr: 'a.mpr', run: () => ({ code: 1, out: 'boom' }) }), null);
});

test('layout: flows or entities to move fail the gate with the flow names; clean model passes', () => {
  const dirty = fakeMxcli({ flows: 'Shop.ACT_A: 3 of 8 objects and 2 flows would move\nShop.SUB_B: already laid out (4 objects)\nDry run: 1 flows would change, 1 already laid out, 0 skipped.', entities: 'Dry run: 2 entities would move.' });
  const f = layoutFindings({ mxcli: 'mx', mpr: 'a.mpr', modules: ['Shop'], run: dirty.run });
  assert.deepEqual(rules(f), ['LAY001', 'LAY002']);
  assert.match(f[0].message, /Shop\.ACT_A/); assert.doesNotMatch(f[0].message, /SUB_B/);
  assert.ok(dirty.calls.some(c => c.startsWith('layout flows -p a.mpr --module Shop --dry-run')));
  assert.deepEqual(layoutFindings({ mxcli: 'mx', mpr: 'a.mpr', modules: ['Shop'], run: fakeMxcli().run }), []);
  assert.equal(layoutFindings({ mxcli: 'mx', mpr: 'a.mpr', modules: ['Shop'], run: () => ({ code: 1, out: 'crash' }) })[0].severity, 'warn');
});

test('modulesInScript finds the modules a script creates or alters', () => {
  const mdl = 'create microflow Shop."ACT_Save" () begin end;\nCREATE PAGE Admin.Users_Overview (Title: \'x\') {};\nalter page Shop.Home { };\nretrieve $x from Other.Thing;';
  assert.deepEqual(modulesInScript(mdl).sort(), ['Admin', 'Shop']);
  assert.deepEqual(modulesInScript(mdl, ['Shop']), ['Shop']);
});

test('exec lays out the touched modules after a successful write and records it; a failed write is not laid out', () => {
  const d = tmp('ex'); put(path.join(d, 'app.mpr'), 'x'); put(path.join(d, 's.mdl'), 'create microflow Shop."ACT_A" () begin end;'); const exe = path.join(d, 'mxcli.exe'); put(exe, 'x');
  const fake = fakeMxcli();
  const r = execModel({ project: d, script: path.join(d, 's.mdl'), mxcli: exe, run: fake.run });
  assert.equal(r.code, 0); assert.match(r.out, /Laid out Shop/);
  assert.ok(fake.calls.some(c => c.startsWith('layout flows') && c.includes('--module Shop') && !c.includes('--dry-run')));
  const ledger = new Ledger(path.join(d, '.mxtox/ledger.jsonl')).all();
  assert.deepEqual(ledger.map(e => e.type), ['layout', 'exec']);
  const failing = fakeMxcli(); const run = (exe2, args) => args[0] === 'exec' ? { code: 1, out: 'bad' } : failing.run(exe2, args);
  assert.equal(execModel({ project: d, script: path.join(d, 's.mdl'), mxcli: exe, run }).code, 6);
  assert.ok(!failing.calls.some(c => c.startsWith('layout')));
  assert.equal(applyLayout({ project: d, mxcli: path.join(d, 'none.exe') }).ok, false);
});

function designProject({ tokens = REQUIRED_TOKENS, shots = ['home.png'], design = true } = {}) {
  const d = tmp('des');
  put(path.join(d, 'docs/design/prototype/index.html'), `<style>:root{${tokens.map(t => `${t}: #123456;`).join('')}}</style><main>Home</main>`);
  for (const s of shots) put(path.join(d, 'docs/design/screens', s), 'png');
  if (design) put(path.join(d, 'docs/design/DESIGN.md'), `# Design\n## Visual direction\nCalm.\n## Design tokens\nSee :root.\n## Screens\n| home.png | Shop.Home | User |\n`);
  return d;
}

test('design reference: prototype, screenshots, DESIGN.md sections, every image mapped, theme tokens declared', () => {
  assert.deepEqual(designFindings(designProject()), []);
  assert.deepEqual(rules(designFindings(tmp('empty'))), ['DES001', 'DES002', 'DES003']);
  assert.deepEqual(rules(designFindings(designProject({ tokens: ['--mxt-brand'] }))), ['DES005']);
  const unmapped = designProject({ shots: ['home.png', 'orders.png'] });
  assert.deepEqual(rules(designFindings(unmapped)), ['DES004']);
  const mock = tmp('mock'); put(path.join(mock, 'source/documents/04-mockups/PG-01.png'), 'png');
  assert.deepEqual(rules(designFindings(mock)), ['DES003']);           // operator mockups replace prototype + screenshots
  const wf = tmp('wf'); put(path.join(wf, 'design/wireframes/home.html'), '<p>x</p>');
  assert.ok(!rules(designFindings(wf)).includes('DES001'));             // the toolkit's wireframes count as a reference
});

const ROW = (o = {}) => ({ need: 'List of orders', screens: ['Orders'], widget: 'Data grid 2', widgetId: 'com.mendix.widget.web.datagrid.Datagrid', source: 'platform', status: 'installed', ...o });
const plan = (d, rows) => put(path.join(d, 'docs/progress/widget-plan.json'), JSON.stringify({ widgets: rows }));

test('widget plan: structure, sources, statuses and pluggable widget ids', () => {
  const d = tmp('wp');
  assert.deepEqual(rules(widgetPlanFindings(d)), ['WGT001']);
  plan(d, [ROW()]); assert.deepEqual(widgetPlanFindings(d), []);
  plan(d, [ROW({ source: 'github' }), ROW({ widgetId: '' }), ROW({ source: 'marketplace', status: 'to-install' }), ROW({ status: 'dropped' }), ROW({ screens: [] }), ROW({ source: 'custom', status: 'to-install' })]);
  assert.deepEqual(rules(widgetPlanFindings(d)).sort(), ['WGT002', 'WGT002', 'WGT003', 'WGT003', 'WGT004', 'WGT004']);
  put(path.join(d, 'docs/progress/widget-plan.json'), '{ not json'); assert.deepEqual(rules(widgetPlanFindings(d)), ['WGT001']);
});

test('widget build plan: widgets to install or build have their own section before the first module', () => {
  const d = tmp('bp');
  plan(d, [ROW(), ROW({ widget: 'ActivityGraph', widgetId: 'mx.graph.ActivityGraph', source: 'custom', status: 'to-build' })]);
  put(path.join(d, 'docs/progress/build-plan.md'), '## Module: Shop\nBuild the shop pages and flows.\n');
  assert.deepEqual(rules(widgetBuildPlanFindings(d)), ['WGT010']);
  put(path.join(d, 'docs/progress/build-plan.md'), '## Module: Shop\nBuild the shop pages and flows.\n## Widget: ActivityGraph\nReact + d3 network graph with weighted edges, MIT licence; verified by widget describe and the impact page.\n');
  assert.deepEqual(rules(widgetBuildPlanFindings(d)), ['WGT012']);
  put(path.join(d, 'docs/progress/build-plan.md'), '## Widget: ActivityGraph\nReact + d3 network graph with weighted edges, MIT licence; verified by widget describe and the impact page.\n## Module: Shop\nBuild the shop pages and flows.\n');
  assert.deepEqual(widgetBuildPlanFindings(d), []);
});

test('widget delivery: custom widgets need source and package; planned widgets must be used on a page', () => {
  const d = tmp('wd');
  assert.deepEqual(widgetDeliveryFindings(d, new Set()), []);          // projects without a plan (started earlier) are skipped
  plan(d, [ROW(), ROW({ widget: 'ActivityGraph', widgetId: 'mx.graph.ActivityGraph', source: 'custom', status: 'to-build' }), ROW({ widget: 'Old', widgetId: 'x.Old', status: 'dropped', reason: 'not needed' })]);
  assert.deepEqual(rules(widgetDeliveryFindings(d, new Set(['com.mendix.widget.web.datagrid.Datagrid']))), ['WGT020', 'WGT021', 'WGT022']);
  put(path.join(d, 'widgets-src/ActivityGraph/package.json'), '{}'); put(path.join(d, 'widgets/mx.graph.ActivityGraph.mpk'), 'zip');
  assert.deepEqual(widgetDeliveryFindings(d, new Set(['com.mendix.widget.web.datagrid.Datagrid', 'mx.graph.ActivityGraph'])), []);
  assert.deepEqual(widgetDeliveryFindings(d, null).map(f => [f.rule, f.severity]), [['WGT023', 'warn']]);
});

test('theme: with a design reference the app needs its own theme, created and applied', () => {
  const d = designProject();
  assert.deepEqual(rules(themeFindings(d)), ['DES010']);
  fs.mkdirSync(path.join(d, 'theme/mxcli-themes/acme'), { recursive: true });
  put(path.join(d, 'theme/web/main.scss'), '// mxcli:theme:begin signal v1\n');
  assert.deepEqual(rules(themeFindings(d)), ['DES011']);
  put(path.join(d, 'theme/web/main.scss'), '// mxcli:theme:begin acme v1\n');
  assert.deepEqual(themeFindings(d), []);
  assert.deepEqual(themeFindings(tmp('nodesign')), []);
});

test('gate 3 needs the design reference and widget plan; gate 5 fails on model-quality errors from the lint JSON', () => {
  const d = designProject(); put(path.join(d, 'docs/progress/stage-3.md'), 'Design notes. '.repeat(30));
  put(path.join(d, 'docs/progress/TRACE.md'), '| Req | Requirement | Acceptance | Model | Test |\n|---|---|---|---|---|\n| REQ-01 | t | Given an order the total shows | x | y |\n');
  assert.ok(runGate({ root: d, stage: '3', type: 'mendix', record: false }).findings.some(f => f.rule === 'WGT001'));
  plan(d, [ROW()]);
  assert.ok(!runGate({ root: d, stage: '3', type: 'mendix', record: false }).findings.some(f => /^(WGT|DES)/.test(f.rule)));
  put(path.join(d, 'a.mpr'), 'x'); put(path.join(d, 'docs/progress/stage-5.md'), 'Build. '.repeat(50)); new Ledger(path.join(d, '.mxtox/ledger.jsonl')).add({ type: 'exec', ok: true });
  const fake = fakeMxcli({ lint: { violations: [{ ruleId: 'MXTOX001', severity: 'warning', module: 'Shop', document: 'DS_Kpis', message: 'retrieve in loop' }, { ruleId: 'SEC001', severity: 'error', module: 'Shop', document: 'Order', message: 'no access rules' }] }, flows: 'Shop.ACT_A: 1 of 3 objects would move\nDry run: 1 flows would change.' });
  const g = runGate({ root: d, stage: '5', type: 'mendix', mxcli: 'mx', run: fake.run, record: false });
  const r = rules(g.findings);
  for (const id of ['MXL001', 'MXQ-MXTOX001', 'LAY001', 'DES010']) assert.ok(r.includes(id), `${id} in ${r.join(',')}`);
  assert.equal(g.status, 'FAIL');
  assert.equal(fake.calls.filter(c => c.startsWith('lint')).length, 1, 'one lint run per gate');
  // the MxTox rule is present only while the gate's own lint runs: the toolkit's ratchet must never see it
  const rule = path.join(d, '.claude/lint-rules/mxtox001_database_in_loop.star'); let seen = false;
  runGate({ root: d, stage: '5', type: 'mendix', mxcli: 'mx', record: false, run: (exe, args) => { if (args[0] === 'lint') seen = fs.existsSync(rule); return fake.run(exe, args); } });
  assert.equal(seen, true); assert.equal(fs.existsSync(rule), false);
});

test('gate 6 asks for the design reviewer only when the project has a design reference', async () => {
  const { loadPolicy, rolesFor } = await import('../lib/policy.mjs');
  assert.equal(loadPolicy('').models.design, 'claude-opus-5-5');
  const withDesign = designProject(); const without = tmp('nod');
  for (const d of [withDesign, without]) { put(path.join(d, 'docs/progress/stage-6.md'), 'Verify. '.repeat(40)); put(path.join(d, 'docs/progress/TRACE.md'), '| Req | Requirement | Acceptance | Model | Test |\n|---|---|---|---|---|\n'); }
  const needs = (d) => runGate({ root: d, stage: '6', type: 'mendix', minTests: 0, record: false }).findings.some(f => /design/.test(f.message) && /^REV/.test(f.rule));
  assert.equal(needs(withDesign), true); assert.equal(needs(without), false);
  assert.ok(!rolesFor(loadPolicy(''), 'mendix', '6').includes('design'));   // the policy table itself stays unchanged
});

test('sync installs the layout style for Mendix only (never overwriting a project style) and no permanent MxTox lint rule', () => {
  const d = tmp('sync');
  const w = syncHarness({ harnessDir, target: d, type: 'mendix', version: '0.7.0' });
  assert.ok(w.includes('.claude/layout-config.yaml') && !w.some(x => x.includes('lint-rules')));
  assert.ok(!fs.existsSync(path.join(d, '.claude/lint-rules/mxtox001_database_in_loop.star')));
  assert.ok(w.includes('.claude/agents/mxtox-mendix-design-reviewer.md') && w.includes('.claude/agents/mxtox-mendix-widget-scout.md'));
  assert.match(fs.readFileSync(path.join(d, '.claude/agents/mxtox-mendix-design-reviewer.md'), 'utf8'), /--role design --model claude-opus-5-5/);
  put(path.join(d, '.claude/layout-config.yaml'), 'flows:\n  preset: true-right-false-down\n');
  syncHarness({ harnessDir, target: d, type: 'mendix', version: '0.7.0' });
  assert.match(fs.readFileSync(path.join(d, '.claude/layout-config.yaml'), 'utf8'), /true-right-false-down/);
  const g = tmp('gen'); const wg = syncHarness({ harnessDir, target: g, type: 'generic', version: '0.7.0' });
  assert.ok(!wg.some(x => /lint-rules|layout-config|mendix-design/.test(x)));
  assert.deepEqual(installQualityFiles(tmp('again')), ['.claude/layout-config.yaml']);
});

test('a left-over MxTox rule copy is removed; a project rule with the same name but other content is kept', () => {
  const d = tmp('left'); const p = path.join(d, '.claude/lint-rules/mxtox001_database_in_loop.star');
  put(p, 'RULE_ID = "MXTOX001"'); assert.deepEqual(removeTransientRules(d), ['mxtox001_database_in_loop.star']); assert.equal(fs.existsSync(p), false);
  put(p, 'RULE_ID = "HOUSE001"'); assert.deepEqual(removeTransientRules(d), []); assert.equal(fs.existsSync(p), true);
});
