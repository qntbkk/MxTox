// Stage evidence: one report per stage (HTML for the operator, Markdown for agents and diffs) that is GENERATED FROM FILES,
// the ledger and the checks, never written by the agent. Every section says who vouches for it:
//   code      a program read the files and checked them (names exist in the model, screenshots compared, hashes match)
//   reviewer  a reviewing model stamped it (hash-bound; stale as soon as the build changes)
//   agent     the building agent wrote it (kept visible, but not evidence by itself)
// docs/progress/reports/stage-<id>.html|md, index.json, and docs/progress/HANDOFF.md (the state of the world for a fresh session).
import fs from 'node:fs';
import path from 'node:path';
import { layout, runGate, stageKey } from './gate.mjs';
import { Ledger } from './ledger.mjs';
import { parseMatrix, checkMatrix } from './matrix.mjs';
import { checkReview, allRoleFiles, treeManifest } from './review.mjs';
import { designEvidence, REPORT_DIR } from './design-compare.mjs';
import { loadPolicy, rolesFor } from './policy.mjs';
import { statePath, stateDirName } from './paths.mjs';
import { readWidgetPlan } from './design-plan.mjs';
import { interviewEvidence } from './interview.mjs';
import { execFileSync } from 'node:child_process';
import { describeHarness, harnessInfo, taskDomainOf } from './provenance.mjs';

const BOM = String.fromCharCode(0xFEFF);
const read = (f) => { try { return fs.readFileSync(f, 'utf8').replace(BOM, ''); } catch { return ''; } };
const readJson = (f) => { try { return JSON.parse(read(f)); } catch { return null; } };
const slash = (p) => p.split(path.sep).join('/');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const short = (s, n = 160) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const NAMES = { mendix: { P: 'Kickoff', 0: 'Triage', 1: 'Analysis', 2: 'Requirements (BRD)', 3: 'Architecture and design', 4: 'Build plan', 5: 'Build (module by module)', 6: 'Test', U: 'User manual', M: 'Memory refresh', D: 'Defect round', E: 'Change round' }, generic: { I: 'Interview', P: 'Plan', B: 'Build', V: 'Verify', U: 'UI check', G: 'Guide' } };

