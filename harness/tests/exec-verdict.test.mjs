// `mxtox exec` in toolkit mode reads bin/exec.sh's MXTK-RESULT line. Found on a live pilot (MaintenanceTracker,
// stage 5): four writes that were applied and verified with a lint rise were recorded as failed, so EXEC002 blocked the
// stage forever and told the agent to run the (already applied) scripts again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretExecResult } from '../lib/mdlexec.mjs';

const line = (v) => `...output...\nMXTK-RESULT exec ${v}\n  closing human line\n`;

test('a clean write is ok with exit 0', () => {
  const r = interpretExecResult(line('verdict=applied applied=yes verified=yes lint_new=0 exit=0'), 0);
  assert.equal(r.ok, true); assert.equal(r.code, 0); assert.equal(r.reason, '');
});

test('applied-lint (the live pilot line) is an applied write, exit 5, never "run it again"', () => {
  const r = interpretExecResult(line('verdict=applied-lint applied=yes verified=yes lint_new=4 exit=1'), 1);
  assert.equal(r.ok, true); assert.equal(r.code, 5); assert.equal(r.applied, 'yes'); assert.equal(r.lintNew, '4');
  assert.match(r.reason, /do NOT run this script again/); assert.match(r.reason, /4 new finding/);
});

test('every verdict that is not in the model, or uncertain, blocks with its own instruction', () => {
  const cases = {
    'verdict=restored applied=no verified=no lint_new=na exit=1': /model is unchanged\. Fix the script and run it again/,
    'verdict=refused applied=no verified=skipped lint_new=na exit=1': /model is unchanged/,
    'verdict=partial applied=partial verified=no lint_new=na exit=1': /Do NOT run this script again; write a follow-up/,
    'verdict=applied-unverified applied=yes verified=no lint_new=skipped exit=5': /verify-model\.sh/,
    'verdict=failed applied=unknown verified=no lint_new=na exit=1': /state is unknown/,
    'verdict=something-new applied=no verified=no lint_new=na exit=1': /something-new/,
  };
  for (const [v, why] of Object.entries(cases)) {
    const r = interpretExecResult(line(v), 1);
    assert.equal(r.ok, false, v); assert.match(r.reason, why, v); assert.notEqual(r.code, 0, v);
  }
});

test('no MXTK-RESULT line means no verdict, never success', () => {
  const r = interpretExecResult('set -e abort before a verdict', 0);
  assert.equal(r.ok, false); assert.equal(r.verdict, 'none'); assert.equal(r.code, 6);
});
