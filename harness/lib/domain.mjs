// Domain gates (MxTox 0.6.0): rules that were only advice in the skills are now checked in code, per task domain.
//   altair  .rmp structure, operator classes against the installed operator list (deprecated ones are a warning),
//           connections, seed, absolute paths, and a "same numbers as the Python original" comparison file
//   ml      split before fit, no fit on the full data, baseline, seeds
//   dl      seeds, determinism statement, pinned framework, training log, reproducibility record (two runs agree)
//   webapp  static accessibility scan (alt, lang, labels, clickable divs) and security scan (innerHTML, eval, CORS *,
//           SQL concatenation, shell strings, committed .env, no lockfile)
// A rule can be silenced on one line with a comment `mxtox-allow: <reason>` (the reason is mandatory and visible).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const BOM = String.fromCharCode(0xFEFF);
const SKIP = new Set(['node_modules', '.git', '.venv', 'venv', '.run', '.next', 'dist', 'build', '__pycache__', '.pytest_cache', 'coverage', 'vendor', 'third_party', 'test-results', '.agent', '.claude']);
const F = (rule, message, file = '', severity = 'error', line = 0) => ({ rule, severity, file, line, message });
const read = (f) => { try { return fs.readFileSync(f, 'utf8').replace(BOM, ''); } catch { return ''; } };

export function walk(dir, exts, max = 4000) {
  const out = [];
  (function rec(d) {
    let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      if (out.length >= max) return;
      if (SKIP.has(e.name) || e.isSymbolicLink()) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) rec(p); else if (!exts || exts.includes(path.extname(e.name).toLowerCase())) out.push(p);
    }
  })(dir);
  return out;
}
const rel = (root, f) => path.relative(root, f).split(path.sep).join('/');
const allowed = (line) => /mxtox-allow:\s*\S+/.test(line);
const isTestPath = (r) => /\.min\.(?:js|css)$/.test(r) || /(?:^|\/)(?:tests?|ui-tests|e2e|__tests__)\//i.test(r) || /(?:^|\/)test_[^/]*$|\.(?:test|spec)\./i.test(r);

