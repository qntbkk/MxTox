import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import { currentUserFlows, flowReportFile, verifyUserFlows } from '../lib/user-flows.mjs';

// The recorded stamp (sizes and times of the delivery) differs after a touch, a copy or a checkout although the bytes are the
// same. Checking a delivery then hashed every file on every call, in every process, for ever, because nothing was written back.
// Now the verdict "same bytes" is remembered and the report gets the new stamp once.
const name = '[REQ-01] Open Settings from the workspace sidebar';
const trace = '| Req | Requirement | Acceptance | Model | Test |\n| --- | --- | --- | --- | --- |\n| REQ-01 | Settings | Start on the workspace and click sidebar Settings. | workspace/build.cjs | workspace/check.test.cjs |';

function passedDelivery(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mxtox-test-stamp-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, text) => {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof text === 'string' ? text : JSON.stringify(text));
  };
  write('.agent/state.json', { stages: [{ id: 'G', runs: 1, status: 'review' }] });
  write('memory/TRACE.md', trace);
  write('workspace/build.cjs', 'exports.sidebar = true;');
  write('workspace/check.test.cjs', `const test = require('node:test'); const assert = require('node:assert/strict'); test(${JSON.stringify(name)}, () => assert.ok(require('./build.cjs').sidebar));`);
  write('user-flows.json', { build: ['workspace/build.cjs'], runner: { kind: 'node' }, flows: [{ id: 'REQ-01', entry: 'Workspace > sidebar > Settings', file: 'workspace/check.test.cjs', test: name }] });
  const result = verifyUserFlows(root, 'generic', 'G');
  assert.equal(result.status, 'passed', result.reason);
  const build = path.join(fs.realpathSync(root), 'workspace/build.cjs');
  const report = () => JSON.parse(fs.readFileSync(flowReportFile(root, 'generic'), 'utf8'));
  const touch = () => { const later = new Date(Date.now() + 3000 + Math.floor(Math.random() * 1000)); fs.utimesSync(build, later, later); };
  /** Calls of fs.openSync on the build file: that is what hashing the delivery costs. */
  const opens = fn => { const spy = mock.method(fs, 'openSync'); try { const out = fn(); return { out, n: spy.mock.calls.filter(c => String(c.arguments[0]) === build).length }; } finally { spy.mock.restore(); } };
  return { root, write, build, report, touch, opens };
}
// A second copy of the module has its own in-process memory: what it saves is what the file holds.
const freshModule = () => import(`../lib/user-flows.mjs?copy=${Math.random()}`);

test('a touched build with the same bytes is hashed once; the report then holds the new stamp', async t => {
  const d = passedDelivery(t);
  const before = d.report().stamp;
  d.touch();
  const first = d.opens(() => currentUserFlows(d.root, 'generic'));
  assert.equal(first.out.status, 'passed');
  assert.ok(first.n >= 1, 'the first check after a touch compares the bytes');
  assert.notEqual(d.report().stamp, before, 'the new stamp is written to the report');
  assert.equal(first.out.stamp, d.report().stamp);
  assert.equal(d.opens(() => currentUserFlows(d.root, 'generic')).n, 0, 'the second check only looks at sizes and times');
  // another process (no in-memory verdicts) relies on the written stamp alone
  const other = await freshModule();
  const again = d.opens(() => other.currentUserFlows(d.root, 'generic'));
  assert.equal(again.out.status, 'passed');
  assert.equal(again.n, 0);
});

test('a build that really changed is still refused, and its verdict is hashed once per stamp, not on every call', t => {
  const d = passedDelivery(t);
  d.write('workspace/build.cjs', 'exports.sidebar = false;');
  const first = d.opens(() => currentUserFlows(d.root, 'generic'));
  assert.equal(first.out.status, 'awaiting');
  assert.match(first.out.reason, /build.*changed/);
  assert.ok(first.n >= 1);
  const second = d.opens(() => currentUserFlows(d.root, 'generic'));
  assert.equal(second.out.status, 'awaiting');
  assert.equal(second.n, 0, 'the same drifted stamp is not hashed again');
  d.write('workspace/build.cjs', 'exports.sidebar = true; // edited again');
  const third = d.opens(() => currentUserFlows(d.root, 'generic'));
  assert.equal(third.out.status, 'awaiting');
  assert.ok(third.n >= 1, 'a further change is looked at');
  assert.equal(d.report().status, 'passed', 'a refused delivery does not touch the recorded report');
  d.write('workspace/build.cjs', 'exports.sidebar = true;');
  d.touch();                                                              // the original bytes are back: accepted again, with a new stamp
  assert.equal(currentUserFlows(d.root, 'generic').status, 'passed');
});

test('a report that a new verification rewrote in the meantime is not overwritten', t => {
  const d = passedDelivery(t);
  d.touch();
  const file = flowReportFile(d.root, 'generic');
  const placeholder = { version: 1, stage: 'G', at: new Date().toISOString(), status: 'awaiting', reason: 'User-flow checks are running.' };
  const real = fs.openSync; let rewritten = false;
  const spy = mock.method(fs, 'openSync', (...args) => {
    if (!rewritten && String(args[0]) === d.build) { rewritten = true; fs.writeFileSync(file, JSON.stringify(placeholder, null, 2) + '\n'); }   // the engine starts a verification while we hash
    return real.apply(fs, args);
  });
  try { currentUserFlows(d.root, 'generic'); } finally { spy.mock.restore(); }
  assert.ok(rewritten, 'the hash ran');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), placeholder);
});

test('a report that cannot be written back does not break the check', t => {
  const d = passedDelivery(t);
  d.touch();
  const file = flowReportFile(d.root, 'generic');
  const rename = mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('read-only'), { code: 'EPERM' }); });
  try {
    const result = currentUserFlows(d.root, 'generic');
    assert.equal(result.status, 'passed');
  } finally { rename.mock.restore(); }
  assert.ok(fs.existsSync(file));
});