function csv(text) {
  const lines = text.replace(BOM, '').split(/\r?\n/).filter(Boolean); if (lines.length < 2) return [];
  const split = (l) => { const out = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; };
  const head = split(lines[0]); return lines.slice(1).map(l => { const c = split(l); return Object.fromEntries(head.map((h, i) => [h, c[i]])); });
}
function parseStamp(file) {
  const t = read(file); const get = (k) => (t.match(new RegExp(`^${k}:\\s*(.+)$`, 'mi')) || [])[1]?.trim() || '';
  return { reviewer: get('Reviewer'), role: get('Role'), model: get('Model'), verdict: get('Verdict'), coverage: get('Coverage'), blockers: Number(get('Blockers') || 0), at: get('Reviewed-at'), note: (t.split(/^## Notes\s*$/m)[1] || '').trim() };
}
function decisions(root, type) {
  const text = read(type === 'mendix' ? statePath(root, 'decisions.md') : path.join(root, 'memory/decisions.md')); const out = [];
  for (const block of text.split(/^- (?=\d{4}-\d\d-\d\dT)/m).slice(1)) { const [first, ...rest] = block.split(/\r?\n/); const m = first.match(/^(\S+)\s+(.*)$/); if (m) out.push({ at: m[1], text: short([m[2], ...rest].join(' '), 320) }); }
  return out;
}
const git = (root, args) => { try { return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 15000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };

/** Everything the report says, as data. */
export function collectReport({ root, type = 'mendix', stage, gate = null, linkPrefix = '' }) {
  root = path.resolve(root); const L = layout(root, type); const ledger = new Ledger(L.ledger); const id = String(stage);
  const state = readJson(type === 'mendix' ? statePath(root, 'state.json') : path.join(root, '.agent/state.json')) || {};
  const rec = (state.stages || []).find(s => String(s.id) === id) || null;
  const gateFile = readJson(path.join(L.gates, `stage-${id}.json`));
  // A report made outside the engine's own gate run re-runs the gate now (without the model lint, which needs the mxcli path):
  // a stored result from an earlier day must never make a stage that fails today look fine.
  let gateSource = gate ? 'the gate run that wrote this report' : 'a gate re-run for this report (the model lint is only part of the engine run)';
  if (!gate) { try { gate = runGate({ root, stage: id, type, record: false }); } catch { gate = gateFile; gateSource = 'the last stored gate run'; } }
  const runs = csv(read(type === 'mendix' ? statePath(root, 'cost-runs.csv') : path.join(root, '.agent/cost-runs.csv'))).filter(r => String(r.Stage ?? r.stage) === id);
  const num = (v) => Number(String(v || '0').replace(',', '.')) || 0;
  const cost = { runs: runs.length, usd: +runs.reduce((a, r) => a + num(r.usd), 0).toFixed(2), eur: +runs.reduce((a, r) => a + num(r.eur), 0).toFixed(2), minutes: +runs.reduce((a, r) => a + num(r.minutes), 0).toFixed(1), first: runs[0]?.started || '', stateUsd: rec?.cost_usd ?? null };
  const stageStart = runs.length ? Date.parse(String(runs[0].started).replace(' ', 'T') + 'Z') - 12 * 3600 * 1000 : 0; // log times are local; the window below is only a filter
  // requirement trace
  const level = type === 'mendix' ? (['P', '0', '1', '2', '3', '4'].includes(id) ? 'plan' : id === '5' ? 'build' : 'full') : (id === 'P' || id === 'I' ? 'plan' : id === 'B' ? 'build' : 'full');
  const matrixRes = fs.existsSync(L.trace) ? checkMatrix(L.trace, type === 'mendix' ? { level, roots: L.roots, mendixRoot: L.root } : { level, roots: L.roots, modelDirs: [L.work] }) : { findings: [], rows: [] };
  const flows = readJson(path.join(type === 'mendix' ? path.dirname(L.ledger) : path.join(root, '.agent'), 'user-flow-result.json'));
  const flowById = new Map((flows?.flows || []).map(f => [f.id, f]));
  const problemsByReq = new Map(); for (const f of matrixRes.findings) if (f.req) problemsByReq.set(f.req, [...(problemsByReq.get(f.req) || []), f.message]);
  const trace = { level, total: matrixRes.rows.length, withProblems: problemsByReq.size, structural: matrixRes.findings.filter(f => !f.req).map(f => f.message),
    rows: matrixRes.rows.map(r => ({ id: r.id, text: short(r.text, 140), acceptance: short(r.acceptance, 180), model: short(r.model, 120), test: short(r.test, 120), problems: problemsByReq.get(r.id) || [], flow: flowById.get(r.id)?.status || '' })) };
  // reviews
  const base = L.review; const stampFiles = [base, ...allRoleFiles(base)].filter(f => fs.existsSync(f));
  let treeMemo; const treeOf = () => (treeMemo ??= treeManifest(L.treeDirs, [base, ...allRoleFiles(base)], L.excludePrefix));
  const reviews = stampFiles.map(f => { const s = parseStamp(f); const role = s.role || 'correctness'; const staleFindings = checkReview({ file: base, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix, role, treeOf }).filter(x => ['REV005', 'REV006'].includes(x.rule)); return { ...s, role, stale: staleFindings.length > 0, staleWhy: staleFindings.map(x => x.message).join(' '), file: slash(path.relative(root, f)) }; });
  // plan against built (Mendix)
  const plan = { modules: [], widgets: [] };
  if (type === 'mendix') {
    const bp = read(path.join(root, 'docs/progress/build-plan.md'));
    plan.modules = [...bp.matchAll(/^#+\s*Module:\s*([A-Za-z0-9_]+)/gmi)].map(m => { const r = reviews.find(x => x.role === `module-${m[1]}`); return { name: m[1], review: r ? `${r.verdict}${r.stale ? ' (stale)' : ''}` : 'none yet' }; });
    const wp = readWidgetPlan(root); const mpks = (() => { try { return fs.readdirSync(path.join(root, 'widgets')).filter(f => f.endsWith('.mpk')); } catch { return []; } })();
    plan.widgets = (wp.rows || []).map(w => ({ widget: w.widget, source: w.source, status: w.status, screens: (w.screens || []).join(', '), packaged: w.source === 'core' || w.status === 'dropped' ? '' : mpks.some(p => p.toLowerCase().includes(String(w.widget).replace(/[^A-Za-z0-9]/g, '').toLowerCase())) ? 'yes' : 'no' }));
  }
  // design evidence
  let design = null; if (type === 'mendix') { try { design = designEvidence(root, { ledger, compose: true }); if (design.applies) { design.pages.forEach(p => { p.image = p.comparison ? path.join(root, p.comparison) : ''; }); } } catch (e) { design = { applies: false, reason: e.message, pages: [] }; } }
  // model writes and checks
  const exec = ledger.all().filter(e => e.type === 'exec'); const verified = type === 'mendix' ? Object.fromEntries(read(path.join(root, '.claude/.model-verified')).split(/\r?\n/).map(l => l.match(/^(\w+):\s*(.*)$/)).filter(Boolean).map(m => [m[1], m[2]])) : {};
  const model = { writes: exec.length, failed: exec.filter(e => e.ok === false).length, verified: verified.state ? { state: verified.state, errors: verified.errors, source: verified.source, at: verified.at } : null };
  // gate history of this stage
  let interview = null; try { if (type === 'mendix' ? id === 'P' : id === 'I') interview = interviewEvidence(root, type); } catch { /* the report never fails on MyMxTox */ }   // MyMxTox: the interview of a task that has one
  const gates = ledger.all().filter(e => e.type === 'gate' && String(e.stage) === id); const ruleCounts = {}; for (const g of gates) for (const r of g.rules || []) ruleCounts[r] = (ruleCounts[r] || 0) + 1;
  const gateInfo = { source: gateSource, status: gate?.status || 'not run', attempt: gate?.attempt ?? 0, summary: gate?.summary || '', at: gate?.at || '', findings: (gate?.findings || []).map(f => ({ rule: f.rule, severity: f.severity, file: f.file || '', message: short(f.message, 420) })), history: { runs: gates.length, fails: gates.filter(g => g.status !== 'PASS').length, repeated: Object.entries(ruleCounts).sort((a, b) => b[1] - a[1]).slice(0, 6) } };
  // artifacts produced or changed in the project documents
  const roots = type === 'mendix' ? ['docs', 'architecture', 'analysis', 'design', 'tests/results', 'tests/evidence', 'tests/delivery', 'source/requirements.md'] : ['memory', 'workspace/results', 'release'];
  const artifacts = []; const walk = (rel) => { const abs = path.join(root, rel); let st; try { st = fs.statSync(abs); } catch { return; } if (st.isDirectory()) { if (/node_modules|\.git$|reports$/.test(rel)) return; try { for (const n of fs.readdirSync(abs)) walk(`${rel}/${n}`); } catch { /* ignore */ } } else if (/\.(md|html|json|xml|png|csv|txt)$/i.test(rel) && st.size > 0) artifacts.push({ file: rel, size: st.size, mtime: st.mtimeMs }); };
  for (const r of roots) walk(r);
  artifacts.sort((a, b) => b.mtime - a.mtime);
  const ownNote = artifacts.find(a => a.file.endsWith(`stage-${id}.md`));
  const decisionsList = decisions(root, type);
  const open = { questions: (rec?.questions || []).filter(Boolean), defects: ledger.openDefects(['blocker', 'high', 'medium', 'low']) };
  // the checks at the top: what is verified by whom
  const errors = gateInfo.findings.filter(f => f.severity === 'error').length;
  // Only the checks this stage is held to count: a triage or manual stage has no trace, model check or reviews to show.
  const key = stageKey(id);
  const needsTrace = type === 'mendix' ? ['2', '3', '4', '5', '6', 'round'].includes(key) : ['P', 'B', 'V', 'round'].includes(key);
  const needsModel = type === 'mendix' && ['5', '6', 'round'].includes(key);
  const needsDesign = type === 'mendix' && ['5', '6', 'round'].includes(key) && (design?.applies || design?.issues?.length);
  const needsReviews = type === 'mendix' ? ['5', '6', 'round'].includes(key) : ['V', 'G', 'round'].includes(key);
  let requiredRoles = [];
  if (needsReviews) {
    const pol = loadPolicy(root); requiredRoles = rolesFor(pol, type, key, ''); if (!requiredRoles.includes('correctness')) requiredRoles = ['correctness', ...requiredRoles];
    if (type === 'mendix' && ['5', '6'].includes(key) && pol.designReview !== false && fs.existsSync(path.join(root, 'docs/design/DESIGN.md')) && !requiredRoles.includes('design')) requiredRoles.push('design');
  }
  // module stamps are only judged on verdict and blockers (the gate does not hash them); the others must also be fresh and complete
  const reviewBad = [
    ...requiredRoles.filter(role => { const r = reviews.find(x => x.role === role); return !r || r.verdict !== 'PASS' || r.stale || r.coverage !== 'complete' || r.blockers > 0; }).map(role => role),
    ...plan.modules.filter(m => m.review !== 'PASS' && m.review !== 'PASS (stale)').map(m => `module-${m.name}`),
  ];
  const reviewTotal = requiredRoles.length + plan.modules.length;
  const designBad = (design?.pages || []).filter(p => !['ok', 'skipped', 'deviation'].includes(p.status) || (p.problems?.length && !p.deviation?.approved) || (p.blocking?.length && !p.deviation?.approved));
  const designIssues = (design?.issues || []).filter(i => i.severity === 'error');
  const checks = [
    ...(interview?.schemaOk ? [{ label: 'Interview grounded in the inputs', by: 'code', ok: !interview.errors.length && !interview.stale, detail: interview.errors.length ? `${interview.errors.length} problem(s): ${interview.errors[0]}` : `${interview.vouches.code.verified} quote(s) found in the input files or operator answers${interview.stale ? '; the inputs changed since' : ''}` }] : []),
    { label: 'Stage gate', by: 'code', ok: gateInfo.status === 'PASS', detail: gateInfo.status === 'PASS' ? 'all required checks passed' : `${gateInfo.status}: ${errors} error(s)` },
    ...(needsTrace ? [{ label: 'Requirement trace', by: 'code', ok: trace.total > 0 && !trace.withProblems && !trace.structural.length, detail: trace.total ? `${trace.total} requirement(s), ${trace.withProblems} with problems (names must exist in the model, tests must exist)` : 'no trace table found' }] : []),
    ...(needsModel ? [{ label: 'Model check (mx check)', by: 'code', ok: model.verified?.state === 'pass' && Number(model.verified.errors || 0) === 0, detail: model.verified ? `${model.verified.state}, ${model.verified.errors} error(s), ${model.verified.source}, ${model.verified.at}` : 'no verification receipt' }] : []),
    ...(needsDesign ? [{ label: 'Looks like the design', by: 'code', ok: !designBad.length && !designIssues.length, detail: designBad.length || designIssues.length ? `${designBad.length} of ${design.pages.length} page(s) differ or lack a fresh screenshot${designIssues.length ? `; ${designIssues.length} design reference problem(s)` : ''}` : `${design.pages.length} page(s) compared with their reference` }] : []),
    ...(needsReviews ? [{ label: 'Independent reviews', by: 'reviewer', ok: !reviewBad.length, detail: reviewBad.length ? `missing, failed, partial or stale: ${reviewBad.join(', ')}` : `${reviewTotal} required review(s) are PASS${plan.modules.length ? ' (module reviews judged on verdict only)' : ''}` }] : []),
    { label: 'Open defects', by: 'code', ok: !open.defects.length, detail: open.defects.length ? `${open.defects.length} open` : 'none' },
  ];
  return { generatedAt: new Date().toISOString(), task: path.basename(path.dirname(root)) === 'AgentTasks' || type === 'generic' ? path.basename(root) : path.basename(path.dirname(root)), project: path.basename(root), type, harness: gate?.harness || harnessInfo(), domain: gate?.domain || taskDomainOf(root, type), stage: id, stageName: rec?.name || NAMES[type]?.[id] || `Stage ${id}`, stageStatus: rec?.status || '', linkPrefix,
    ready: checks.every(c => c.ok), checks, gate: gateInfo, interview, trace, reviews, plan, design, model, cost, decisions: decisionsList, artifacts: artifacts.slice(0, 80), ownNote: ownNote?.file || '', open, summary: short(rec?.summary || '', 900), stageStart, sessionStamp: stateDirName(root) };
}

const badge = (ok, warn) => ok ? '<span class="b ok">OK</span>' : warn ? '<span class="b warn">CHECK</span>' : '<span class="b bad">NOT OK</span>';
const when = (iso) => String(iso || '').replace('T', ' ').replace(/\.\d+Z$/, 'Z');
const who = { code: 'checked by code', reviewer: 'stamped by a reviewing model', agent: 'written by the agent', operator: 'confirmed by the operator' };
/** The Interview section (stage I; Mendix stage P): the blueprint's sources and who vouches for what. Rows of [who, what]. */
function interviewRows(iv) {
  if (!iv?.applies) return null;
  if (!iv.schemaOk) return { head: iv.problems?.join(' ') || `The interview is not valid yet: ${(iv.errors || []).slice(0, 3).join(' | ')}`, rows: [] };
  const v = iv.vouches;
  return {
    head: `${iv.domain}, version 1 size ${iv.size}: ${iv.status.decided} decided, ${iv.status.open} open, ${iv.status.not_discussed} not discussed. ${iv.ready ? 'Complete' : `Not complete (${iv.pending} item(s) wait for the operator, ${iv.errors.length} problem(s))`}. ${iv.approved ? `Approved by ${iv.approved.by} at ${iv.approved.at}.` : 'Not approved yet.'}${iv.stale ? ' The input files changed after the interview.' : ''}`,
    rows: [[who.code, `${v.code.verified} quote(s) found in the input files or operator answers${v.code.unverified ? `; ${v.code.unverified} source(s) are PDF, image or office files that code cannot read` : ''}; ${v.code.requirements} requirement(s) checked as trace rows`],
      [who.agent, `${v.agent.sections} section(s) and ${v.agent.assumptions} assumption(s) written from the inputs`],
      [who.operator, `${v.operator.answers} answer(s), ${v.operator.acceptedAssumptions} accepted assumption(s); ${iv.approved ? `approval by ${iv.approved.by}` : 'no approval yet'}`]],
  };
}

export function renderMarkdown(d) {
  const L = []; const row = (...c) => `| ${c.map(x => String(x ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')).join(' | ')} |`;
  L.push(`# ${d.task}: stage ${d.stage} - ${d.stageName}`, '', `Generated ${when(d.generatedAt)} by MxTox from the project files, the ledger and the checks. Nothing here is written by the building agent.`, `Judged by MxTox ${describeHarness(d.harness)}, task domain: ${d.domain}.`, '');
  L.push(`**Evidence status: ${d.ready ? 'READY for your review' : 'NOT READY, see the failed checks below'}**`, '');
  L.push(row('Check', 'Result', 'Who vouches', 'Detail'), row('---', '---', '---', '---'), ...d.checks.map(c => row(c.label, c.ok ? 'OK' : 'NOT OK', who[c.by], c.detail)), '');
  L.push('## What you asked (decisions recorded so far)', '');
  L.push(...(d.decisions.length ? d.decisions.slice(-15).map(x => `- ${when(x.at)} ${x.text}`) : ['- none recorded']), '');
  L.push('## Gate', '', `${d.gate.summary || d.gate.status} (from ${d.gate.source}; attempt ${d.gate.attempt}; this stage: ${d.gate.history.runs} gate run(s), ${d.gate.history.fails} failed${d.gate.history.repeated.length ? '; most repeated: ' + d.gate.history.repeated.map(([r, n]) => `${r} x${n}`).join(', ') : ''})`, '');
  if (d.gate.findings.length) L.push(row('Severity', 'Rule', 'Where', 'Finding'), row('---', '---', '---', '---'), ...d.gate.findings.map(f => row(f.severity, f.rule, f.file, f.message)), '');
  { const iv = interviewRows(d.interview); if (iv) L.push('## Interview', '', iv.head, '', ...(iv.rows.length ? [row('Who vouches', 'What'), row('---', '---'), ...iv.rows.map(r => row(...r)), ''] : [])); }
  L.push('## Requirement trace', '', `${d.trace.total} requirement(s) at level "${d.trace.level}", ${d.trace.withProblems} with problems.`, '');
  if (d.trace.structural.length) L.push(...d.trace.structural.map(x => `- ${x}`), '');
  if (d.trace.rows.length) L.push(row('Req', 'Acceptance', 'Model', 'Test', 'Flow', 'Check'), row('---', '---', '---', '---', '---', '---'), ...d.trace.rows.map(r => row(r.id, r.acceptance, r.model, r.test, r.flow, r.problems.length ? r.problems.join(' ') : 'ok')), '');
  if (d.plan.modules.length || d.plan.widgets.length) {
    L.push('## Plan against built', '');
    if (d.plan.modules.length) L.push(row('Module', 'Module review'), row('---', '---'), ...d.plan.modules.map(m => row(m.name, m.review)), '');
    if (d.plan.widgets.length) L.push(row('Widget', 'Source', 'Status', 'Screens', 'Package in widgets/'), row('---', '---', '---', '---', '---'), ...d.plan.widgets.map(w => row(w.widget, w.source, w.status, w.screens, w.packaged)), '');
  }
  if (d.design?.applies) {
    L.push('## Does the built app look like the design?', '', 'Screenshots of the built pages are compared with the reference images in DESIGN.md (colour of the page, palette, accent). Side-by-side images: left = reference, right = built app.', '');
    L.push(row('Page', 'Status', 'Reference', 'Built screenshot', 'Ground (design / built)', 'Palette match', 'Problems'), row('---', '---', '---', '---', '---', '---', '---'),
      ...d.design.pages.map(p => row(p.page, p.status, p.best?.reference || p.references.join(', '), p.shot?.file || 'none', p.best ? `${p.best.refGround} / ${p.best.builtGround}` : '', p.best ? `${Math.round(p.best.paletteOverlap * 100)}%` : '', [...(p.problems || []), ...(p.advice || [])].join('; ') || (p.error || ''))), '');
    for (const p of d.design.pages) if (p.comparison) L.push(`- ${p.page}: ${p.comparison}`);
    for (const i of d.design.issues || []) L.push(`- ${i.rule} (${i.severity}): ${i.message}`);
    for (const p of d.design.pages) if (p.deviation) L.push(`- ${p.page}: deviation from the design ${p.deviation.approved ? 'approved by the operator' : 'NOT backed by an operator decision'} (${p.deviation.reason || 'no reason given'})`);
    L.push('');
  }
  L.push('## Reviews', '');
  L.push(...(d.reviews.length ? [row('Role', 'Reviewer', 'Model', 'Verdict', 'Coverage', 'Blockers', 'Fresh', 'Note'), row('---', '---', '---', '---', '---', '---', '---', '---'), ...d.reviews.map(r => row(r.role, r.reviewer, r.model, r.verdict, r.coverage, r.blockers, r.stale ? 'no (stale)' : 'yes', short(r.note, 300)))] : ['No review yet.']), '');
  if (d.type === 'mendix') L.push('## Model', '', `${d.model.writes} recorded model write(s), ${d.model.failed} failed. Last verification: ${d.model.verified ? `${d.model.verified.state}, ${d.model.verified.errors} error(s), ${d.model.verified.source} at ${d.model.verified.at}` : 'none'}.`, '');
  L.push('## Cost and time of this stage', '', `${d.cost.runs} run(s), ${d.cost.minutes} min, USD ${d.cost.usd} (EUR ${d.cost.eur}).`, '');
  if (d.open.questions.length || d.open.defects.length) L.push('## Open items', '', ...d.open.questions.map(q => `- question: ${short(q, 300)}`), ...d.open.defects.map(x => `- defect ${x.id} (${x.severity}): ${short(x.text, 200)}`), '');
  L.push('## Artifacts changed in this project (newest first)', '', row('File', 'Size', 'Changed'), row('---', '---', '---'), ...d.artifacts.slice(0, 40).map(a => row(a.file, `${Math.max(1, Math.round(a.size / 1024))} KB`, when(new Date(a.mtime).toISOString()))), '');
  if (d.ownNote) L.push(`The agent's own note for this stage (not evidence by itself): ${d.ownNote}`, '');
  if (d.summary) L.push(`The agent's summary (not evidence by itself): ${d.summary}`, '');
  return L.join('\n');
}

export function renderHtml(d) {
  const link = (rel) => `file?path=${encodeURIComponent((d.linkPrefix || '') + rel)}`;
  const tr = (cells, cls = '') => `<tr${cls ? ` class="${cls}"` : ''}>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`;
  const table = (head, rows) => `<div class="scroll"><table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  const img = (file) => { try { return `<img alt="reference (left) and built page (right)" src="data:image/png;base64,${fs.readFileSync(file).toString('base64')}">`; } catch { return ''; } };
  const css = `:root{color-scheme:light dark;--ink:#16181f;--mut:#5b6170;--bg:#f6f7f9;--card:#fff;--line:#dfe2ea;--ok:#0f7b5f;--bad:#b3261e;--warn:#9a6700}@media(prefers-color-scheme:dark){:root{--ink:#e8eaf0;--mut:#9aa1b2;--bg:#12141b;--card:#1a1d27;--line:#2c3140;--ok:#3ecf9f;--bad:#ff8a80;--warn:#f0b429}}body{font:14px/1.5 system-ui,Segoe UI,sans-serif;background:var(--bg);color:var(--ink);margin:0;padding:24px;max-width:1280px;margin-inline:auto}h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 8px;border-bottom:1px solid var(--line);padding-bottom:4px}.mut{color:var(--mut)}.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 16px;margin:10px 0}.scroll{overflow:auto}table{border-collapse:collapse;width:100%;font-size:13px}th,td{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}th{color:var(--mut);font-weight:600;position:sticky;top:0;background:var(--card)}.b{display:inline-block;border-radius:999px;padding:1px 9px;font-size:12px;font-weight:600;color:#fff}.ok{background:var(--ok)}.bad{background:var(--bad)}.warn{background:var(--warn)}.banner{font-size:16px;font-weight:700;padding:10px 14px;border-radius:10px;color:#fff;margin:12px 0}.banner.ok{background:var(--ok)}.banner.bad{background:var(--bad)}img{max-width:100%;border:1px solid var(--line);border-radius:6px;margin:6px 0}code{font-family:ui-monospace,Consolas,monospace;font-size:12px}a{color:inherit}.tag{font-size:11px;color:var(--mut)}`;
  const H = [];
  H.push(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(d.task)} - stage ${esc(d.stage)}</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body>`);
  H.push(`<h1>${esc(d.task)}: stage ${esc(d.stage)} - ${esc(d.stageName)}</h1><div class="mut">Generated ${esc(when(d.generatedAt))} by MxTox from the project files, the ledger and the checks. Nothing in this report is written by the building agent. Judged by MxTox ${esc(describeHarness(d.harness))}, task domain: ${esc(d.domain)}.</div>`);
  H.push(`<div class="banner ${d.ready ? 'ok' : 'bad'}">${d.ready ? 'Evidence status: READY for your review' : 'Evidence status: NOT READY - see the checks that are not OK'}</div>`);
  H.push(table(['Check', 'Result', 'Who vouches', 'Detail'], d.checks.map(c => tr([esc(c.label), badge(c.ok), `<span class="tag">${esc(who[c.by])}</span>`, esc(c.detail)]))));
  H.push('<h2>What you asked</h2><div class="card">' + (d.decisions.length ? '<ul>' + d.decisions.slice(-15).map(x => `<li><span class="mut">${esc(when(x.at))}</span> ${esc(x.text)}</li>`).join('') + '</ul>' : 'No decisions recorded yet.') + '</div>');
  H.push(`<h2>Gate</h2><div class="card">${esc(d.gate.summary || d.gate.status)} <span class="mut">(from ${esc(d.gate.source)}; attempt ${d.gate.attempt}; ${d.gate.history.runs} gate run(s) in this stage, ${d.gate.history.fails} failed${d.gate.history.repeated.length ? '; most repeated: ' + esc(d.gate.history.repeated.map(([r, n]) => `${r} x${n}`).join(', ')) : ''})</span></div>`);
  if (d.gate.findings.length) H.push(table(['Severity', 'Rule', 'Where', 'Finding'], d.gate.findings.map(f => tr([`<span class="b ${f.severity === 'error' ? 'bad' : f.severity === 'warn' ? 'warn' : 'warn'}">${esc(f.severity)}</span>`, `<code>${esc(f.rule)}</code>`, esc(f.file), esc(f.message)]))));
  { const iv = interviewRows(d.interview); if (iv) { H.push(`<h2>Interview</h2><div class="card">${esc(iv.head)}</div>`); if (iv.rows.length) H.push(table(['Who vouches', 'What'], iv.rows.map(r => tr([esc(r[0]), esc(r[1])])))); } }
  H.push(`<h2>Requirement trace</h2><div class="card">${d.trace.total} requirement(s) at level "${esc(d.trace.level)}", ${d.trace.withProblems} with problems. <span class="tag">The rows are written by the agent; the program checks that every model element and test named in a row exists.</span>${d.trace.structural.map(x => `<div>${esc(x)}</div>`).join('')}</div>`);
  if (d.trace.rows.length) H.push(table(['Req', 'Acceptance', 'Model', 'Test', 'Flow', 'Check'], d.trace.rows.map(r => tr([`<b>${esc(r.id)}</b>`, esc(r.acceptance), esc(r.model), esc(r.test), esc(r.flow), r.problems.length ? `<span class="b bad">NOT OK</span> ${esc(r.problems.join(' '))}` : '<span class="b ok">OK</span>']))));
  if (d.plan.modules.length || d.plan.widgets.length) {
    H.push('<h2>Plan against built</h2>');
    if (d.plan.modules.length) H.push(table(['Module (from the build plan)', 'Module review'], d.plan.modules.map(m => tr([esc(m.name), `<span class="b ${/^PASS$/.test(m.review) ? 'ok' : 'bad'}">${esc(m.review)}</span>`]))));
    if (d.plan.widgets.length) H.push(table(['Widget', 'Source', 'Status', 'Screens', 'Package in widgets/'], d.plan.widgets.map(w => tr([esc(w.widget), esc(w.source), esc(w.status), esc(w.screens), esc(w.packaged)]))));
  }
  if (d.design?.applies) {
    H.push('<h2>Does the built app look like the design?</h2><div class="card">Screenshots of the built pages are compared with the reference images in DESIGN.md (page colour, palette, accent). Images: left = reference, right = built app. <span class="tag">Compared by code.</span></div>');
    H.push(table(['Page', 'Status', 'Reference', 'Built screenshot', 'Ground (design / built)', 'Palette match', 'Problems'], d.design.pages.map(p => tr([esc(p.page), `<span class="b ${p.status === 'ok' || p.status === 'skipped' ? 'ok' : 'bad'}">${esc(p.status)}</span>`, esc(p.best?.reference || p.references.join(', ')), esc(p.shot?.file || 'none'), p.best ? esc(`${p.best.refGround} / ${p.best.builtGround}`) : '', p.best ? `${Math.round(p.best.paletteOverlap * 100)}%` : '', esc([...(p.problems || []), ...(p.advice || [])].join('; ') || p.error || '')]))));
    for (const i of d.design.issues || []) H.push(`<div class="card"><span class="b ${i.severity === 'error' ? 'bad' : 'warn'}">${esc(i.rule)}</span> ${esc(i.message)}</div>`);
    for (const p of d.design.pages) if (p.deviation) H.push(`<div class="card">${esc(p.page)}: deviation from the design <b>${p.deviation.approved ? 'approved by the operator' : 'NOT backed by an operator decision'}</b> (${esc(p.deviation.reason || 'no reason given')})</div>`);
    for (const p of d.design.pages) if (p.image) H.push(`<div class="card"><b>${esc(p.page)}</b> <span class="mut">${esc(p.best?.reference || '')}</span><br>${img(p.image)}</div>`);
  }
  H.push('<h2>Reviews</h2>');
  H.push(d.reviews.length ? table(['Role', 'Reviewer', 'Model', 'Verdict', 'Coverage', 'Blockers', 'Fresh', 'Note'], d.reviews.map(r => tr([esc(r.role), esc(r.reviewer), esc(r.model), `<span class="b ${r.verdict === 'PASS' ? 'ok' : 'bad'}">${esc(r.verdict)}</span>`, esc(r.coverage), r.blockers, r.stale ? '<span class="b bad">stale</span>' : 'yes', esc(short(r.note, 400))]))) : '<div class="card">No review yet.</div>');
  if (d.type === 'mendix') H.push(`<h2>Model</h2><div class="card">${d.model.writes} recorded model write(s), ${d.model.failed} failed. Last verification: ${d.model.verified ? esc(`${d.model.verified.state}, ${d.model.verified.errors} error(s), ${d.model.verified.source} at ${d.model.verified.at}`) : 'none'}.</div>`);
  H.push(`<h2>Cost and time of this stage</h2><div class="card">${d.cost.runs} run(s), ${d.cost.minutes} min, USD ${d.cost.usd} (EUR ${d.cost.eur}).</div>`);
  if (d.open.questions.length || d.open.defects.length) H.push('<h2>Open items</h2><div class="card"><ul>' + [...d.open.questions.map(q => `<li>question: ${esc(short(q, 300))}</li>`), ...d.open.defects.map(x => `<li>defect ${esc(x.id)} (${esc(x.severity)}): ${esc(short(x.text, 200))}</li>`)].join('') + '</ul></div>');
  H.push('<h2>Artifacts changed in this project (newest first)</h2>' + table(['File', 'Size', 'Changed'], d.artifacts.slice(0, 40).map(a => tr([`<a href="${esc(link(a.file))}">${esc(a.file)}</a>`, `${Math.max(1, Math.round(a.size / 1024))} KB`, esc(when(new Date(a.mtime).toISOString()))]))));
  if (d.summary) H.push(`<h2>The agent's summary</h2><div class="card">${esc(d.summary)} <span class="tag">written by the agent; not evidence by itself</span></div>`);
  H.push('<p class="mut">Links open the file in MxAgentic. Report files: docs/progress/reports/.</p></body></html>');
  return H.join('\n');
}

/** Writes the stage report (html + md) and refreshes index.json. */
export function writeStageReport({ root, type = 'mendix', stage, gate = null, linkPrefix = process.env.MXTOX_LINK_PREFIX || '' }) {
  const d = collectReport({ root, type, stage, gate, linkPrefix }); const L = layout(path.resolve(root), type);
  const dir = path.join(type === 'mendix' ? path.resolve(root) : path.dirname(L.trace), type === 'mendix' ? REPORT_DIR : 'reports'); fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, `stage-${String(stage).replace(/[^A-Za-z0-9_-]/g, '_')}`);
  fs.writeFileSync(`${base}.md`, renderMarkdown(d)); fs.writeFileSync(`${base}.html`, renderHtml(d));
  const idx = path.join(dir, 'index.json'); const prevIndex = readJson(idx); const list = (Array.isArray(prevIndex?.reports) ? prevIndex.reports : []).filter(r => String(r.stage) !== String(stage));
  list.push({ stage: String(stage), name: d.stageName, ready: d.ready, gate: d.gate.status, at: d.generatedAt, html: slash(path.relative(path.resolve(root), `${base}.html`)), md: slash(path.relative(path.resolve(root), `${base}.md`)) });
  list.sort((a, b) => String(a.stage).localeCompare(String(b.stage), undefined, { numeric: true }));
  fs.writeFileSync(idx, JSON.stringify({ version: 1, reports: list }, null, 2));
  return { ...d, files: { html: `${base}.html`, md: `${base}.md` } };
}

/** The state of the world for a fresh session: what is done, what blocks the gate, what to do next. Facts only. */
export function renderHandoff(d, { commits = '', execTail = [], owed = [] } = {}) {
  const L = [`# Handoff for stage ${d.stage} (${d.stageName}) - ${when(d.generatedAt)}`, '',
    'Generated by MxTox from the files, the ledger and the checks. Trust this over your memory of earlier turns: this is a NEW conversation. Do not redo finished work, do not re-apply model scripts that the ledger lists as applied.', ''];
  L.push('## Where the stage stands', '', ...d.checks.map(c => `- ${c.ok ? '[ok]' : '[todo]'} ${c.label}: ${c.detail}`), '');
  const errs = d.gate.findings.filter(f => f.severity === 'error');
  L.push('## Gate findings to fix (errors first)', '', ...(errs.length ? errs.slice(0, 40).map(f => `- ${f.rule} ${f.file}: ${f.message}`) : ['- none']), '');
  if (d.plan.modules.length) L.push('## Modules (build plan)', '', ...d.plan.modules.map(m => `- ${m.name}: module review ${m.review}`), '');
  if (d.design?.applies) L.push('## Pages against the design', '', ...d.design.pages.map(p => `- ${p.page}: ${p.status}${p.problems?.length ? ' - ' + p.problems.join('; ') : ''}${p.shot ? ` (screenshot ${p.shot.file})` : ''}`), '', 'Side-by-side images (left reference, right built): docs/progress/reports/design/.', '');
  if (d.reviews.length) L.push('## Reviews', '', ...d.reviews.map(r => `- ${r.role}: ${r.verdict}, coverage ${r.coverage}, ${r.blockers} blocker(s)${r.stale ? `, STALE (${short(r.staleWhy.replace(/^Deliverable files changed after the review \(stale review\):?\s*/, '').replace(/\s*Review again.*$/, '') || 'the build changed after it', 260)})` : ''}${r.note ? ' - ' + short(r.note, 400) : ''}`), '');
  if (d.open.defects.length || d.open.questions.length) L.push('## Open items', '', ...d.open.questions.map(q => `- question: ${short(q, 300)}`), ...d.open.defects.map(x => `- defect ${x.id} (${x.severity}): ${short(x.text, 200)}`), '');
  if (execTail.length) L.push('## Last model writes (ledger)', '', ...execTail.map(e => `- ${e.at} ${e.script} ${e.ok === false ? 'FAILED: ' + short(e.reason, 120) : 'applied'}`), '');
  if (owed.length) L.push('## Pages whose screenshot is owed (changed since the last look)', '', ...owed.map(p => `- ${p}`), '');
  if (commits) L.push('## Recent commits', '', ...commits.split(/\r?\n/).map(x => `- ${x}`), '');
  L.push('## Operator decisions', '', ...(d.decisions.length ? d.decisions.slice(-12).map(x => `- ${when(x.at)} ${x.text}`) : ['- none']), '');
  L.push('## Next', '', '1. Read docs/progress/RESUME.md, docs/progress/build-plan.md and this file; do not read the whole earlier transcript.', '2. Fix the gate errors above in the order listed; after each model change use `mxtox exec`.', '3. Run the design check (`mxtox design-compare --root .`) after any page or theme change and look at the side-by-side images before you claim a page is done.', '4. Re-run the gate; write the stage result file.', '');
  return L.join('\n');
}

export function writeHandoff({ root, type = 'mendix', stage, gate = null }) {
  const d = collectReport({ root, type, stage, gate }); const abs = path.resolve(root); const ledger = new Ledger(layout(abs, type).ledger);
  const execTail = ledger.all().filter(e => e.type === 'exec').slice(-8);
  const owedFile = path.join(abs, '.claude/loop/look/owed.tsv'); const seenFile = path.join(abs, '.claude/loop/look/seen.tsv');
  const owed = (() => { const o = read(owedFile).split(/\r?\n/).filter(Boolean).map(l => l.split('\t')); const seen = read(seenFile).split(/\r?\n/).filter(Boolean).map(l => l.split('\t')); return [...new Set(o.filter(r => { const short = String(r[2] || '').split('.').pop().toLowerCase(); const lastSeen = Math.max(0, ...seen.filter(s => short && String(s[2] || '').toLowerCase().includes(short)).map(s => Number(s[0]) || 0)); return (Number(r[0]) || 0) > lastSeen; }).map(r => r[2]))]; })();
  const commits = type === 'mendix' ? git(abs, ['log', '--oneline', '-12']) : '';
  const file = path.join(abs, type === 'mendix' ? 'docs/progress/HANDOFF.md' : 'memory/HANDOFF.md'); fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, renderHandoff(d, { commits, execTail, owed })); return { file, data: d };
}
