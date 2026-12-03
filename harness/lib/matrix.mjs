// Requirement -> acceptance -> model -> test traceability for ANY task type. The matrix is a Markdown table
// (memory/TRACE.md): | Req | Requirement | Acceptance | Model | Test |
//  - Acceptance: a testable sentence (not "works", not TBD).
//  - Model: where the requirement is realised: a file path, `path::name` (name must occur in the file), or for Mendix a
//    qualified element name such as `Orders.Order` (or `module Orders`) that must occur in the model sources (.mdl, docs).
//    Entries are separated by `;`, `,` (outside brackets) or `<br>`; a remark in brackets after a reference is ignored,
//    and prose around references is allowed, but every reference in an entry must exist.
//  - Test: a test file path, `path::test name`, or evidence file. The file (and name) must exist.
// Levels: plan = acceptance only; build = + model resolves; full = + test resolves.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { walkFiles } from './lint.mjs';

const BOM = String.fromCharCode(0xFEFF);
const read = (f) => { try { return fs.readFileSync(f, 'utf8').replace(BOM, ''); } catch { return ''; } };
const VAGUE = /^(?:works?|ok|good|tbd|todo|n\/a|-|\?+|see above|as required)\.?$/i;
const ID = /^[A-Za-z]{1,5}-\d{1,4}$/;

function cells(line) { return line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()); }

export function parseMatrix(text) {
  const lines = text.split(/\r?\n/); const rows = []; let cols = null;
  for (const l of lines) {
    if (!/^\s*\|/.test(l)) continue;
    const c = cells(l);
    if (!cols) {
      const low = c.map(x => x.toLowerCase());
      if (low.some(x => /^(req|id|requirement id)$/.test(x)) && low.some(x => /accept/.test(x))) {
        cols = { id: low.findIndex(x => /^(req|id|requirement id)$/.test(x)), text: low.findIndex(x => /^requirement$|description/.test(x)),
          acc: low.findIndex(x => /accept/.test(x)), model: low.findIndex(x => /model|design|implement/.test(x)), test: low.findIndex(x => /test|evidence/.test(x)) };
      }
      continue;
    }
    if (/^[\s:|-]+$/.test(l)) continue;
    if (!ID.test(c[cols.id] || '')) continue;
    rows.push({ id: c[cols.id], text: cols.text >= 0 ? c[cols.text] || '' : '', acceptance: cols.acc >= 0 ? c[cols.acc] || '' : '', model: cols.model >= 0 ? c[cols.model] || '' : '', test: cols.test >= 0 ? c[cols.test] || '' : '' });
  }
  return { hasHeader: !!cols, hasModel: !!cols && cols.model >= 0, hasTest: !!cols && cols.test >= 0, rows };
}

