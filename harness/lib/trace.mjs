// Requirement traceability gate (zero dependencies).
// Every requirement id defined in the requirement documents must be (a) covered by an acceptance criterion and
// (b) show up in build/test evidence. Open questions (TBD / TODO / "???") are counted. This is the accuracy gate:
// it fails BEFORE the build when the input of the user is not fully traceable, instead of after as rework.
import fs from 'node:fs';
import path from 'node:path';

export const REQ_PREFIXES = ['BR', 'FR', 'NFR', 'INT', 'PG', 'UC'];
const ID = new RegExp(`\\b(?:${REQ_PREFIXES.join('|')})-\\d{1,4}\\b`, 'g');
const AC_ID = /\bAC-\d{1,4}\b/g;
const OPEN = /\b(?:TBD|TODO|FIXME)\b|\?\?\?/g;

function walk(dir, out = [], exts = ['.md', '.txt', '.json', '.ts', '.tsx', '.js', '.mjs', '.feature', '.tsv', '.csv', '.mdl']) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out, exts); else if (exts.includes(path.extname(e.name).toLowerCase())) out.push(p);
  }
  return out;
}
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const uniq = (a) => [...new Set(a)];

/** requirementsDir: folder with 01-..03-.. and 09-acceptance. evidenceDirs: where tests / build plan / mdl live. */
export function traceCheck(requirementsDir, evidenceDirs = []) {
  const files = walk(requirementsDir);
  const isAcceptance = (f) => /09-acceptance|acceptance/i.test(f);
  const reqFiles = files.filter(f => !isAcceptance(f) && /0[1-3]-|requirements/i.test(f.replace(requirementsDir, '')) );
  const defined = new Map(); // id -> first file
  for (const f of reqFiles) {
    if (/00-START-HERE/i.test(f)) continue;
    for (const line of read(f).split(/\r?\n/)) {
      // a definition = id in the first table cell or at the start of a heading/list line
      const m = line.match(/^\s*(?:\|\s*|[-*]\s+|#+\s+)\**((?:BR|FR|NFR|INT|PG|UC)-\d{1,4})\b/);
      if (m && !defined.has(m[1])) defined.set(m[1], path.relative(requirementsDir, f));
    }
  }
  const acText = files.filter(isAcceptance).map(read).join('\n');
  const acRows = acText.split(/\r?\n/).filter(l => /^\s*\|\s*AC-\d+/.test(l));
  const acIds = uniq(acText.match(AC_ID) || []);
  const acCovers = new Map(); // req id -> [AC ids]
  for (const row of acRows) {
    const ac = row.match(/AC-\d+/)[0];
    for (const r of uniq(row.match(ID) || [])) acCovers.set(r, [...(acCovers.get(r) || []), ac]);
  }
  const evidenceText = evidenceDirs.flatMap(d => walk(d)).map(read).join('\n');
  const evidenceIds = new Set([...(evidenceText.match(ID) || []), ...(evidenceText.match(AC_ID) || [])]);
  const rows = [...defined].map(([id, file]) => {
    const acs = uniq(acCovers.get(id) || []);
    const inEvidence = evidenceDirs.length === 0 ? null : (evidenceIds.has(id) || acs.some(a => evidenceIds.has(a)));
    return { id, file, acceptance: acs, evidence: inEvidence };
  });
  const orphanAc = acRows.map(r => r.match(/AC-\d+/)[0]).filter(ac => ![...acCovers.values()].some(v => v.includes(ac)));
  const openQuestions = files.filter(f => !isAcceptance(f) || true).reduce((n, f) => n + (read(f).match(OPEN) || []).length, 0);
  const missingAcceptance = rows.filter(r => !r.acceptance.length).map(r => r.id);
  const missingEvidence = rows.filter(r => r.evidence === false).map(r => r.id);
  const status = !rows.length ? 'FAIL' : missingAcceptance.length || missingEvidence.length ? 'FAIL' : openQuestions ? 'PENDING' : 'PASS';
  return { status, requirements: rows.length, acceptanceCriteria: acIds.length, missingAcceptance, missingEvidence, orphanAcceptance: uniq(orphanAc), openQuestions, rows,
    note: rows.length ? '' : 'No requirement ids (BR-/FR-/NFR-/INT-/PG-/UC- + number) were found as table/heading/list definitions in 01-03 documents.' };
}

export function renderReport(r) {
  const lines = [`# Traceability: ${r.status}`, '', `Requirements ${r.requirements}, acceptance criteria ${r.acceptanceCriteria}, open questions ${r.openQuestions}.`, ''];
  if (r.note) lines.push(r.note, '');
  if (r.missingAcceptance.length) lines.push(`No acceptance criterion: ${r.missingAcceptance.join(', ')}`);
  if (r.missingEvidence.length) lines.push(`No build/test evidence: ${r.missingEvidence.join(', ')}`);
  if (r.orphanAcceptance.length) lines.push(`Acceptance criteria without a requirement: ${r.orphanAcceptance.join(', ')}`);
  lines.push('', '| Requirement | Defined in | Acceptance | Evidence |', '|---|---|---|---|');
  for (const x of r.rows) lines.push(`| ${x.id} | ${x.file} | ${x.acceptance.join(', ') || 'MISSING'} | ${x.evidence === null ? 'n/a' : x.evidence ? 'yes' : 'MISSING'} |`);
  return lines.join('\n') + '\n';
}
