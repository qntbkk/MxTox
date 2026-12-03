import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { lintTree } from '../lib/lint.mjs';
const h = (x) => crypto.createHash('sha256').update(x).digest('hex');

const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mxtox-allow-'));
const sec = (r) => r.filter(f => f.rule === 'SEC001');
const res = (x) => Array.isArray(x) ? x : x.findings || x;

test('without an allow-list a credential-like value is flagged', () => {
  const d = mk();
  fs.writeFileSync(path.join(d, 'i18n.json'), '{"password":"Password"}');
  assert.equal(sec(res(lintTree(d))).length, 1);
});

test('an allow-list entry clears exactly its matched text, a second credential-like value on the same line is still flagged', () => {
  const d = mk();
  fs.writeFileSync(path.join(d, 'i18n.json'), '{"password":"Password","token":"abcdef123456"}');
  fs.writeFileSync(path.join(d, '.mxtox-lint-allow.json'), JSON.stringify([{ file: 'i18n.json', sha256: h('password":"Password"'), reason: 'translation label' }]));
  const f = sec(res(lintTree(d)));
  assert.equal(f.length, 1, 'only the unrelated value remains');
  assert.equal(f[0].file, 'i18n.json');
});

test('the allow-list is limited to its file and needs a reason', () => {
  const d = mk();
  fs.writeFileSync(path.join(d, 'a.json'), '{"password":"Password"}');
  fs.writeFileSync(path.join(d, 'b.json'), '{"password":"Password"}');
  fs.writeFileSync(path.join(d, '.mxtox-lint-allow.json'), JSON.stringify([{ file: 'a.json', sha256: h('password":"Password"'), reason: 'label' }]));
  assert.deepEqual(sec(res(lintTree(d))).map(x => x.file), ['b.json']);
  fs.writeFileSync(path.join(d, '.mxtox-lint-allow.json'), JSON.stringify([{ file: 'a.json', sha256: h('password":"Password"') }]));
  assert.equal(sec(res(lintTree(d))).length, 2, 'an entry without a reason is ignored');
});

test('two credential-like values on one line are both reported without an allow-list', () => {
  const d = mk();
  fs.writeFileSync(path.join(d, 'x.json'), '{"password":"Password","token":"abcdef123456"}');
  assert.equal(sec(res(lintTree(d))).length, 2);
});

test('stock Mendix login labels remain harmless after regeneration while new credentials still fail', () => {
  const d = mk();
  const file = path.join(d, 'deployment/web/js/login_i18n.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{"password":"Password"}');
  assert.equal(sec(lintTree(d, { type: 'mendix' })).length, 0);
  fs.writeFileSync(file, '{"password":"Password","token":"fixture-new-credential"}');
  assert.equal(sec(lintTree(d, { type: 'mendix' })).length, 1);
  fs.writeFileSync(file, '{"password":"unexpected-password"}');
  assert.equal(sec(lintTree(d, { type: 'mendix' })).length, 1);
});

test('a demo-user password in MDL is still an error and its message gives the Mendix fix; the constant pattern passes', () => {
  const d = mk(); fs.mkdirSync(path.join(d, 'mdlsource'));
  fs.writeFileSync(path.join(d, 'mdlsource/02-security.mdl'), "CREATE DEMO USER 'supervisor1' ( Password: 'Supervisor1!', UserRoles: (\"Supervisor\") );\n");
  const f = sec(lintTree(d, { type: 'mendix' }));
  assert.equal(f.length, 1); assert.equal(f[0].severity, 'error');
  assert.match(f[0].message, /String constant with an EMPTY default/); assert.match(f[0].message, /after-startup microflow/);
  fs.writeFileSync(path.join(d, 'mdlsource/02-security.mdl'), "CREATE CONSTANT Mod.\"CONST_DemoPassword\" (Type: String, DefaultValue: '');\n$U = CREATE System.\"User\" (\"Name\" = 'pm1', \"Password\" = @Mod.CONST_DemoPassword);\n");
  assert.equal(sec(lintTree(d, { type: 'mendix' })).length, 0);
});
