import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encodePng } from '../lib/png.mjs';
import { Ledger } from '../lib/ledger.mjs';
import { layout } from '../lib/gate.mjs';
import { stampReview } from '../lib/review.mjs';
import { collectReport, writeStageReport, writeHandoff, renderMarkdown } from '../lib/stage-report.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mxtox-report-'));
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const shot = (ground, accent, w = 600, h = 320) => { const px = new Uint8Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; let c = y < 12 ? accent : ground; if (y >= 40 && y < h - 20 && ((x >> 4) & 1) && ((y >> 4) & 1)) { const k = ground[0] + ground[1] + ground[2] > 384 ? -60 : 40; c = [Math.max(0, Math.min(255, ground[0] + k)), Math.max(0, Math.min(255, ground[1] + k)), Math.max(0, Math.min(255, ground[2] + k))]; } px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255; } return Buffer.from(encodePng(w, h, px)); };
const TRACE = '| Req | Requirement | Acceptance | Model | Test |\n|---|---|---|---|---|\n| REQ-01 | Orders open | Given a new order the status is Open | Orders.Order | tests/acc.mjs::AC-01 |\n| REQ-02 | Orders close | Given an open order it can be closed | Orders.Missing | tests/acc.mjs::AC-02 |\n';

function project() {
  const d = tmp();
  put(path.join(d, 'docs/progress/TRACE.md'), TRACE); put(path.join(d, 'mdl/o.mdl'), 'create entity Orders.Order;'); put(path.join(d, 'tests/acc.mjs'), '// AC-01 AC-02');
  put(path.join(d, 'docs/progress/stage-5.md'), 'Build notes. '.repeat(30)); put(path.join(d, 'docs/progress/build-plan.md'), '## Module: Orders\n## Widget: Graph\n');
  put(path.join(d, 'docs/design/DESIGN.md'), '## Screens\n| PG.png | Orders.Overview | User |\n'); put(path.join(d, 'source/documents/04-mockups/PG.png'), shot([13, 16, 53], [0, 224, 176]));
  put(path.join(d, 'docs/design/built/Overview-1440.png'), shot([246, 246, 243], [38, 74, 229]));
  put(path.join(d, '.mxtox/state.json'), JSON.stringify({ stages: [{ id: '5', name: 'Build (module by module)', status: 'review', runs: 2, cost_usd: 1.5, questions: [], summary: 'Done <b>everything</b>' }] }));
  put(path.join(d, '.mxtox/decisions.md'), '# Human decisions\n\n- 2026-12-04T03:48:04Z Stage P answers from operator via Web:\nQ1 yes\n\n- 2026-12-04T04:05:34Z Stage 1 approved.\n');
  put(path.join(d, '.mxtox/cost-runs.csv'), '"started","Stage","Kind","minutes","Turns","Input","CacheWrite","CacheRead","Output","usd","eur","Status","Log"\n"2026-12-04 10:30:06","5","start","7.9","21","1","1","1","1","1.1803","1.0268","success","a.jsonl"\n');
  new Ledger(path.join(d, '.mxtox/ledger.jsonl')).add({ type: 'exec', ok: true, script: 'a.mdl' });
  const L = layout(d, 'mendix'); stampReview({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix, reviewer: 'r', verdict: 'FAIL', coverage: 'partial', blockers: 2, role: 'correctness', model: 'claude-opus-5-5', note: 'REQ-02 has no model element <script>' });
  return d;
}

test('stage report: every check says who vouches, problems are named, nothing is trusted from the agent', () => {
  const d = project(); const data = collectReport({ root: d, type: 'mendix', stage: '5' });
  assert.equal(data.ready, false); assert.equal(data.stageName, 'Build (module by module)');
  const by = Object.fromEntries(data.checks.map(c => [c.label, c]));
  assert.equal(by['Requirement trace'].ok, false); assert.match(by['Requirement trace'].detail, /2 requirement/); assert.equal(by['Requirement trace'].by, 'code');
  assert.equal(by['Looks like the design'].ok, false); assert.equal(by['Independent reviews'].by, 'reviewer'); assert.equal(by['Independent reviews'].ok, false);
  assert.equal(data.trace.rows.find(r => r.id === 'REQ-02').problems.length > 0, true); assert.equal(data.trace.rows.find(r => r.id === 'REQ-01').problems.length, 0);
  assert.deepEqual(data.plan.modules, [{ name: 'Orders', review: 'none yet' }]);
  assert.equal(data.decisions.length, 2); assert.equal(data.cost.usd, 1.18); assert.equal(data.cost.minutes, 7.9);
  assert.equal(data.reviews[0].verdict, 'FAIL'); assert.equal(data.reviews[0].coverage, 'partial');
  fs.rmSync(d, { recursive: true, force: true });
});

