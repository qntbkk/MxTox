// TRACE007/TRACE008 cell parsing and the Mendix name corpus. Found on a live pilot (MaintenanceTracker, stage 5):
// commas inside a remark split one reference into three broken ones, prose around a correct name failed it, and a
// module role "existed" only because a lint baseline under .claude/ mentioned it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { checkMatrix, splitCell, resolveEntry, mendixCorpus, catalogNames, unquoteMdl } from '../lib/matrix.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mxtox-trace-'));
const put = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const HEAD = '| Req | Requirement | Acceptance | Model | Test |\n|---|---|---|---|---|\n';
const row = (id, model) => `| ${id} | something | Given a request the list shows it within one second | ${model} | tests/acc.mjs |\n`;

test('splitCell splits on ; , <br> but never inside brackets', () => {
  assert.deepEqual(splitCell('A.B (Data grid 2, filters, badge column)'), ['A.B (Data grid 2, filters, badge column)']);
  assert.deepEqual(splitCell('A.B, A.C (views, one query); x/y.md<br>A.D'), ['A.B', 'A.C (views, one query)', 'x/y.md', 'A.D']);
  assert.deepEqual(splitCell(''), []);
});

test('resolveEntry: remarks ignored, prose allowed, every reference must exist', () => {
  const d = tmp(); put(path.join(d, 'theme/web/main.scss'), '');
  const corpus = 'Shop.Order\nShop.Customer\nShop.Admin\nShop.Order_Overview';
  assert.equal(resolveEntry('Shop.Order_Overview (Data grid 2, filters)', [d], corpus).ok, true);
  assert.equal(resolveEntry('`Shop.Order` access rules for Shop.Admin and Shop.Customer', [d], corpus).ok, true);
  assert.equal(resolveEntry('module Shop', [d], corpus).ok, true);
  assert.equal(resolveEntry('theme/web/ (design tokens)', [d], corpus).ok, true);
  const one = resolveEntry('Shop.Order access rules for Shop.Ghost', [d], corpus);
  assert.equal(one.ok, false); assert.match(one.why, /Shop\.Ghost does not exist/); assert.doesNotMatch(one.why, /Shop\.Order\b/);
  assert.match(resolveEntry('module Other', [d], corpus).why, /module Other does not exist/);
  assert.match(resolveEntry('filters and badges', [d], corpus).why, /names no file path/);
  assert.equal(resolveEntry('e.g. the list', [d], corpus).ok, false);          // "e.g" is not a qualified name
  assert.match(resolveEntry('docs/manual/USER-MANUAL.md', [d], corpus).why, /does not exist/);
});

test('Mendix corpus: quoted MDL names count, agent tooling does not', () => {
  assert.equal(unquoteMdl('GRANT READ ON ENTITY "Shop"."Order" TO "Shop"."Admin"'), 'GRANT READ ON ENTITY Shop.Order TO Shop.Admin');
  const d = tmp();
  put(path.join(d, 'mdlsource/01-core.mdl'), 'CREATE MODULE ROLE "Shop"."Admin";\nCREATE PERSISTENT ENTITY "Shop"."Order" ();');
  put(path.join(d, '.claude/lint-baseline.json'), '{"Shop.Ghost": 1}');
  put(path.join(d, '.ai-context/notes.md'), 'Shop.Phantom');
  const c = mendixCorpus(d);
  assert.match(c, /Shop\.Admin/); assert.match(c, /Shop\.Order/);
  assert.doesNotMatch(c, /Shop\.Ghost/); assert.doesNotMatch(c, /Shop\.Phantom/);
  put(path.join(d, 'docs/progress/TRACE.md'), HEAD + row('REQ-01', 'Shop.Order') + row('REQ-02', 'Shop.Ghost'));
  put(path.join(d, 'tests/acc.mjs'), '');
  const f = checkMatrix(path.join(d, 'docs/progress/TRACE.md'), { level: 'build', roots: [d], mendixRoot: d }).findings;
  assert.deepEqual(f.map(x => `${x.rule} ${x.req}`), ['TRACE007 REQ-02']);
});

test('Mendix corpus uses the mxcli catalog when there is one', (t) => {
  let sqlite; try { sqlite = createRequire(import.meta.url)('node:sqlite'); } catch { t.skip('node:sqlite not available'); return; }
  const d = tmp(); fs.mkdirSync(path.join(d, '.mxcli'));
  const db = new sqlite.DatabaseSync(path.join(d, '.mxcli/catalog.db'));
  db.exec('CREATE TABLE objects (QualifiedName TEXT); CREATE TABLE role_mappings (ModuleRoleName TEXT);');
  db.exec("INSERT INTO objects VALUES ('Shop.Order_Overview'), ('Shop'); INSERT INTO role_mappings VALUES ('Shop.Admin');"); db.close();
  assert.deepEqual(catalogNames(d), ['Shop.Order_Overview', 'Shop', 'Shop.Admin']);
  put(path.join(d, 'mdlsource/02-new.mdl'), 'CREATE MICROFLOW "Shop"."ACT_New" ();');   // written after the last catalog refresh
  put(path.join(d, 'docs/notes.md'), 'Shop.OnlyInDocs');                               // docs are not the model
  const c = mendixCorpus(d);
  for (const n of ['Shop.Order_Overview', 'Shop.Admin', 'Shop.ACT_New']) assert.ok(c.includes(n), n);
  assert.ok(!c.includes('Shop.OnlyInDocs'));
});

test('live pilot regression: the MaintenanceTracker stage 5 cells give only the real gaps', () => {
  const d = tmp();
  put(path.join(d, 'mdlsource/01-core.mdl'), ['MaintenanceTracker.Request_Overview', 'MaintenanceTracker.DashboardKpi', 'MaintenanceTracker.RequestStatusCount',
    'MaintenanceTracker.MaintenanceRequest', '"MaintenanceTracker"."Technician"', '"MaintenanceTracker"."Supervisor"', 'MaintenanceTracker.Dashboard'].join('\n'));
  put(path.join(d, 'theme/web/main.scss'), ''); put(path.join(d, 'MaintenanceTracker.mpr'), ''); put(path.join(d, 'tests/acc.mjs'), '');
  put(path.join(d, 'docs/progress/TRACE.md'), HEAD
    + row('REQ-02', 'MaintenanceTracker.Request_Overview (Data grid 2, filters, badge column)')
    + row('REQ-08', 'MaintenanceTracker.DashboardKpi, MaintenanceTracker.RequestStatusCount (view entities, one query per figure)')
    + row('REQ-09', 'MaintenanceTracker.MaintenanceRequest access rules for MaintenanceTracker.Technician and MaintenanceTracker.Supervisor')
    + row('REQ-11', 'theme/web/ (design tokens), MaintenanceTracker.Dashboard, MaintenanceTracker.Request_Overview')
    + row('REQ-12', 'module MaintenanceTracker, MaintenanceTracker.Request_Overview, MaintenanceTracker.Dashboard')
    + row('REQ-13', 'MaintenanceTracker.mpr, docs/manual/USER-MANUAL.md, tests/results/acceptance.xml'));
  const f = checkMatrix(path.join(d, 'docs/progress/TRACE.md'), { level: 'build', roots: [d], mendixRoot: d }).findings;
  assert.deepEqual(f.map(x => x.message.replace(/ - .*/, '')), ['REQ-13: Model "docs/manual/USER-MANUAL.md"', 'REQ-13: Model "tests/results/acceptance.xml"']);
});
