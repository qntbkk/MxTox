import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Ledger } from '../lib/ledger.mjs';
import { runGate, detectType } from '../lib/gate.mjs';
import { harnessInfo, resetProvenance, describeHarness, taskDomainOf, runManifest, recordManifest, mxcliVersionOf, modelsFor } from '../lib/provenance.mjs';
import { collectReport, renderMarkdown } from '../lib/stage-report.mjs';
import { ROLES, stageRole } from '../lib/roles.mjs';

// Provenance: a gate result, a ledger row and a stage report say WHICH harness (version, commit, uncommitted changes) and WHICH task domain
// judged the stage, and a run-manifest row says which tools and models were behind the run. Everything degrades to empty fields.
const tmp = (p = 'prov') => fs.mkdtempSync(path.join(os.tmpdir(), `mxtox-${p}-`));
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const here = path.dirname(fileURLToPath(import.meta.url));
const VERSION = fs.readFileSync(path.join(here, '..', '..', 'VERSION'), 'utf8').trim();
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

test('harnessInfo: version, commit and uncommitted changes of the harness repository, one git call per run', () => {
  const d = tmp('hi'); put(path.join(d, 'VERSION'), '1.2.3\n');
  git(d, 'init', '-q', '-b', 'main'); git(d, 'add', '.'); git(d, 'commit', '-q', '-m', 'v');
  const head = git(d, 'rev-parse', 'HEAD');
  resetProvenance();
  const clean = harnessInfo({ dir: d, fresh: true });
  assert.deepEqual(clean, { version: '1.2.3', sha: head, dirty: false });
  put(path.join(d, 'new-file.txt'), 'x');
  assert.equal(harnessInfo({ dir: d }).dirty, false, 'memoised for the run: no second git process');
  assert.equal(harnessInfo({ dir: d, fresh: true }).dirty, true, 'a new file counts as a change');
  assert.equal(describeHarness({ version: '1.2.3', sha: head, dirty: true }), `1.2.3 (commit ${head.slice(0, 7)}, uncommitted changes)`);
  assert.equal(describeHarness({ version: '', sha: '', dirty: null }), 'unknown');
  fs.rmSync(d, { recursive: true, force: true });
});

test('harnessInfo: a copy of the harness is never reported as the repository that happens to contain it; a broken git leaves the version', () => {
  const outer = tmp('outer'); git(outer, 'init', '-q', '-b', 'main');
  const copy = path.join(outer, 'MxTox-copy'); put(path.join(copy, 'VERSION'), '0.9.9');
  resetProvenance();
  assert.deepEqual(harnessInfo({ dir: copy, fresh: true }), { version: '0.9.9', sha: '', dirty: null });
  put(path.join(copy, '.git', 'HEAD'), 'ref: refs/heads/main');   // looks like a repository, git cannot read it
  assert.deepEqual(harnessInfo({ dir: copy, fresh: true, git: () => { throw new Error('git: not found'); } }), { version: '0.9.9', sha: '', dirty: null });
  assert.deepEqual(harnessInfo({ dir: path.join(outer, 'missing'), fresh: true }), { version: '', sha: '', dirty: null });
  fs.rmSync(outer, { recursive: true, force: true });
});

test('gate result and ledger row carry the harness {version, sha, dirty} and the task domain', () => {
  const d = tmp('gate'); put(path.join(d, 'task.json'), JSON.stringify({ task_name: 'T', domain: 'altair' }));
  resetProvenance();
  const r = runGate({ root: d, stage: 'P', type: 'generic' });
  assert.equal(r.harness.version, VERSION);
  assert.ok(['string'].includes(typeof r.harness.sha) && (r.harness.dirty === null || typeof r.harness.dirty === 'boolean'));
  assert.equal(r.domain, 'altair');
  const saved = JSON.parse(fs.readFileSync(path.join(d, '.agent/gates/stage-P.json'), 'utf8'));
  assert.deepEqual(saved.harness, r.harness); assert.equal(saved.domain, 'altair');
  const row = new Ledger(path.join(d, '.agent/ledger.jsonl')).all().find(e => e.type === 'gate');
  assert.deepEqual(row.harness, r.harness); assert.equal(row.domain, 'altair');
  // a task that declares no domain yet says so instead of guessing
  const g = tmp('gate2'); assert.equal(runGate({ root: g, stage: 'P', type: 'generic' }).domain, 'general');
});

test('run manifest: one ledger row per change of harness, tools or models, never one per gate', () => {
  const d = tmp('man'); resetProvenance();
  runGate({ root: d, stage: 'P', type: 'generic' }); runGate({ root: d, stage: 'P', type: 'generic' }); runGate({ root: d, stage: 'B', type: 'generic' });
  const rows = () => new Ledger(path.join(d, '.agent/ledger.jsonl')).all().filter(e => e.type === 'run-manifest');
  assert.equal(rows().length, 1);
  const first = rows()[0];
  assert.equal(first.harness.version, VERSION); assert.equal(first.domain, 'general'); assert.deepEqual(first.tools, {});
  assert.equal(typeof first.models.correctness, 'string');
  // a role that only exists for Mendix is not listed for a standard task
  assert.equal('architect' in first.models, false); assert.equal('designer' in first.models, false);
  const ledger = new Ledger(path.join(d, '.agent/ledger.jsonl'));
  const same = runManifest({ type: 'generic', domain: 'general', harness: first.harness, models: first.models });
  assert.equal(recordManifest(ledger, same), null);
  assert.ok(recordManifest(ledger, runManifest({ type: 'generic', domain: 'general', harness: { ...first.harness, version: '9.9.9' }, models: first.models })));
  assert.equal(rows().length, 2);
});

