// Installs the MxTox subagents and stage skills into a task folder or Mendix project (.claude/agents, .claude/skills),
// and for Mendix, when missing, .claude/layout-config.yaml (the MxTox lint rules are added only during MxTox's own lint runs).
// Only files whose name starts with "mxtox-" are written, so project-owned agents and skills are never touched. A file
// that still holds an unresolved {{PLACEHOLDER}} after substitution is refused (a half-generated agent is worse than none).
import fs from 'node:fs';
import path from 'node:path';
import { loadPolicy } from './policy.mjs';
import { installQualityFiles } from './mendix-quality.mjs';

const read = (f) => fs.readFileSync(f, 'utf8');

export function syncHarness({ harnessDir, target, type = 'generic', version = '' }) {
  const L = type === 'mendix' ? { trace: 'docs/progress/TRACE.md', review: 'docs/progress/REVIEW.md', work: '.' } : { trace: 'memory/TRACE.md', review: 'memory/REVIEW.md', work: 'workspace' };
  const cli = `node "${path.resolve(harnessDir, 'bin', 'mxtox.mjs').split(path.sep).join('/')}"`;
  const pol = loadPolicy(target); const models = Object.fromEntries(Object.entries(pol.models).map(([k, v]) => ['MODEL_' + k.toUpperCase(), v]));
  const vars = { ...models, MXTOX: cli, TYPE: type, TRACE: L.trace, REVIEW: L.review, WORK: L.work, VERSION: version };
  const fill = (t, f) => {
    const out = t.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));
    const left = out.match(/\{\{[A-Z_]+\}\}/g); if (left) throw new Error(`${path.basename(f)} has unresolved placeholders: ${[...new Set(left)].join(', ')}`);
    return out;
  };
  const written = [];
  const put = (rel, text) => { const p = path.join(target, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); written.push(rel.split(path.sep).join('/')); };
  const agentsDir = path.join(harnessDir, 'agents');
  for (const f of fs.existsSync(agentsDir) ? fs.readdirSync(agentsDir) : []) {
    if (!/^mxtox-.*\.md$/.test(f)) continue;
    if (type !== 'mendix' && /mendix/.test(f)) continue;
    put(path.join('.claude', 'agents', f), fill(read(path.join(agentsDir, f)), f));
  }
  const skillsDir = path.join(harnessDir, 'skills');
  for (const d of fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir, { withFileTypes: true }) : []) {
    if (!d.isDirectory() || !d.name.startsWith('mxtox-')) continue;
    if (type !== 'mendix' && /mendix/.test(d.name)) continue;
    const f = path.join(skillsDir, d.name, 'SKILL.md'); if (fs.existsSync(f)) put(path.join('.claude', 'skills', d.name, 'SKILL.md'), fill(read(f), f));
  }
  if (type === 'mendix') written.push(...installQualityFiles(target)); // layout style for mxcli
  put(path.join('.claude', 'mxtox.json'), JSON.stringify({ harness: path.resolve(harnessDir).split(path.sep).join('/'), version, type, maxGateAttempts: 3, reviewModels: pol.models, minDistinctModels: pol.minDistinctModels, trace: L.trace, review: L.review }, null, 2));
  return written;
}
