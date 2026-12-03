import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { currentUserFlows, flowReportFile, verifyUserFlows } from '../lib/user-flows.mjs';
import { runGate, layout } from '../lib/gate.mjs';
import { stampReview } from '../lib/review.mjs';

const require = createRequire(import.meta.url);
const name = '[REQ-01] Open Settings from the workspace sidebar';
const missingName = '[REQ-02] See both messaging switches';
const trace = '| Req | Requirement | Acceptance | Model | Test |\n| --- | --- | --- | --- | --- |\n| REQ-01 | Settings | Start on the workspace and click sidebar Settings. | workspace/build.cjs | workspace/check.test.cjs |';

function fixture(t, type = 'generic') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mxtox-test-flow-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, text) => {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof text === 'string' ? text : JSON.stringify(text));
  };
  const stage = type === 'mendix' ? '6' : 'G';
  const state = type === 'mendix' ? '.icx/state.json' : '.agent/state.json';
  const traceFile = type === 'mendix' ? 'docs/progress/TRACE.md' : 'memory/TRACE.md';
  write(state, { stages: [{ id: stage, runs: 1, status: 'review' }] });
  write(traceFile, trace);
  write('workspace/build.cjs', 'exports.sidebar = true;');
  const flow = { id: 'REQ-01', entry: 'Workspace > sidebar > Settings', file: 'workspace/check.test.cjs', test: name };
  const contract = { build: ['workspace/build.cjs'], runner: { kind: 'node' }, flows: [flow] };
  return { root, write, contract, flow, stage, state, traceFile, run: options => verifyUserFlows(root, type, stage, options) };
}

