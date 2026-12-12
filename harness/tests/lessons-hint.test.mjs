import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runGate, renderGate, renderFeedback, knownFixes } from '../lib/gate.mjs';

// Known fixes: a failed rule shows the lessons of a shared knowledge base that are tagged with its id (no search needed).
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `mxtox-hint-${n}-`));
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const lesson = (id, domain, tags, doInstead) => `---\nid: ${id}\ndomain: ${domain}\ntags: [${tags.join(', ')}]\nseverity: medium\n---\n# Title of ${id}\n\n**Trigger:** when it happens.\n**Mistake:** it went wrong.\n**Root cause:** because.\n**Do instead:** ${doInstead}\n**Check:** it passes.\n`;
/** A generic task folder with no plan: stage P fails with ART001 (the plan is missing). */
const task = () => { const d = tmp('task'); put(path.join(d, 'task.json'), JSON.stringify({ task_name: 'Fixture', domain: 'general' })); return d; };
const kbWith = () => {
  const kb = tmp('kb');
  put(path.join(kb, 'lessons/general/LL-20261201-general-write-the-plan.md'), lesson('LL-20261201-general-write-the-plan', 'general', ['plan', 'art001'], 'Write memory/PLAN.md with the goal, the steps and the checks before you build anything.'));
  put(path.join(kb, 'inbox/general/LL-20261202-general-plan-too.md'), lesson('LL-20261202-general-plan-too', 'general', ['art001'], 'Keep the plan under version control.'));
  put(path.join(kb, 'inbox/mendix/LL-20261203-mendix-art001.md'), lesson('LL-20261203-mendix-art001', 'mendix', ['art001', 'mxq-conv021'], 'A Mendix-only fix that a generic task must never see.'));
  put(path.join(kb, 'lessons/general/LL-20261204-general-long.md'), lesson('LL-20261204-general-long', 'general', ['art002'], `${'Do this very specific thing and then check it. '.repeat(20)}`));
  put(path.join(kb, 'lessons/general/LL-20261205-general-untagged.md'), lesson('LL-20261205-general-untagged', 'general', ['plan'], 'Unrelated lesson without a rule tag.'));
  return kb;
};

test('a failed rule prints the known fixes of the lessons tagged with its id, confirmed lessons first', () => {
  const root = task(); const kb = kbWith();
  const res = runGate({ root, stage: 'P', type: 'generic', lessons: kb, record: false });
  assert.equal(res.status, 'FAIL');
  const art = res.findings.find(f => f.rule === 'ART001');
  assert.deepEqual(art.known.map(k => k.id), ['LL-20261201-general-write-the-plan', 'LL-20261202-general-plan-too']);
  assert.match(art.known[0].doInstead, /^Write memory\/PLAN\.md/);
  const text = renderGate(res);
  assert.match(text, /ART001[^\n]*\n  Known fix: LL-20261201-general-write-the-plan: Write memory\/PLAN\.md/);
  assert.match(renderFeedback(res), /Known fix: LL-20261201-general-write-the-plan/);
});

test('a Mendix lesson is not shown for a generic task, and no lessons folder means no hint', () => {
  const root = task(); const kb = kbWith();
  const art = runGate({ root, stage: 'P', type: 'generic', lessons: kb, record: false }).findings.find(f => f.rule === 'ART001');
  assert.ok(!art.known.some(k => k.id.includes('mendix')));
  const none = runGate({ root, stage: 'P', type: 'generic', record: false });
  assert.ok(none.findings.every(f => !f.known));
  assert.ok(!renderGate(none).includes('Known fix'));
  assert.ok(runGate({ root, stage: 'P', type: 'generic', lessons: path.join(kb, 'missing'), record: false }).findings.every(f => !f.known));
});

test('the Mendix prefix is optional in the tag, a hint is at most 300 characters, only errors get one', () => {
  const kb = kbWith();
  const findings = [
    { rule: 'MXQ-CONV021', severity: 'error', file: '', message: 'x' },
    { rule: 'ART002', severity: 'error', file: '', message: 'y' },
    { rule: 'ART001', severity: 'warning', file: '', message: 'z' },
    { rule: 'NOPE', severity: 'error', file: '', message: 'w' },
  ];
  knownFixes(findings, kb, 'mendix');
  assert.deepEqual(findings[0].known.map(k => k.id), ['LL-20261203-mendix-art001']);   // tag "mxq-conv021" matches the rule MXQ-CONV021 (inbox lesson)
  assert.ok(findings[1].known[0].doInstead.length <= 300); assert.ok(findings[1].known[0].doInstead.endsWith('...'));
  assert.equal(findings[2].known, undefined); assert.equal(findings[3].known, undefined);
  const tagged = [{ rule: 'CONV021', severity: 'error', file: '', message: 'v' }];
  knownFixes(tagged, kb, 'mendix'); assert.equal(tagged[0].known, undefined);          // the tag is "mxq-conv021", the rule "CONV021": no match the other way round
});

test('the lessons folder can also come from MXTOX_LESSONS_DIR', () => {
  const root = task(); const kb = kbWith();
  process.env.MXTOX_LESSONS_DIR = kb;
  try {
    const art = runGate({ root, stage: 'P', type: 'generic', record: false }).findings.find(f => f.rule === 'ART001');
    assert.ok(art.known.length >= 1);
  } finally { delete process.env.MXTOX_LESSONS_DIR; }
});
