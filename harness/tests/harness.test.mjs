import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { traceCheck } from '../lib/trace.mjs';
import { autoLimit, resolveLimit, planLanes } from '../lib/limits.mjs';
import { learn, LearnStore, scoreCandidate } from '../lib/learn.mjs';
import { bump, changelogEntry, release } from '../lib/release.mjs';

const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `mxtox-${n}-`));
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };

function project(acRows) {
  const d = tmp('req');
  put(path.join(d, '01-business-requirements/BRD.md'), '| BR-01 | Raise tickets |\n| BR-02 | Assign tickets |\n');
  put(path.join(d, '02-functional-design/FDS.md'), '- FR-01 create ticket\n- FR-02 assign ticket\n');
  put(path.join(d, '09-acceptance/acceptance-criteria.md'), `| Id | Given | When | Then | Traces to |\n|---|---|---|---|---|\n${acRows}`);
  return d;
}
test('trace: PASS when every requirement has an acceptance criterion and evidence', () => {
  const d = project('| AC-01 | a | b | c | BR-01, FR-01 |\n| AC-02 | a | b | c | BR-02, FR-02 |\n');
  const ev = tmp('ev'); put(path.join(ev, 't.mjs'), '// AC-01 AC-02');
  const r = traceCheck(d, [ev]); assert.equal(r.status, 'PASS'); assert.equal(r.requirements, 4);
});
test('trace: FAIL names the requirement without acceptance', () => {
  const d = project('| AC-01 | a | b | c | BR-01, FR-01 |\n');
  const r = traceCheck(d); assert.equal(r.status, 'FAIL'); assert.deepEqual(r.missingAcceptance.sort(), ['BR-02', 'FR-02']);
});
test('trace: missing evidence fails, open question is PENDING, empty requirements fail', () => {
  const d = project('| AC-01 | a | b | c | BR-01, FR-01 |\n| AC-02 | a | b | c | BR-02, FR-02 |\n');
  const ev = tmp('ev2'); put(path.join(ev, 't.mjs'), '// AC-01 only');
  assert.deepEqual(traceCheck(d, [ev]).missingEvidence.sort(), ['BR-02', 'FR-02']);
  put(path.join(d, '01-business-requirements/BRD.md'), '| BR-01 | x |\n| BR-02 | y TBD |\n');
  assert.equal(traceCheck(d).status, 'PENDING');
  assert.equal(traceCheck(tmp('empty')).status, 'FAIL');
});
test('limits: auto from hardware, override capped, never below 1', () => {
  assert.equal(autoLimit(16, 32), 8); assert.equal(autoLimit(8, 16), 4); assert.equal(autoLimit(4, 6), 1); assert.equal(autoLimit(2, 2), 1);
  assert.deepEqual(resolveLimit('auto', { cpus: 8, totalMemGb: 16 }), { limit: 4, auto: 4, source: 'auto' });
  assert.equal(resolveLimit(6, { cpus: 8, totalMemGb: 16 }).limit, 6); assert.equal(resolveLimit(99, { cpus: 8, totalMemGb: 16 }).limit, 8);
  assert.equal(resolveLimit('x', { cpus: 8, totalMemGb: 16 }).source, 'auto');
});
test('lanes: modules spread over at most limit lanes, none lost', () => {
  const l = planLanes(['A', 'B', 'C', 'D', 'E'], 2); assert.equal(l.length, 2); assert.deepEqual(l.flatMap(x => x.owns).sort(), ['A', 'B', 'C', 'D', 'E']);
  assert.equal(planLanes([], 3)[0].owns[0], '*');
});
test('learn: reads new repos, skips unchanged ones on the next run, proposals need approval', async () => {
  const store = new LearnStore(tmp('learn')); let readmes = 0;
  const repo = { full_name: 'x/harness', pushed_at: '2026-11-01', description: 'agent harness with guardrails, rollback and benchmark', topics: ['mendix'], stargazers_count: 500, html_url: 'https://github.com/x/harness' };
  const fetchFn = async (url) => url.includes('/search/') ? { ok: true, status: 200, json: async () => ({ items: [repo] }) } : (readmes++, { ok: true, status: 200, text: async () => 'permission snapshot sandbox memory router' });
  const a = await learn({ store, queries: ['q'], fetchFn }); assert.equal(a.read, 1); assert.equal(a.proposals.length, 1);
  const b = await learn({ store, queries: ['q'], fetchFn }); assert.equal(b.read, 0); assert.equal(b.skippedUnchanged, 1); assert.equal(readmes, 1);
  const id = a.proposals[0]; assert.equal(store.proposals()[0].status, 'pending');
  store.setStatus(id, 'skipped'); assert.throws(() => store.setStatus(id, 'approved'), /already skipped/);
  repo.pushed_at = '2026-11-20'; assert.equal((await learn({ store, queries: ['q'], fetchFn })).read, 1); // update on an old repo is found
});
test('learn: budget stops reading, rate limit is reported not thrown', async () => {
  const store = new LearnStore(tmp('learn2'));
  const items = [1, 2, 3].map(i => ({ full_name: `r/${i}`, pushed_at: 'p', description: '', topics: [], stargazers_count: 0, html_url: '' }));
  const fetchFn = async (url) => url.includes('/search/') ? { ok: true, status: 200, json: async () => ({ items }) } : { ok: true, status: 200, text: async () => 'x'.repeat(400) };
  const r = await learn({ store, queries: ['q'], fetchFn, budgetTokens: 150 }); assert.equal(r.stopped, 'budget'); assert.equal(r.read, 2);
  const limited = await learn({ store: new LearnStore(tmp('learn3')), queries: ['q'], fetchFn: async () => ({ ok: false, status: 403 }) });
  assert.equal(limited.stopped, 'rate-limit');
  assert.ok(scoreCandidate('guardrail rollback snapshot', 0).score >= 30);
});
test('release: version bump, changelog, branch merged to main with a tag', () => {
  assert.equal(bump('1.2.3', 'minor'), '1.3.0'); assert.equal(bump('1.2.3', 'patch'), '1.2.4'); assert.equal(bump('1.2.3', 'major'), '2.0.0');
  assert.match(changelogEntry('# Changelog\n\n## 1.0.0 - x\n- a\n', '1.1.0', ['n'], '2026-01-01'), /^# Changelog\n\n## 1\.1\.0 - 2026-01-01\n- n\n\n## 1\.0\.0/);
  const d = tmp('rel'); const g = (...a) => execFileSync('git', a, { cwd: d, encoding: 'utf8' }).trim();
  g('init', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); put(path.join(d, 'VERSION'), '1.0.0\n'); put(path.join(d, 'f.txt'), 'a'); g('add', '-A'); g('commit', '-m', 'init');
  put(path.join(d, 'f.txt'), 'b'); // the change to release
  const r = release(d, 'minor', ['better gate']); assert.equal(r.to, '1.1.0');
  assert.equal(g('rev-parse', '--abbrev-ref', 'HEAD'), 'main'); assert.equal(fs.readFileSync(path.join(d, 'VERSION'), 'utf8').trim(), '1.1.0'); assert.equal(g('tag'), 'v1.1.0');
  assert.match(g('log', '--oneline', '-n', '1'), /Merge harness\/v1\.1\.0/);
});
