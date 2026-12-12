import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { parseMatrix } from './matrix.mjs';
import { stateDir, statePath } from './paths.mjs';

const require = createRequire(import.meta.url);
const libDir = path.dirname(fileURLToPath(import.meta.url));
const reporter = pathToFileURL(path.join(libDir, 'flow-reporter.mjs')).href;
const playwrightReporter = path.join(libDir, 'playwright-flow-reporter.mjs');
const contractFile = 'user-flows.json';
const slash = file => file.split(path.sep).join('/');
const ignoreDirs = new Set(['.git', '.icx', '.mxtox', '.agent', 'node_modules', '.venv', '.cache', 'cache', 'test-results', 'playwright-report', '__pycache__']);
const secretFile = /^(?:\.env(?:\.|$)|config\.local\.json$)|\.(?:dat|pem|key)$/i;
const read = file => fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
const json = file => JSON.parse(read(file));
const required = (obj, key) => typeof obj?.[key] === 'string' && obj[key].trim().length > 0;

export function needsUserFlows(type, stage) {
  return stage === (type === 'mendix' ? '6' : 'G') || /^[DE]\d*$/.test(stage);
}

function taskFile(root, value) {
  if (typeof value !== 'string' || value.includes(':') || path.isAbsolute(value) || value.includes('\0')) throw new Error('Use a task-relative file path in user-flows.json.');
  const full = path.resolve(root, value);
  const rel = path.relative(root, full);
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error('Verification inputs must be inside the task.');
  let check = root;
  for (const part of rel.split(path.sep)) {
    if (ignoreDirs.has(part) || secretFile.test(part)) throw new Error(`Cannot use ${slash(rel)} as a verification input.`);
    check = path.join(check, part);
    if (fs.lstatSync(check).isSymbolicLink()) throw new Error(`Verification input ${slash(rel)} uses a link.`);
  }
  return full;
}

function testInputs(root, files) {
  const inputs = new Set(files);
  const source = /\.[cm]?[jt]sx?$/i;
  const extensions = ['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.tsx', '.jsx', '.json'];
  for (const file of inputs) {
    if (!source.test(file)) continue;
    const imports = read(file).matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)["'](\.{1,2}[\/][^"'\r\n]+)["']/g);
    for (const [, entry] of imports) {
      const target = path.resolve(path.dirname(file), entry);
      const candidates = path.extname(target) ? [target] : [target, ...extensions.map(ext => target + ext), ...extensions.map(ext => path.join(target, `index${ext}`))];
      const dependency = candidates.find(candidate => fs.statSync(candidate, { throwIfNoEntry: false })?.isFile());
      if (dependency) inputs.add(taskFile(root, path.relative(root, dependency)));
    }
  }
  return [...inputs];
}

function roundInputs(root, type, stage, data, flows) {
  if (!/^[DE]\d*$/.test(stage)) return [];
  let round = stage;
  let dir = path.join(root, '.agent/rounds', stage);
  if (type === 'mendix') {
    const state = json(statePath(root, 'state.json'));
    const n = Number(stage === 'D' ? state.defect_round : state.enhance_round);
    if (!Number.isInteger(n) || n < 1) throw new Error('The change round has no recorded request files.');
    round = `${stage}${n}`;
    dir = path.join(root, stage === 'D' ? 'qa/defects' : 'qa/changes', `round-${n}`);
  }
  if (!fs.existsSync(dir)) throw new Error(`Could not find the saved request files for ${round}.`);
  const resolved = path.relative(fs.realpathSync(root), fs.realpathSync(dir));
  if (resolved.startsWith('..') || path.isAbsolute(resolved)) throw new Error('Change requests must stay inside the task.');
  const files = [];
  function visit(folder) {
    for (const item of fs.readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, item.name);
      if (item.isSymbolicLink()) throw new Error('Change requests cannot use linked paths.');
      if (item.isDirectory()) visit(file);
      if (item.isFile() && !['DEFECTS.md', 'CHANGES.md', 'RESULTS.md'].includes(item.name)) files.push(file);
    }
  }
  visit(dir);
  if (!files.length) throw new Error(`${round} has no saved change requests to verify.`);
  const coverage = data.changes?.[round];
  for (const file of files) {
    const rel = slash(path.relative(dir, file));
    const ids = coverage && Object.hasOwn(coverage, rel) ? coverage[rel] : null;
    if (!Array.isArray(ids) || !ids.length || ids.some(id => !flows.some(flow => flow.id === id))) {
      throw new Error(`Link ${round} request ${rel} to its required user-flow IDs in changes.${round}.`);
    }
  }
  return files;
}

