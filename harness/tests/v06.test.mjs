import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configureReviews, loadPolicy, rolesFor, stagesFor } from '../lib/policy.mjs';
import { collect, renderMarkdown, renderHtml } from '../lib/dashboard.mjs';
import { runGate, layout } from '../lib/gate.mjs';
import { stampReview } from '../lib/review.mjs';
import { Ledger } from '../lib/ledger.mjs';
import { syncHarness } from '../lib/sync.mjs';
import { fileURLToPath } from 'node:url';

const harnessDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mxtox-v06-'));
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };

test('review-config: N reviewers, model per role, validation', () => {
  const d = tmp();
  const r = configureReviews({ root: d, reviews: 2, models: { cross: 'claude-opus-5-5' } });
  assert.equal(r.policy.reviews, 2); assert.deepEqual(r.policy.stages.generic.V, ['correctness', 'adversarial']); assert.equal(r.policy.models.cross, 'claude-opus-5-5');
  assert.deepEqual(loadPolicy(d).stages.generic.V, ['correctness', 'adversarial'], 'task override is read back');
  assert.deepEqual(stagesFor(1).mendix['6'], ['correctness']); assert.deepEqual(stagesFor(4).generic.V, ['correctness', 'adversarial', 'security', 'cross']);
  assert.throws(() => configureReviews({ root: d, reviews: 0 }), /1 to 4/);
  assert.throws(() => configureReviews({ root: d, models: { nobody: 'claude-x-1' } }), /Unknown role/);
  assert.throws(() => configureReviews({ root: d, models: { cross: 'bad id!' } }), /not a valid model id/);
});
test('one reviewer: the domain role is not added; default keeps the domain reviewer', () => {
  const d = tmp(); configureReviews({ root: d, reviews: 1 });
  assert.deepEqual(rolesFor(loadPolicy(d), 'generic', 'V', 'altair'), ['correctness']);
  assert.ok(rolesFor(loadPolicy(tmp()), 'generic', 'V', 'altair').includes('altair'));
});
test('gate V for an altair task asks for the altair reviewer and fails on a broken process', () => {
  const d = tmp(); const w = path.join(d, 'workspace');
  put(path.join(d, 'task.json'), '{"domain":"auto"}'); put(path.join(d, 'memory/PLAN.md'), 'x'.repeat(400));
  put(path.join(d, 'memory/TRACE.md'), '| Req | Requirement | Acceptance | Model | Test |\n|---|---|---|---|---|\n| REQ-01 | t | Given 3 bad rows the report lists exactly 3 rejects | workspace/p.rmp | workspace/tests/t.py::test_REQ_01 |\n');
  put(path.join(w, 'p.rmp'), '<process version="1"><operator class="process" name="P"><process><operator class="nope_op" name="A"/></process></operator></process>');
  put(path.join(w, 'tests/t.py'), 'def test_REQ_01():\n    assert True\n'); put(path.join(d, 'DELIVERY.md'), 'd'.repeat(300)); put(path.join(d, 'START.ps1'), '#');
  const res = runGate({ root: d, stage: 'V', type: 'generic', record: false });
  assert.equal(res.status, 'FAIL'); assert.ok(res.findings.some(f => f.rule === 'ALT004'));
  assert.ok(res.findings.some(f => /altair/.test(f.message) && f.rule.startsWith('REV')), 'altair review is required: ' + JSON.stringify(res.findings.map(f => f.rule + ' ' + f.message.slice(0, 60))));
});
test('dashboard: measured cost, rerun rate, cohorts; html and markdown render', () => {
  const root = tmp();
  put(path.join(root, 'A/task.json'), '{"domain":"altair"}'); put(path.join(root, 'A/.agent/cost-runs.csv'), 'utc,stage,input,output,cache_read,cache_write,usd\n2026-11-20T10:00:00Z,P,1,100,0,0,0.5\n2026-11-20T11:00:00Z,B,1,200,0,0,1.5\n2026-11-20T12:00:00Z,B,1,200,0,0,1.0\n');
  put(path.join(root, 'A/defects/_TEMPLATE.md'), 't'); put(path.join(root, 'A/defects/FB-1.md'), 'd');
  put(path.join(root, 'B/task.json'), '{"domain":"ml"}'); put(path.join(root, 'B/.agent/cost-runs.csv'), 'utc,stage,input,output,cache_read,cache_write,usd\n2026-11-29T10:00:00Z,P,1,100,0,0,0.25\n');
  const lg = new Ledger(path.join(root, 'B/.agent/ledger.jsonl')); lg.add({ type: 'gate', stage: 'V', status: 'FAIL', rules: ['X'] }); lg.add({ type: 'gate', stage: 'V', status: 'PASS', rules: [] });
  const d = collect(root); const a = d.rows.find(r => r.task === 'A'), b = d.rows.find(r => r.task === 'B');
  assert.equal(a.usd, 3); assert.equal(a.runs, 3); assert.equal(a.rerunRate, 0.33); assert.equal(a.operatorDefects, 1);
  assert.equal(b.gates.reworkRate, 0.5); assert.equal(d.cohorts.withGates.tasks, 1); assert.equal(d.cohorts.beforeGates.tasks, 1); assert.equal(d.totals.usd, 3.25);
  assert.match(renderMarkdown(d), /By domain/); assert.match(renderHtml(d), /<th scope="col">Domain/);
  assert.equal(collect(path.join(root, 'nothing')).rows.length, 0);
});
test('sync installs the cross and altair reviewers with their models filled in', () => {
  const t = tmp(); const w = syncHarness({ harnessDir, target: t, type: 'generic', version: 'x' });
  assert.ok(w.includes('.claude/agents/mxtox-cross-reviewer.md') && w.includes('.claude/agents/mxtox-altair-reviewer.md'));
  assert.match(fs.readFileSync(path.join(t, '.claude/agents/mxtox-cross-reviewer.md'), 'utf8'), /model: claude-fable-5-2/);
});
