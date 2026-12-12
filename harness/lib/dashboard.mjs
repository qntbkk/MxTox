// Cross-task dashboard: cost, rework and defects per task and per domain, measured from the files every task already
// writes (.agent/cost-runs.csv, .agent/ledger.jsonl or .icx/ledger.jsonl, defects/, enhancements/). Nothing is estimated:
// a number that cannot be measured is reported as null and said so. Tasks that have a gate ledger (MxTox 0.4.0+) are
// the "with gates" cohort; the others are the "before gates" cohort, so the effect of the harness can be compared.
import fs from 'node:fs';
import path from 'node:path';
import { Ledger } from './ledger.mjs';

const BOM = String.fromCharCode(0xFEFF);
const read = (f) => { try { return fs.readFileSync(f, 'utf8').replace(BOM, ''); } catch { return ''; } };
const round = (n, d = 2) => (n === null || n === undefined ? null : +Number(n).toFixed(d));

function costRows(file) {
  const lines = read(file).split(/\r?\n/).filter(Boolean); if (lines.length < 2) return [];
  const head = lines[0].split(',').map(s => s.trim());
  return lines.slice(1).map(l => { const c = l.split(','); const o = {}; head.forEach((h, i) => { o[h] = c[i]; }); return { utc: o.utc, stage: o.stage, usd: Number(o.usd) || 0, tokens: (Number(o.input) || 0) + (Number(o.output) || 0) }; });
}
function ledgerFiles(dir) {
  const out = []; for (const f of ['.agent/ledger.jsonl', '.mxtox/ledger.jsonl', '.icx/ledger.jsonl']) if (fs.existsSync(path.join(dir, f))) out.push(path.join(dir, f));
  try { for (const m of fs.readdirSync(path.join(dir, 'mxapps'))) { for (const sd of ['.mxtox', '.icx']) { const f = path.join(dir, 'mxapps', m, sd, 'ledger.jsonl'); if (fs.existsSync(f)) out.push(f); } } } catch { /* none */ }
  return out;
}
const countFiles = (d) => { try { return fs.readdirSync(d).filter(f => /\.md$/i.test(f) && !/^(?:readme|_)/i.test(f)).length; } catch { return 0; } };