function loadContract(root, type, stage) {
  const manifest = path.join(root, contractFile);
  if (!fs.existsSync(manifest)) throw new Error('Add user-flows.json with a named executable check for every acceptance criterion.');
  const data = json(taskFile(root, contractFile));
  const trace = taskFile(root, type === 'mendix' ? 'docs/progress/TRACE.md' : 'memory/TRACE.md');
  const { rows } = parseMatrix(read(trace));
  if (!rows.length || new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('Use unique requirement IDs in TRACE.md.');
  if (!Array.isArray(data.flows) || data.flows.length !== rows.length) throw new Error('Define one required user flow for each requirement in TRACE.md.');
  const runner = data.runner;
  if (runner?.kind !== 'playwright' && runner?.kind !== 'node') throw new Error('Choose the playwright or node runner.');
  const task = path.join(root, 'task.json');
  const domain = fs.existsSync(task) ? json(task).domain : '';
  const plan = path.join(root, '.agent/results/stage-P.json');
  const webUi = fs.existsSync(plan) && json(plan).web_ui === true;
  if ((type === 'mendix' || domain === 'webapp' || webUi) && runner.kind !== 'playwright') throw new Error('Mendix and web tasks must exercise their user flows with Playwright.');
  const config = runner.kind === 'playwright' ? taskFile(root, runner.config) : null;
  const flows = rows.map(row => {
    const flow = data.flows.find(item => item?.id === row.id);
    if (!['entry', 'file', 'test'].every(key => required(flow, key))) throw new Error(`${row.id} needs an entry point, a test file and the exact test title.`);
    const file = taskFile(root, flow.file);
    if (!fs.statSync(file).isFile() || !flow.test.startsWith(`[${row.id}] `)) throw new Error(`${row.id} needs a test title starting with [${row.id}] in its specified test file.`);
    if (runner.kind === 'playwright' && (typeof flow.startPath !== 'string' || !/^\/(?![\\/])/.test(flow.startPath))) throw new Error(`${row.id} needs the browser startPath, for example / for the workspace home.`);
    return { id: row.id, entry: flow.entry, expected: row.acceptance, name: flow.test, startPath: flow.startPath, file };
  });
  if (!Array.isArray(data.build) || !data.build.length) throw new Error('List the runnable delivery files or build directories in build.');
  const build = data.build.map(file => taskFile(root, file));
  const testFiles = [...new Set(flows.map(flow => flow.file))];
  const manifestInputs = runner.inputs ?? [];
  if (!Array.isArray(manifestInputs)) throw new Error('runner.inputs must be an array of task-relative paths.');
  const testDependencies = testInputs(root, [...(config ? [config] : []), ...testFiles, ...manifestInputs.map(file => taskFile(root, file))]);
  const inputs = [manifest, trace, ...testDependencies, ...roundInputs(root, type, stage, data, flows), ...build];
  if (build.every(file => [manifest, trace, config, ...testFiles].includes(file))) throw new Error('List the product build itself in addition to the tests.');
  if (type === 'mendix' && !build.some(file => path.extname(file).toLowerCase() === '.mpr' && fs.statSync(file).isFile())) throw new Error('List the Mendix .mpr being run as a build input.');
  return { kind: runner.kind, config, flows, build, files: testFiles, inputs };
}

function snapshot(root, inputs, content = false) {
  const entries = new Map();
  function walk(file) {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) throw new Error(`Verification cannot include the linked path ${slash(path.relative(root, file))}.`);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(file)) {
        if (!ignoreDirs.has(name) && !secretFile.test(name)) walk(path.join(file, name));
      }
    } else if (stat.isFile()) entries.set(file, [stat.size, stat.mtimeMs, stat.ctimeMs]);
  }
  for (const file of inputs) walk(file);
  const meta = createHash('sha256');
  const bytes = createHash('sha256');
  const buffer = content ? Buffer.alloc(1024 * 1024) : null;
  for (const [file, stats] of [...entries].sort(([a], [b]) => a.localeCompare(b))) {
    const rel = slash(path.relative(root, file));
    meta.update(JSON.stringify([rel, ...stats]));
    if (!buffer) continue;
    const digest = createHash('sha256');
    const fd = fs.openSync(file, 'r');
    try {
      let length;
      while ((length = fs.readSync(fd, buffer)) > 0) digest.update(buffer.subarray(0, length));
    } finally { fs.closeSync(fd); }
    bytes.update(JSON.stringify([rel, digest.digest('hex')]));
  }
  return { stamp: meta.digest('hex'), fingerprint: bytes.digest('hex') };
}

