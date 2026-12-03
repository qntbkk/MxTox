// Review policy: which roles must review a stage, and which model each role uses. Read from harness/review-policy.json,
// overridable per task with <root>/.agent/review-policy.json (or .icx/). Defaults keep the gate usable if the file is missing.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT = { models: { correctness: 'claude-opus-5-5', adversarial: 'claude-fable-5-2', security: 'claude-sonnet-5-5', ml: 'claude-opus-5-5', data: 'claude-opus-5-5', ui: 'claude-sonnet-5-5', module: 'claude-opus-5-5', tests: 'claude-sonnet-5-5', cross: 'claude-fable-5-2', altair: 'claude-opus-5-5', design: 'claude-opus-5-5' },
  minDistinctModels: 2, domainRoles: { ml: 'ml', dl: 'ml', data: 'data', webapp: 'ui', altair: 'altair' }, stages: {}, perModuleReview: true, specFirstTests: true, designReview: true };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(String.fromCharCode(0xFEFF), '')); } catch { return null; } };

export function loadPolicy(root = '') {
  const base = readJson(path.join(here, '..', 'review-policy.json')) || {};
  const over = root ? (readJson(path.join(root, '.agent', 'review-policy.json')) || readJson(path.join(root, '.icx', 'review-policy.json')) || {}) : {};
  const p = { ...DEFAULT, ...base, ...over, models: { ...DEFAULT.models, ...(base.models || {}), ...(over.models || {}) } };
  return p;
}

/** Roles required for a stage (type generic|mendix, stage key as in the gate tables) plus the domain role of the task. */
export function rolesFor(policy, type, key, domain = '') {
  const roles = [...((policy.stages?.[type]?.[key]) || [])];
  if (roles.length && policy.reviews !== 1 && ['V', 'round'].includes(key) && type === 'generic') { const d = policy.domainRoles?.[String(domain).toLowerCase()]; if (d && !roles.includes(d)) roles.push(d); }
  return roles;
}

// ---- General cross-review configuration (0.6.0): how many reviewers, and which model each one runs on.
export const REVIEW_ORDER = ['correctness', 'adversarial', 'security', 'cross']; // the first N are used for N reviews
export const MAX_REVIEWS = REVIEW_ORDER.length;

/** Stage table for N reviewers. The user guide stage (G) always keeps one reviewer. */
export function stagesFor(n) {
  const r = REVIEW_ORDER.slice(0, n); const two = REVIEW_ORDER.slice(0, Math.min(n, 2));
  return { generic: { V: r, G: ['correctness'], round: two }, mendix: { '5': two, '6': r, round: two } };
}
/** Write the configuration. scope: a task root (override file) or null (the harness default file). Returns the new policy.
 *  models: { role: modelId }. reviews: 1..4. Unknown roles and empty ids are refused. */
export function configureReviews({ root = '', type = 'generic', reviews, models = {}, minDistinct }) {
  const file = root ? path.join(root, type === 'mendix' ? '.icx' : '.agent', 'review-policy.json') : path.join(here, '..', 'review-policy.json');
  const cur = readJson(file) || {}; const known = Object.keys(loadPolicy(root).models);
  const next = { ...cur, version: 1, models: { ...(cur.models || {}) } };
  for (const [role, id] of Object.entries(models)) {
    if (!known.includes(role)) throw new Error(`Unknown role "${role}". Roles: ${known.join(', ')}`);
    if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{2,80}$/.test(id)) throw new Error(`"${id}" is not a valid model id.`);
    next.models[role] = id;
  }
  if (reviews !== undefined) {
    const n = Number(reviews); if (!Number.isInteger(n) || n < 1 || n > MAX_REVIEWS) throw new Error(`reviews must be a whole number from 1 to ${MAX_REVIEWS}.`);
    next.reviews = n; next.stages = stagesFor(n);
  }
  if (minDistinct !== undefined) { const m = Number(minDistinct); if (!Number.isInteger(m) || m < 1) throw new Error('minDistinct must be a whole number >= 1.'); next.minDistinctModels = m; }
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(next, null, 2) + String.fromCharCode(10));
  return { file, policy: loadPolicy(root) };
}
