// Review gate. A reviewer (a fresh-context read-only subagent) finishes by running `mxtox review-stamp`, which writes the
// review file with the SHA-256 of the trace table and of the deliverable tree at that moment. The gate accepts the
// review only while both hashes still match: any change after the review makes it stale and the work must be
// reviewed again. A hand-written "PASS" without matching hashes is rejected.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { walkFiles } from './lint.mjs';

const BOM = String.fromCharCode(0xFEFF);
const read = (f) => { try { return fs.readFileSync(f, 'utf8').replace(BOM, ''); } catch { return ''; } };
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function fileHash(f) { return fs.existsSync(f) ? sha(read(f).replace(/\r\n/g, '\n')) : 'missing'; }
/** Hash of the text files below the given dirs (names + content). The review file itself is excluded. */
export function treeHash(dirs, exclude = [], excludePrefix = []) {
  const h = crypto.createHash('sha256'); const skip = new Set(exclude.map(x => path.resolve(x)));
  for (const d of dirs) {
    const files = walkFiles(d, { max: 20000 }).filter(f => !skip.has(path.resolve(f)) && !excludePrefix.some(x => path.relative(d, f).split(path.sep).join('/').startsWith(x))).sort();
    for (const f of files) { h.update(path.relative(d, f).split(path.sep).join('/')); h.update('\0'); h.update(read(f).replace(/\r\n/g, '\n')); h.update('\0'); }
  }
  return h.digest('hex');
}

export function stampReview({ file, traceFile, treeDirs, excludePrefix = [], reviewer, verdict, coverage = 'complete', blockers = 0, note = '' }) {
  if (!reviewer) throw new Error('--reviewer is required (the name of the reviewing subagent).');
  if (!['PASS', 'FAIL'].includes(verdict)) throw new Error('--verdict must be PASS or FAIL.');
  if (!['complete', 'partial'].includes(coverage)) throw new Error('--coverage must be complete or partial.');
  const text = ['# Delivery review', '', `Reviewer: ${reviewer}`, `Verdict: ${verdict}`, `Coverage: ${coverage}`, `Blockers: ${Number(blockers) || 0}`,
    `Trace-hash: ${fileHash(traceFile)}`, `Tree-hash: ${treeHash(treeDirs, [file], excludePrefix)}`, `Reviewed-at: ${new Date().toISOString()}`, '', '## Notes', '', note || '(none)', ''].join('\n');
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return text;
}

export function checkReview({ file, traceFile, treeDirs, excludePrefix = [] }) {
  const findings = []; const f = (rule, message) => findings.push({ rule, severity: 'error', file: path.basename(file), message });
  if (!fs.existsSync(file)) return [{ rule: 'REV000', severity: 'error', file: path.basename(file), message: 'No review yet. Run the mxtox-delivery-reviewer subagent; it finishes with `mxtox review-stamp`.' }];
  const t = read(file); const get = (k) => (t.match(new RegExp(`^${k}:\\s*(.+)$`, 'mi')) || [])[1]?.trim() || '';
  if (!get('Reviewer')) f('REV001', 'The review has no Reviewer line.');
  if (get('Verdict') !== 'PASS') f('REV002', `Review verdict is "${get('Verdict') || 'missing'}", not PASS. Fix what the review lists, then review again.`);
  if (get('Coverage') !== 'complete') f('REV003', 'The reviewer did not confirm that every sentence of the task is covered by a requirement (Coverage: complete).');
  if (Number(get('Blockers') || 1) !== 0) f('REV004', `The review lists ${get('Blockers') || '?'} blocker(s).`);
  if (get('Trace-hash') !== fileHash(traceFile)) f('REV005', 'The trace table changed after the review (stale review). Review again.');
  if (get('Tree-hash') !== treeHash(treeDirs, [file], excludePrefix)) f('REV006', 'Deliverable files changed after the review (stale review). Review again.');
  return findings;
}
