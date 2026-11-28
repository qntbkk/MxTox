// Requirement -> acceptance -> model -> test traceability for ANY task type. The matrix is a Markdown table
// (memory/TRACE.md): | Req | Requirement | Acceptance | Model | Test |
//  - Acceptance: a testable sentence (not "works", not TBD).
//  - Model: where the requirement is realised: a file path, `path::name` (name must occur in the file), or for Mendix a
//    qualified element name such as `Orders.Order` that must occur in the model sources (.mdl, docs).
//  - Test: a test file path, `path::test name`, or evidence file. The file (and name) must exist.
// Levels: plan = acceptance only; build = + model resolves; full = + test resolves.
import fs from 'node:fs';
import path from 'node:path';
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

/** level: 'plan' | 'build' | 'full'. roots: where relative paths are resolved. modelDirs: extra text sources for qualified names. */
export function checkMatrix(file, { level = 'full', roots = [], modelDirs = [] } = {}) {
  const findings = []; const f = (rule, severity, message, req = '') => findings.push({ rule, severity, file: path.basename(file), req, message });
  if (!fs.existsSync(file)) return { findings: [{ rule: 'TRACE000', severity: 'error', file: path.basename(file), message: `${path.basename(file)} is missing. Create the requirement trace table (see the mxtox-requirements-trace skill).` }], rows: [] };
  const m = parseMatrix(read(file));
  if (!m.hasHeader) f('TRACE001', 'error', 'No table header found. Columns: | Req | Requirement | Acceptance | Model | Test |');
  if (m.hasHeader && !m.rows.length) f('TRACE002', 'error', 'The trace table has no requirement rows (ids like REQ-01).');
  if (m.hasHeader && level !== 'plan' && !m.hasModel) f('TRACE003', 'error', 'The trace table has no Model column.');
  if (m.hasHeader && level === 'full' && !m.hasTest) f('TRACE004', 'error', 'The trace table has no Test column.');
  const self = path.resolve(file);
  const corpus = modelDirs.flatMap(d => walkFiles(d)).filter(x => path.resolve(x) !== self).map(read).join('\n');
  const seen = new Set();
  for (const r of m.rows) {
    if (seen.has(r.id)) f('TRACE005', 'error', `Duplicate requirement id ${r.id}.`, r.id); seen.add(r.id);
    if (!r.acceptance || VAGUE.test(r.acceptance) || /\b(?:TBD|TODO)\b|\?\?\?/.test(r.acceptance)) f('TRACE006', 'error', `${r.id}: the acceptance criterion is empty, vague or open. Write a testable sentence.`, r.id);
    else if (r.acceptance.length < 12) f('TRACE006', 'error', `${r.id}: the acceptance criterion is too short to be testable.`, r.id);
    if (level === 'plan') continue;
    for (const [col, val, rule] of [['Model', r.model, 'TRACE007'], ...(level === 'full' ? [['Test', r.test, 'TRACE008']] : [])]) {
      const toks = (val || '').split(/[;,]|<br\s*\/?>/).map(x => x.trim()).filter(Boolean);
      if (!toks.length) { f(rule, 'error', `${r.id}: the ${col} cell is empty.`, r.id); continue; }
      for (const tk of toks) { const res = resolveToken(tk, roots, corpus); if (!res.ok) f(rule, 'error', `${r.id}: ${col} "${tk}" - ${res.why}.`, r.id); }
    }
  }
  return { findings, rows: m.rows };
}