export function flowReportFile(root, type) {
  return path.join(type === 'mendix' ? stateDir(root) : path.join(root, '.agent'), 'user-flow-result.json');
}

function writeResult(root, type, result) {
  const file = flowReportFile(root, type);
  const tmp = `${file}.${randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
    fs.renameSync(tmp, file);
  } finally { fs.rmSync(tmp, { force: true }); }
}

function attempt(root, type, stage) {
  const state = type === 'mendix' ? statePath(root, 'state.json') : path.join(root, '.agent/state.json');
  if (!fs.existsSync(state)) return null;
  const data = json(state);
  const stages = data.stages?.filter(s => needsUserFlows(type, String(s.id))) || [];
  if (!stages.some(s => String(s.id) === stage)) return null;
  return JSON.stringify([stages.map(s => [String(s.id), s.runs || 0]), data.defect_round || 0, data.enhance_round || 0]);
}

function runTests(root, spec, temp) {
  const output = path.join(temp, 'report.json');
  const env = { ...process.env };
  // The test process needs the project and its test fixtures. Platform messaging and model credentials stay in the engine.
  for (const key of Object.keys(env)) if (/^(?:AGENT_LLM_|ICX_LLM_|MXTOX_LLM_|ANTHROPIC_|MXA_(?:GITHUB_TOKEN|LINE_CONFIG_JSON|TELEGRAM_CONFIG_JSON)|NODE_(?:OPTIONS|TEST_CONTEXT)$)/i.test(key)) delete env[key];
  env.MXTOX_FLOW_REPORT = output;
  const dbHelper = env.MXA_PG_CREDENTIAL_HELPER;
  delete env.MXA_PG_CREDENTIAL_HELPER;
  if (dbHelper && process.platform === 'win32') {
    const creds = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', dbHelper, '-Action', 'get-db'], { encoding: 'utf8', windowsHide: true, timeout: 20000 });
    if (creds.status !== 0) throw new Error('Could not load local PostgreSQL settings. Open Settings in MxAgentic.');
    const db = JSON.parse(creds.stdout);
    if (db.password) {
      env.PGHOST = '127.0.0.1';
      env.PGPORT = '5432';
      env.PGUSER = db.user || 'postgres';
      env.PGPASSWORD = db.password;
      env.MX_DB_PASSWORD = db.password;
    }
  }
  const minutes = dbHelper ? 30 : 10;
  const opts = { cwd: root, env, windowsHide: true, encoding: 'utf8', timeout: minutes * 60000, maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] };
  const filters = spec.files.map(file => slash(path.relative(root, file)).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
  let argv;
  if (spec.kind === 'node') argv = ['--test', `--test-reporter=${reporter}`, `--test-reporter-destination=${output}`, ...spec.files];
  else {
    let pkg;
    try { pkg = require.resolve('playwright/package.json', { paths: [path.dirname(spec.config), root] }); }
    catch { pkg = require.resolve('playwright/package.json'); }
    argv = [path.join(path.dirname(pkg), 'cli.js'), 'test', '--config', spec.config, '--reporter', playwrightReporter, '--retries=0', '--global-timeout', String(minutes * 60000 - 30000), ...filters];
  }
  const child = spawnSync(process.execPath, argv, opts);
  if (child.error) throw new Error(child.error.code === 'ETIMEDOUT' ? `The verification runner timed out after ${minutes} minutes. If the app it started is still running, stop it before the next check.` : 'Could not start the verification runner.');
  // A runtime left over from an earlier, interrupted run keeps the port: Playwright then starts no test and every flow reads "missing".
  const busy = `${child.stdout || ''}\n${child.stderr || ''}`.match(/(https?:\/\/[^\s]+) is already used/);
  if (busy) throw new Error(`${busy[1]} is already in use, so the delivered build could not start. Stop the app that still runs there (often a runtime left by an interrupted check) and run the check again.`);
  if (!fs.existsSync(output)) throw new Error(`The verification runner did not write a fresh report (exit ${child.status ?? 'unknown'}). Check the test setup and local runtime.`);
  const report = json(output);
  if (spec.kind === 'node') return { cases: report, exitCode: child.status };
  if (!report.server?.startsBuild || !report.server.url) throw new Error('Configure one Playwright webServer with url and reuseExistingServer: false to start the delivered build.');
  const server = new URL(report.server.url);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(server.hostname)) throw new Error('Use a loopback URL for the verification runtime.');
  return { cases: report.cases, exitCode: child.status, origin: server.origin };
}

export function verifyUserFlows(root, type, stage, { minTests = 1 } = {}) {
  root = fs.realpathSync(root);
  const at = new Date().toISOString();
  const base = { version: 1, stage, at, attempt: attempt(root, type, stage) };
  writeResult(root, type, { ...base, status: 'awaiting', reason: 'User-flow checks are running.' });
  let result;
  try {
    const spec = loadContract(root, type, stage);
    const before = snapshot(root, spec.inputs, true);
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mxtox-flows-'));
    let tests;
    try { tests = runTests(root, spec, temp); }
    finally { fs.rmSync(temp, { recursive: true, force: true }); }
    const after = snapshot(root, spec.inputs, true);
    const flows = spec.flows.map(({ file, name, ...flow }) => {
      const cases = tests.cases.filter(item => item.name === name && !path.relative(file, item.file));
      const wrongEntry = spec.kind === 'playwright' && cases.some(item => item.status === 'passed' && (item.start?.origin !== tests.origin || item.start.path !== flow.startPath));
      const noAssertion = spec.kind === 'playwright' && cases.some(item => item.status === 'passed' && !item.asserted);
      const status = !cases.length ? 'missing' : wrongEntry || noAssertion || cases.some(item => item.status === 'failed') ? 'failed' : cases.some(item => item.status === 'skipped') ? 'skipped' : 'passed';
      const detail = wrongEntry ? `the first browser navigation was not ${flow.startPath} on the test server` : noAssertion ? 'no passing Playwright assertion was recorded' : undefined;
      return { ...flow, name, file: slash(path.relative(root, file)), status, detail };
    });
    const problems = flows.filter(flow => flow.status !== 'passed');
    const count = new Set(tests.cases.filter(test => test.status === 'passed').map(test => `${test.file}\0${test.name}`)).size;
    let reason = '';
    if (before.fingerprint !== after.fingerprint || base.attempt !== attempt(root, type, stage)) reason = 'The delivery or its tests changed during verification. Rebuild if needed and rerun.';
    else if (problems.length) reason = summarizeProblems(problems);
    else if (tests.exitCode !== 0) reason = `The verification runner did not exit successfully (${tests.exitCode ?? 'interrupted'}).`;
    else if (count < minTests) reason = `Only ${count} tests passed. At least ${minTests} are required.`;
    result = { ...base, status: reason ? 'awaiting' : 'passed', reason, flows, count, stamp: after.stamp, fingerprint: before.fingerprint };
  } catch (error) { result = { ...base, status: 'awaiting', reason: error.message }; }
  writeResult(root, type, result);
  return result;
}

function summarizeProblems(problems) {
  const groups = new Map();
  for (const flow of problems) {
    const description = `${flow.status}${flow.detail ? ` (${flow.detail})` : ''}`;
    groups.set(description, [...(groups.get(description) || []), flow.id]);
  }
  return [...groups].map(([description, ids]) => ids.length === 1
    ? `${ids[0]} ${description}`
    : `${ids.length} required flows ${description} [${ids.slice(0, 3).join(', ')}${ids.length > 3 ? ', …' : ''}]`).join('. ');
}

// The cheap stamp (sizes and times) differs after any touch, copy or checkout, although the bytes are the same. Hashing the
// delivery then costs seconds, so the verdict of that comparison is remembered per (task, recorded fingerprint, stamp) and,
// when the bytes match, the recorded stamp is refreshed in the report so that the next caller, in any process, is cheap again.
const contentVerdicts = new Map();
function rememberVerdict(key, matches) {
  contentVerdicts.set(key, matches);
  if (contentVerdicts.size > 200) contentVerdicts.delete(contentVerdicts.keys().next().value);
}
function refreshStamp(root, type, report, raw, stamp) {
  try {
    const file = flowReportFile(root, type);
    // A verification that started meanwhile has rewritten the report: leave its placeholder alone.
    if (read(file) !== raw) return false;
    writeResult(root, type, { ...report, stamp });
    return true;
  } catch { return false; }
}

export function currentUserFlows(root, type, stage) {
  let report, raw;
  try { raw = read(flowReportFile(root, type)); report = JSON.parse(raw); }
  catch { return { status: 'awaiting', reason: 'No recorded user-flow run for this delivery.' }; }
  const stale = reason => ({ ...report, status: 'awaiting', reason });
  if (report.version !== 1 || (stage && stage !== report.stage)) return stale('This delivery needs its own user-flow run.');
  if (report.status !== 'passed' && !report.fingerprint) return stale(report.reason || 'User-flow checks did not pass.');
  try {
    if (report.attempt !== attempt(root, type, report.stage)) return stale('The stage has changed since the last test run.');
    const spec = loadContract(root, type, report.stage);
    if (!/^[0-9a-f]{64}$/.test(report.fingerprint)) {
      return stale('The recorded results do not cover the required user flows.');
    }
    let refreshed = '';
    const quick = snapshot(root, spec.inputs);
    if (quick.stamp !== report.stamp) {
      const key = `${root}\0${report.fingerprint}\0${quick.stamp}`;
      let matches = contentVerdicts.get(key);
      if (matches === undefined) {
        const full = snapshot(root, spec.inputs, true);
        matches = full.fingerprint === report.fingerprint;
        rememberVerdict(key, matches);
        if (matches) refreshed = full.stamp;
      }
      if (!matches) return stale('The build, requirements or tests changed since the last run.');
      refreshed ||= quick.stamp;
    }
    if (report.status !== 'passed') return stale(report.reason || 'User-flow checks did not pass.');
    if (!spec.flows.every(flow => report.flows?.some(check => check.id === flow.id && check.name === flow.name && check.status === 'passed'))) {
      return stale('The recorded results do not cover the required user flows.');
    }
    if (refreshed && refreshStamp(root, type, report, raw, refreshed)) return { ...report, stamp: refreshed };
  } catch (error) { return stale(error.message); }
  return report;
}