test('a real Node check produces evidence and a new build or stage invalidates it', t => {
  const f = fixture(t);
  f.write('user-flows.json', f.contract);
  f.write(f.flow.file, `const test = require('node:test'); const assert = require('node:assert/strict'); test(${JSON.stringify(name)}, () => assert.ok(require('./build.cjs').sidebar));`);
  const result = f.run();
  assert.equal(result.status, 'passed', result.reason);
  assert.equal(result.flows[0].entry, f.flow.entry);
  assert.match(result.fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(currentUserFlows(f.root, 'generic', 'G').status, 'passed');
  assert.equal(currentUserFlows(f.root, 'generic', 'E1').status, 'awaiting');
  f.write(f.state, { stages: [{ id: f.stage, runs: 2, status: 'review' }] });
  assert.match(currentUserFlows(f.root, 'generic').reason, /stage has changed/);
  assert.equal(f.run().status, 'passed');
  f.write('workspace/build.cjs', 'exports.sidebar = false;');
  assert.match(currentUserFlows(f.root, 'generic').reason, /build.*changed/);
  const failed = f.run();
  assert.equal(failed.status, 'awaiting');
  assert.match(failed.reason, /REQ-01 failed/);
});

test('pass prose, skipped tests, missing tests and changed artifacts cannot verify a release', t => {
  const f = fixture(t);
  f.write('release/FINAL-TEST.md', '# Final test\n100 PASS, 0 FAIL');
  assert.match(f.run().reason, /user-flows.json/);
  f.write('user-flows.json', f.contract);
  f.write(f.flow.file, `require('node:test').skip(${JSON.stringify(name)}, () => {});`);
  assert.match(f.run().reason, /REQ-01 skipped/);
  f.write(f.flow.file, `require('node:test')(${JSON.stringify(missingName)}, () => {});`);
  assert.match(f.run().reason, /REQ-01 missing/);
  f.write(f.flow.file, `require('node:test')(${JSON.stringify(name)}, () => require('node:fs').appendFileSync('workspace/build.cjs', '// changed during the test'));`);
  assert.match(f.run().reason, /changed during verification/);
  assert.equal(JSON.parse(fs.readFileSync(flowReportFile(f.root, 'generic'))).status, 'awaiting');
  f.write(f.traceFile, `${trace}\n| REQ-02 | Switches | See both channel switches by name. | workspace/build.cjs | workspace/check.test.cjs |`);
  assert.match(f.run().reason, /each requirement/);
});

test('repeat gate checks reuse current test evidence while an explicit verification runs again', t => {
  const f = fixture(t);
  f.write('user-flows.json', f.contract);
  f.write(f.flow.file, `const test=require('node:test'); const assert=require('node:assert/strict');
test(${JSON.stringify(name)}, () => { require('node:fs').appendFileSync('.agent/runs.log','x'); assert.ok(require('./build.cjs').sidebar); });`);
  f.write('USER-GUIDE.md', 'Public user guide with instructions and examples. '.repeat(12));
  f.write('release/FINAL-TEST.md', '# End-to-end run\nPASS');
  f.write('release/RELEASE-NOTES.md', 'Release contains the reviewed workspace with the requested settings entry.');
  const L = layout(f.root, 'generic');
  for (const [role, model] of [['correctness', 'claude-sonnet-5'], ['adversarial', 'claude-opus-5'], ['security', 'claude-sonnet-5-5']]) {
    stampReview({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, role, model, reviewer: role, verdict: 'PASS' });
  }
  const gate = () => runGate({ root: f.root, type: 'generic', stage: 'G', userFlows: true });
  assert.equal(gate().status, 'PASS');
  assert.equal(gate().status, 'PASS');
  const count = () => fs.readFileSync(path.join(f.root, '.agent/runs.log'), 'utf8');
  assert.equal(count(), 'x');
  assert.equal(f.run().status, 'passed');
  assert.equal(count(), 'xx');
});

test('a Mendix acceptance flow requires Playwright and a model from the project', t => {
  const f = fixture(t, 'mendix');
  f.write('user-flows.json', f.contract);
  assert.match(f.run().reason, /with Playwright/);
  f.write('playwright.config.mjs', 'export default {};');
  f.write(f.flow.file, '');
  f.write('user-flows.json', { ...f.contract, runner: { kind: 'playwright', config: 'playwright.config.mjs' }, flows: [{ ...f.flow, startPath: '/' }] });
  assert.match(f.run().reason, /\.mpr/);
});

test('a change round must map the saved request to a passing user flow', t => {
  const f = fixture(t);
  const stage = 'E2';
  f.write(f.state, { stages: [{ id: stage, runs: 1, status: 'review' }] });
  f.write('.agent/rounds/E2/CR-settings.md', 'Show the switch in sidebar Settings.');
  f.write('user-flows.json', f.contract);
  f.write(f.flow.file, `require('node:test')(${JSON.stringify(name)}, () => require('node:assert/strict').ok(require('./build.cjs').sidebar));`);
  assert.match(verifyUserFlows(f.root, 'generic', stage).reason, /Link E2 request CR-settings.md/);
  f.write('user-flows.json', { ...f.contract, changes: { E2: { 'CR-settings.md': ['REQ-01'] } } });
  const result = verifyUserFlows(f.root, 'generic', stage);
  assert.equal(result.status, 'passed', result.reason);
  f.write('.agent/rounds/E2/CR-settings.md', 'Show the switch in sidebar Settings and verify it persists after a reload.');
  assert.match(currentUserFlows(f.root, 'generic', stage).reason, /changed since/);
});

test('Stage 6 rechecks real browser entry and helper changes while stale reviews still block approval', { skip: process.env.MXTOX_BROWSER_TEST !== '1' }, async t => {
  const f = fixture(t, 'mendix');
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  const url = `http://127.0.0.1:${port}`;
  const api = JSON.stringify(require.resolve('@playwright/test'));
  const file = 'workspace/flow.spec.cjs';
  f.write('task.json', { domain: 'mendix' });
  f.write('Fixture.mpr', 'A placeholder model for this loopback browser fixture.');
  f.write('docs/progress/stage-6.md', 'Browser journeys exercise the delivered settings through the sidebar. '.repeat(5));
  f.write(f.traceFile, `${trace.replace('workspace/build.cjs | workspace/check.test.cjs', `Fixture.mpr | ${file}`)}\n| REQ-02 | Switches | See the LINE and Telegram channel switches. | Fixture.mpr | ${file} |`);
  f.write('.icx/review-policy.json', { stages: { mendix: { 6: ['correctness', 'adversarial', 'security'] } } });
  f.write('user-flows.json', {
    ...f.contract, build: ['Fixture.mpr', 'workspace/server.cjs', 'workspace/settings.html'], runner: { kind: 'playwright', config: 'playwright.config.cjs' },
    flows: [{ ...f.flow, file, startPath: '/login.html' }, { ...f.flow, id: 'REQ-02', test: missingName, file, startPath: '/login.html' }],
  });
  f.write('playwright.config.cjs', `module.exports = { testDir: './workspace', timeout: 20000, use: { baseURL: ${JSON.stringify(url)} }, webServer: { command: 'node workspace/server.cjs', url: ${JSON.stringify(url)}, reuseExistingServer: false } };`);
  f.write(file, `const {test,expect}=require(${api}); const openSettings = require('./login.cjs');
for (const title of ${JSON.stringify([name, missingName])}) test(title, async ({page}) => { await openSettings(page); await expect(page.getByRole('checkbox',{name:'Enable Telegram'})).toBeVisible({timeout:1200}); });`);
  const build = href => `const fs = require('node:fs'); const html = fs.readFileSync('workspace/settings.html'); require('node:http').createServer((req,res) => { res.setHeader('Content-Type','text/html'); res.end(req.url === '/login.html' ? '<nav><a href="${href}">Settings</a></nav>' : req.url === '/settings' ? html : '<h1>Workspace settings</h1>'); }).listen(${port}, '127.0.0.1');`;
  f.write('workspace/settings.html', '<h1>Workspace settings</h1><label><input type="checkbox">Enable Telegram</label>');
  f.write('workspace/server.cjs', build('/sidebar-settings'));
  f.write('workspace/login.cjs', "module.exports = page => page.goto('/settings');");
  const L = layout(f.root, 'mendix');
  for (const [role, model] of [['correctness', 'claude-sonnet-5'], ['adversarial', 'claude-opus-5'], ['security', 'claude-sonnet-5-5']]) {
    stampReview({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix, role, model, reviewer: role, verdict: 'PASS' });
  }
  const gate = () => runGate({ root: f.root, type: 'mendix', stage: '6', userFlows: true, minTests: 2, engine: true });
  const wrongEntry = gate();
  assert.equal(wrongEntry.retry.allowed, false);
  assert.match(wrongEntry.findings.at(-1).message, /2 required flows failed \(the first browser navigation was not \/login.html on the test server\)/);
  assert.equal(currentUserFlows(f.root, 'mendix').count, 2);
  f.write('workspace/login.cjs', "module.exports = async page => { await page.goto('/login.html'); await page.getByRole('link',{name:'Settings'}).click(); };");
  assert.match(currentUserFlows(f.root, 'mendix').reason, /tests changed/);
  assert.match(f.run().reason, /2 required flows failed/);
  f.write('workspace/server.cjs', build('/settings'));
  const rechecked = gate();
  assert.equal(rechecked.status, 'FAIL');
  assert.deepEqual(rechecked.findings.map(finding => finding.rule), ['REV006', 'REV006', 'REV006']);
  assert.equal(currentUserFlows(f.root, 'mendix', '6').status, 'passed');
  f.write('workspace/login.cjs', "module.exports = page => page.goto('/settings');");
  assert.match(currentUserFlows(f.root, 'mendix').reason, /tests changed/);
});
