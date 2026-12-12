// Review gate. A reviewer (a fresh-context read-only subagent) finishes by running `mxtox review-stamp`, which writes the
// review file with the SHA-256 of the trace table and of the deliverable tree at that moment. The gate accepts the
// review only while both hashes still match: any change after the review makes it stale and the work must be
// reviewed again. A hand-written "PASS" without matching hashes is rejected.
//
// Every stamp also leaves a list of the files it covered (review-trees/<hash>.json next to the review files). It cannot
// make a review pass; it only lets the gate NAME what changed ("stale: modules/X.mdl, theme/web/_a.scss") so that a
// reviewer re-checks the change instead of the whole project, and so that a generated file that sneaks into the hash is
// found in one look instead of costing a re-review of everything, again and again.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { walkFiles, TEXT_EXT } from './lint.mjs';

// A review covers what lint reads plus the stylesheet sources: a Mendix theme lives in .scss, and the design reviewer judges the look.
const REVIEW_EXT = new Set([...TEXT_EXT, '.scss', '.sass', '.less']);
const BOM = String.fromCharCode(0xFEFF);
const read = (f) => { try { return fs.readFileSync(f, 'utf8').replace(BOM, ''); } catch { return ''; } };
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function fileHash(f) { return fs.existsSync(f) ? sha(read(f).replace(/\r\n/g, '\n')) : 'missing'; }

/**
 * Roles whose stamp covers a part of the project only. The design-spec review judges documents; if it covered the whole tree, every line of
 * code written after it would make it stale and buy it again. include/exclude are path prefixes (relative to the project, forward slashes).
 */
export const ROLE_SCOPES = {
  specreview: {
    include: ['docs/design/', 'docs/progress/widget-plan.json', 'docs/progress/build-plan.md', 'architecture/blueprint.md', 'architecture/fit-gap.md'],
    exclude: ['docs/design/deviations.json', 'docs/design/built/'],
  },
};
export const scopeOf = (role) => ROLE_SCOPES[role] || null;

/** The deliverable files below the given dirs: one digest each, and the hash over all of them (names + content). scope: see ROLE_SCOPES. */
export function treeManifest(dirs, exclude = [], excludePrefix = [], scope = null) {
  const h = crypto.createHash('sha256'); const skip = new Set(exclude.map(x => path.resolve(x))); const files = {};
  for (const d of dirs) {
    // a folder whose every file would be excluded is not entered at all: (folder + '/') starts with the prefix, so every file below does too
    const prune = scope
      ? (rel) => { const dir = `${rel}/`; return (scope.exclude || []).some(x => dir.startsWith(x)) || !scope.include.some(x => x.startsWith(dir) || dir.startsWith(x)); }
      : excludePrefix.length ? (rel) => excludePrefix.some(x => `${rel}/`.startsWith(x)) : null;
    const keep = scope
      ? (rel) => scope.include.some(x => rel.startsWith(x)) && !(scope.exclude || []).some(x => rel.startsWith(x))
      : (rel) => !excludePrefix.some(x => rel.startsWith(x));
    const list = [...walkFiles(d, { exts: REVIEW_EXT, max: 20000, prune }), ...(scope ? [] : walkFiles(d, { exts: new Set(['.mpr']), max: 128, maxFileSize: Infinity, prune }))]
      .filter(f => !skip.has(path.resolve(f)) && keep(path.relative(d, f).split(path.sep).join('/'))).sort();
    for (const f of list) {
      const rel = path.relative(d, f).split(path.sep).join('/');
      const body = /\.mpr$/i.test(f) ? fs.readFileSync(f) : read(f).replace(/\r\n/g, '\n');
      h.update(rel); h.update('\0'); h.update(body); h.update('\0');
      files[rel] = crypto.createHash('sha256').update(body).digest('hex').slice(0, 12);
    }
  }
  return { hash: h.digest('hex'), files };
}
/** Hash of the source files and Mendix models below the given dirs (names + content). */
export function treeHash(dirs, exclude = [], excludePrefix = []) { return treeManifest(dirs, exclude, excludePrefix).hash; }

/** Review file of a role: the base file for 'correctness' (the original single review), REVIEW-<role>.md next to it otherwise. */
export function roleFile(file, role = 'correctness') {
  if (!role || role === 'correctness') return file;
  const safe = String(role).replace(/[^A-Za-z0-9_.-]/g, '_');
  return path.join(path.dirname(file), path.basename(file).replace(/(\.md)?$/, `-${safe}.md`));
}

// ---- the file lists behind the stamps -------------------------------------------------------------------------------------
const treesDir = (base) => path.join(path.dirname(base), 'review-trees');
const treeListFile = (base, hash) => path.join(treesDir(base), `${String(hash).slice(0, 16)}.json`);

