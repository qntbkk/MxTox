// Review policy: which roles must review a stage, and which model each role uses. Read from harness/review-policy.json,
// overridable per task with <root>/.agent/review-policy.json (or <state dir>/review-policy.json), and on top of that by
// models.json in the same places: the model per role as the MxAgentic app writes it from Settings -> Models (a team choice,
// kept apart from the per-task review settings so that neither overwrites the other). Defaults keep the gate usable if the
// files are missing; the defaults are the "balanced" preset of the role registry (roles.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateDirName } from './paths.mjs';
import { ROLE_KEYS, presetModels, roleOf, stageRole, PRESETS } from './roles.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT = { models: presetModels('balanced'),
  minDistinctModels: 2, domainRoles: { ml: 'ml', dl: 'ml', data: 'data', webapp: 'ui', altair: 'altair' }, stages: {}, perModuleReview: true, specFirstTests: true, designReview: true };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(String.fromCharCode(0xFEFF), '')); } catch { return null; } };

// <root>/.agent, then the state folder of <root>; a Mendix project sits in <task>/mxapps, whose parent holds the task's own .agent folder: the app writes the
// team's models.json there, because the project folder does not exist yet when the first job of a new task starts.
const taskFile = (root, name) => readJson(path.join(root, '.agent', name)) || readJson(path.join(root, stateDirName(root), name))
  || (path.basename(path.resolve(root)).toLowerCase() === 'mxapps' ? readJson(path.join(path.dirname(path.resolve(root)), '.agent', name)) : null) || null;

export function loadPolicy(root = '') {
  const base = readJson(path.join(here, '..', 'review-policy.json')) || {};
  const over = root ? (taskFile(root, 'review-policy.json') || {}) : {};
  const chosen = root ? (taskFile(root, 'models.json') || {}) : {};
  const p = { ...DEFAULT, ...base, ...over, models: { ...DEFAULT.models, ...(base.models || {}), ...(over.models || {}), ...(chosen.models || {}) } };
  return p;
}

/** The model that runs the main conversation of a stage ('' when the stage has no role: the task's own model is used). */
export function stageModel(policy, type, stage) {
  const role = stageRole(type, stage);
  return role ? String(policy.models?.[role] || '') : '';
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
export function configureReviews({ root = '', type = 'generic', reviews, models = {}, minDistinct, preset }) {
  if (preset !== undefined && !PRESETS.includes(preset)) throw new Error(`Unknown preset "${preset}". Presets: ${PRESETS.join(', ')}`);
  const file = root ? path.join(root, type === 'mendix' ? stateDirName(root) : '.agent', 'review-policy.json') : path.join(here, '..', 'review-policy.json');
  const cur = readJson(file) || {}; const known = [...new Set([...ROLE_KEYS, ...Object.keys(loadPolicy(root).models)])];
  const next = { ...cur, version: 1, models: { ...(cur.models || {}) } };
  if (preset !== undefined) models = { ...presetModels(preset), ...models };                       // a preset first, single --model choices on top
  for (const [role, id] of Object.entries(models)) {
    if (!known.includes(role)) throw new Error(`Unknown role "${role}". Roles: ${known.join(', ')}`);
    if (id === '' && roleOf(role)?.allowInherit) { next.models[role] = ''; continue; }      // "the model of the task"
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
