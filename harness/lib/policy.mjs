// Review policy: which roles must review a stage, and which model each role uses. Read from harness/review-policy.json,
// overridable per task with <root>/.agent/review-policy.json (or .icx/). Defaults keep the gate usable if the file is missing.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT = { models: { correctness: 'claude-opus-5-5', adversarial: 'claude-fable-5-2', security: 'claude-sonnet-5-5', ml: 'claude-opus-5-5', data: 'claude-opus-5-5', ui: 'claude-sonnet-5-5', module: 'claude-opus-5-5', tests: 'claude-sonnet-5-5' },
  minDistinctModels: 2, domainRoles: { ml: 'ml', dl: 'ml', data: 'data', webapp: 'ui' }, stages: {}, perModuleReview: true, specFirstTests: true };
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
  if (roles.length && ['V', 'round'].includes(key) && type === 'generic') { const d = policy.domainRoles?.[String(domain).toLowerCase()]; if (d && !roles.includes(d)) roles.push(d); }
  return roles;
}