function saveTreeList(base, m) {
  fs.mkdirSync(treesDir(base), { recursive: true });
  const file = treeListFile(base, m.hash); const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ hash: m.hash, at: new Date().toISOString(), files: m.files })); fs.renameSync(tmp, file);
}
/** Lists nobody refers to any more (every role was reviewed again on a newer tree) are removed, so the folder stays small. */
function pruneTreeLists(base) {
  const keep = new Set([base, ...allRoleFiles(base)].filter(f => fs.existsSync(f)).map(f => String(stampField(f, 'Tree-hash')).slice(0, 16)));
  try { for (const n of fs.readdirSync(treesDir(base))) if (/^[0-9a-f]{16}\.json$/.test(n) && !keep.has(n.slice(0, 16))) fs.rmSync(path.join(treesDir(base), n), { force: true }); } catch { /* best effort */ }
}
function loadTreeList(base, hash) {
  try { const j = JSON.parse(read(treeListFile(base, hash))); return j && j.hash === hash && j.files && typeof j.files === 'object' ? j.files : null; } catch { return null; }
}
/** What differs between the reviewed tree and the current one: { added, removed, changed } (sorted names), or null when unknown. */
export function diffFiles(before, after) {
  if (!before || !after) return null;
  const added = [], removed = [], changed = [];
  for (const [k, v] of Object.entries(after)) { if (!(k in before)) added.push(k); else if (before[k] !== v) changed.push(k); }
  for (const k of Object.keys(before)) if (!(k in after)) removed.push(k);
  return { added: added.sort(), removed: removed.sort(), changed: changed.sort() };
}
const names = (list, max = 5) => list.slice(0, max).join(', ') + (list.length > max ? `, +${list.length - max} more` : '');
export function describeDiff(d) {
  if (!d) return '';
  const parts = [['changed', d.changed], ['added', d.added], ['removed', d.removed]].filter(([, l]) => l.length).map(([w, l]) => `${l.length} ${w} (${names(l)})`);
  return parts.join('; ');
}

export function stampReview({ file, traceFile, treeDirs, excludePrefix = [], reviewer, verdict, coverage = 'complete', blockers = 0, note = '', role = 'correctness', model = '' }) {
  const base = file; file = roleFile(base, role);
  if (!reviewer) throw new Error('--reviewer is required (the name of the reviewing subagent).');
  if (!['PASS', 'FAIL'].includes(verdict)) throw new Error('--verdict must be PASS or FAIL.');
  if (!['complete', 'partial'].includes(coverage)) throw new Error('--coverage must be complete or partial.');
  const tree = treeManifest(treeDirs, [base, ...allRoleFiles(base)], excludePrefix, scopeOf(role));
  // The stamp of an empty folder (wrong --root or --type) would pass for a review of nothing and never match the real tree.
  if (!Object.keys(tree.files).length) throw new Error(`Nothing to review: no source files were found below ${treeDirs.join(', ')}. Check --root and --type (a Mendix project needs --type mendix, or run the command inside the project folder).`);
  const text =['# Delivery review', '', `Reviewer: ${reviewer}`, `Role: ${role}`, `Model: ${model || 'unknown'}`, `Verdict: ${verdict}`, `Coverage: ${coverage}`, `Blockers: ${Number(blockers) || 0}`,
    `Trace-hash: ${fileHash(traceFile)}`, `Tree-hash: ${tree.hash}`, `Reviewed-at: ${new Date().toISOString()}`, '', '## Notes', '', note || '(none)', ''].join('\n');
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text);
  try { saveTreeList(base, tree); pruneTreeLists(base); } catch { /* the list only explains a stale review; the stamp stands without it */ }
  return text;
}

// treeOf: optional memo so that several roles of one gate run share ONE walk of the tree (each walk reads and hashes every file).
// treeHashOf (older callers): the same memo returning only the hash.
export function checkReview({ file, traceFile, treeDirs, excludePrefix = [], role = 'correctness', treeOf = null, treeHashOf = null }) {
  const base = file; file = roleFile(base, role);
  const findings = []; const f = (rule, message) => findings.push({ rule, severity: 'error', file: path.basename(file), message });
  if (!fs.existsSync(file)) return [{ rule: 'REV000', severity: 'error', file: path.basename(file), message: `No ${role} review yet. Run the reviewer subagent for the role "${role}"; it finishes with \`mxtox review-stamp --role ${role}\`.` }];
  const t = read(file); const get = (k) => (t.match(new RegExp(`^${k}:\\s*(.+)$`, 'mi')) || [])[1]?.trim() || '';
  if (!get('Reviewer')) f('REV001', 'The review has no Reviewer line.');
  if (get('Verdict') !== 'PASS') f('REV002', `Review verdict is "${get('Verdict') || 'missing'}", not PASS. Fix what the review lists, then review again.`);
  if (get('Coverage') !== 'complete') f('REV003', 'The reviewer did not confirm that every sentence of the task is covered by a requirement (Coverage: complete). That is about the trace table (task sentence -> requirement), not about how many files the reviewer opened: add the missing requirement rows, or have the review written again with the real coverage.');
  if (Number(get('Blockers') || 1) !== 0) f('REV004', `The review lists ${get('Blockers') || '?'} blocker(s).`);
  if (get('Trace-hash') !== fileHash(traceFile)) f('REV005', 'The trace table changed after the review (stale review). Review again.');
  const scope = scopeOf(role);
  const current = scope ? treeManifest(treeDirs, [base, ...allRoleFiles(base)], excludePrefix, scope) : treeOf ? treeOf() : treeHashOf ? { hash: treeHashOf(), files: null } : treeManifest(treeDirs, [base, ...allRoleFiles(base)], excludePrefix);
  if (get('Tree-hash') !== current.hash) {
    const what = describeDiff(diffFiles(loadTreeList(base, get('Tree-hash')), current.files));
    f('REV006', `Deliverable files changed after the review (stale review)${what ? `: ${what}` : ''}. Review again${what ? ': the earlier findings and these files need a fresh look, not the whole project (`mxtox review-status` lists them)' : ''}.`);
  }
  return findings;
}