function resolveToken(tok, roots, corpus) {
  const t = tok.replace(/^`|`$/g, '').trim(); if (!t) return { ok: false, why: 'empty' };
  const [filePart, namePart] = t.split(/::|#/);
  for (const r of roots) {
    const p = path.resolve(r, filePart);
    try {
      if (fs.statSync(p).isFile()) { if (!namePart) return { ok: true }; return read(p).includes(namePart) ? { ok: true } : { ok: false, why: `"${namePart}" not found in ${filePart}` }; }
      if (fs.statSync(p).isDirectory() && !namePart) return { ok: true };
    } catch { /* try next root */ }
  }
  if (!/[\\/]/.test(t) && /^[A-Za-z_][\w]*(\.[A-Za-z_][\w]*)+$/.test(t) && !/\.(md|py|js|ts|mjs|json|ps1|txt|xml|mdl|html)$/i.test(t) && corpus.includes(t)) return { ok: true };
  return { ok: false, why: `${t} does not exist` };
}

/** Splits a Model/Test cell into entries: on `;`, `<br>` and on commas OUTSIDE brackets, so a remark such as
 *  "Orders.Order_Overview (Data grid 2, filters)" stays one entry (the live pilot split it into three broken ones). */
export function splitCell(val) {
  const out = []; let depth = 0; let cur = '';
  for (const ch of String(val || '').replace(/<br\s*\/?>/gi, ';')) {
    if (ch === '(' || ch === '[') depth++;
    else if ((ch === ')' || ch === ']') && depth > 0) depth--;
    if ((ch === ';' || ch === ',') && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map(x => x.trim()).filter(Boolean);
}

const QUALIFIED = /(?<![\w./\\-])[A-Za-z_]\w+(?:\.[A-Za-z_]\w+)+(?![\w/\\])/g;   // Module.Element (each part 2+ chars: not "e.g")
/** The references inside one cell entry. A remark in brackets is ignored; prose around references is allowed, but at
 *  least one reference must be there and EVERY reference must exist (a file, `file::name`, `module X` or `Module.Element`). */
export function resolveEntry(entry, roots, corpus) {
  let t = String(entry || '').replace(/`/g, '').trim();
  while (/\s*\([^()]*\)\s*$/.test(t) && t.replace(/\s*\([^()]*\)\s*$/, '').trim()) t = t.replace(/\s*\([^()]*\)\s*$/, '').trim();
  const whole = resolveToken(t, roots, corpus); if (whole.ok) return whole;
  const refs = [];
  let rest = t.replace(/\([^()]*\)/g, ' ');
  rest = rest.replace(/\bmodule\s+([A-Za-z_]\w*)/gi, (_, name) => { refs.push({ module: name }); return ' '; });
  rest = rest.replace(/\S*[\\/]\S*/g, p => { if (!/^(?:and\/or|either\/or|w\/o|n\/a)$/i.test(p)) refs.push({ tok: p.replace(/[.,:]+$/, '') }); return ' '; });
  for (const m of rest.match(QUALIFIED) || []) refs.push({ tok: m });
  if (!refs.length) return { ok: false, why: 'names no file path, `file::name` or Module.Element (write the reference; put remarks in brackets after it)' };
  const missing = [];
  for (const r of refs) {
    if (r.module) { if (!new RegExp(`\\b${r.module}\\.[A-Za-z_]|\\bmodule\\s+${r.module}\\b`, 'i').test(corpus)) missing.push(`module ${r.module} does not exist`); continue; }
    const res = resolveToken(r.tok, roots, corpus); if (!res.ok) missing.push(res.why);
  }
  return missing.length ? { ok: false, why: missing.join('; ') } : { ok: true };
}

// MDL writes qualified names quoted ("Orders"."Order"): normalise so `Orders.Order` matches the script that created it.
export const unquoteMdl = (text) => String(text).replace(/"([A-Za-z_]\w*)"\s*\.\s*"([A-Za-z_]\w*)"/g, '$1.$2');
// Folders of a Mendix project that are agent tooling or generated notes, not the model: a name found only there
// (a skill, an AI context file, a lint baseline) proves nothing. The live pilot passed a module role this way.
const NOT_MODEL = /(^|[\\/])(\.claude|\.ai-context|\.continue|\.aider[^\\/]*|\.vscode|\.playwright|\.mxtk-backup|bin|deployment|javasource|javascriptsource|themesource|theme-cache)([\\/]|$)/i;

/** The names of a Mendix model from mxcli's catalog (.mxcli/catalog.db, filled by `mxcli lint`): every object's
 *  qualified name plus the module roles. Returns null when there is no catalog or node:sqlite is unavailable. */
export function catalogNames(root) {
  const db = path.join(root, '.mxcli', 'catalog.db'); if (!fs.existsSync(db)) return null;
  let sqlite; try { sqlite = createRequire(import.meta.url)('node:sqlite'); } catch { return null; }
  let conn; try { conn = new sqlite.DatabaseSync(db, { readOnly: true }); } catch { return null; }
  try {
    const names = conn.prepare('SELECT QualifiedName AS n FROM objects').all().map(r => r.n);
    try { names.push(...conn.prepare('SELECT DISTINCT ModuleRoleName AS n FROM role_mappings').all().map(r => r.n)); } catch { /* older catalog */ }
    return names.filter(Boolean);
  } catch { return null; } finally { conn.close(); }
}

/** What qualified names in a Mendix trace are checked against: the catalog (the real model) plus the model scripts and
 *  tests (elements written since the last catalog refresh). Without a catalog: the project's text minus agent tooling. */
export function mendixCorpus(root, self = '') {
  const own = (d) => walkFiles(path.join(root, d)).filter(x => path.resolve(x) !== self).map(read);
  const names = catalogNames(root);
  if (names) return unquoteMdl([names.join('\n'), ...own('mdlsource'), ...own('tests')].join('\n'));
  return unquoteMdl(walkFiles(root).filter(x => path.resolve(x) !== self && !NOT_MODEL.test(path.relative(root, x))).map(read).join('\n'));
}

/** level: 'plan' | 'build' | 'full'. roots: where relative paths are resolved. modelDirs: extra text sources for qualified names.
 *  mendixRoot: use the Mendix model (catalog + scripts) for qualified names instead of modelDirs. */
export function checkMatrix(file, { level = 'full', roots = [], modelDirs = [], mendixRoot = '' } = {}) {
  const findings = []; const f = (rule, severity, message, req = '') => findings.push({ rule, severity, file: path.basename(file), req, message });
  if (!fs.existsSync(file)) return { findings: [{ rule: 'TRACE000', severity: 'error', file: path.basename(file), message: `${path.basename(file)} is missing. Create the requirement trace table (see the mxtox-requirements-trace skill).` }], rows: [] };
  const m = parseMatrix(read(file));
  if (!m.hasHeader) f('TRACE001', 'error', 'No table header found. Columns: | Req | Requirement | Acceptance | Model | Test |');
  if (m.hasHeader && !m.rows.length) f('TRACE002', 'error', 'The trace table has no requirement rows (ids like REQ-01).');
  if (m.hasHeader && level !== 'plan' && !m.hasModel) f('TRACE003', 'error', 'The trace table has no Model column.');
  if (m.hasHeader && level === 'full' && !m.hasTest) f('TRACE004', 'error', 'The trace table has no Test column.');
  const self = path.resolve(file);
  const corpus = mendixRoot ? mendixCorpus(mendixRoot, self) : modelDirs.flatMap(d => walkFiles(d)).filter(x => path.resolve(x) !== self).map(read).join('\n');
  const seen = new Set();
  for (const r of m.rows) {
    if (seen.has(r.id)) f('TRACE005', 'error', `Duplicate requirement id ${r.id}.`, r.id); seen.add(r.id);
    if (!r.acceptance || VAGUE.test(r.acceptance) || /\b(?:TBD|TODO)\b|\?\?\?/.test(r.acceptance)) f('TRACE006', 'error', `${r.id}: the acceptance criterion is empty, vague or open. Write a testable sentence.`, r.id);
    else if (r.acceptance.length < 12) f('TRACE006', 'error', `${r.id}: the acceptance criterion is too short to be testable.`, r.id);
    if (level === 'plan') continue;
    for (const [col, val, rule] of [['Model', r.model, 'TRACE007'], ...(level === 'full' ? [['Test', r.test, 'TRACE008']] : [])]) {
      const toks = splitCell(val);
      if (!toks.length) { f(rule, 'error', `${r.id}: the ${col} cell is empty.`, r.id); continue; }
      for (const tk of toks) { const res = resolveEntry(tk, roots, corpus); if (!res.ok) f(rule, 'error', `${r.id}: ${col} "${tk}" - ${res.why}.`, r.id); }
    }
  }
  return { findings, rows: m.rows };
}
