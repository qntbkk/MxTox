// Installs the MxTox subagents and stage skills into a task folder or Mendix project (.claude/agents, .claude/skills),
// and for Mendix, when missing, .claude/layout-config.yaml (the MxTox lint rules are added only during MxTox's own lint runs).
// Only files whose name starts with "mxtox-" are written, so project-owned agents and skills are never touched. A file
// that still holds an unresolved {{PLACEHOLDER}} after substitution is refused (a half-generated agent is worse than none).
import fs from 'node:fs';
import path from 'node:path';
import { loadPolicy } from './policy.mjs';
import { installQualityFiles } from './mendix-quality.mjs';

const read = (f) => fs.readFileSync(f, 'utf8');
// Fallback for agent and skill files that carry no `domains:` key: Mendix files that say so only by their name.
const MENDIX_ONLY = new Set(['mxtox-widget-builder.md']);

// A file may name the task domains it is for in its front matter ("domains: mendix" or "domains: [altair, ml]"). Without the key it
// is for every domain. The key is removed on install: Claude Code only knows its own front matter keys.
const DOMAINS_LINE = /^domains:[ \t]*(.*?)[ \t]*\r?\n/m;
function frontMatter(text) { const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/); return m ? m[1] : ''; }
export function domainsOf(text) {
  const line = frontMatter(text).match(/^domains:[ \t]*(.*?)[ \t]*$/m)?.[1] || '';
  return line.replace(/[[\]]/g, '').split(/[,\s]+/).map(d => d.trim().toLowerCase()).filter(Boolean);
}
const withoutDomains = (text) => { const fm = text.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/); return fm ? fm[0].replace(DOMAINS_LINE, '') + text.slice(fm[0].length) : text; };
/** The domain of the target: Mendix by type, else what task.json declares ('general' when nothing is declared yet). */
function domainOfTarget(target, type) {
  if (type === 'mendix') return 'mendix';
  try { const d = String(JSON.parse(read(path.join(target, 'task.json'))).domain || '').trim().toLowerCase(); return !d || d === 'auto' ? 'general' : d; } catch { return 'general'; }
}
// Text that only one domain needs is kept apart from the core file: addenda/<domain>/agents/<file>.md and addenda/<domain>/skills/<name>.md
// are appended to the installed file of that name, for tasks of that domain only. A task of any other domain never gets the words.
function addendum(harnessDir, domain, kind, name) {
  const f = path.join(harnessDir, 'addenda', domain, kind, name); if (!fs.existsSync(f)) return '';
  return read(f).replace(/^﻿/, '').replace(/\s+$/, '');
}
const withAddendum = (core, extra) => { if (!extra) return core; const eol = core.includes('\r\n') ? '\r\n' : '\n'; return core.replace(/\s+$/, '') + eol + eol + extra.replace(/\r?\n/g, eol) + eol; };

export function syncHarness({ harnessDir, target, type = 'generic', version = '', domain = '' }) {
  domain = String(domain || domainOfTarget(target, type)).toLowerCase();
  const L = type === 'mendix' ? { trace: 'docs/progress/TRACE.md', review: 'docs/progress/REVIEW.md', work: '.' } : { trace: 'memory/TRACE.md', review: 'memory/REVIEW.md', work: 'workspace' };
  const cli = `node "${path.resolve(harnessDir, 'bin', 'mxtox.mjs').split(path.sep).join('/')}"`;
  // One MODEL_<ROLE> variable per role of the policy; an empty model ("the model of the task") becomes `inherit`, which Claude Code understands.
  const pol = loadPolicy(target); const models = Object.fromEntries(Object.entries(pol.models).map(([k, v]) => ['MODEL_' + k.toUpperCase(), v || 'inherit']));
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
    const text = read(path.join(agentsDir, f)), only = domainsOf(text);
    if (only.length ? !only.includes(domain) : domain !== 'mendix' && (/mendix/.test(f) || MENDIX_ONLY.has(f))) continue;
    put(path.join('.claude', 'agents', f), fill(withAddendum(withoutDomains(text), addendum(harnessDir, domain, 'agents', f)), f));
  }
  const skillsDir = path.join(harnessDir, 'skills');
  for (const d of fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir, { withFileTypes: true }) : []) {
    if (!d.isDirectory() || !d.name.startsWith('mxtox-')) continue;
    const f = path.join(skillsDir, d.name, 'SKILL.md'); if (!fs.existsSync(f)) continue;
    const text = read(f), only = domainsOf(text);
    if (only.length ? !only.includes(domain) : domain !== 'mendix' && /mendix/.test(d.name)) continue;
    put(path.join('.claude', 'skills', d.name, 'SKILL.md'), fill(withAddendum(withoutDomains(text), addendum(harnessDir, domain, 'skills', `${d.name}.md`)), f));
  }
  if (type === 'mendix') written.push(...installQualityFiles(target)); // layout style for mxcli
  put(path.join('.claude', 'mxtox.json'), JSON.stringify({ harness: path.resolve(harnessDir).split(path.sep).join('/'), version, type, domain, maxGateAttempts: 3, reviewModels: pol.models, minDistinctModels: pol.minDistinctModels, trace: L.trace, review: L.review }, null, 2));
  return written;
}
