// The design stage: measuring the mockups, the component and widget specifications, the review before the build, the roles and their models.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { encodePng } from '../lib/png.mjs';
import { measureImage, measureProject } from '../lib/mockup-measure.mjs';
import { parseComponents, componentSpecFindings, widgetSpecFindings, buildPlanSpecFindings, designSpecFindings, specPropertyKeys, tableRows, SPEC_SECTIONS } from '../lib/design-spec.mjs';
import { stampReview, checkReview } from '../lib/review.mjs';
import { layout } from '../lib/gate.mjs';
import { syncHarness } from '../lib/sync.mjs';
import { loadPolicy } from '../lib/policy.mjs';
import { loadCatalog } from '../lib/models.mjs';
import { ROLES, ROLE_KEYS, PRESETS, presetModels, checkAssignment } from '../lib/roles.mjs';

const harnessDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(harnessDir, 'bin/mxtox.mjs');
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `mxtox-${n}-`));
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };

// A page-like picture: a flat ground and rectangles.
const canvas = (w, h, ground) => { const data = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) { data[i * 4] = ground[0]; data[i * 4 + 1] = ground[1]; data[i * 4 + 2] = ground[2]; data[i * 4 + 3] = 255; } return { width: w, height: h, data }; };
const rect = (img, x, y, w, h, c) => { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) { const o = (yy * img.width + xx) * 4; img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; } };
const png = (img) => Buffer.from(encodePng(img.width, img.height, img.data));
const NAVY = [13, 16, 53], RAIL = [24, 28, 76], CARD = [30, 36, 92], TILE = [44, 52, 124], TEAL = [0, 224, 176];
function dashboardPicture() {
  const img = canvas(1440, 900, NAVY);
  rect(img, 0, 0, 1440, 64, RAIL);                       // top band
  rect(img, 0, 64, 240, 836, RAIL);                      // left rail
  rect(img, 270, 100, 1140, 140, CARD);                  // one card ...
  for (let i = 0; i < 4; i++) rect(img, 290 + i * 275, 120, 255, 80, TILE);   // ... with four tiles
  rect(img, 290, 215, 40, 12, TEAL);                     // an accent chip
  rect(img, 270, 430, 1140, 180, CARD);                  // a second card
  return img;
}

test('mockup-measure finds the band, the rail, the cards and counts the four tiles', () => {
  const m = measureImage(dashboardPicture());
  assert.equal(m.width, 1440); assert.equal(m.ground, '#0d1035');
  const kinds = m.regions.map(r => r.kind);
  assert.ok(kinds.includes('band'), `band in ${kinds}`); assert.ok(kinds.includes('rail'), `rail in ${kinds}`);
  const band = m.regions.find(r => r.kind === 'band'); assert.ok(Math.abs(band.h - 64) <= 8 && band.w >= 1400, JSON.stringify(band));
  const everyNode = (nodes) => nodes.flatMap(n => [n, ...everyNode(n.children)]);
  const cards = everyNode(m.regions).filter(r => r.w >= 1100 && r.h >= 130 && r.h <= 190); assert.equal(cards.length, 2, `the two cards: ${JSON.stringify(everyNode(m.regions).map(r => [r.kind, r.x, r.y, r.w, r.h]))}`);
  const withTiles = everyNode(m.regions).find(r => r.repeats.some(g => g.count === 4));
  assert.ok(withTiles, 'a region with four equal tiles'); const g = withTiles.repeats.find(x => x.count === 4);
  assert.ok(Math.abs(g.w - 255) <= 14 && Math.abs(g.h - 80) <= 10, `tile size ${g.w} x ${g.h}`); assert.equal(g.ys.length, 4);
  assert.ok(Math.abs(g.xs[1] - g.xs[0] - 275) <= 12, `tile spacing ${g.xs}`);
});