test('run manifest names mxcli and the toolkit only for a Mendix task: a standard task records no Mendix tool even when the environment has them', () => {
  const env = { MXA_MXCLI_VERSION: 'v0.35.0', MXA_MENDIX_TOOLKIT: `C:/tools/toolkits/mendix/versions/${'a'.repeat(40)}` };
  const h = { version: '1', sha: '', dirty: null };
  assert.deepEqual(runManifest({ type: 'mendix', domain: 'mendix', harness: h, env }).tools, { mxcli: 'v0.35.0', toolkit: 'a'.repeat(40) });
  assert.deepEqual(runManifest({ type: 'mendix', domain: 'mendix', harness: h, mxcli: 'C:/x/bin/v0.36.1/mxcli.exe', env: {} }).tools, { mxcli: 'v0.36.1' });
  assert.deepEqual(runManifest({ type: 'generic', domain: 'altair', harness: h, mxcli: 'C:/x/bin/v0.36.1/mxcli.exe', env }).tools, {});
  assert.equal(mxcliVersionOf('C:\\x\\bin\\v0.35.0\\mxcli.exe'), 'v0.35.0'); assert.equal(mxcliVersionOf('mxcli'), '');
  const generic = modelsFor('generic', { models: { developer: 'm1', architect: 'm2', ml: 'm3' } });
  assert.equal(generic.developer, 'm1'); assert.equal(generic.ml, 'm3'); assert.equal('architect' in generic, false);
  assert.equal(modelsFor('mendix', { models: { architect: 'm2' } }).architect, 'm2');
});

test('taskDomainOf: Mendix by type, else what task.json declares, "general" for none or auto', () => {
  const d = tmp('dom');
  assert.equal(taskDomainOf(d, 'mendix'), 'mendix'); assert.equal(taskDomainOf(d, 'generic'), 'general');
  put(path.join(d, 'task.json'), JSON.stringify({ domain: 'Auto' })); assert.equal(taskDomainOf(d, 'generic'), 'general');
  put(path.join(d, 'task.json'), JSON.stringify({ domain: 'ML' })); assert.equal(taskDomainOf(d, 'generic'), 'ml');
});

test('detectType trusts the declared task domain before it guesses from files', () => {
  const d = tmp('dt'); put(path.join(d, 'App.mpr'), 'x');
  assert.equal(detectType(d), 'mendix', 'no declaration: the .mpr decides, as before');
  put(path.join(d, 'task.json'), JSON.stringify({ domain: 'python' })); assert.equal(detectType(d), 'generic', 'a Python task that happens to contain a .mpr file is not a Mendix task');
  put(path.join(d, 'task.json'), JSON.stringify({ domain: 'auto' })); assert.equal(detectType(d), 'mendix');
  const m = tmp('dt2'); put(path.join(m, 'task.json'), JSON.stringify({ domain: 'mendix' })); assert.equal(detectType(m), 'mendix', 'declared Mendix needs no file to be believed');
  put(path.join(m, 'task.json'), '{ not json'); assert.equal(detectType(m), 'generic');
});

test('stage report: the harness version and the task domain are part of it', () => {
  const d = tmp('rep'); put(path.join(d, 'task.json'), JSON.stringify({ domain: 'python' })); resetProvenance();
  runGate({ root: d, stage: 'P', type: 'generic' });
  const data = collectReport({ root: d, type: 'generic', stage: 'P' });
  assert.equal(data.harness.version, VERSION); assert.equal(data.domain, 'python');
  const md = renderMarkdown(data);
  assert.ok(md.includes(`Judged by MxTox ${describeHarness(data.harness)}, task domain: python.`), md.split('\n').filter(l => /Judged/.test(l)).join('|'));
});

test('a role only runs stages of a task type it exists for (the plan stage of a standard task used to use the Mendix-only architect)', () => {
  assert.equal(stageRole('generic', 'P'), '');
  assert.equal(stageRole('mendix', '3'), 'architect'); assert.equal(stageRole('mendix', 'P'), 'analyst');
  for (const type of ['mendix', 'generic']) {
    for (const r of ROLES) for (const stage of r.main?.[type] || []) {
      const key = stageRole(type, stage);
      assert.ok(!key || ROLES.find(x => x.key === key).types.includes(type), `${type} stage ${stage} is run by ${key}, a role that does not exist for ${type}`);
    }
    for (const stage of ['P', '0', '1', '2', '3', '4', '5', '6', '7', 'B', 'V', 'U', 'G', 'D', 'E', 'D2', 'E3']) {
      const key = stageRole(type, stage);
      assert.ok(!key || ROLES.find(x => x.key === key).types.includes(type), `${type} stage ${stage} is run by ${key}, a role that does not exist for ${type}`);
    }
  }
});