/** Source text of a .py or .ipynb file (notebook: code cells only). */
export function codeOf(file) {
  const t = read(file);
  if (!file.endsWith('.ipynb')) return t;
  try { return JSON.parse(t).cells.filter(c => c.cell_type === 'code').map(c => [].concat(c.source || []).join('')).join('\n'); } catch { return ''; }
}
const stripPyComments = (t) => t.split(/\r?\n/).map(l => l.replace(/(^|\s)#.*$/, '$1'));

/** Which domains apply: the declared one plus what the files show. */
export function detectDomains(root, work) {
  const set = new Set(); let declared = '';
  try { declared = String(JSON.parse(read(path.join(root, 'task.json'))).domain || '').toLowerCase(); } catch { /* none */ }
  if (['altair', 'ml', 'dl', 'webapp', 'data'].includes(declared)) set.add(declared);
  if (declared === 'dl') set.add('ml');
  const files = walk(work, ['.rmp', '.py', '.ipynb', '.html', '.tsx', '.jsx'], 1500);
  if (files.some(f => f.endsWith('.rmp'))) set.add('altair');
  const py = files.filter(f => /\.(py|ipynb)$/.test(f)).map(codeOf).join('\n');
  if (/\b(?:from|import)\s+(?:sklearn|xgboost|lightgbm|catboost|statsmodels)\b/.test(py)) set.add('ml');
  if (/\b(?:from|import)\s+(?:torch|tensorflow|keras|transformers|pytorch_lightning|jax)\b/.test(py)) { set.add('dl'); set.add('ml'); }
  if (files.some(f => /\.(html|tsx|jsx)$/.test(f)) || fs.existsSync(path.join(work, 'package.json'))) set.add('webapp');
  return set;
}

// ---------------------------------------------------------------- Altair
let OPS = null;
function coreOperators() {
  if (!OPS) { try { OPS = new Set(JSON.parse(read(path.join(here, '..', 'data', 'altair-core-operators.json'))).operators); } catch { OPS = new Set(); } }
  return OPS;
}
let DEPRECATED;
/** Core operators that Altair AI Studio 2026.1 still loads but marks as deprecated: key -> replacement key ('' when the installation names none). */
function deprecatedOperators() {
  if (!DEPRECATED) { try { DEPRECATED = new Map(Object.entries(JSON.parse(read(path.join(here, '..', 'data', 'altair-deprecated-operators.json'))).deprecated)); } catch { DEPRECATED = new Map(); } }
  return DEPRECATED;
}
/** Minimal well-formedness check + operator/connect extraction (no XML library needed). */
export function parseRmp(text) {
  const issues = []; const ops = [];
  const clean = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<\?[\s\S]*?\?>/g, '');
  const re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  const stack = []; let m, last = 0, rootName = '';
  const blocks = []; const blockStack = [];
  while ((m = re.exec(clean))) {
    const gap = clean.slice(last, m.index); if (/<[A-Za-z/]/.test(gap)) { issues.push(`malformed tag near offset ${last}`); break; }
    last = re.lastIndex;
    const [, close, name, attrs, self] = m;
    const attr = (k) => { const a = attrs.match(new RegExp(`\\b${k}\\s*=\\s*"([^"]*)"`)); return a ? a[1] : null; };
    if (close) {
      const top = stack.pop();
      if (top !== name) { issues.push(`</${name}> does not match <${top || 'nothing'}>`); break; }
      if (name === 'process') blockStack.pop();
      continue;
    }
    if (!rootName) rootName = name;
    if (name === 'process' && !self) { const b = { names: new Map(), connects: [] }; blocks.push(b); blockStack.push(b); }
    if (name === 'operator') { const cur = blockStack[blockStack.length - 1]; const o = { cls: attr('class'), name: attr('name'), activated: attr('activated') !== 'false' }; ops.push(o); if (cur) cur.names.set(o.name, (cur.names.get(o.name) || 0) + 1); }
    if (name === 'connect') { const cur = blockStack[blockStack.length - 1]; if (cur) cur.connects.push({ from: attr('from_op'), to: attr('to_op') }); }
    if (!self) stack.push(name);
  }
  if (!issues.length && stack.length) issues.push(`unclosed <${stack[stack.length - 1]}>`);
  return { issues, ops, blocks, rootName };
}
const RANDOM_OPS = /^(?:split_data|cross_validation|split_validation|random_forest|bagging|sample|shuffle|k_means|x_means|neural_net|deep_learning|gradient_boosted_trees|generate_data|random_|loop_and_average)/;
export function altairStructure(root, work) {
  const out = []; const files = walk(work, ['.rmp']);
  if (!files.length) return [F('ALT001', 'The task is an Altair AI Studio task but workspace/ contains no .rmp process.', 'workspace')];
  const core = coreOperators(), deprecated = deprecatedOperators();
  for (const f of files) {
    const r = rel(root, f); const text = read(f); const p = parseRmp(text);
    for (const i of p.issues) out.push(F('ALT002', `${r} is not well-formed XML: ${i}.`, r));
    if (p.issues.length) continue;
    if (p.rootName !== 'process' || !/<process\s+version="/.test(text)) { out.push(F('ALT003', `${r}: the root element must be <process version="...">.`, r)); continue; }
    const real = p.ops.filter(o => o.cls && o.cls !== 'process');
    if (!real.length) out.push(F('ALT007', `${r} has no operators: the process does nothing.`, r));
    else if (!real.some(o => o.activated)) out.push(F('ALT007', `${r}: every operator is deactivated.`, r));
    const warned = new Set();
    for (const o of p.ops) {
      if (!o.cls) out.push(F('ALT004', `${r}: an operator without class (name ${o.name}).`, r));
      else if (core.size && !o.cls.includes(':') && !core.has(o.cls)) out.push(F('ALT004', `${r}: operator class "${o.cls}" (${o.name}) does not exist in Altair AI Studio 2026.1 core. Check the exact key in the operator list; extension operators are written "extension:key".`, r));
      else if (!o.cls.includes(':') && deprecated.has(o.cls) && !warned.has(o.cls)) {
        // A warning, once per class and file: the process still loads and runs, the operator is just no longer maintained.
        warned.add(o.cls); const use = deprecated.get(o.cls);
        out.push(F('ALT015', `${r}: operator class "${o.cls}" (${o.name}) is deprecated in Altair AI Studio 2026.1. ${use ? `Use "${use}".` : 'Search the installed operators for its current replacement.'}`, r, 'warn'));
      }
    }
    for (const b of p.blocks) {
      for (const [n, c] of b.names) if (c > 1) out.push(F('ALT005', `${r}: operator name "${n}" is used ${c} times in one subprocess; names must be unique.`, r));
      for (const c of b.connects) for (const side of [c.from, c.to]) if (side && !b.names.has(side)) out.push(F('ALT006', `${r}: a connection refers to "${side}", which is not an operator of the same subprocess.`, r));
    }
    for (const m of text.matchAll(/<parameter key="([^"]+)" value="([^"]*)"/g)) if (/^(?:[A-Za-z]:[\\/]|\/Users\/|\/home\/)/.test(m[2])) { out.push(F('ALT008', `${r}: parameter ${m[1]} holds the absolute path "${m[2].slice(0, 60)}"; use a %{project_dir} macro or a relative path.`, r)); break; }
    if (real.some(o => RANDOM_OPS.test(o.cls)) && !/<parameter key="random_seed" value="\d+"/.test(text)) out.push(F('ALT009', `${r} uses a random operator but the process has no random_seed parameter (set the Process random seed).`, r));
  }
  return out;
}
/** The "same numbers as the Python original" gate. File: workspace/compare/altair-vs-python.json
 *  {"rows":[{"metric":"accuracy","python":0.91,"altair":0.9098,"tolerance":0.005}]} (tolerance is relative unless "mode":"abs"). */
export function altairComparison(root, work) {
  const rmps = walk(work, ['.rmp']); if (!rmps.length) return [];
  const inputs = [...walk(path.join(root, 'task', 'inputs'), ['.py', '.ipynb']), ...walk(work, ['.py', '.ipynb']).filter(f => !isTestPath(rel(root, f)) && /python|reference|original|source/i.test(rel(root, f)))];
  const file = path.join(work, 'compare', 'altair-vs-python.json');
  if (!inputs.length && !fs.existsSync(file)) return []; // no Python original to match
  const r = rel(root, file);
  if (!fs.existsSync(file)) return [F('ALT010', `A Python original exists but ${r} is missing. Run both and put the real numbers side by side: {"rows":[{"metric","python","altair","tolerance"}]}.`, r)];
  let j; try { j = JSON.parse(read(file)); } catch { return [F('ALT011', `${r} is not valid JSON.`, r)]; }
  const rows = Array.isArray(j.rows) ? j.rows : []; const out = [];
  if (!rows.length) return [F('ALT011', `${r} has no rows.`, r)];
  for (const [i, x] of rows.entries()) {
    const a = Number(x.python), b = Number(x.altair), tol = Number(x.tolerance);
    if (!x.metric || ![a, b, tol].every(Number.isFinite) || x.python === null || x.altair === null || x.tolerance === null) { out.push(F('ALT011', `${r} row ${i + 1}: metric, python, altair and tolerance must all be given as numbers.`, r)); continue; }
    if (tol < 0 || (x.mode !== 'abs' && tol > 0.05)) { out.push(F('ALT012', `${r} row ${i + 1} (${x.metric}): tolerance ${tol} is not allowed (relative tolerance must be 0..0.05).`, r)); continue; }
    const diff = x.mode === 'abs' ? Math.abs(a - b) : Math.abs(a - b) / Math.max(Math.abs(a), 1e-12);
    if (diff > tol) out.push(F('ALT013', `${r} row ${i + 1} (${x.metric}): python ${a} vs altair ${b} differ by ${diff.toPrecision(3)} > tolerance ${tol}. The Altair process does not reproduce the original.`, r));
  }
  const newest = Math.max(...rmps.map(f => fs.statSync(f).mtimeMs));
  if (fs.statSync(file).mtimeMs + 1000 < newest) out.push(F('ALT014', `${r} is older than the newest .rmp: re-run both and refresh the comparison.`, r));
  return out;
}

// ---------------------------------------------------------------- ML / DL
const SPLIT = /\b(?:train_test_split|KFold|StratifiedKFold|StratifiedShuffleSplit|ShuffleSplit|TimeSeriesSplit|GroupKFold|GroupShuffleSplit|cross_val_score|cross_validate|cross_val_predict|GridSearchCV|RandomizedSearchCV|random_split|validation_split)\b|\.split\(/;
const PRE = /(?:scaler|imputer|encoder|pca|selector|vectorizer|normali[sz]er|transformer|tfidf|svd|binarizer|discretizer)\w*\s*\.\s*(?:fit_transform|fit)\s*\(\s*([A-Za-z_][\w.]*)?/i;
const FULL = /^(?:X|df|data|dataset|features|x|all_data|full|X_all|df_all)$/;
export function mlFindings(root, work, domains) {
  const out = []; const files = walk(work, ['.py', '.ipynb']).filter(f => !isTestPath(rel(root, f)));
  const code = files.map(f => ({ f, lines: stripPyComments(codeOf(f)) })).filter(c => /\b(?:sklearn|xgboost|lightgbm|catboost|torch|tensorflow|keras|statsmodels)\b/.test(c.lines.join('\n')));
  if (!code.length) return domains.has('ml') && !domains.has('dl') ? [F('ML000', 'The task is an ML task but no Python model code was found in workspace/.', 'workspace')] : [];
  let anySplit = false;
  for (const { f, lines } of code) {
    const r = rel(root, f); const firstSplit = lines.findIndex(l => SPLIT.test(l)); if (firstSplit >= 0) anySplit = true;
    lines.forEach((l, i) => {
      const m = l.match(PRE); if (!m || allowed(l)) return;
      if (firstSplit >= 0 && i < firstSplit) out.push(F('ML001', `${r}:${i + 1}: a preprocessing step is fitted BEFORE the data is split (split is on line ${firstSplit + 1}). Split first, fit on the training part only, or put the step in a Pipeline inside the validation loop.`, r, 'error', i + 1));
      else if (m[1] && FULL.test(m[1].split('.')[0])) out.push(F('ML001', `${r}:${i + 1}: a preprocessing step is fitted on "${m[1]}", which looks like the full data set (leakage). Fit on X_train only.`, r, 'error', i + 1));
    });
  }
  if (!anySplit) out.push(F('ML002', 'No train/test or cross-validation split was found in the model code. Split before any fitting (train_test_split, KFold, cross_val_score, ...).', 'workspace'));
  const codeText = code.map(c => c.lines.join('\n')).join('\n');
  const alltext = codeText + '\n' + read(path.join(root, 'DELIVERY.md')) + '\n' + walk(path.join(work, 'results'), ['.md', '.json', '.txt', '.csv'], 40).map(read).join('\n');
  if (!/\b(?:Dummy(?:Classifier|Regressor)|baseline|naive|majority|persistence|mean[_ ]predictor)\b/i.test(alltext)) out.push(F('ML003', 'No baseline comparison found (DummyClassifier/DummyRegressor, a naive forecast, or a "baseline" row in the results or DELIVERY.md). Report the metric against a baseline.', 'workspace'));
  if (!/\b(?:random_state|random_seed|np\.random\.seed|random\.seed|default_rng|manual_seed|set_seed|set_random_seed|seed_everything)|\bseed\s*=/.test(codeText)) out.push(F('ML004', 'No random seed is set (random_state=, np.random.seed, default_rng, ...). Results must be reproducible.', 'workspace'));
  return out;
}
export function dlFindings(root, work) {
  const out = []; const files = walk(work, ['.py', '.ipynb']).filter(f => !isTestPath(rel(root, f)));
  const text = files.map(codeOf).join('\n'); if (!/\b(?:torch|tensorflow|keras|transformers|jax)\b/.test(text)) return out;
  if (!/(?:torch\.manual_seed|tf\.random\.set_seed|keras\.utils\.set_random_seed|seed_everything|set_seed\s*\(|jax\.random\.PRNGKey)/.test(text)) out.push(F('DL001', 'No framework seed is set (torch.manual_seed, tf.random.set_seed, keras.utils.set_random_seed, seed_everything, ...).', 'workspace'));
  const deliver = read(path.join(root, 'DELIVERY.md')) + read(path.join(work, 'README.md'));
  if (!/(?:use_deterministic_algorithms|cudnn\.deterministic|TF_DETERMINISTIC_OPS|enable_op_determinism)/.test(text) && !/\b(?:non-?deterministic|determinism|reproducib)/i.test(deliver)) out.push(F('DL002', 'Neither deterministic settings in the code nor a statement about determinism / run-to-run variation in DELIVERY.md.', 'DELIVERY.md'));
  const req = read(path.join(work, 'requirements.txt'));
  if (req && !/^(?:torch|tensorflow|keras|jax)\w*\s*==/mi.test(req)) out.push(F('DL003', 'requirements.txt does not pin the deep-learning framework (torch==x / tensorflow==x).', 'workspace/requirements.txt'));
  if (!walk(work, ['.json', '.csv', '.txt', '.log', '.md']).some(f => /(?:history|metrics|train.*log|training|events|loss)/i.test(path.basename(f)) && fs.statSync(f).size > 20)) out.push(F('DL004', 'No training log found (history/metrics/training log file with the loss and metric per epoch).', 'workspace'));
  if (!/\b(?:val_|valid|validation|random_split|validation_split)/.test(text)) out.push(F('DL005', 'No validation set or evaluation step found in the training code.', 'workspace'));
  const repro = ['repro.json', 'reproducibility.json'].map(n => path.join(work, 'results', n)).find(f => fs.existsSync(f));
  if (!repro) out.push(F('DL006', 'No reproducibility record: train twice with the same seed and run `mxtox repro-record --metric <name> --values a,b --tolerance t` (writes workspace/results/repro.json).', 'workspace/results'));
  else {
    let j = {}; try { j = JSON.parse(read(repro)); } catch { /* handled below */ }
    const v = (j.runs || []).map(Number), tol = Number(j.tolerance);
    if (v.length < 2 || !v.every(Number.isFinite) || !Number.isFinite(tol)) out.push(F('DL007', 'repro.json needs "runs" (at least 2 numbers) and a numeric "tolerance".', 'workspace/results/repro.json'));
    else if (Math.max(...v) - Math.min(...v) > tol) out.push(F('DL007', `Two runs with the same seed differ by ${(Math.max(...v) - Math.min(...v)).toPrecision(3)} > tolerance ${tol}: training is not reproducible. Fix the seeds / data order or state and justify a larger tolerance.`, 'workspace/results/repro.json'));
  }
  return out;
}
export function recordRepro(work, { metric, values, tolerance }) {
  const dir = path.join(work, 'results'); fs.mkdirSync(dir, { recursive: true });
  const runs = String(values).split(',').map(Number); if (runs.length < 2 || !runs.every(Number.isFinite) || !(Number(tolerance) >= 0)) throw new Error('--values needs at least two numbers, --tolerance a number');
  const f = path.join(dir, 'repro.json'); fs.writeFileSync(f, JSON.stringify({ metric, runs, tolerance: Number(tolerance), at: new Date().toISOString() }, null, 2)); return f;
}

// ---------------------------------------------------------------- Webapp
const A11Y = [
  ['WEB001', /<img\b(?![^>]*\balt\s*=)[^>]*>/i, 'An <img> without alt text. Give meaningful alt (or alt="" for decoration).'],
  ['WEB002', /<html\b(?![^>]*\blang\s*=)[^>]*>/i, '<html> without a lang attribute.'],
  ['WEB003', /<input\b(?![^>]*\btype\s*=\s*["'](?:hidden|submit|button|reset|image)["'])(?![^>]*\b(?:aria-label|aria-labelledby|id|title)\s*=)[^>]*>/i, 'An <input> without a label (no id for <label for>, no aria-label).'],
  ['WEB004', /<(?:div|span)\b[^>]*\bonClick\s*=(?![^>]*\brole\s*=)[^>]*>/, 'A clickable <div>/<span> without role (use a <button> or add role and keyboard handling).'],
  ['WEB005', /\btabIndex\s*=\s*\{?["']?[1-9]/i, 'A positive tabindex breaks the natural focus order.'],
  ['WEB006', /<button\b[^>]*>\s*<\/button>/i, 'An empty <button> has no accessible name.'],
];
const SECURITY = [
  ['SEC001', /dangerouslySetInnerHTML|\.innerHTML\s*=(?!=)|insertAdjacentHTML|document\.write\s*\(/, 'Raw HTML injection (XSS risk). Escape the content or sanitize it.'],
  ['SEC002', /\beval\s*\(|new\s+Function\s*\(/, 'eval / new Function runs dynamic code.'],
  ['SEC003', /Access-Control-Allow-Origin['"]?\s*[:,]\s*['"]\*|cors\(\s*\{[^}]*origin\s*:\s*['"]\*/, 'CORS allows every origin.'],
  ['SEC004', /\b(?:query|execute|raw)\s*\(\s*(?:`[^`]*\$\{|f["'][^"']*\{|["'][^"']*["']\s*\+)/, 'SQL built by string concatenation / interpolation. Use parameters.'],
  ['SEC005', /\bexec(?:Sync)?\s*\(\s*(?:`[^`]*\$\{|["'][^"']*["']\s*\+)|os\.system\s*\(\s*f?["'][^"']*(?:\{|%s)|shell\s*=\s*True/, 'A shell command built from variables (injection risk).'],
  ['SEC006', /verify\s*=\s*False|rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/, 'TLS verification is switched off.'],
  ['SEC007', /app\.run\([^)]*debug\s*=\s*True|\bDEBUG\s*=\s*True\b/, 'Debug mode is on in code that ships.'],
  ['SEC008', /(?:localStorage|sessionStorage)\.setItem\(\s*['"][^'"]*(?:token|password|secret|jwt)/i, 'A token or password is kept in web storage.'],
];
export function webappFindings(root, work) {
  const out = []; const files = walk(work, ['.html', '.htm', '.tsx', '.jsx', '.js', '.ts', '.vue', '.py', '.mjs'], 1500).filter(f => !isTestPath(rel(root, f)));
  const seen = new Set();
  for (const f of files) {
    const r = rel(root, f); const text = read(f); if (text.length > 400000) continue;
    const lines = text.split(/\r?\n/); const isMarkup = /\.(?:html?|tsx|jsx|vue)$/.test(f); const isPage = /\.html?$/.test(f);
    const add = (rule, msg, i) => { const k = rule + r; if (seen.has(k)) return; seen.add(k); out.push(F(rule, `${r}:${i + 1}: ${msg}`, r, 'error', i + 1)); };
    if (isMarkup) {
      for (const [rule, re, msg] of A11Y) {
        if (rule === 'WEB002' && !isPage) continue;
        const mm = text.match(re);
        if (mm) { const i = text.slice(0, mm.index).split('\n').length - 1; if (!allowed(lines[i] || '')) add(rule, msg, i); }
      }
      if (isPage && /<head\b/i.test(text) && !/<title\b/i.test(text)) add('WEB007', 'The page has no <title>.', 0);
    }
    lines.forEach((l, i) => { if (allowed(l) || /^\s*(?:\/\/|#|\*)/.test(l)) return; for (const [rule, re, msg] of SECURITY) if (re.test(l)) add(rule, msg, i); });
  }
  if (fs.existsSync(path.join(work, '.env')) && !/^\.env\b/m.test(read(path.join(work, '.gitignore')) + read(path.join(root, '.gitignore')))) out.push(F('SEC009', 'workspace/.env exists and is not in .gitignore: secrets may be committed.', 'workspace/.env'));
  if (fs.existsSync(path.join(work, 'package.json')) && !['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'npm-shrinkwrap.json'].some(n => fs.existsSync(path.join(work, n)))) out.push(F('SEC010', 'package.json has no lockfile: dependency versions are not reproducible or auditable.', 'workspace/package.json'));
  return out;
}

/** Entry point for the gates. stage: 'B' (Altair structure only) | 'V' | 'round'. Returns findings. */
export function domainFindings(root, work, stage = 'V') {
  const d = detectDomains(root, work); const out = [];
  if (d.has('altair')) out.push(...altairStructure(root, work), ...(stage === 'B' ? [] : altairComparison(root, work)));
  if (stage === 'B') return out;
  if (d.has('ml')) out.push(...mlFindings(root, work, d));
  if (d.has('dl')) out.push(...dlFindings(root, work));
  if (d.has('webapp')) out.push(...webappFindings(root, work));
  return out;
}