test('mockup-measure writes MEASURED.md and measured.json for every reference image, and tolerates an unreadable one', () => {
  const d = tmp('measure'); put(path.join(d, 'source/documents/04-mockups/PG-01-overview.png'), png(dashboardPicture())); put(path.join(d, 'source/documents/04-mockups/broken.png'), 'not a png');
  const r = measureProject(d); assert.equal(r.images.length, 1); assert.equal(r.problems.length, 1);
  const md = fs.readFileSync(path.join(d, 'docs/design/MEASURED.md'), 'utf8');
  assert.match(md, /## PG-01-overview\.png \(1440 x 900 px\)/); assert.match(md, /Ground #0d1035/); assert.match(md, /4 x tile of 2\d\d x [78]\d px/); assert.match(md, /\| 1 \| (band|rail|panel) \|/);
  const j = JSON.parse(fs.readFileSync(path.join(d, 'docs/design/measured.json'), 'utf8')); assert.equal(j.images[0].image, 'PG-01-overview.png');
  const cliOut = execFileSync('node', [cli, 'mockup-measure', '--root', d], { encoding: 'utf8' }); assert.match(cliOut, /1 image/);
});

// ---- the specifications ------------------------------------------------------------------------------------------------------
const DESIGN = `## Visual direction\nDark navy.\n\n## Design tokens\n| t | v |\n\n## Screens\n| Reference image | Mendix page | Role |\n|---|---|---|\n| PG-02-recovery-planner.png | DelayWarning.RiskDetail | PM |\n| PG-03-graph.png | DelayWarning.KnowledgeGraph | Director |\n| PG-01-overview-mobile.png | DelayWarning.Dashboard at 390 px | PM |\n| REF-01-context.png | Not a page: context only | none |\n`;
const rows = (n, realised = 'Data grid 2') => Array.from({ length: n }, (_, i) => `| ${i + 1} | region ${i + 1}, 200 x 50 px | Component ${i + 1} | ${realised} | Risk | empty: none |`).join('\n');
const section = (img, page, n = 4, realised = 'Data grid 2') => `## Screen: ${img} -> ${page}\n| # | Region (position, size) | Component | Realised by | Data | States |\n|---|---|---|---|---|---|\n${rows(n, realised)}\n\n`;
const WIDGET = (extra = {}) => {
  const body = { 'Purpose and mockup mapping': 'The delay graph of PG-03-graph.png: centre canvas 880 x 520 px and the right inspector 300 x 520 px. It shows how a late activity delays the activities that depend on it, for the director and the project manager. Not the page around it, not the navigation.', 'Visual specification (measured)': 'Canvas fill #0d1035, node radius 14 px, node fill by risk (critical #e5484d, high #f5a524, medium #3b82f6, low #2fb67c), edge colour #3a4aa8 at 2 px, label 12 px Segoe UI #e6e9ff, legend bottom left with 4 entries: "Critical", "High", "Medium", "Low".', 'Data contract': '| Property key | Type | Required | Description |\n|---|---|---|---|\n| nodes | datasource | yes | the activities |\n| edges | datasource | yes | the dependencies |\n| onSelect | action | no | selected node |', 'Behaviour and states': 'Click selects a node and fills the inspector; hover shows the label; zoom with the wheel; empty state "No activities"; loading shows a skeleton; up to 400 nodes.', 'Mendix integration': 'Pluggable widget, Mendix 11, placed in the content placeholder of KnowledgeGraph; packages d3-force (ISC) only.', 'Test plan': '- data-testid graph-node count equals the activities in the seed data\n- the inspector shows the selected node name\n- the legend shows the four texts\n- screenshot compared with PG-03-graph.png', 'Acceptance checklist': '| Region | The mockup shows | The widget does | Check |\n|---|---|---|---|\n| canvas | 24 nodes | 24 nodes from the seed | T1 |', 'Decisions and risks': 'Marketplace graph widgets searched (network, graph, d3): none draws weighted directed edges. Risk: layout stability, solved with a fixed seed.', ...extra };
  return `# ActivityGraph design specification\n` + SPEC_SECTIONS.map(s => { const key = Object.keys(body).find(k => k.toLowerCase().startsWith(s.toLowerCase())); return key === undefined || body[key] === undefined ? '' : `## ${key}\n${body[key]}\n`; }).join('\n');
};
function project({ components = true, widget = true } = {}) {
  const d = tmp('specs');
  put(path.join(d, 'docs/design/DESIGN.md'), DESIGN);
  for (const f of ['PG-02-recovery-planner.png', 'PG-03-graph.png', 'REF-01-context.png']) put(path.join(d, 'source/documents/04-mockups', f), png(canvas(1440, 900, NAVY)));
  put(path.join(d, 'source/documents/04-mockups/PG-01-overview-mobile.png'), png(canvas(390, 800, NAVY)));
  put(path.join(d, 'docs/progress/widget-plan.json'), JSON.stringify({ widgets: [
    { need: 'delay graph', screens: ['KnowledgeGraph'], widget: 'ActivityGraph', widgetId: 'acme.graph.ActivityGraph', source: 'custom', status: 'to-build' },
    { need: 'list', screens: ['RiskDetail'], widget: 'Data grid 2', widgetId: 'com.mendix.widget.web.datagrid.Datagrid', source: 'platform', status: 'installed' }] }));
  if (components) put(path.join(d, 'docs/design/COMPONENTS.md'), `# Component specification\n\n${section('PG-02-recovery-planner.png', 'DelayWarning.RiskDetail')}${section('PG-03-graph.png', 'DelayWarning.KnowledgeGraph', 4, 'custom widget ActivityGraph')}`);
  if (widget) put(path.join(d, 'docs/design/widgets/ActivityGraph.md'), WIDGET());
  return d;
}
const rules = (f) => f.map(x => x.rule);

test('parseComponents and tableRows read the format of the skill', () => {
  const secs = parseComponents(section('A.png', 'Mod.Page') + section('B.png, C.png', 'Mod.Other'));
  assert.equal(secs.length, 2); assert.deepEqual(secs[1].images, ['B.png', 'C.png']); assert.equal(secs[0].page, 'Mod.Page'); assert.equal(secs[0].rows.length, 4); assert.equal(secs[0].realisedCol, 3);
  assert.deepEqual(tableRows('| a | b |\n|---|---|\n| 1 | 2 |'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(specPropertyKeys(WIDGET()), ['nodes', 'edges', 'onSelect']);
});

test('a complete set of specifications has no finding; mobile variants and "not a page" rows need no section', () => {
  const d = project(); assert.deepEqual(rules(componentSpecFindings(d).filter(f => f.severity === 'error')), []); assert.deepEqual(rules(widgetSpecFindings(d)), []);
});

test('the component specification must exist, cover every mapped screen, have enough rows and name how each is realised', () => {
  assert.deepEqual(rules(componentSpecFindings(project({ components: false }))), ['DSN001']);
  const d = project(); put(path.join(d, 'docs/design/COMPONENTS.md'), `# Component specification\n\n${section('PG-02-recovery-planner.png', 'DelayWarning.RiskDetail')}`);
  const f = componentSpecFindings(d).filter(x => x.severity === 'error'); assert.deepEqual(rules(f), ['DSN002']); assert.match(f[0].message, /PG-03-graph\.png/);
  put(path.join(d, 'docs/design/COMPONENTS.md'), `${section('PG-02-recovery-planner.png', 'DelayWarning.RiskDetail', 2)}${section('PG-03-graph.png', 'DelayWarning.KnowledgeGraph')}`);
  assert.match(componentSpecFindings(d).find(x => x.rule === 'DSN002').message, /2 component row/);
  put(path.join(d, 'docs/design/COMPONENTS.md'), `${section('PG-02-recovery-planner.png', 'DelayWarning.RiskDetail', 4, '-')}${section('PG-03-graph.png', 'DelayWarning.KnowledgeGraph')}`);
  assert.deepEqual(rules(componentSpecFindings(d).filter(x => x.severity === 'error')), ['DSN003', 'DSN003', 'DSN003', 'DSN003']);
  put(path.join(d, 'docs/design/COMPONENTS.md'), `${section('PG-02-recovery-planner.png', 'DelayWarning.OtherPage')}${section('PG-03-graph.png', 'DelayWarning.KnowledgeGraph')}`);
  assert.match(componentSpecFindings(d).find(x => x.rule === 'DSN002').message, /says page DelayWarning\.OtherPage/);
  put(path.join(d, 'docs/design/COMPONENTS.md'), '## Screen: PG-02-recovery-planner.png -> DelayWarning.RiskDetail\n| a | b |\n|---|---|\n| 1 | 2 |\n');
  assert.ok(componentSpecFindings(d).some(x => x.rule === 'DSN002' && /six columns/.test(x.message)));
});

test('MEASURED.md is advised (warning) while it is missing', () => {
  const d = project(); const w = componentSpecFindings(d).find(x => x.rule === 'DSN006'); assert.equal(w.severity, 'warn');
  put(path.join(d, 'docs/design/MEASURED.md'), '# measured'); assert.equal(componentSpecFindings(d).some(x => x.rule === 'DSN006'), false);
});

test('every custom widget needs its design specification with all sections, a mockup reference, a data contract and a test plan', () => {
  assert.deepEqual(rules(widgetSpecFindings(project({ widget: false }))), ['DSN004']);
  const d = project();
  put(path.join(d, 'docs/design/widgets/ActivityGraph.md'), WIDGET({ 'Test plan': undefined, 'Decisions and risks': undefined }));
  assert.match(widgetSpecFindings(d).find(x => x.rule === 'DSN005').message, /lacks the section\(s\): Test plan, Decisions and risks/);
  put(path.join(d, 'docs/design/widgets/ActivityGraph.md'), WIDGET({ 'Visual specification (measured)': 'TBD' }));
  assert.ok(widgetSpecFindings(d).some(x => /only headings or a few words/.test(x.message)));
  put(path.join(d, 'docs/design/widgets/ActivityGraph.md'), WIDGET({ 'Purpose and mockup mapping': 'The graph of the page, a canvas and an inspector, and nothing else; no image is named anywhere in this text at all.', 'Behaviour and states': 'Click selects a node, hover shows its label, zoom with the wheel, an empty state and a loading state.' }).replace(/PG-03-graph\.png/g, 'the graph mockup'));
  assert.ok(widgetSpecFindings(d).some(x => /names no reference image/.test(x.message)));
  put(path.join(d, 'docs/design/widgets/ActivityGraph.md'), WIDGET({ 'Data contract': 'The widget takes nodes and edges and an action when a node is selected; the properties are described in prose only.' }));
  assert.ok(widgetSpecFindings(d).some(x => /Data contract.*needs a table/.test(x.message)));
  put(path.join(d, 'docs/design/widgets/ActivityGraph.md'), WIDGET({ 'Test plan': '- one check only, which is not enough for this widget at all, really' }));
  assert.ok(widgetSpecFindings(d).some(x => /at least 3 checks/.test(x.message)));
  put(path.join(d, 'docs/design/widgets/ActivityGraph.md'), '# ActivityGraph\n## Purpose and mockup mapping\nshort');
  assert.ok(widgetSpecFindings(d).some(x => /characters; a widget specification/.test(x.message)));
});

test('the built widget must declare the properties of its specification (DSN020), extra ones are advice (DSN021)', () => {
  const d = project(); const xml = (keys) => `<widget id="acme.graph.ActivityGraph"><properties><propertyGroup caption="General">${keys.map(k => `<property key="${k}" type="text"><caption>${k}</caption></property>`).join('')}</propertyGroup></properties></widget>`;
  put(path.join(d, 'widgets-src/ActivityGraph/src/ActivityGraph.xml'), xml(['nodes', 'edges', 'onSelect']));
  assert.deepEqual(rules(widgetSpecFindings(d, { built: true })), []);
  put(path.join(d, 'widgets-src/ActivityGraph/src/ActivityGraph.xml'), xml(['nodes', 'zoomLevel']));
  const f = widgetSpecFindings(d, { built: true }); assert.deepEqual(rules(f).sort(), ['DSN020', 'DSN021']);
  assert.match(f.find(x => x.rule === 'DSN020').message, /edges, onSelect/); assert.equal(f.find(x => x.rule === 'DSN021').severity, 'warn');
  assert.deepEqual(rules(widgetSpecFindings(d, { built: false })), [], 'before the build only the specification is checked');
});

test('the build plan names the specification of a custom widget to build (DSN012)', () => {
  const d = project(); put(path.join(d, 'docs/progress/build-plan.md'), '## Widget: ActivityGraph\nBuild the graph.\n\n## Module: DelayWarning\nx\n');
  assert.deepEqual(rules(buildPlanSpecFindings(d)), ['DSN012']);
  put(path.join(d, 'docs/progress/build-plan.md'), '## Widget: ActivityGraph\nBuild the graph. Spec: docs/design/widgets/ActivityGraph.md\n\n## Module: DelayWarning\nx\n');
  assert.deepEqual(rules(buildPlanSpecFindings(d)), []);
});

test('a departure is DEP-n and waits for the operator until the engine recorded their words', () => {
  const d = project(); const base = fs.readFileSync(path.join(d, 'docs/design/COMPONENTS.md'), 'utf8');
  put(path.join(d, 'docs/design/COMPONENTS.md'), base + '## Departures\n- DEP-1 The left architecture rail of the mockup is a demo storyboard - not built in the app\n');
  const pending = componentSpecFindings(d).find(x => x.rule === 'DSN030'); assert.equal(pending.severity, 'pending'); assert.match(pending.message, /DEP-1: The left architecture rail/);
  put(path.join(d, 'docs/design/deviations.json'), JSON.stringify([{ page: 'DEP-1', reason: 'storyboard', decision: 'Operator: skip the storyboard rail' }]));
  assert.ok(componentSpecFindings(d).some(x => x.rule === 'DSN030'), 'the decision text is not in the operator decisions yet');
  put(path.join(d, '.mxtox/decisions.md'), '- Stage 3 answers from operator Tony:\nOperator: skip the storyboard rail\n');
  assert.equal(componentSpecFindings(d).some(x => x.rule === 'DSN030'), false);
  put(path.join(d, 'docs/design/COMPONENTS.md'), base + '## Departures\n- We will not build the rail\n');
  assert.ok(componentSpecFindings(d).some(x => x.rule === 'DSN002' && /needs an id/.test(x.message)));
});

// ---- the review before the build ----------------------------------------------------------------------------------------------
test('the design-spec review covers docs/design only: building code never makes it stale, a changed specification does', () => {
  const d = project(); const L = layout(d, 'mendix'); put(L.trace, '| Req | Requirement | Acceptance | Model | Test |\n|---|---|---|---|---|\n'); put(path.join(d, 'App.mpr'), 'mpr'); put(path.join(d, 'mdlsource/10.mdl'), 'CREATE ENTITY A.B;');
  const args = { file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix };
  assert.ok(designSpecFindings(L, '3').some(f => f.rule === 'DSN010'), 'no review yet');
  stampReview({ ...args, reviewer: 'mxtox-mendix-spec-reviewer', verdict: 'PASS', role: 'specreview', model: 'claude-fable-5-2' });
  assert.deepEqual(rules(designSpecFindings(L, '3').filter(f => f.severity === 'error')), []);
  put(path.join(d, 'mdlsource/10.mdl'), 'CREATE ENTITY A.B; CREATE ENTITY A.C;'); put(path.join(d, 'widgets-src/ActivityGraph/src/x.tsx'), 'code'); put(path.join(d, 'docs/design/built/Page-1440.png'), 'png'); put(path.join(d, 'docs/design/deviations.json'), '[]');
  assert.deepEqual(rules(designSpecFindings(L, '3').filter(f => f.severity === 'error')), [], 'code, screenshots and the deviations file are not covered');
  put(path.join(d, 'docs/design/widgets/ActivityGraph.md'), WIDGET({ 'Behaviour and states': 'Click selects a node, hover shows its label, zoom with the wheel, empty and loading states, up to 800 nodes now.' }));
  const stale = designSpecFindings(L, '3').filter(f => f.rule === 'REV006'); assert.equal(stale.length, 1); assert.match(stale[0].message, /docs\/design\/widgets\/ActivityGraph\.md/);
});

test('the design-spec reviewer must run on another model than the designers (DSN011)', () => {
  const d = project(); const L = layout(d, 'mendix'); put(L.trace, '| Req | Requirement | Acceptance | Model | Test |\n|---|---|---|---|---|\n');
  const args = { file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix };
  stampReview({ ...args, reviewer: 'r', verdict: 'PASS', role: 'specreview', model: 'claude-opus-5-5' });          // the default designers run on claude-opus-5-5
  assert.ok(designSpecFindings(L, '3').some(f => f.rule === 'DSN011'));
  stampReview({ ...args, reviewer: 'r', verdict: 'PASS', role: 'specreview', model: 'claude-fable-5-2' });
  assert.equal(designSpecFindings(L, '3').some(f => f.rule === 'DSN011'), false);
  assert.deepEqual(checkReview({ ...args, role: 'specreview' }).map(f => f.rule), []);
});

// ---- the team: roles, models, agent files --------------------------------------------------------------------------------------
const modelLine = (f) => (/^model:\s*(.+)$/m.exec(fs.readFileSync(f, 'utf8')) || [])[1]?.trim();
test('sync writes every agent with the model of its role; an empty model means inherit; Mendix-only agents stay out of other tasks', () => {
  const d = tmp('sync'); const agent = (n) => path.join(d, '.claude/agents', `${n}.md`);
  const r = syncHarness({ harnessDir, target: d, type: 'mendix', version: 't' }); assert.ok(r.includes('.claude/agents/mxtox-mendix-architect.md'));
  assert.equal(modelLine(agent('mxtox-mendix-architect')), 'claude-opus-5-5'); assert.equal(modelLine(agent('mxtox-mendix-designer')), 'claude-opus-5-5');
  assert.equal(modelLine(agent('mxtox-mendix-widget-designer')), 'claude-opus-5-5'); assert.equal(modelLine(agent('mxtox-mendix-spec-reviewer')), 'claude-fable-5-2');
  assert.equal(modelLine(agent('mxtox-widget-builder')), 'claude-sonnet-5-5'); assert.equal(modelLine(agent('mxtox-defect-triager')), 'claude-sonnet-5-5');
  assert.equal(modelLine(agent('mxtox-requirements-analyst')), 'inherit', 'the analyst follows the task model by default');
  assert.equal(modelLine(agent('mxtox-delivery-reviewer')), 'claude-opus-5-5'); assert.equal(modelLine(agent('mxtox-adversarial-reviewer')), 'claude-fable-5-2');
  // the team's choice (written by the app) wins over the harness default, without touching the per-task review settings
  put(path.join(d, '.mxtox/models.json'), JSON.stringify({ models: { widgetbuilder: 'claude-opus-5-5', analyst: 'claude-opus-5-5', adversarial: 'claude-sonnet-5-5' } }));
  put(path.join(d, '.mxtox/review-policy.json'), JSON.stringify({ models: { adversarial: 'claude-haiku-5-5', security: 'claude-opus-5-5' } }));
  syncHarness({ harnessDir, target: d, type: 'mendix', version: 't' });
  assert.equal(modelLine(agent('mxtox-widget-builder')), 'claude-opus-5-5'); assert.equal(modelLine(agent('mxtox-requirements-analyst')), 'claude-opus-5-5');
  assert.equal(modelLine(agent('mxtox-adversarial-reviewer')), 'claude-sonnet-5-5', 'models.json is above review-policy.json'); assert.equal(modelLine(agent('mxtox-security-reviewer')), 'claude-opus-5-5', 'review-policy.json still applies where models.json is silent');
  // a task that is not a Mendix app gets neither the Mendix agents nor the widget builder
  const g = tmp('sync-generic'); const written = syncHarness({ harnessDir, target: g, type: 'generic', version: 't' });
  assert.equal(written.some(x => /architect|designer|spec-reviewer|widget/.test(x)), false); assert.ok(written.includes('.claude/agents/mxtox-delivery-reviewer.md'));
});

test('every agent file of the harness uses a model placeholder that the role registry fills, and every role with an agent has its file', () => {
  const dir = path.join(harnessDir, 'agents'); const placeholders = new Set();
  for (const f of fs.readdirSync(dir)) { const m = /^model:\s*\{\{MODEL_([A-Z]+)\}\}\s*$/m.exec(fs.readFileSync(path.join(dir, f), 'utf8')); if (m) placeholders.add(m[1].toLowerCase()); else assert.fail(`${f} has no model placeholder`); }
  for (const role of ROLES.filter(r => r.agent)) { assert.ok(fs.existsSync(path.join(dir, `${role.agent}.md`)), `${role.key}: ${role.agent}.md is missing`); assert.ok(placeholders.has(role.key), `${role.agent}.md must use {{MODEL_${role.key.toUpperCase()}}}`); }
  assert.deepEqual([...placeholders].filter(p => !ROLE_KEYS.includes(p)), []);
});

test('the shipped review-policy.json carries exactly the balanced preset of the role registry (they cannot drift apart)', () => {
  const j = JSON.parse(fs.readFileSync(path.join(harnessDir, 'review-policy.json'), 'utf8'));
  assert.deepEqual(j.models, presetModels('balanced'), 'regenerate the models block of review-policy.json from presetModels("balanced")');
});

test('the presets are complete, use models of the price list, keep two different reviewers and keep the design roles senior', () => {
  const cat = loadCatalog(path.join(harnessDir, 'data/default-prices.txt'));
  for (const preset of PRESETS) {
    const m = presetModels(preset); assert.deepEqual(Object.keys(m).sort(), [...ROLE_KEYS].sort());
    assert.notEqual(m.correctness, m.adversarial, `${preset}: two different reviewers`);
    for (const d of ['designer', 'widgetdesigner']) assert.notEqual(m.specreview, m[d], `${preset}: the design-spec reviewer is independent of the ${d}`);
    for (const role of ['architect', 'designer', 'widgetdesigner']) assert.ok(['senior', 'premium'].includes(cat.byId.get(m[role]).tier), `${preset}: ${role} stays senior`);
    // balanced and quality have nothing to flag; economy knowingly puts some reviewers below their recommended tier (a hint, shown to the operator), but never breaks independence or names an unknown model
    const problems = checkAssignment(m, cat); const real = problems.filter(p => !/needs (standard|senior) or better/.test(p));
    assert.deepEqual(real, [], `${preset}: ${real.join('; ')}`);
    if (preset !== 'economy') assert.deepEqual(problems, [], `${preset}: ${problems.join('; ')}`);
    else assert.ok(problems.length > 0 && problems.every(p => !/Solution architect|Senior UX|Senior developer/.test(p)), 'economy saves on reviewers, not on the design roles');
  }
  assert.ok(checkAssignment({ architect: 'claude-haiku-5-5' }, cat)[0].match(/needs senior or better/));
  assert.match(checkAssignment({ specreview: 'claude-opus-5-5', designer: 'claude-opus-5-5' }, cat).join(' '), /same model as the senior ux/i);
  assert.match(checkAssignment({ gatefix: 'claude-nonsense-9' }, cat)[0], /not in the price list/);
});

test('a Mendix project finds the models.json of its task in the .agent folder next to it, also before the project folder exists (the first job of a new task)', () => {
  const t = tmp('parent'); put(path.join(t, '.agent/models.json'), JSON.stringify({ models: { architect: 'claude-fable-5-2' } }));
  assert.equal(loadPolicy(path.join(t, 'mxapps')).models.architect, 'claude-fable-5-2'); assert.equal(loadPolicy(path.join(t, 'workspace')).models.architect, 'claude-opus-5-5', 'only the folder called mxapps looks one level up');
  put(path.join(t, 'mxapps/.mxtox/models.json'), JSON.stringify({ models: { architect: 'claude-sonnet-5-5' } })); assert.equal(loadPolicy(path.join(t, 'mxapps')).models.architect, 'claude-sonnet-5-5', 'the project own file wins');
  assert.equal(execFileSync('node', [cli, 'stage-model', '3', '--type', 'mendix', '--root', path.join(t, 'mxapps')], { encoding: 'utf8' }).trim(), 'claude-sonnet-5-5');
});

test('review-config sets a whole preset and single roles; the model of a stage comes from its role; models and stage-model print them', () => {
  const d = tmp('cfg'); put(path.join(d, 'App.mpr'), 'mpr'); put(path.join(d, 'docs/progress/TRACE.md'), '| Req | Requirement | Acceptance | Model | Test |\n|---|---|---|---|---|\n');
  const run = (...a) => execFileSync('node', [cli, ...a], { cwd: d, encoding: 'utf8' });
  assert.equal(run('stage-model', '3').trim(), 'claude-opus-5-5'); assert.equal(run('stage-model', '5').trim(), '', 'the developer follows the task model by default');
  run('review-config', '--preset', 'economy', '--model', 'adversarial=claude-fable-5-2'); const pol = JSON.parse(fs.readFileSync(path.join(d, '.mxtox/review-policy.json'), 'utf8'));
  assert.equal(pol.models.correctness, 'claude-sonnet-5-5'); assert.equal(pol.models.adversarial, 'claude-fable-5-2', 'a single role on top of the preset'); assert.equal(pol.models.developer, '');
  assert.equal(run('stage-model', '4').trim(), 'claude-opus-5-5'); run('review-config', '--model', 'developer=claude-opus-5-5'); assert.equal(run('stage-model', 'D1').trim(), 'claude-opus-5-5'); assert.equal(run('stage-model', 'U').trim(), '', 'the manual has no role');
  assert.throws(() => run('review-config', '--preset', 'cheapest'), /Unknown preset/); assert.throws(() => run('review-config', '--model', 'architect=not a model'), /not a valid model id|Command failed/);
  const table = run('models'); assert.match(table, /architect\s+claude-opus-5-5\s+senior/); assert.match(table, /developer\s+claude-opus-5-5/);
  const json = JSON.parse(run('models', '--json')); assert.equal(json.roles.length, ROLES.length); assert.ok(json.roles.every(r => r.role && r.title));
});

test('stages 3 and 4 always check the specifications; stage 5 only for projects that have a COMPONENTS.md', () => {
  const d = project({ components: false, widget: false }); const L = layout(d, 'mendix');
  assert.ok(designSpecFindings(L, '3').some(f => f.rule === 'DSN001')); assert.ok(designSpecFindings(L, '4').some(f => f.rule === 'DSN001'));
  assert.deepEqual(designSpecFindings(L, '5'), [], 'a project from before these rules is not blocked retroactively');
  put(path.join(d, 'docs/design/COMPONENTS.md'), section('PG-02-recovery-planner.png', 'DelayWarning.RiskDetail')); assert.ok(designSpecFindings(L, '5').some(f => f.rule === 'DSN002'));
});
