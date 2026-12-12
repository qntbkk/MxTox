// MxTox lint: fast, dependency-free rules that run inside the gates (no tokens). Every finding has a rule id, a file
// and a message the agent can act on. Written from scratch; Mendix model rules (naming, security, performance) come
// from `mxcli lint`, which the gate runs when mxcli is available.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

// .icx is the engine's own state, prompts and logs (agents may not edit it), so it is not project code.
const SKIP_DIRS = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', 'dist', 'build', '.next', '.run', 'test-results', 'playwright-report', '.mxcli', '.icx', '.mxtox', 'learn-data', 'screens', 'evidence', 'outputs', 'data']);
export const TEXT_EXT = new Set(['.md', '.txt', '.json', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.ps1', '.psm1', '.sh', '.yml', '.yaml', '.toml', '.ini', '.cfg', '.env', '.html', '.css', '.mdl', '.xml', '.cs', '.java', '.sql']);
export const MAX_FILE = 1_000_000;

// prune: optional (relative folder path with forward slashes) => true to not enter that folder (thousands of snapshot and cache files cost seconds)
export function walkFiles(root, { exts = TEXT_EXT, max = 4000, maxFileSize = MAX_FILE, prune = null } = {}) {
  const out = [];
  (function rec(d) {
    let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      if (out.length >= max) return;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.git') && !(prune && prune(path.relative(root, p).split(path.sep).join('/')))) rec(p); }
      else if (exts.has(path.extname(e.name).toLowerCase()) && !/package-lock\.json$|\.min\./.test(e.name)) { try { if (fs.statSync(p).size <= maxFileSize) out.push(p); } catch { /* ignore */ } }
    }
  })(root);
  return out;
}
const BOM = String.fromCharCode(0xFEFF);
const read = (f) => { try { return fs.readFileSync(f, 'utf8').replace(BOM, ''); } catch { return ''; } };

// A live pilot needed seven gate-fix rounds to find the Mendix way out of a demo-user password in MDL. Say it directly.
const MDL_SECRET_FIX = (what) => `Possible ${what} in an MDL script (for example CREATE DEMO USER ... Password: '...'). Keep passwords out of the model: create a String constant with an EMPTY default (e.g. Mod.CONST_DemoPassword), set its value per environment (run configuration or MX_ environment variable, never in a file), and create the demo/test accounts in an after-startup microflow that does nothing while the constant is empty. Then remove the literal and DROP DEMO USER the old ones.`;
const PLACEHOLDER = /^(?:your|xxx|changeme|example|dummy|test|placeholder|<|\$\{|%|\*{3})/i;
const SECRETS = [
  [/sk-ant-[A-Za-z0-9_-]{20,}/, 'Anthropic key'],
  [/\bghp_[A-Za-z0-9]{30,}/, 'GitHub token'],
  [/github_pat_[A-Za-z0-9_]{30,}/, 'GitHub token'],
  [/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, 'private key'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'AWS access key'],
  [/\b\d{8,10}:[A-Za-z0-9_-]{35}\b/, 'Telegram bot token'],
  [/\b(?:password|passwd|secret|api[_-]?key|token)\b["']?\s*[:=]\s*["']([^"'\s]{8,})["']/i, 'hard-coded credential',
    (m) => !PLACEHOLDER.test(m[1]) && !/process\.env|os\.environ|getenv/i.test(m[0])],
];
const BUILD_WORDS = /\b(?:Stage\s+\d|(?:BR|FR|NFR|AC|UC|INT)-\d{1,4}|TODO|TBD|FIXME|lorem ipsum)\b/;
const NON_ISO_DATE = /\b(?:\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2}\s(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s\d{4})\b/;
const USER_PROFILE_PATH = /[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"']+/i;
const CODE_EXT = new Set(['.py', '.js', '.mjs', '.ts', '.tsx', '.ps1', '.psm1', '.sh', '.json', '.yml', '.yaml']);
// Exact matches observed in a clean mxcli v0.34 project. Limit the examples to the stock paths.
// Generated login labels are checked again on every run, including every other match on that line.
const MENDIX_STOCK = new Map([
  ['.claude/skills/manage-security/SKILL.md', '3956fc7a8690f31f3fadcf8505df8c74f6225c9a9e1e699918d4446850148c8e'],
  ['.ai-context/skills/manage-security/SKILL.md', '3956fc7a8690f31f3fadcf8505df8c74f6225c9a9e1e699918d4446850148c8e'],
  ['.claude/skills/rest-client/SKILL.md', 'c40b5a74c7d0d0900f7f45e8f42b688cc018c781765c3bc626e21049bcd0d10c'],
  ['.ai-context/skills/rest-client/SKILL.md', 'c40b5a74c7d0d0900f7f45e8f42b688cc018c781765c3bc626e21049bcd0d10c'],
  ['deployment/web/js/login_i18n.js', '5029ab32483aa1ff39ee3dc7fc22cebc5d3faf0dbe26f471e9aa8f3efc5c2825'],
  ['deployment/web/js/login_i18n.json', '5029ab32483aa1ff39ee3dc7fc22cebc5d3faf0dbe26f471e9aa8f3efc5c2825'],
]);

/** Lint every text file under root. opts: {type: 'generic'|'mendix'} */
export function lintTree(root, opts = {}) {
  const findings = [];
  const add = (rule, severity, file, message, line) => findings.push({ rule, severity, file: path.relative(root, file).split(path.sep).join('/'), line, message });
  const files = opts.include ? opts.include.flatMap(x => { const p = path.join(root, x); try { return fs.statSync(p).isDirectory() ? walkFiles(p) : [p]; } catch { return []; } }) : walkFiles(root);
  // Task-scoped exceptions: <root>/.mxtox-lint-allow.json = [{"file":"rel/path","text":"exact matched text","reason":"why"}]
  let allowed = []; try { const j = JSON.parse(read(path.join(root, '.mxtox-lint-allow.json'))); if (Array.isArray(j)) allowed = j.filter(a => a && typeof a.file === 'string' && /^[0-9a-f]{64}$/.test(a.sha256 || '') && a.reason); } catch { /* no allow-list */ }
  for (const f of files) {
    const text = read(f); const ext = path.extname(f).toLowerCase(); const rel = path.relative(root, f).split(path.sep).join('/');
    const lines = text.split(/\r?\n/);
    lines.forEach((ln, i) => {
      if (/mxtox-lint-ignore/.test(ln)) return;
      for (const [re, what, ok] of SECRETS) {
        // every match on the line is checked; a project allow-list entry skips only that exact matched text in that file
        for (const m of ln.matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'))) {
          if (ok && !ok(m)) continue;
          const hash = sha(m[0]);
          if (opts.type === 'mendix' && MENDIX_STOCK.get(rel) === hash) continue;
          if (allowed.some(a => a.file === rel && a.sha256 === hash)) continue;
          add('SEC001', 'error', f, ext === '.mdl' ? MDL_SECRET_FIX(what) : `Possible ${what} in the file. Move it to an environment variable or a DPAPI secret and rotate it.`, i + 1);
        }
      }
      const comment = ['.sh', '.ps1', '.psm1', '.py'].includes(ext) && /^\s*#/.test(ln);
      if (!comment && USER_PROFILE_PATH.test(ln) && CODE_EXT.has(ext) && !/test|spec/i.test(rel)) add('PATH001', 'error', f, 'Absolute path into a user profile. Use a path relative to the project or an environment variable.', i + 1);
    });
    const delivered = /(^|\/)(DELIVERY|USER-GUIDE|README)\.(md|html)$/i.test(rel);
    if (delivered && /\{\{[A-Z_]+\}\}/.test(text)) add('DOC001', 'error', f, 'Unfilled {{PLACEHOLDER}} in a delivered document.');
    if (/(^|\/)(DELIVERY|USER-GUIDE)\.md$/i.test(rel) && /\b(?:TBD|TODO|FIXME)\b|\?\?\?/.test(text)) add('DOC002', 'error', f, 'Open TBD/TODO/??? in a delivered document: resolve it or move it to "Known limits".');
    if (ext === '.mdl') {
      lines.forEach((ln, i) => {
        if (!/\b(?:caption|title|label|message|text|content|placeholder)\b/i.test(ln)) return;
        for (const q of ln.match(/'(?:[^']|'')*'|"[^"]*"/g) || []) {
          if (BUILD_WORDS.test(q)) add('TXT001', 'error', f, `User-visible text holds a build-process word (${q.slice(0, 40)}). Users must never see requirement ids, stages or TODOs.`, i + 1);
          if (NON_ISO_DATE.test(q)) add('TXT002', 'warn', f, `Non-ISO date literal in user text (${q.slice(0, 40)}). Use a date format, not a typed date.`, i + 1);
        }
      });
    }
  }
  const exists = (p) => fs.existsSync(path.join(root, p));
  if (opts.type !== 'mendix') {
    const hasPy = walkFiles(root, { exts: new Set(['.py']) }).length > 0;
    const hasJs = walkFiles(root, { exts: new Set(['.js', '.mjs', '.ts', '.tsx']) }).length > 0;
    if (hasPy && !exists('requirements.txt') && !exists('pyproject.toml')) findings.push({ rule: 'DEP001', severity: 'error', file: '', message: 'Python code without requirements.txt (or pyproject.toml).' });
    if (exists('requirements.txt')) {
      read(path.join(root, 'requirements.txt')).split(/\r?\n/).forEach((l, i) => {
        const t = l.trim();
        if (t && !t.startsWith('#') && !t.startsWith('-') && !/[=<>~!@]/.test(t)) add('DEP002', 'error', path.join(root, 'requirements.txt'), `Unpinned dependency "${t}": pin it with == (reproducible builds).`, i + 1);
      });
    }
    if (hasJs && !exists('package.json')) findings.push({ rule: 'DEP001', severity: 'error', file: '', message: 'JavaScript/TypeScript code without package.json.' });
    if (exists('package.json') && /"(?:latest|\*)"/.test(read(path.join(root, 'package.json')))) findings.push({ rule: 'DEP002', severity: 'error', file: 'package.json', message: 'package.json uses "latest" or "*" as a version.' });
  }
  return findings;
}