/** All review files that belong to a base review file (every role and module stamp): they never count as deliverables. */
export function allRoleFiles(base) {
  const dir = path.dirname(base); const stem = path.basename(base).replace(/\.md$/, '');
  try { return fs.readdirSync(dir).filter(n => n.startsWith(stem + '-') && n.endsWith('.md')).map(n => path.join(dir, n)); } catch { return []; }
}

const stampField = (file, k) => (read(file).match(new RegExp(`^${k}:\\s*(.+)$`, 'mi')) || [])[1]?.trim() || '';
/** What a stamp file says, or null when there is none: { role, model, verdict, coverage, blockers, reviewer, at, treeHash }. */
export function readStamp(file) {
  if (!fs.existsSync(file)) return null;
  return { role: stampField(file, 'Role') || 'correctness', model: stampField(file, 'Model'), verdict: stampField(file, 'Verdict'), coverage: stampField(file, 'Coverage'), blockers: Number(stampField(file, 'Blockers') || 0),
    reviewer: stampField(file, 'Reviewer'), at: stampField(file, 'Reviewed-at'), treeHash: stampField(file, 'Tree-hash') };
}

/**
 * Multi-reviewer check. roles: every role needs its own fresh PASS stamp (hash-bound). minModels: the passing stamps must come
 * from at least that many DISTINCT models (one model reviewing alone shares its own blind spots). modules: Mendix stage 5,
 * every module needs a PASS stamp of the module reviewer (role module-<Name>).
 */
export function checkReviews({ file, traceFile, treeDirs, excludePrefix = [], roles = ['correctness'], minModels = 1, modules = [] }) {
  const findings = []; let cached; const treeOf = () => (cached ??= treeManifest(treeDirs, [file, ...allRoleFiles(file)], excludePrefix));
  for (const role of roles) findings.push(...checkReview({ file, traceFile, treeDirs, excludePrefix, role, treeOf }).map(x => ({ ...x, message: roles.length > 1 || role !== 'correctness' ? `[${role}] ${x.message}` : x.message })));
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

/**
 * Where every review stands, for the reviewer and the builder to look at BEFORE paying for another review: which stamps are still
 * valid for the files as they are now, and for the others what changed since. A valid stamp must not be bought again.
 */
export function reviewStatus({ file, traceFile, treeDirs, excludePrefix = [] }) {
  const base = file; const stamps = [base, ...allRoleFiles(base)].filter(f => fs.existsSync(f));
  const full = treeManifest(treeDirs, stamps, excludePrefix); const trace = fileHash(traceFile); const scoped = new Map();
  return stamps.map(f => {
    const role = stampField(f, 'Role') || 'correctness'; const treeStamp = stampField(f, 'Tree-hash');
    const scope = scopeOf(role); if (scope && !scoped.has(role)) scoped.set(role, treeManifest(treeDirs, stamps, excludePrefix, scope));
    const current = scope ? scoped.get(role) : full;
    const traceChanged = stampField(f, 'Trace-hash') !== trace; const treeChanged = treeStamp !== current.hash;
    return { role, file: path.basename(f), model: stampField(f, 'Model'), verdict: stampField(f, 'Verdict'), coverage: stampField(f, 'Coverage'), blockers: Number(stampField(f, 'Blockers') || 0), at: stampField(f, 'Reviewed-at'),
      fresh: !traceChanged && !treeChanged, traceChanged, changes: treeChanged ? diffFiles(loadTreeList(base, treeStamp), current.files) : null };
  });
}
export function renderReviewStatus(rows) {
  if (!rows.length) return 'No review stamp yet: every role still has to be reviewed.';
  return rows.map(r => {
    const state = r.fresh ? 'FRESH (the files and the trace table are as reviewed: do not review this role again)' : `STALE${r.traceChanged ? ' (the trace table changed)' : ''}${r.changes ? ` - ${describeDiff(r.changes) || 'the file list changed in a way that cannot be named'}` : ' - what changed is not known (no file list for that stamp)'}`;
    return `${r.role} [${r.model || 'model unknown'}] ${r.verdict}, coverage ${r.coverage}, ${r.blockers} blocker(s), reviewed ${r.at || '?'}: ${state}`;
  }).join('\n');
}
