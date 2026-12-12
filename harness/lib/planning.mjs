import fs from 'node:fs';
import path from 'node:path';
import { parseMatrix } from './matrix.mjs';

const MENDIX = {
  P: ['Outcome', 'Scope', 'Source documents'],
  '0': ['Priorities', 'Dependencies', 'Operator decisions'],
  '1': ['User workflows', 'Data and integrations', 'Risks'],
  '2': ['Requirement coverage', 'Acceptance scenarios'],
  '3': ['Design coverage', 'Roles and permissions', 'Failure handling', 'Visual design', 'Widgets'],
  '4': ['Build sequence', 'Dependencies and ownership', 'Verification plan'],
};
const GENERIC = ['Outcome and scope', 'Inputs and dependencies', 'Implementation sequence', 'Risks', 'Verification plan', 'Domain checks'];
const PROFILE = ['Kickoff', 'Triage', 'Analysis', 'Requirements', 'Design', 'Build plan'];
const read = file => { try { return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); } catch { return ''; } };
const informative = value => value.trim().replace(/^[\s|#>*_\-]+/, '').length >= 24 && !/^(?:n\/?a|none|tbd|todo|placeholder|same as above)[\s.!]*$/i.test(value.trim());

export function planningFindings(L, type, stage) {
  const mendix = type === 'mendix';
  const required = mendix ? MENDIX[stage] : stage === 'P' ? GENERIC : null;
  if (!required) return [];
  const file = mendix ? `docs/progress/stage-${stage}.md` : 'memory/PLAN.md';
  const sections = new Map();
  for (const part of read(path.join(L.root, file)).split(/^##[ \t]+/m).slice(1)) {
    const end = part.indexOf('\n');
    if (end >= 0) sections.set(part.slice(0, end).trim().toLowerCase(), part.slice(end + 1).trim());
  }
  const profile = !mendix && process.env.MXA_PROFILE_GATE === '1';
  const headings = profile ? [...required, ...PROFILE] : required;
  const out = headings.filter(heading => !informative(sections.get(heading.toLowerCase()) || '')).map(heading => ({
    rule: 'READY001', severity: 'error', file, message: `Add a specific ## ${heading} section. If it does not apply, explain why for this task.`,
  }));
  if (profile) {
    const { rows } = parseMatrix(read(L.trace));
    if (!rows.length) out.push({ rule: 'READY004', severity: 'error', file: 'memory/TRACE.md', message: 'Record the planned acceptance criteria as trace rows before building.' });
    try {
      const task = JSON.parse(read(path.join(L.root, 'task.json')));
      const plan = JSON.parse(read(path.join(L.root, '.agent/results/stage-P.json')));
      const known = ['altair', 'webapp', 'ml', 'dl', 'data', 'python', 'general'];
      const interviewed = (() => { try { return JSON.parse(read(path.join(L.root, 'MyMxTox/manifest.json'))).domain; } catch { return ''; } })();   // MyMxTox: the interview already classified the task
      if ((task.domain === 'auto' || !task.domain) && !known.includes(plan.domain) && !known.includes(interviewed)) {
        out.push({ rule: 'READY005', severity: 'error', file: '.agent/results/stage-P.json', message: 'Save the primary task type in the Plan result as domain.' });
      }
    } catch { /* The engine already checks whether the result exists and can be read. */ }
  }
  const coverage = mendix ? { '2': 'Requirement coverage', '3': 'Design coverage', '4': 'Verification plan' }[stage] : 'Verification plan';
  if (coverage && sections.has(coverage.toLowerCase())) {
    const details = sections.get(coverage.toLowerCase());
    const { rows } = parseMatrix(read(L.trace));
    const entries = details.split(/\r?\n/).filter(informative);
    for (const { id } of rows) {
      const token = new RegExp(`(?:^|[^A-Za-z0-9-])${id}(?:$|[^A-Za-z0-9-])`, 'i');
      if (!entries.some(line => token.test(line) && informative(line.replace(token, ' ')))) {
        out.push({ rule: 'READY002', severity: 'error', file, req: id, message: `## ${coverage} needs a concrete entry for ${id}.` });
      }
    }
  }
  if (mendix && stage === '4') {
    const buildPlan = 'docs/progress/build-plan.md';
    const modules = read(path.join(L.root, buildPlan)).split(/^##[ \t]+Module:[ \t]*/mi).slice(1);
    for (const module of modules) {
      const [name, ...lines] = module.split(/\r?\n/);
      if (!lines.some(informative)) out.push({ rule: 'READY003', severity: 'error', file: buildPlan, message: `Describe the work and expected evidence for module ${name.trim()}.` });
    }
  }
  return out;
}
