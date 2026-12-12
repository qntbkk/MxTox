import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { altairStructure, altairComparison, mlFindings, dlFindings, webappFindings, domainFindings, detectDomains, parseRmp, recordRepro } from '../lib/domain.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mxtox-dom-'));
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const rules = (f) => f.map(x => x.rule);
const RMP = (body = '', extra = '') => `<?xml version="1.0" encoding="UTF-8"?><process version="12.1.001"><context><input/><output/></context>
<operator activated="true" class="process" name="Process"><parameter key="random_seed" value="42"/>${extra}<process expanded="true">${body}</process></operator></process>`;
const op = (cls, name) => `<operator activated="true" class="${cls}" name="${name}"><parameter key="x" value="1"/></operator>`;

test('altair: a valid process passes, known and namespaced operators accepted', () => {
  const d = tmp(); const w = path.join(d, 'workspace');
  put(path.join(w, 'p.rmp'), RMP(op('read_csv', 'Read') + op('blending:set_role', 'Role') + '<connect from_op="Read" from_port="output" to_op="Role" to_port="example set input"/>'));
  assert.deepEqual(altairStructure(d, w), []);
});
test('altair: unknown operator, bad connection, duplicate name, absolute path, broken XML, missing seed', () => {
  const d = tmp(); const w = path.join(d, 'workspace');
  put(path.join(w, 'a.rmp'), RMP(op('read_csvv', 'Read')));
  put(path.join(w, 'b.rmp'), RMP(op('read_csv', 'Read') + '<connect from_op="Read" from_port="o" to_op="Ghost" to_port="i"/>'));
  put(path.join(w, 'c.rmp'), RMP(op('read_csv', 'Same') + op('write_csv', 'Same')));
  put(path.join(w, 'd.rmp'), RMP(op('read_csv', 'R'), '<parameter key="p" value="C:\\Users\\x\\data.csv"/>'));
  put(path.join(w, 'e.rmp'), '<process version="1"><operator class="process" name="P"></process>');
  put(path.join(w, 'f.rmp'), RMP(op('split_data', 'S')).replace('<parameter key="random_seed" value="42"/>', ''));
  const r = rules(altairStructure(d, w));
  for (const x of ['ALT004', 'ALT006', 'ALT005', 'ALT008', 'ALT002', 'ALT009']) assert.ok(r.includes(x), x);
});
test('altair: no .rmp at all fails; empty process fails', () => {
  const d = tmp(); fs.mkdirSync(path.join(d, 'workspace'), { recursive: true });
  assert.deepEqual(rules(altairStructure(d, path.join(d, 'workspace'))), ['ALT001']);
  put(path.join(d, 'workspace/e.rmp'), RMP(''));
  assert.deepEqual(rules(altairStructure(d, path.join(d, 'workspace'))), ['ALT007']);
});
test('altair: a deprecated core operator is a warning (once per class) with the replacement, never an error', () => {
  const d = tmp(); const w = path.join(d, 'workspace');
  put(path.join(w, 'p.rmp'), RMP(op('set_role', 'Role 1') + op('set_role', 'Role 2') + op('select_attributes', 'Pick') + op('random_forest', 'Forest') + op('blending:set_role', 'Modern') + op('read_csv', 'Read')));
  const found = altairStructure(d, w);
  assert.deepEqual(found.map(x => [x.rule, x.severity]), [['ALT015', 'warn'], ['ALT015', 'warn'], ['ALT015', 'warn']]);
  assert.ok(found[0].message.includes('"set_role" (Role 1)') && found[0].message.includes('Use "blending:set_role"'), found[0].message);
  assert.ok(found[1].message.includes('"select_attributes"') && found[1].message.includes('blending:select_attributes'));
  assert.ok(found[2].message.includes('"random_forest"') && found[2].message.includes('Search the installed operators'), 'no replacement named: say where to look');
  assert.ok(!found.some(x => x.severity === 'error'), 'a warning does not fail the gate');
  assert.ok(!found.some(x => x.message.includes('Modern') || x.message.includes('"read_csv"')), 'a qualified key and a current operator are fine');
});
test('altair: an unknown key is still an error, and every deprecated key is also a known core key', () => {
  const d = tmp(); const w = path.join(d, 'workspace');
  put(path.join(w, 'p.rmp'), RMP(op('gradient_boosted_trees', 'GBT')));
  assert.deepEqual(rules(altairStructure(d, w)), ['ALT004']);
  const data = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
  const core = new Set(JSON.parse(fs.readFileSync(path.join(data, 'altair-core-operators.json'), 'utf8')).operators);
  const dep = JSON.parse(fs.readFileSync(path.join(data, 'altair-deprecated-operators.json'), 'utf8'));
  assert.equal(dep.count, Object.keys(dep.deprecated).length);
  for (const k of Object.keys(dep.deprecated)) assert.ok(core.has(k), `${k} is deprecated but not a core key`);
  assert.doesNotMatch(JSON.stringify(dep), /[A-Za-z]:[\\/]|\/Users\/|\/home\//, 'the data file is public: no local path');
});
test('altair comparison: python original needs matching numbers', () => {
  const d = tmp(); const w = path.join(d, 'workspace');
  put(path.join(w, 'p.rmp'), RMP(op('read_csv', 'R'))); put(path.join(d, 'task/inputs/original.py'), 'print(1)');
  assert.deepEqual(rules(altairComparison(d, w)), ['ALT010']);
  const f = path.join(w, 'compare/altair-vs-python.json');
  put(f, JSON.stringify({ rows: [{ metric: 'acc', python: 0.9, altair: 0.8, tolerance: 0.01 }] })); assert.deepEqual(rules(altairComparison(d, w)), ['ALT013']);
  put(f, JSON.stringify({ rows: [{ metric: 'acc', python: 0.9, altair: 0.8999, tolerance: 0.2 }] })); assert.deepEqual(rules(altairComparison(d, w)), ['ALT012']);
  put(f, JSON.stringify({ rows: [{ metric: 'acc', python: 0.9, altair: null, tolerance: 0.01 }] })); assert.deepEqual(rules(altairComparison(d, w)), ['ALT011']);
  put(f, JSON.stringify({ rows: [{ metric: 'acc', python: 0.9, altair: 0.8999, tolerance: 0.01 }] })); assert.deepEqual(altairComparison(d, w), []);
  const old = new Date(Date.now() - 3600e3); fs.utimesSync(f, old, old); assert.deepEqual(rules(altairComparison(d, w)), ['ALT014']);
});
test('altair comparison: no python original means no requirement', () => {
  const d = tmp(); put(path.join(d, 'workspace/p.rmp'), RMP(op('read_csv', 'R'))); assert.deepEqual(altairComparison(d, path.join(d, 'workspace')), []);
});

const GOOD_ML = `import numpy as np
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler
from sklearn.dummy import DummyClassifier
from sklearn.linear_model import LogisticRegression
X_train, X_test, y_train, y_test = train_test_split(X, y, random_state=42)
scaler = StandardScaler()
Xs = scaler.fit_transform(X_train)
DummyClassifier().fit(Xs, y_train)
LogisticRegression().fit(Xs, y_train)
`;
test('ml: split-before-fit, baseline and seed pass', () => {
  const d = tmp(); put(path.join(d, 'workspace/m.py'), GOOD_ML);
  assert.deepEqual(mlFindings(d, path.join(d, 'workspace'), new Set(['ml'])), []);
});
test('ml: leakage before split, fit on full X, no split, no baseline, no seed', () => {
  const d = tmp(); const w = path.join(d, 'workspace');
  put(path.join(w, 'm.py'), 'from sklearn.model_selection import train_test_split\nfrom sklearn.preprocessing import StandardScaler\nscaler = StandardScaler()\nXs = scaler.fit_transform(X)\nX_train, X_test = train_test_split(Xs)\n');
  const r = rules(mlFindings(d, w, new Set(['ml'])));
  assert.ok(r.includes('ML001') && r.includes('ML003') && r.includes('ML004'));
  put(path.join(w, 'm.py'), 'from sklearn.linear_model import LogisticRegression\nLogisticRegression().fit(X, y)\n');
  assert.ok(rules(mlFindings(d, w, new Set(['ml']))).includes('ML002'));
  put(path.join(w, 'm.py'), 'from sklearn.preprocessing import StandardScaler\nfrom sklearn.model_selection import train_test_split\nX_train,X_test=train_test_split(X, random_state=1)\ns=StandardScaler()\ns.fit(X)  # mxtox-allow: demo\nbaseline = 1\n');
  assert.deepEqual(mlFindings(d, w, new Set(['ml'])), [], 'allow comment silences');
});
test('ml: fit in a Pipeline inside cross_val_score is fine', () => {
  const d = tmp(); put(path.join(d, 'workspace/m.py'), 'from sklearn.pipeline import make_pipeline\nfrom sklearn.model_selection import cross_val_score\nfrom sklearn.dummy import DummyClassifier\np=make_pipeline(StandardScaler(), LogisticRegression())\ncross_val_score(p, X, y, random_state=0)\n');
  assert.deepEqual(mlFindings(d, path.join(d, 'workspace'), new Set(['ml'])), []);
});
test('dl: seeds, determinism, pin, log, validation and a reproducibility record', () => {
  const d = tmp(); const w = path.join(d, 'workspace');
  put(path.join(w, 'train.py'), 'import torch\nval_loader = None\n');
  put(path.join(w, 'requirements.txt'), 'torch>=2\n');
  const r = rules(dlFindings(d, w)); for (const x of ['DL001', 'DL002', 'DL003', 'DL004', 'DL006']) assert.ok(r.includes(x), x);
  put(path.join(w, 'train.py'), 'import torch\ntorch.manual_seed(1)\ntorch.use_deterministic_algorithms(True)\nval_loader = None\n');
  put(path.join(w, 'requirements.txt'), 'torch==2.5.0\n'); put(path.join(w, 'results/history.csv'), 'epoch,loss\n1,0.5\n2,0.4\n');
  recordRepro(w, { metric: 'acc', values: '0.91,0.95', tolerance: 0.01 });
  assert.deepEqual(rules(dlFindings(d, w)), ['DL007']);
  recordRepro(w, { metric: 'acc', values: '0.91,0.912', tolerance: 0.01 });
  assert.deepEqual(dlFindings(d, w), []);
});
test('webapp: a11y and security findings, allow comment, tests and vendor ignored', () => {
  const d = tmp(); const w = path.join(d, 'workspace');
  put(path.join(w, 'index.html'), '<html><head></head><body><img src="a.png"><input name="q"><div onClick={go}>x</div></body></html>');
  put(path.join(w, 'src/a.js'), 'el.innerHTML = x;\nconst r = eval(code);\nres.set("Access-Control-Allow-Origin", "*")\ndb.query(`select * from t where id=${id}`)\n');
  put(path.join(w, 'tests/t.js'), 'el.innerHTML = x;'); put(path.join(w, 'static/vendor/lib.js'), 'el.innerHTML = x;');
  put(path.join(w, 'package.json'), '{}');
  const found = webappFindings(d, w); const r = rules(found);
  for (const x of ['WEB001', 'WEB002', 'WEB003', 'WEB004', 'WEB007', 'SEC001', 'SEC002', 'SEC003', 'SEC004', 'SEC010']) assert.ok(r.includes(x), x);
  assert.ok(!found.some(f => /tests|vendor/.test(f.file)));
  put(path.join(w, 'index.html'), '<html lang="en"><head><title>t</title></head><body><img src="a.png" alt="x"><label for="q">q</label><input id="q"></body></html>');
  put(path.join(w, 'src/a.js'), 'el.innerHTML = clean(x); // mxtox-allow: sanitized by clean()\n'); put(path.join(w, 'package-lock.json'), '{}');
  assert.deepEqual(webappFindings(d, w), []);
});
test('detectDomains: by files; empty tree has no findings; parser spots mismatched tags', () => {
  const d = tmp(); put(path.join(d, 'task.json'), '{"domain":"auto"}'); put(path.join(d, 'workspace/p.rmp'), RMP(op('read_csv', 'R')));
  put(path.join(d, 'workspace/m.py'), 'import torch\n');
  const s = detectDomains(d, path.join(d, 'workspace')); assert.ok(s.has('altair') && s.has('dl') && s.has('ml'));
  const e = tmp(); fs.mkdirSync(path.join(e, 'workspace')); assert.deepEqual(domainFindings(e, path.join(e, 'workspace')), []);
  assert.equal(parseRmp('<a><b></a>').issues.length, 1);
});
