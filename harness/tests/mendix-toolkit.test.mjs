import assert from 'node:assert/strict';
import { test } from 'node:test';
import { interpretToolkitGate } from '../lib/mendix-toolkit.mjs';

test('upstream advisory, waived and absent results never appear as successful checks', () => {
  const gate = (stage, code, text) => interpretToolkitGate(stage, { code, text }).status;
  assert.equal(gate('P', 0, 'Stage P (Kickoff): PASS — answers recorded'), 'PASS');
  assert.equal(gate('0', 0, 'Stage 0 (Triage): FAIL — sign-off absent'), 'FAIL');
  assert.equal(gate('1', 0, 'Stage 1 (Analysis): PENDING — no source report'), 'PENDING');
  assert.equal(gate('3', 0, 'Stage 3 (Design): WAIVED — skipped'), 'WAIVED');
  assert.equal(gate('6', 1, 'Stage 6 (Test): PASS — evidence present\nGate BLOCKED by unsynced BRD drift'), 'FAIL');
  assert.equal(gate('6', 0, 'toolkit disabled'), 'ERROR');
  assert.equal(gate('5', 2, 'Stage 5 (Build): MANUAL — look: 2 of 2 built pages accounted for'), 'MANUAL');
  assert.equal(gate('5', 2, 'Stage 5 (Build): MANUAL — look: 1 of 2 built pages never looked at'), 'FAIL');
  assert.equal(gate('build-ready', 0, 'BUILD-READY: PASS — all wiring checks passed'), 'PASS');
  assert.equal(gate('build-ready', 0, 'No result detected'), 'FAIL');
});

test('toolkit gate: a timeout says so and never reads as a toolkit verdict', () => {
  // MaintenanceTracker stage 3: the toolkit printed "Stage 3 (...): PASS" but was killed at 240 s, which read as an unexplained ERROR.
  const r = interpretToolkitGate('3', { code: null, timedOut: 10, text: 'Stage 3 (Architecture & Design): PASS · fine' });
  assert.equal(r.status, 'ERROR'); assert.match(r.detail, /stopped after 10 min.*Run the gate again/);
});