test('stage report files: html is self-contained and escaped, markdown lists the problems, index and handoff are written', () => {
  const d = project(); const out = writeStageReport({ root: d, type: 'mendix', stage: '5', linkPrefix: 'mxapps/' });
  const html = fs.readFileSync(out.files.html, 'utf8'), md = fs.readFileSync(out.files.md, 'utf8');
  assert.match(html, /Evidence status: NOT READY/); assert.match(html, /data:image\/png;base64,/); assert.ok(!/<b>everything<\/b>/.test(html), 'agent text is escaped');
  assert.match(html, /file\?path=mxapps%2Fdocs%2Fprogress%2FTRACE\.md/); assert.match(md, /REQ-02: Model "Orders\.Missing"/); assert.match(md, /Does the built app look like the design/);
  assert.match(md, /ground colour is #f6f6f3 but the design's is #0d1035/);
  const idx = JSON.parse(fs.readFileSync(path.join(d, 'docs/progress/reports/index.json'), 'utf8')); assert.deepEqual(idx.reports.map(r => [r.stage, r.ready]), [['5', false]]);
  assert.ok(fs.existsSync(path.join(d, 'docs/progress/reports/design/Orders.Overview.png')));
  const h = writeHandoff({ root: d, type: 'mendix', stage: '5' }); const text = fs.readFileSync(h.file, 'utf8');
  assert.match(text, /NEW conversation/); assert.match(text, /Gate findings to fix/); assert.match(text, /Orders\.Overview: off-design/); assert.match(text, /correctness: FAIL, coverage partial, 2 blocker/);
  assert.match(renderMarkdown(out), /Who vouches/);
  fs.rmSync(d, { recursive: true, force: true });
});

test('CLI: design-compare reads the Mendix ledger by default, stage readiness counts only what the stage needs, and a broken report index never corrupts the gate JSON', async () => {
  const { spawnSync } = await import('node:child_process');
  const cli = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..', 'bin', 'mxtox.mjs');
  const d = project();
  // a model write that mentions the page, newer than the screenshot: the picture is stale
  put(path.join(d, 'mdlsource/page-overview.mdl'), 'CREATE PAGE Orders.Overview ();');
  const shotFile = path.join(d, 'docs/design/built/Overview-1440.png'); const old = new Date(Date.now() - 120000); fs.utimesSync(shotFile, old, old);
  new Ledger(path.join(d, '.mxtox/ledger.jsonl')).add({ type: 'exec', ok: true, script: 'page-overview.mdl' });
  const compare = spawnSync(process.execPath, [cli, 'design-compare', '--root', d], { encoding: 'utf8' });
  assert.equal(compare.status, 1); assert.match(compare.stdout, /STALE/); assert.match(compare.stdout, /DSG002/);
  // stage 0 has no trace, model check, design or reviews to show: it is READY when its gate passes
  put(path.join(d, 'docs/progress/stage-0.md'), 'Triage. '.repeat(40) + '\n## Priorities\nx\n## Dependencies\nx\n## Operator decisions\nx\n');
  assert.deepEqual(collectReport({ root: d, type: 'mendix', stage: '0' }).checks.map(c => c.label), ['Stage gate', 'Open defects']);
  // a damaged index of reports must neither stop the report nor spoil the JSON the engine parses
  put(path.join(d, 'docs/progress/reports/index.json'), '{"reports":{}}');
  const gate = spawnSync(process.execPath, [cli, 'gate', '5', '--root', d, '--type', 'mendix', '--engine', '--json'], { encoding: 'utf8' });
  assert.equal(gate.stderr, ''); const result = JSON.parse(gate.stdout); assert.equal(result.stage, '5');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, 'docs/progress/reports/index.json'), 'utf8')).reports.map(r => r.stage), ['5']);
  fs.rmSync(d, { recursive: true, force: true });
});
