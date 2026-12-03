#!/usr/bin/env node
// MxTox harness CLI (Node 18+, no dependencies). Gates run in code from the engine; the same commands are open to the agents.
//   gate <stage> [--root DIR] [--type generic|mendix] [--mxcli EXE] [--min-tests N] [--json] [--feedback]
//                                         stage gate: exit 0 PASS, 1 FAIL, 2 PENDING (a person must answer)
//   trace-matrix [--root DIR] [--type T] [--level plan|build|full]   requirement -> acceptance -> model -> test
//   lint [--root DIR] [--type T]                                      lint findings (secrets, paths, deps, docs, Mendix texts)
//   review-stamp --reviewer N --verdict PASS|FAIL [--coverage complete|partial] [--blockers N] [--note TEXT] [--root DIR] [--type T]
//   (review-stamp also takes --role correctness|adversarial|security|ml|data|ui|module-<Name> and --model <id>; policy: review-policy.json)
//   tests-lock | tests-unlock --reason T | review-policy [--root DIR] [--type T]   spec-first tests and cross-review policy
//   review-config [--reviews 1..4] [--model role=id ...] [--min-distinct N] [--global] [--root DIR] [--type T]   how many reviewers, which model each
//   domain-check [--root DIR] [--stage B|V|round]                     the Altair / ml / dl / webapp gates on their own
//   repro-record --metric M --values a,b --tolerance T [--root DIR]   dl: record two same-seed runs (workspace/results/repro.json)
//   dashboard [--tasks DIR] [--out FILE] [--html FILE] [--json]       cost, rework and defects across tasks (measured)
//   defect-open --text T [--severity S] [--req R] [--stage X] | defect-close ID --test T [--fix T] | ledger  [--root DIR] [--type T]
//   exec <script.mdl> --project DIR --mxcli EXE                       sanctioned Mendix model write (check, exec, lint, layout, record)
//   layout --project DIR --mxcli EXE [--module M ...]                 lay out microflows/nanoflows + domain models (positions only)
//   quality --root DIR --mxcli EXE [--json]                           model quality on its own: gating lint rules, layout, widget plan use
//   design-check [--root DIR]                                         stage 3/4: design reference, widget plan, widget build-plan items
//   mxcli-update [--dir DIR] [--force]                                clone/pull mxcli source + install newest verified release
//   sync <targetDir> [--type T]                                       install subagents + stage skills into .claude/
//   trace <requirementsDir> [evidenceDir...]                          classic BR/FR/AC trace (Mendix requirement documents)
//   limits [auto|N] | lanes <limit> <Module...>
//   learn [--budget N] [--data DIR]                                   watch upstream sources + search GitHub (token: MXTOX_GITHUB_TOKEN)
//   proposals | approve <id> | skip <id> [--data DIR]
//   release <major|minor|patch> [--dry] "note" ["note"...]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { traceCheck, renderReport } from '../lib/trace.mjs';
import { resolveLimit, hardware, planLanes } from '../lib/limits.mjs';
import { learn, LearnStore } from '../lib/learn.mjs';
import { release, tryPush } from '../lib/release.mjs';
import { runGate, renderGate, renderFeedback, layout } from '../lib/gate.mjs';
import { Ledger } from '../lib/ledger.mjs';
import { lintTree } from '../lib/lint.mjs';
import { checkMatrix } from '../lib/matrix.mjs';
import { stampReview } from '../lib/review.mjs';
import { lockTests } from '../lib/testlock.mjs';
import { loadPolicy, configureReviews, MAX_REVIEWS } from '../lib/policy.mjs';
import { collect, renderMarkdown, renderHtml } from '../lib/dashboard.mjs';
import { domainFindings, recordRepro } from '../lib/domain.mjs';
import { execModel } from '../lib/mdlexec.mjs';
import { applyLayout, findMprIn, layoutFindings, qualityFindings, userModules, widgetUsage } from '../lib/mendix-quality.mjs';
import { designFindings, widgetBuildPlanFindings, widgetDeliveryFindings, widgetPlanFindings } from '../lib/design-plan.mjs';
import { updateMxcli, defaultMxcliDir } from '../lib/mxcli.mjs';
import { syncHarness } from '../lib/sync.mjs';
import { watchSources } from '../lib/watch.mjs';
import { currentUserFlows, needsUserFlows, verifyUserFlows } from '../lib/user-flows.mjs';

const harnessDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(harnessDir, '..');
const [cmd, ...rest] = process.argv.slice(2);
const flag = (name, def) => { const i = rest.indexOf(name); if (i < 0) return def; const v = rest[i + 1]; if (v === undefined || /^--[a-z]/.test(v)) throw new Error(`${name} needs a value (got ${v ?? 'nothing'}).`); rest.splice(i, 2); return v; };
const bool = (name) => { const i = rest.indexOf(name); if (i < 0) return false; rest.splice(i, 1); return true; };
const dataDir = () => path.resolve(flag('--data', path.join(root, 'harness', 'learn-data')));
const print = (o) => console.log(typeof o === 'string' ? o : JSON.stringify(o, null, 2));
const version = () => fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim();
const ctx = () => { const type = flag('--type', 'generic'); const r = path.resolve(flag('--root', process.cwd())); return { type, root: r, L: layout(r, type) }; };
const exitFor = (s) => (s === 'PASS' ? 0 : s === 'PENDING' ? 2 : 1);

switch (cmd) {
  case 'gate': {
    const stage = rest.shift(); if (!stage) { console.error('usage: gate <stage> [--root DIR] [--type T]'); process.exit(64); }
    const json = bool('--json'), fb = bool('--feedback'); const { type, root: r } = ctx();
    const mxcli = flag('--mxcli', ''); const minTests = Number(flag('--min-tests', 10));
    const userFlows = bool('--user-flows') || process.env.MXA_USER_FLOW_GATE === '1';
    const engine = bool('--engine');
    const readiness = bool('--readiness') || process.env.MXA_PLAN_GATE === '1';
    const res = runGate({ root: r, stage, type, mxcli, minTests, userFlows, engine, readiness });
    process.stdout.write(json ? JSON.stringify(res, null, 2) + '\n' : fb ? renderFeedback(res) : renderGate(res));
    process.exit(exitFor(res.status));
  }
  case 'verify-user-flows':
  case 'user-flow-status': {
    const stage = rest.shift();
    const { type, root: r } = ctx();
    if (!stage || !needsUserFlows(type, stage)) { console.error('Choose a delivery or change stage.'); process.exit(64); }
    const minTests = Number(flag('--min-tests', type === 'mendix' ? 10 : 1));
    const result = cmd === 'verify-user-flows' ? verifyUserFlows(r, type, stage, { minTests }) : currentUserFlows(r, type, stage);
    print(result);
    process.exit(result.status === 'passed' ? 0 : 1);
  }
  case 'trace-matrix': {
    const level = flag('--level', 'full'); const { type, L } = ctx();
    const res = checkMatrix(L.trace, { level, roots: L.roots, modelDirs: type === 'mendix' ? [L.root] : [L.work] });
    const errs = res.findings.filter(f => f.severity === 'error');
    console.log(`Trace (${level}): ${errs.length ? 'FAIL' : 'PASS'}  ${res.rows.length} requirement(s)`);
    for (const f of res.findings) console.log(`- ${f.rule} ${f.message}`);
    process.exit(errs.length ? 1 : 0);
  }
  case 'lint': {
    const { type, L } = ctx(); const f = type === 'mendix' ? lintTree(L.root, { type }) : lintTree(L.work, { type });
    for (const x of f) console.log(`${x.severity.toUpperCase()} ${x.rule} ${x.file}${x.line ? ':' + x.line : ''} ${x.message}`);
    console.log(`${f.length} finding(s).`); process.exit(f.some(x => x.severity === 'error') ? 1 : 0);
  }
  case 'review-stamp': {
    const reviewer = flag('--reviewer', ''), verdict = flag('--verdict', ''), coverage = flag('--coverage', 'complete'), blockers = Number(flag('--blockers', 0)), note = flag('--note', ''), role = flag('--role', 'correctness'), model = flag('--model', '');
    const { L } = ctx();
    try { stampReview({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix, reviewer, verdict, coverage, blockers, note, role, model }); console.log(`Review written (${role}, model ${model || 'unknown'}): ${verdict}`); }
    catch (e) { console.error(e.message); process.exit(64); }
    break;
  }
  case 'tests-lock': { const { L } = ctx(); const n = lockTests({ dir: L.lockDir, lockFile: L.lock }); new Ledger(L.ledger).add({ type: 'tests-lock', files: n }); console.log(`Locked ${n} test file(s).`); break; }
  case 'tests-unlock': {
    const reason = flag('--reason', ''); const { L } = ctx(); if (!reason) { console.error('--reason is required: why did the requirement change?'); process.exit(64); }
    const n = lockTests({ dir: L.lockDir, lockFile: L.lock }); new Ledger(L.ledger).add({ type: 'tests-unlock', reason, files: n }); console.log(`Test lock refreshed (${n} file(s)); reason recorded in the ledger.`); break;
  }
  case 'review-policy': print(loadPolicy(ctx().root)); break;
  case 'review-config': {
    const models = {}; for (let i = rest.indexOf('--model'); i >= 0; i = rest.indexOf('--model')) { const [role, id] = String(rest[i + 1] || '').split('='); rest.splice(i, 2); models[role] = id || ''; }
    const global = bool('--global'); const reviews = flag('--reviews', undefined); const minDistinct = flag('--min-distinct', undefined); const { type, root: r } = ctx();
    if (reviews === undefined && minDistinct === undefined && !Object.keys(models).length) { const p = loadPolicy(global ? '' : r); print({ reviews: p.reviews ?? 3, minDistinctModels: p.minDistinctModels, models: p.models, stages: p.stages, usage: `review-config --reviews 1..${MAX_REVIEWS} --model <role>=<model id> [--global]` }); break; }
    try { const res = configureReviews({ root: global ? '' : r, type, reviews, models, minDistinct }); print({ written: res.file, reviews: res.policy.reviews, models: res.policy.models, stages: res.policy.stages }); } catch (e) { console.error(e.message); process.exit(64); }
    break;
  }
  case 'domain-check': {
    const stage = flag('--stage', 'V'); const { L } = ctx(); const f = domainFindings(L.root, L.work, stage);
    for (const x of f) console.log(`${x.severity.toUpperCase()} ${x.rule} ${x.file}${x.line ? ':' + x.line : ''} ${x.message}`);
    console.log(`${f.length} finding(s).`); process.exit(f.length ? 1 : 0);
  }
  case 'repro-record': {
    const metric = flag('--metric', ''), values = flag('--values', ''), tolerance = flag('--tolerance', ''); const { L } = ctx();
    if (!metric || !values || tolerance === '') { console.error('usage: repro-record --metric M --values a,b --tolerance T'); process.exit(64); }
    try { console.log('Written ' + recordRepro(L.work, { metric, values, tolerance })); } catch (e) { console.error(e.message); process.exit(64); }
    break;
  }
  case 'dashboard': {
    const tasks = path.resolve(flag('--tasks', 'C:/AgentTasks')); const out = flag('--out', ''), html = flag('--html', ''), json = bool('--json'); const d = collect(tasks);
    if (out) { fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true }); fs.writeFileSync(out, renderMarkdown(d)); }
    if (html) { fs.mkdirSync(path.dirname(path.resolve(html)), { recursive: true }); fs.writeFileSync(html, renderHtml(d)); }
    if (json) print(d); else if (!out && !html) process.stdout.write(renderMarkdown(d)); else console.log(`dashboard written (${d.rows.length} tasks)`);
    break;
  }
  case 'defect-open': {
    const text = flag('--text', ''), severity = flag('--severity', 'medium'), req = flag('--req', ''), stage = flag('--stage', ''); const { L } = ctx();
    try { print(new Ledger(L.ledger).openDefect({ text, severity, stage, req })); } catch (e) { console.error(e.message); process.exit(64); }
    break;
  }
  case 'defect-close': {
    const id = rest.shift(); const test = flag('--test', ''), fix = flag('--fix', ''); const { L } = ctx();
    try { print(new Ledger(L.ledger).closeDefect(id, { fix, test })); } catch (e) { console.error(e.message); process.exit(64); }
    break;
  }
  case 'ledger': { const { L } = ctx(); const lg = new Ledger(L.ledger); print({ summary: lg.summary(), defects: lg.defects() }); break; }
  case 'exec': {
    const script = rest.shift(); const project = path.resolve(flag('--project', process.cwd())); const mxcli = flag('--mxcli', process.env.MXCLI || '');
    if (!script) { console.error('usage: exec <script.mdl> --project DIR --mxcli EXE'); process.exit(64); }
    const r = execModel({ project, script: path.resolve(script), mxcli });
    console.log(r.out); console.error(r.ok ? 'exec: OK' : `exec: FAILED (${r.reason})`); process.exit(r.code);
  }
  case 'layout': {
    // Lays out microflows, nanoflows and domain models of the app's own modules (or --module M ...). Positions only.
    const project = path.resolve(flag('--project', process.cwd())); const mxcli = flag('--mxcli', process.env.MXCLI || '');
    const modules = []; for (let m = flag('--module', ''); m; m = flag('--module', '')) modules.push(m);
    const r = applyLayout({ project, mxcli, modules });
    new Ledger(path.join(project, '.icx/ledger.jsonl')).add({ type: 'layout', ok: r.ok, modules: r.modules, notes: r.notes?.length ? r.notes : undefined });
    print(r); process.exit(r.ok ? 0 : 1);
  }
  case 'quality': {
    // The model-quality part of the Mendix build gate on its own: mxcli lint rules that fail the gate, layout, widget plan.
    const { root: r } = ctx(); const mxcli = flag('--mxcli', process.env.MXCLI || ''); const mpr = findMprIn(r);
    if (!mxcli || !mpr) { console.error('usage: quality --root <project with .mpr> --mxcli EXE'); process.exit(64); }
    const modules = userModules({ mxcli, mpr });
    const findings = [...qualityFindings({ mxcli, mpr, modules }), ...layoutFindings({ mxcli, mpr, modules: modules || [] }), ...widgetDeliveryFindings(r, widgetUsage(r, modules))];
    const errors = findings.filter(f => f.severity === 'error').length;
    if (bool('--json')) print({ errors, findings }); else console.log(findings.map(f => `- [${f.severity.toUpperCase()}] ${f.rule} ${f.file}: ${f.message}`).join('\n') || 'No model-quality findings.');
    process.exit(errors ? 1 : 0);
  }
  case 'design-check': {
    // Stage 3/4 design reference and widget plan checks on their own.
    const { root: r } = ctx(); const findings = [...designFindings(r), ...widgetPlanFindings(r), ...widgetBuildPlanFindings(r)];
    print({ errors: findings.filter(f => f.severity === 'error').length, findings }); process.exit(findings.some(f => f.severity === 'error') ? 1 : 0);
  }
  case 'mxcli-update': {
    const dir = path.resolve(flag('--dir', process.env.MXTOX_MXCLI_DIR || defaultMxcliDir())); const r = await updateMxcli({ dir, force: bool('--force') });
    print(r); process.exit(r.ok ? 0 : 1);
  }
  case 'sync': {
    const target = rest.shift(); if (!target) { console.error('usage: sync <targetDir> [--type T]'); process.exit(64); }
    const type = flag('--type', 'generic'); print(syncHarness({ harnessDir, target: path.resolve(target), type, version: version() })); break;
  }
  case 'trace': {
    const [req, ...ev] = rest; if (!req) { console.error('usage: trace <requirementsDir> [evidenceDir...]'); process.exit(64); }
    const r = traceCheck(path.resolve(req), ev.map(e => path.resolve(e))); process.stdout.write(renderReport(r));
    process.exit(r.status === 'PASS' ? 0 : r.status === 'PENDING' ? 2 : 1);
  }
  case 'limits': print({ ...resolveLimit(rest[0]), hardware: hardware() }); break;
  case 'lanes': print(planLanes(rest.slice(1), Number(rest[0]) || 1)); break;
  case 'learn': {
    const budget = Number(flag('--budget', 40000)); const store = new LearnStore(dataDir()); const token = process.env.MXTOX_GITHUB_TOKEN || '';
    const watch = await watchSources({ store, token });
    const res = await learn({ store, token, budgetTokens: budget });
    print({ ...res, proposals: [...watch.proposals, ...res.proposals], watch }); break;
  }
  case 'proposals': { const store = new LearnStore(dataDir()); print(store.proposals().map(({ excerpt, ...p }) => p)); break; }
  case 'approve': case 'skip': { const store = new LearnStore(dataDir()); print(store.setStatus(rest[0], cmd === 'approve' ? 'approved' : 'skipped')); break; }
  case 'release': {
    const dry = bool('--dry'); const [kind, ...notes] = rest; const r = release(root, kind, notes, { dryRun: dry });
    print(dry ? r : { ...r, push: tryPush(root) }); break;
  }
  case 'version': print(version()); break;
  default: console.error(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 20).join('\n')); process.exit(64);
}
