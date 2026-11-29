// Spec-first tests: after the tests are written from the acceptance sentences, `mxtox tests-lock` records a hash of every test
// file. Builders may add tests but may not weaken a locked one; changing or deleting it fails the gate until the change is
// recorded with `mxtox tests-unlock --reason ...` (the reason goes to the ledger and the lock is refreshed).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { walkFiles } from './lint.mjs';

const BOM = String.fromCharCode(0xFEFF);
const TEST_RE = /(^|\/)(tests?|__tests__|e2e)\/|\.(test|spec)\.[a-z]+$|(^|\/)test_[^/]*$/i;
const hashOf = (f) => crypto.createHash('sha256').update(fs.readFileSync(f, 'utf8').replace(BOM, '').replace(/\r\n/g, '\n')).digest('hex');

export function testFiles(dir) {
  return walkFiles(dir, { max: 20000 }).map(f => path.relative(dir, f).split(path.sep).join('/')).filter(r => TEST_RE.test(r) && !r.startsWith('tests/results/') && !r.startsWith('node_modules/')).sort();
}
export function lockTests({ dir, lockFile }) {
  const files = {}; for (const r of testFiles(dir)) files[r] = hashOf(path.join(dir, r));
  fs.mkdirSync(path.dirname(lockFile), { recursive: true }); fs.writeFileSync(lockFile, JSON.stringify({ lockedAt: new Date().toISOString(), files }, null, 2)); return Object.keys(files).length;
}
export function checkTestLock({ dir, lockFile }) {
  if (!fs.existsSync(lockFile)) return [];
  let lock; try { lock = JSON.parse(fs.readFileSync(lockFile, 'utf8')); } catch { return [{ rule: 'TST000', severity: 'error', file: path.basename(lockFile), message: 'The test lock file is not valid JSON.' }]; }
  const out = [];
  for (const [r, h] of Object.entries(lock.files || {})) {
    const f = path.join(dir, r);
    if (!fs.existsSync(f)) out.push({ rule: 'TST001', severity: 'error', file: r, message: `Locked test ${r} was deleted. Tests written from the acceptance sentences must not be removed; if the requirement changed, run \`mxtox tests-unlock --reason <why>\`.` });
    else if (hashOf(f) !== h) out.push({ rule: 'TST002', severity: 'error', file: r, message: `Locked test ${r} was changed after it was written from the spec. Fix the code, not the test; if the requirement changed, run \`mxtox tests-unlock --reason <why>\`.` });
  }
  return out;
}
