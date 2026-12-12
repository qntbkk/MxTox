import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stateDirName, statePath, migrateStateDir, STATE_DIR, LEGACY_STATE_DIR } from '../lib/paths.mjs';
import { layout } from '../lib/gate.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mxtox-paths-'));

test('state folder: new projects use .mxtox, old ones keep .icx until migrated, both present prefers .mxtox', () => {
  const d = tmp();
  assert.equal(stateDirName(d), STATE_DIR);
  fs.mkdirSync(path.join(d, LEGACY_STATE_DIR));
  assert.equal(stateDirName(d), LEGACY_STATE_DIR);
  assert.equal(layout(d, 'mendix').ledger, path.join(d, '.icx', 'ledger.jsonl'));
  fs.mkdirSync(path.join(d, STATE_DIR));
  assert.equal(stateDirName(d), STATE_DIR);
  assert.equal(statePath(d, 'state.json'), path.join(d, '.mxtox', 'state.json'));
  fs.rmSync(d, { recursive: true, force: true });
});

test('migrateStateDir renames .icx to .mxtox, keeps the files, and never merges two folders', () => {
  const d = tmp();
  assert.equal(migrateStateDir(d).migrated, false);
  fs.mkdirSync(path.join(d, '.icx/logs'), { recursive: true });
  fs.writeFileSync(path.join(d, '.icx/state.json'), '{"stages":[]}');
  const r = migrateStateDir(d);
  assert.equal(r.migrated, true);
  assert.ok(fs.existsSync(path.join(d, '.mxtox/state.json')) && fs.existsSync(path.join(d, '.mxtox/logs')));
  assert.ok(!fs.existsSync(path.join(d, '.icx')));
  fs.mkdirSync(path.join(d, '.icx'));
  const again = migrateStateDir(d);
  assert.equal(again.migrated, false);
  assert.match(again.reason, /already exists/);
  assert.ok(fs.existsSync(path.join(d, '.icx')), 'the second folder is left alone');
  fs.rmSync(d, { recursive: true, force: true });
});
