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
/** Hash of the source files and Mendix models below the given dirs (names + content). */
export function treeHash(dirs, exclude = [], excludePrefix = []) {
  const h = crypto.createHash('sha256'); const skip = new Set(exclude.map(x => path.resolve(x)));
  for (const d of dirs) {
    const files = [...walkFiles(d, { max: 20000 }), ...walkFiles(d, { exts: new Set(['.mpr']), max: 128, maxFileSize: Infinity })]
      .filter(f => !skip.has(path.resolve(f)) && !excludePrefix.some(x => path.relative(d, f).split(path.sep).join('/').startsWith(x))).sort();
    for (const f of files) { h.update(path.relative(d, f).split(path.sep).join('/')); h.update('\0'); h.update(/\.mpr$/i.test(f) ? fs.readFileSync(f) : read(f).replace(/\r\n/g, '\n')); h.update('\0'); }
  }
  return h.digest('hex');
}

/** Review file of a role: the base file for 'correctness' (the original single review), REVIEW-<role>.md next to it otherwise. */
export function roleFile(file, role = 'correctness') {
  if (!role || role === 'correctness') return file;
  const safe = String(role).replace(/[^A-Za-z0-9_.-]/g, '_');
  return path.join(path.dirname(file), path.basename(file).replace(/(\.md)?$/, `-${safe}.md`));
}

export function stampReview({ file, traceFile, treeDirs, excludePrefix = [], reviewer, verdict, coverage = 'complete', blockers = 0, note = '', role = 'correctness', model = '' }) {
  const base = file; file = roleFile(base, role);
  if (!reviewer) throw new Error('--reviewer is required (the name of the reviewing subagent).');
  if (!['PASS', 'FAIL'].includes(verdict)) throw new Error('--verdict must be PASS or FAIL.');
  if (!['complete', 'partial'].includes(coverage)) throw new Error('--coverage must be complete or partial.');
  const text = ['# Delivery review', '', `Reviewer: ${reviewer}`, `Role: ${role}`, `Model: ${model || 'unknown'}`, `Verdict: ${verdict}`, `Coverage: ${coverage}`, `Blockers: ${Number(blockers) || 0}`,
    `Trace-hash: ${fileHash(traceFile)}`, `Tree-hash: ${treeHash(treeDirs, [base, ...allRoleFiles(base)], excludePrefix)}`, `Reviewed-at: ${new Date().toISOString()}`, '', '## Notes', '', note || '(none)', ''].join('\n');
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return text;
}

export function checkReview({ file, traceFile, treeDirs, excludePrefix = [], role = 'correctness' }) {
  const base = file; file = roleFile(base, role);
  const findings = []; const f = (rule, message) => findings.push({ rule, severity: 'error', file: path.basename(file), message });
  const out = () => findings;
  if (!fs.existsSync(file)) return [{ rule: 'REV000', severity: 'error', file: path.basename(file), message: `No ${role} review yet. Run the reviewer subagent for the role "${role}"; it finishes with \`mxtox review-stamp --role ${role}\`.` }];
  const t = read(file); const get = (k) => (t.match(new RegExp(`^${k}:\\s*(.+)$`, 'mi')) || [])[1]?.trim() || '';
  if (!get('Reviewer')) f('REV001', 'The review has no Reviewer line.');
  if (get('Verdict') !== 'PASS') f('REV002', `Review verdict is "${get('Verdict') || 'missing'}", not PASS. Fix what the review lists, then review again.`);
  if (get('Coverage') !== 'complete') f('REV003', 'The reviewer did not confirm that every sentence of the task is covered by a requirement (Coverage: complete).');
  if (Number(get('Blockers') || 1) !== 0) f('REV004', `The review lists ${get('Blockers') || '?'} blocker(s).`);
  if (get('Trace-hash') !== fileHash(traceFile)) f('REV005', 'The trace table changed after the review (stale review). Review again.');
  if (get('Tree-hash') !== treeHash(treeDirs, [base, ...allRoleFiles(base)], excludePrefix)) f('REV006', 'Deliverable files changed after the review (stale review). Review again.');
  return findings;
}

/** All review files that belong to a base review file (every role and module stamp): they never count as deliverables. */
export function allRoleFiles(base) {
  const dir = path.dirname(base); const stem = path.basename(base).replace(/\.md$/, '');
  try { return fs.readdirSync(dir).filter(n => n.startsWith(stem + '-') && n.endsWith('.md')).map(n => path.join(dir, n)); } catch { return []; }
}

const stampField = (file, k) => (read(file).match(new RegExp(`^${k}:\\s*(.+)$`, 'mi')) || [])[1]?.trim() || '';

/**
 * Multi-reviewer check. roles: every role needs its own fresh PASS stamp (hash-bound). minModels: the passing stamps must come
 * from at least that many DISTINCT models (one model reviewing alone shares its own blind spots). modules: Mendix stage 5,
 * every module needs a PASS stamp of the module reviewer (role module-<Name>).
 */
export function checkReviews({ file, traceFile, treeDirs, excludePrefix = [], roles = ['correctness'], minModels = 1, modules = [] }) {
  const findings = [];
  for (const role of roles) findings.push(...checkReview({ file, traceFile, treeDirs, excludePrefix, role }).map(x => ({ ...x, message: roles.length > 1 || role !== 'correctness' ? `[${role}] ${x.message}` : x.message })));
  if (minModels > 1) {
    const models = new Set(roles.map(r => stampField(roleFile(file, r), 'Model').toLowerCase()).filter(m => m && m !== 'unknown'));
    if (models.size < minModels) findings.push({ rule: 'REV007', severity: 'error', file: path.basename(file), message: `The reviews must come from at least ${minModels} different models (cross-review); found ${models.size} (${[...models].join(', ') || 'none recorded'}). Re-run a reviewer on another model (see review-policy.json).` });
  }
  for (const m of modules) {
    const mf = roleFile(file, `module-${m}`); const name = path.basename(mf);
    if (!fs.existsSync(mf)) { findings.push({ rule: 'REV008', severity: 'error', file: name, message: `Module ${m} has no module review. Run the module reviewer: \`mxtox review-stamp --role module-${m}\`.` }); continue; }
    if (stampField(mf, 'Verdict') !== 'PASS' || Number(stampField(mf, 'Blockers') || 1) !== 0) findings.push({ rule: 'REV009', severity: 'error', file: name, message: `The module review of ${m} is not a clean PASS. Fix the module and review it again.` });
  }
  return findings;
}