export function collectTask(dir) {
  let tj = {}; try { tj = JSON.parse(read(path.join(dir, 'task.json'))); } catch { /* none */ }
  const cost = costRows(path.join(dir, '.agent', 'cost-runs.csv'));
  const stages = new Map(); for (const c of cost) stages.set(c.stage, (stages.get(c.stage) || 0) + 1);
  const runs = cost.length, distinct = stages.size;
  const lg = ledgerFiles(dir).map(f => new Ledger(f).summary());
  const gateRuns = lg.reduce((a, s) => a + s.gateRuns, 0), gateFails = lg.reduce((a, s) => a + s.gateFails, 0);
  const roundStages = [...stages.keys()].filter(s => /^[DE]\d+$/.test(s)).length;
  return { task: path.basename(dir), domain: String(tj.domain || (fs.existsSync(path.join(dir, 'mxapps')) ? 'mendix' : 'unknown')), runs, stagesRun: distinct,
    usd: round(cost.reduce((a, c) => a + c.usd, 0), 2), tokens: cost.reduce((a, c) => a + c.tokens, 0), firstRun: cost[0]?.utc || null,
    rerunRate: runs ? round((runs - distinct) / runs) : null, rounds: roundStages, operatorDefects: countFiles(path.join(dir, 'defects')), enhancements: countFiles(path.join(dir, 'enhancements')),
    gates: lg.length ? { runs: gateRuns, fails: gateFails, reworkRate: gateRuns ? round(gateFails / gateRuns) : null, openDefects: lg.reduce((a, s) => a + s.defects.open, 0), closedDefects: lg.reduce((a, s) => a + s.defects.closed, 0) } : null };
}
const avg = (a) => (a.length ? round(a.reduce((x, y) => x + y, 0) / a.length) : null);
function cohort(rows) {
  return { tasks: rows.length, usd: round(rows.reduce((a, r) => a + r.usd, 0)), avgUsdPerTask: avg(rows.map(r => r.usd)), avgRerunRate: avg(rows.filter(r => r.rerunRate !== null).map(r => r.rerunRate)),
    avgRounds: avg(rows.map(r => r.rounds)), avgOperatorDefects: avg(rows.map(r => r.operatorDefects)) };
}
export function collect(tasksDir) {
  let dirs = []; try { dirs = fs.readdirSync(tasksDir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => path.join(tasksDir, e.name)); } catch { /* none */ }
  const rows = dirs.filter(d => fs.existsSync(path.join(d, 'task.json')) || fs.existsSync(path.join(d, '.agent'))).map(collectTask).filter(r => r.runs > 0 || r.gates);
  const byDomain = {}; for (const r of rows) (byDomain[r.domain] ||= []).push(r);
  const withG = rows.filter(r => r.gates), without = rows.filter(r => !r.gates);
  return { generatedAt: new Date().toISOString(), tasksDir, totals: cohort(rows), byDomain: Object.fromEntries(Object.entries(byDomain).map(([k, v]) => [k, cohort(v)])),
    cohorts: { withGates: cohort(withG), beforeGates: cohort(without) }, rows,
    notes: ['Cost = sum of .agent/cost-runs.csv (measured by the engine from the model usage, USD at gateway prices).',
      'Rerun rate = (stage runs - distinct stages) / stage runs: how often a stage had to be run again.',
      'Review cost is not separable: reviewers run as subagents inside the stage and are included in the stage cost. To measure it, compare stage V cost with different settings (mxtox review-config --reviews 1 versus 3).',
      `Cohorts are small (${withG.length} with gates, ${without.length} before): treat differences as indications, not proof.`] };
}
const COH_HEAD = ['Cohort', 'Tasks', 'Avg USD/task', 'Avg rerun rate', 'Avg rounds', 'Avg operator defects'];
const DOM_HEAD = ['Domain', 'Tasks', 'USD', 'Avg USD/task', 'Avg rerun rate', 'Avg rounds', 'Avg operator defects'];
const ROW_HEAD = ['Task', 'Domain', 'Runs', 'USD', 'Rerun rate', 'Rounds', 'Op. defects', 'Gate runs', 'Gate rework', 'Open defects'];
const cohRow = ([k, c]) => [k, c.tasks, c.avgUsdPerTask, c.avgRerunRate, c.avgRounds, c.avgOperatorDefects];
const domRow = ([k, c]) => [k, c.tasks, c.usd, c.avgUsdPerTask, c.avgRerunRate, c.avgRounds, c.avgOperatorDefects];
const taskRow = (r) => [r.task, r.domain, r.runs, r.usd, r.rerunRate, r.rounds, r.operatorDefects, r.gates?.runs, r.gates?.reworkRate, r.gates?.openDefects];
const mdTable = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map(r => `| ${r.map(c => c ?? '-').join(' | ')} |`)].join('\n');
export function renderMarkdown(d) {
  return ['# MxTox dashboard', '', `Generated ${d.generatedAt} from ${d.tasksDir}`, '', '## Totals', '', `${d.totals.tasks} tasks, USD ${d.totals.usd}, average USD ${d.totals.avgUsdPerTask} per task, average rerun rate ${d.totals.avgRerunRate}.`, '',
    '## By domain', '', mdTable(DOM_HEAD, Object.entries(d.byDomain).map(domRow)), '', '## With gates vs before gates', '', mdTable(COH_HEAD, Object.entries(d.cohorts).map(cohRow)), '',
    '## Tasks', '', mdTable(ROW_HEAD, d.rows.map(taskRow)), '', '## Notes', '', ...d.notes.map(n => `- ${n}`), ''].join('\n');
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const htmlTable = (head, rows) => `<table><thead><tr>${head.map(h => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c ?? '-')}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
export function renderHtml(d) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MxTox dashboard</title>
<style>body{font:14px/1.5 system-ui,sans-serif;margin:24px;color:#1b2430;background:#fff}h1{font-size:22px}h2{font-size:16px;margin-top:28px}table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border:1px solid #cdd5df;padding:6px 8px;text-align:left}th{background:#eef2f7}.note{color:#44505e}</style></head><body>
<h1>MxTox dashboard</h1><p class="note">Generated ${esc(d.generatedAt)}. ${d.totals.tasks} tasks, USD ${d.totals.usd}.</p>
<h2>By domain</h2>${htmlTable(DOM_HEAD, Object.entries(d.byDomain).map(domRow))}
<h2>With gates vs before gates</h2>${htmlTable(COH_HEAD, Object.entries(d.cohorts).map(cohRow))}
<h2>Tasks</h2>${htmlTable(ROW_HEAD, d.rows.map(taskRow))}
<h2>Notes</h2><ul>${d.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul></body></html>`;
}
