#!/usr/bin/env node
// MxTox harness CLI (Node 18+, no dependencies). Gates run in code from the engine; the same commands are open to the agents.
//   gate <stage> [--root DIR] [--type generic|mendix] [--mxcli EXE] [--min-tests N] [--json] [--feedback] [--lessons KBDIR]
//                                         stage gate: exit 0 PASS, 1 FAIL, 2 PENDING (a person must answer)
//   trace-matrix [--root DIR] [--type T] [--level plan|build|full]   requirement -> acceptance -> model -> test
//   lint [--root DIR] [--type T]                                      lint findings (secrets, paths, deps, docs, Mendix texts)
//   review-stamp --reviewer N --verdict PASS|FAIL [--coverage complete|partial] [--blockers N] [--note TEXT] [--root DIR] [--type T]
//   (review-stamp also takes --role correctness|adversarial|security|ml|data|ui|module-<Name> and --model <id>; policy: review-policy.json)
//   review-status [--json] [--root DIR] [--type T]                    which review stamps are still fresh, and what changed since each stale one
//   tests-lock | tests-unlock --reason T | review-policy [--root DIR] [--type T]   spec-first tests and cross-review policy
//   review-config [--reviews 1..4] [--preset economy|balanced|quality] [--model role=id ...] [--min-distinct N] [--global] [--root DIR] [--type T]   how many reviewers, which model each role of the team
//   models [--json] [--root DIR]                                      every role of the team, its model, price tier and price (EUR per 1M tokens)
//   stage-model <stage> [--root DIR] [--type T]                       the model of the main conversation of a stage (empty: the task's model)
//   mockup-measure [--root DIR] [--json]                              measure the mockups: ground, palette, rectangles, repeated tiles -> docs/design/MEASURED.md
//   spec-check [--stage 3|4|5] [--root DIR] [--json]                  the design specifications: COMPONENTS.md, widget specs, the review (DSN001-DSN030)
//   domain-check [--root DIR] [--stage B|V|round]                     the Altair / ml / dl / webapp gates on their own
//   repro-record --metric M --values a,b --tolerance T [--root DIR]   dl: record two same-seed runs (workspace/results/repro.json)
//   dashboard [--tasks DIR] [--out FILE] [--html FILE] [--json]       cost, rework and defects across tasks (measured)
//   defect-open --text T [--severity S] [--req R] [--stage X] | defect-close ID --test T [--fix T] | ledger  [--root DIR] [--type T]
//   exec <script.mdl> --project DIR --mxcli EXE                       sanctioned Mendix model write (check, exec, lint, layout, record)
//   layout --project DIR --mxcli EXE [--module M ...]                 lay out microflows/nanoflows + domain models (positions only)
//   quality --root DIR --mxcli EXE [--json]                           model quality on its own: gating lint rules, layout, widget plan use
//   design-check [--root DIR]                                         stage 3/4: design reference, widget plan, widget build-plan items
//   design-compare [--root DIR] [--json]                              stage 5+: every built page against its reference image (screenshot freshness, colours, palette); writes side-by-side images
//   stage-report <stage> [--root DIR] [--type T] [--link-prefix P]    the stage evidence report (HTML + Markdown) generated from files, ledger and checks
//   handoff <stage> [--root DIR] [--type T]                           docs/progress/HANDOFF.md: the state of the world for a fresh session
//   interview-prepare | interview-finish | interview-status | interview-answer --item ID --text T [--accept-assumption] | interview-approve --by operator|headless
//                                         MyMxTox (the interview of a task folder, --root = the task folder): each prints one JSON object, exit 0 (findings are data) or 2 {ok:false,error}
//   mxcli-update [--dir DIR] [--force] | --tag vX.Y.Z                 clone/pull mxcli source + install newest verified release; --tag: ensure exactly that version is installed (a pin), nothing else changes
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
import { runGate, renderGate, renderFeedback, layout, detectType } from '../lib/gate.mjs';
import { Ledger } from '../lib/ledger.mjs';
import { lintTree } from '../lib/lint.mjs';
import { checkMatrix } from '../lib/matrix.mjs';
import { stampReview, reviewStatus, renderReviewStatus } from '../lib/review.mjs';
import { lockTests } from '../lib/testlock.mjs';
import { loadPolicy, configureReviews, MAX_REVIEWS, stageModel } from '../lib/policy.mjs';
import { measureProject } from '../lib/mockup-measure.mjs';
import { designSpecFindings } from '../lib/design-spec.mjs';
import { loadCatalog, priceOf, baseModelId } from '../lib/models.mjs';
import { ROLES, GROUPS, PRESETS, belowRecommended, checkAssignment } from '../lib/roles.mjs';
import { collect, renderMarkdown, renderHtml } from '../lib/dashboard.mjs';
import { domainFindings, recordRepro } from '../lib/domain.mjs';
import { execModel } from '../lib/mdlexec.mjs';
import { applyLayout, findMprIn, layoutFindings, qualityFindings, userModules, widgetUsage } from '../lib/mendix-quality.mjs';
import { designFindings, widgetBuildPlanFindings, widgetDeliveryFindings, widgetPlanFindings } from '../lib/design-plan.mjs';
import { designEvidence, designEvidenceFindings } from '../lib/design-compare.mjs';
import { writeStageReport, writeHandoff } from '../lib/stage-report.mjs';
import { updateMxcli, ensureMxcli, defaultMxcliDir } from '../lib/mxcli.mjs';
import { syncHarness } from '../lib/sync.mjs';
import { statePath } from '../lib/paths.mjs';
import { watchSources } from '../lib/watch.mjs';
import { currentUserFlows, needsUserFlows, verifyUserFlows } from '../lib/user-flows.mjs';
import { prepare as interviewPrepare, finish as interviewFinish, status as interviewStatus, answer as interviewAnswer, approve as interviewApprove } from '../lib/interview.mjs';

const harnessDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(harnessDir, '..');
const [cmd, ...rest] = process.argv.slice(2);
const flag = (name, def) => { const i = rest.indexOf(name); if (i < 0) return def; const v = rest[i + 1]; if (v === undefined || /^--[a-z]/.test(v)) throw new Error(`${name} needs a value (got ${v ?? 'nothing'}).`); rest.splice(i, 2); return v; };
const bool = (name) => { const i = rest.indexOf(name); if (i < 0) return false; rest.splice(i, 1); return true; };
const dataDir = () => path.resolve(flag('--data', path.join(root, 'harness', 'learn-data')));
const print = (o) => console.log(typeof o === 'string' ? o : JSON.stringify(o, null, 2));
const version = () => fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim();
// No --type: decide from the folder. An agent that forgot --type mendix used to write its review into memory/ of a Mendix project
// (an empty tree, no trace): the gate never saw it and the whole review was bought again.
const ctx = () => { const given = flag('--type', ''); const r = path.resolve(flag('--root', process.cwd())); const type = given || detectType(r); return { type, root: r, L: layout(r, type) }; };
const exitFor = (s) => (s === 'PASS' ? 0 : s === 'PENDING' ? 2 : 1);

switch (cmd) {
  case 'gate': {
    const stage = rest.shift(); if (!stage) { console.error('usage: gate <stage> [--root DIR] [--type T]'); process.exit(64); }
    const json = bool('--json'), fb = bool('--feedback'); const { type, root: r } = ctx();
    const mxcli = flag('--mxcli', ''); const minTests = Number(flag('--min-tests', 10));
    const userFlows = bool('--user-flows') || process.env.MXA_USER_FLOW_GATE === '1';
    const engine = bool('--engine'); const wantReport = bool('--report') || engine;
    const readiness = bool('--readiness') || process.env.MXA_PLAN_GATE === '1';
    const res = runGate({ root: r, stage, type, mxcli, minTests, userFlows, engine, readiness, lessons: flag('--lessons', undefined) });
    // the evidence report is regenerated whenever the engine runs the gate, so what you read is what the gate saw
    // A report that cannot be written must never touch the gate's own output: the engine reads stdout+stderr of this command as JSON.
    if (wantReport) { try { writeStageReport({ root: r, type, stage, gate: res }); } catch (e) { try { const d = path.join(r, type === 'mendix' ? 'docs/progress/reports' : 'memory/reports'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'last-error.txt'), `${new Date().toISOString()} stage ${stage}: ${e.stack || e.message}\n`); } catch { /* read-only */ } } }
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
  case 'review-status': {
    // Look here BEFORE running a reviewer: a stamp that is still FRESH must not be bought again; a STALE one names what changed.
    const json = bool('--json'); const { L } = ctx();
    const rows = reviewStatus({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix });
    console.log(json ? JSON.stringify(rows, null, 2) : renderReviewStatus(rows));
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
    const global = bool('--global'); const reviews = flag('--reviews', undefined); const minDistinct = flag('--min-distinct', undefined); const preset = flag('--preset', undefined); const { type, root: r } = ctx();
    if (reviews === undefined && minDistinct === undefined && preset === undefined && !Object.keys(models).length) { const p = loadPolicy(global ? '' : r); print({ reviews: p.reviews ?? 3, minDistinctModels: p.minDistinctModels, models: p.models, stages: p.stages, usage: `review-config --reviews 1..${MAX_REVIEWS} --model <role>=<model id> [--global]` }); break; }
    try { const res = configureReviews({ root: global ? '' : r, type, reviews, models, minDistinct, preset }); print({ written: res.file, reviews: res.policy.reviews, models: res.policy.models, stages: res.policy.stages }); } catch (e) { console.error(e.message); process.exit(64); }
    break;
  }
  case 'models': {
    // The team of a task: every role, the model it runs on, what that model costs (EUR per 1M tokens, gateway price list) and hints.
    const json = bool('--json'); const { root: r } = ctx(); const pol = loadPolicy(r); const cat = loadCatalog();
    const rows = ROLES.map(role => { const id = pol.models[role.key] || ''; const m = id ? cat.byId.get(baseModelId(id)) : null; const p = id ? priceOf(cat, id) : null;
      return { role: role.key, title: role.title, group: role.group, model: id || '(the task model)', tier: m?.tier || '', input: p?.input ?? null, output: p?.output ?? null, minTier: role.minTier, agent: role.agent || '', hint: belowRecommended(role, m) ? `below the recommended tier (${role.minTier})` : '' }; });
    const problems = checkAssignment(pol.models, cat);
    if (json) { print({ catalog: { file: cat.file, models: cat.models.length }, presets: PRESETS, roles: rows, problems }); break; }
    console.log(`Price list: ${cat.models.length} models from ${cat.file}`);
    for (const g of GROUPS) {
      const list = rows.filter(x => x.group === g.key); if (!list.length) continue; console.log(`\n${g.title}`);
      for (const x of list) console.log(`  ${x.role.padEnd(15)} ${String(x.model).padEnd(22)} ${(x.tier || '-').padEnd(9)} ${x.input === null ? '        ' : `${x.input}/${x.output}`.padEnd(12)} ${x.title}${x.hint ? `  [${x.hint}]` : ''}`);
    }
    if (problems.length) console.log(`\nCheck:\n- ${problems.join('\n- ')}`);
    console.log(`\nChange: review-config --preset ${PRESETS.join('|')} | --model <role>=<model id> [--global]`);
    break;
  }
  case 'stage-model': {
    // The model for the main conversation of a stage, for the engines: empty = use the model of the task.
    const stage = rest.shift(); if (!stage) { console.error('usage: stage-model <stage> [--root DIR] [--type T]'); process.exit(64); }
    const { type, root: r } = ctx(); console.log(stageModel(loadPolicy(r), type, stage)); break;
  }
  case 'mockup-measure': {
    const json = bool('--json'); const { root: r } = ctx(); const res = measureProject(r);
    if (json) { print({ images: res.images.length, problems: res.problems, file: 'docs/design/MEASURED.md' }); }
    else { console.log(res.images.length ? `Measured ${res.images.length} image(s): docs/design/MEASURED.md and docs/design/measured.json written.` : 'No reference images (PNG) found in source/documents/04-mockups or docs/design/screens.'); for (const p of res.problems) console.log(`  not measured: ${p}`); }
    process.exit(res.images.length ? 0 : 1);
  }
  case 'spec-check': {
    // The same rules the stage 3, 4 and 5 gates run for the design specifications (DSN001-DSN030), without the other gate checks.
    const json = bool('--json'); const stage = flag('--stage', '3'); const { L } = ctx(); const f = designSpecFindings(L, stage);
    if (json) print(f); else { for (const x of f) console.log(`${x.severity.toUpperCase()} ${x.rule} ${x.file}: ${x.message}`); console.log(f.length ? `${f.filter(x => x.severity === 'error').length} error(s), ${f.filter(x => x.severity === 'pending').length} waiting for the operator, ${f.filter(x => x.severity === 'warn').length} advice.` : 'Design specifications: PASS.'); }
    process.exit(f.some(x => x.severity === 'error') ? 1 : f.some(x => x.severity === 'pending') ? 2 : 0);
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
    new Ledger(statePath(project, 'ledger.jsonl')).add({ type: 'layout', ok: r.ok, modules: r.modules, notes: r.notes?.length ? r.notes : undefined });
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
  case 'design-compare': {
    // Mendix by default: the ledger that tells when a page was last changed lives in the Mendix project's state folder.
    const json = bool('--json'); const dtype = flag('--type', 'mendix'); const r = path.resolve(flag('--root', process.cwd())); const led = new Ledger(layout(r, dtype).ledger);
    let ev, findings;
    try { ev = designEvidence(r, { ledger: led, compose: true }); findings = designEvidenceFindings(r, led); }
    catch (e) { console.error(`Design comparison failed: ${e.message}`); process.exit(2); }
    const written = (ev.pages || []).map(p => p.comparison).filter(Boolean); const errors = findings.filter(f => f.severity === 'error').length;
    if (json) { print({ applies: ev.applies, errors, pages: (ev.pages || []).map(p => p), findings, images: written }); process.exit(errors ? 1 : 0); }
    if (!ev.applies && !findings.length) { console.log(`Design comparison does not apply: ${ev.reason}.`); process.exit(0); }
    for (const p of ev.pages) console.log(`${p.status.toUpperCase().padEnd(11)} ${p.page.padEnd(34)} ${p.shot ? p.shot.file : 'no screenshot'}${p.best ? `  palette ${Math.round(p.best.paletteOverlap * 100)}%  ground ${p.best.builtGround} vs ${p.best.refGround}` : ''}`);
    for (const f of findings) console.log(`- [${f.severity.toUpperCase()}] ${f.rule}: ${f.message}`);
    for (const w of written) console.log(`side by side (left reference, right built): ${w}`);
    console.log(errors ? `${errors} design problem(s).` : 'The built pages follow the design.'); process.exit(errors ? 1 : 0);
  }
  case 'stage-report': {
    const stage = rest.shift(); if (!stage) { console.error('usage: stage-report <stage> [--root DIR] [--type T] [--link-prefix P]'); process.exit(64); }
    const prefix = flag('--link-prefix', process.env.MXTOX_LINK_PREFIX || ''); const { type, root: r } = ctx();
    const out = writeStageReport({ root: r, type, stage, linkPrefix: prefix }); console.log(`${out.ready ? 'READY' : 'NOT READY'}: ${out.checks.filter(c => !c.ok).map(c => c.label).join(', ') || 'all checks are OK'}
${path.relative(r, out.files.html)}
${path.relative(r, out.files.md)}`); break;
  }
  case 'handoff': {
    const stage = rest.shift(); if (!stage) { console.error('usage: handoff <stage> [--root DIR] [--type T]'); process.exit(64); }
    const { type, root: r } = ctx(); const out = writeHandoff({ root: r, type, stage }); console.log(path.relative(r, out.file)); break;
  }
  case 'interview-prepare': case 'interview-finish': case 'interview-status': case 'interview-answer': case 'interview-approve': {
    // MyMxTox contract: ONE JSON object on stdout. Exit 0 even when there are findings (they are data), exit 2 with {ok:false,error} on a usage or IO error.
    let out;
    try {
      const r = path.resolve(flag('--root', process.cwd()));
      if (cmd === 'interview-prepare') out = interviewPrepare(r, { type: flag('--type', ''), size: flag('--size', '') });
      else if (cmd === 'interview-finish') out = interviewFinish(r);
      else if (cmd === 'interview-status') { bool('--json'); out = interviewStatus(r); }
      else if (cmd === 'interview-answer') out = interviewAnswer(r, { item: flag('--item', ''), text: flag('--text', ''), accept: bool('--accept-assumption'), by: flag('--by', 'operator') });
      else out = interviewApprove(r, { by: flag('--by', 'operator'), acceptAll: bool('--accept-all-assumptions'), keepInputs: bool('--accept-changed-inputs') });
    } catch (e) { out = { ok: false, error: String(e?.message || e) }; process.exitCode = 2; }
    process.stdout.write(`${JSON.stringify(out)}\n`);   // no process.exit: a piped stdout must flush before the process ends
    break;
  }
  case 'mxcli-update': {
    const tag = flag('--tag', ''); const dir = path.resolve(flag('--dir', process.env.MXTOX_MXCLI_DIR || defaultMxcliDir()));
    const r = tag ? await ensureMxcli({ dir, tag }) : await updateMxcli({ dir, force: bool('--force') });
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
