// MyMxTox: the interview that turns a task request plus its input files into a build blueprint, checked by code.
//
// <task>/MyMxTox/ holds (the agent writes ONLY interview.json, everything else is written by code):
//   manifest.json        type, size, input roots, hashes, approval            question-set.json   the frozen questions for this type and size
//   goal.md              the operator's words (written by the app)            digest.md           what the agent reads about the inputs
//   inputs/              the operator's files; inputs.index.json = inventory  answers.json        operator answers, append only
//   interview.json       the agent's structured answer                        interview.md        rendered from interview.json
//   blueprint.md/json    the build contract (decided items, requirements)     history/            snapshots of earlier interview.json files
//
// Grounding is checked here, not trusted: every decided item cites a file of the inventory with a quote that really occurs in it, or an
// operator answer with a quote that really occurs in that answer, or an assumption the operator has accepted. The gate rules are IV001-IV013
// and BP001 (see interviewFindings); they only exist for a task that has MyMxTox/manifest.json, so a legacy task behaves exactly as before.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkMatrix, parseMatrix } from './matrix.mjs';
import { statePath } from './paths.mjs';
import { INTERVIEW_DIR, GOAL_FILE, inventory, digestMarkdown, fileText, normalize, quoteInNormalized, readText, readJson, sha256, slash, MIN_QUOTE, MAX_QUOTE, checkable, safeRoots } from './interview-inputs.mjs';

export { INTERVIEW_DIR };
const here = path.dirname(fileURLToPath(import.meta.url));
const SETS_DIR = path.resolve(here, '..', 'interview');
const VERSION_FILE = path.resolve(here, '..', '..', 'VERSION');
export const MARK_BEGIN = '<!-- MYMXTOX:BEGIN -->';
export const MARK_END = '<!-- MYMXTOX:END -->';
export const DOMAINS = ['mendix', 'webapp', 'altair', 'ml', 'dl', 'data', 'python', 'general'];
export const TYPES = [...DOMAINS, 'auto'];
export const SIZES = ['S', 'M', 'L'];
export const mx = (name) => `${INTERVIEW_DIR}/${name}`;
const STATUSES = ['decided', 'open', 'not_discussed', 'not_applicable'];
const ICON = { decided: '\u{1F7E2}', open: '\u{1F7E0}', not_discussed: '⚪', not_applicable: '➖' };
const ID = { assumption: /^A\d{1,3}$/, contradiction: /^C\d{1,3}$/, question: /^Q\d{1,3}$/, requirement: /^BP-\d{2,3}$/ };
const isObj = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

export class InterviewError extends Error {}

// ------------------------------------------------------------------ the question sets

const setCache = new Map();
function loadSet(name) {
  if (!setCache.has(name)) setCache.set(name, JSON.parse(readText(path.join(SETS_DIR, `${name}.json`))));
  return setCache.get(name);
}
function applyField(f, ov) {
  if (ov?.skip) return null;
  const out = { ...f, ...(ov || {}) }; delete out.skip;
  if (out.requiredWhen === null) delete out.requiredWhen;
  if (!out.required) delete out.required;
  return out;
}
const harnessVersion = () => readText(VERSION_FILE).trim() || '0';

/**
 * The frozen question set for a task type and a version-1 size: the universal sections of the use-case template (base.json), the
 * authored sections of the type (overlay), the rules the agent follows and the shape of interview.json. About 2-3k tokens.
 * Type "auto" gets the general set plus the instruction to classify; run interview-prepare again with the domain to get its sections.
 */
export function loadQuestionSet(type = 'general', size = 'M') {
  const t = String(type || 'general').toLowerCase();
  if (!TYPES.includes(t)) throw new InterviewError(`Unknown task type "${type}". Types: ${TYPES.join(', ')}.`);
  if (!SIZES.includes(size)) throw new InterviewError(`Unknown size "${size}". Sizes: ${SIZES.join(', ')}.`);
  const base = loadSet('base'); const overlay = loadSet(t === 'auto' ? 'general' : t);
  const defs = new Map([...base.sections, ...(overlay.sections || [])].map(s => [s.id, s]));
  const numbered = base.sections.filter(s => /^S\d\d$/.test(s.id)).map(s => s.id);
  const order = [...numbered, 'SX', ...(overlay.sections || []).map(s => s.id), 'SL'];
  const sections = [];
  for (const id of order) {
    const need = overlay.need?.[id]; const def = defs.get(id);
    if (!need || !def) continue;
    const fields = def.fields.map(f => applyField(f, overlay.fields?.[f.id])).filter(Boolean);
    sections.push({ id, title: def.title, need, ...(def.authored ? { authored: true } : {}), ask: overlay.reword?.[id] || def.ask, fields });
  }
  const lim = base.sizes[size];
  const set = { schema: 1, type: t, size, sizeLabel: lim.label, label: overlay.label, limits: { people: lim.people, information: lim.information, screens: lim.screens, ...(lim.slice ? { slice: true } : {}) },
    legend: base.legend, rules: base.rules, output: base.output, sections };
  if (t === 'auto') set.classify = { domains: DOMAINS.filter(d => d !== 'mendix'), note: 'Pick the domain that fits the task and write it as "domain" in interview.json. For the sections of that domain run interview-prepare again with --type set to it, and read question-set.json again.' };
  return set;
}
const frozenText = (set) => `${JSON.stringify(set)}\n`;

// ------------------------------------------------------------------ files

const sleepMs = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { const end = Date.now() + ms; while (Date.now() < end) { /* wait */ } } };
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  // On Windows the rename fails (EPERM) for a moment while another process has the old file open to read it: try again a few times
  // before the direct write, which a reader can see half done.
  for (let k = 0; k < 8; k++) {
    try { fs.renameSync(tmp, file); return; } catch { sleepMs(2 + k * 4); }
  }
  fs.writeFileSync(file, text); try { fs.unlinkSync(tmp); } catch { /* gone */ }
}
/** A JSON file that another process may be replacing right now: a half-written copy is read again a few times before it counts as broken. */
function readJsonSettled(file) {
  for (let k = 0; ; k++) {
    let text = null;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; }
    if (text !== null) { try { return JSON.parse(text.replace(/^﻿/, '')); } catch { /* half written */ } }
    if (k >= 5) return null;
    sleepMs(20);
  }
}
function writeIfChanged(file, text) {
  let old = null; try { old = fs.readFileSync(file, 'utf8'); } catch { /* new */ }
  if (old === text) return false;
  writeAtomic(file, text); return true;
}
// One writer at a time for a file that is changed by read, compute, write (answers.json: append only, ids are handed out from what the
// file holds). The lock is a file made with the exclusive flag: whoever creates it owns it; the others retry. A lock older than
// LOCK_STALE_MS belongs to a process that died, and is removed. The app calls the CLI once per click, so several processes do meet here.
const LOCK_STALE_MS = 30000, LOCK_WAIT_MS = 20000;
export function withFileLock(file, fn) {
  const lock = `${file}.lock`; fs.mkdirSync(path.dirname(file), { recursive: true });
  const start = Date.now(); let fd = -1;
  while (fd < 0) {
    try { fd = fs.openSync(lock, 'wx'); } catch (e) {
      // EEXIST: held. EPERM/EACCES: on Windows a lock that is being deleted answers like this for a moment. Anything else is a real error.
      if (!['EEXIST', 'EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) { fs.unlinkSync(lock); continue; } } catch { /* it was released meanwhile: try again */ }
      if (Date.now() - start > LOCK_WAIT_MS) throw new InterviewError(`${path.basename(file)} is being written by another process (${path.basename(lock)} did not go away within ${LOCK_WAIT_MS / 1000} s). Try again.`);
      sleepMs(5 + Math.floor(Math.random() * 25));
    }
  }
  try { try { fs.writeSync(fd, String(process.pid)); } catch { /* the file's existence is the lock */ } return fn(); }
  finally { try { fs.closeSync(fd); } catch { /* closed */ } try { fs.unlinkSync(lock); } catch { /* gone */ } }
}
const mxPath = (root, name) => path.join(root, INTERVIEW_DIR, name);

export function readManifest(root) {
  const f = mxPath(root, 'manifest.json');
  if (!fs.existsSync(f)) return { manifest: null, problems: [`${mx('manifest.json')} is missing: run interview-prepare first.`] };
  const m = readJsonSettled(f);
  if (!isObj(m)) return { manifest: null, problems: [`${mx('manifest.json')} is not valid JSON.`] };
  const problems = [];
  if (m.schema !== 1) problems.push('manifest schema must be 1.');
  if (!TYPES.includes(m.type)) problems.push(`manifest type "${m.type}" is not one of ${TYPES.join(', ')}.`);
  if (m.domain !== undefined && m.domain !== '' && !DOMAINS.includes(m.domain)) problems.push(`manifest domain "${m.domain}" is not one of ${DOMAINS.join(', ')}.`);
  if (!SIZES.includes(m.size)) problems.push(`manifest size "${m.size}" is not one of ${SIZES.join(', ')}.`);
  if (m.inputRoots !== undefined) {
    if (!Array.isArray(m.inputRoots)) problems.push('manifest inputRoots must be a list of folders inside the task.');
    else if (safeRoots({ inputRoots: m.inputRoots }).length !== m.inputRoots.length) problems.push('manifest inputRoots may only name folders inside the task (no absolute paths, no "..").');
  }
  return { manifest: m, problems };
}
export function readAnswers(root) {
  const j = readJsonSettled(mxPath(root, 'answers.json'));
  return Array.isArray(j?.answers) ? j.answers.filter(a => isObj(a) && typeof a.id === 'string') : [];
}

/** The task folder that holds MyMxTox/manifest.json for a gate root: the folder itself, or for a Mendix project up to two levels above it. */
export function taskRootOf(root, type = 'generic') {
  const start = path.resolve(root);
  const candidates = type === 'mendix' ? [start, path.dirname(start), path.dirname(path.dirname(start))] : [start];
  return candidates.find(d => fs.existsSync(path.join(d, INTERVIEW_DIR, 'manifest.json'))) || '';
}

// ------------------------------------------------------------------ interview.json: shape

const cols = (f) => f.cols.map(c => ({ id: c.replace(/\?$/, ''), optional: c.endsWith('?') }));
const filled = (x) => (typeof x === 'string' ? x.trim().length > 0 : typeof x === 'number' ? Number.isFinite(x) : Array.isArray(x) ? x.length > 0 && x.every(y => typeof y === 'string' && y.trim()) : false);
function checkRow(f, v) {
  const cs = cols(f);
  if (!isObj(v)) return `a table row must be an object with the columns ${cs.map(c => c.id).join(', ')}`;
  for (const k of Object.keys(v)) if (!cs.some(c => c.id === k)) return `unknown column "${k}" (columns: ${cs.map(c => c.id).join(', ')})`;
  const none = Boolean(f.noneOk) && String(v[cs[0].id] ?? '').trim().toLowerCase() === 'none';
  for (const c of cs) {
    const x = v[c.id];
    if (!filled(x)) { if (c.optional || none) continue; return `column "${c.id}" is empty`; }
    const en = f.colEnum?.[c.id];
    if (en && !none && !en.includes(String(x))) return `column "${c.id}" must be one of ${en.join(', ')}`;
  }
  return null;
}
/** A message when the value does not fit the field type, else null. */
function checkValue(f, v) {
  switch (f.type) {
    case 'text': return typeof v === 'string' && v.trim().length >= 3 ? null : 'a text of at least 3 characters is expected';
    case 'quantity': return isObj(v) && typeof v.value === 'number' && Number.isFinite(v.value) && typeof v.unit === 'string' && v.unit.trim() && Object.keys(v).length === 2 ? null : 'a quantity {"value": number, "unit": "text"} is expected';
    case 'choice': return typeof v === 'string' && f.options.includes(v) ? null : `one of ${f.options.join(', ')} is expected`;
    case 'list': return Array.isArray(v) && v.length > 0 && v.every(x => typeof x === 'string' && x.trim()) ? null : 'a list of short texts is expected';
    case 'table': return checkRow(f, v);
    default: return `unknown field type ${f.type}`;
  }
}

function validateDoc(doc, set, manifest) {
  const errs = []; const e = (m) => errs.push(m);
  if (!isObj(doc)) return ['interview.json must be one JSON object.'];
  const top = new Set(['schema', 'domain', 'title', 'sections', 'assumptions', 'contradictions', 'questions_for_operator', 'requirements']);
  for (const k of Object.keys(doc)) if (!top.has(k)) e(`Unknown top-level key "${k}".`);
  if (doc.schema !== 1) e('"schema" must be 1.');
  if (doc.title !== undefined && (typeof doc.title !== 'string' || doc.title.length > 160)) e('"title" must be a short text.');
  if (doc.domain !== undefined && !DOMAINS.includes(doc.domain)) e(`"domain" must be one of ${DOMAINS.join(', ')}.`);
  if (manifest.type === 'auto' && !DOMAINS.includes(doc.domain) && !DOMAINS.includes(manifest.domain)) e(`"domain" is required for this task: set it to ${DOMAINS.filter(d => d !== 'mendix').join(', ')}.`);
  else if (manifest.type !== 'auto' && doc.domain !== undefined && doc.domain !== manifest.type) e(`"domain" is ${doc.domain} but the task type is ${manifest.type}: leave "domain" out.`);
  for (const k of ['sections', 'assumptions', 'contradictions', 'questions_for_operator', 'requirements']) if (doc[k] !== undefined && !Array.isArray(doc[k])) e(`"${k}" must be a list.`);
  if (!Array.isArray(doc.sections)) { e('"sections" is required: one entry per section of question-set.json.'); return errs; }
  const defs = new Map(set.sections.map(s => [s.id, s]));
  const seen = new Set();
  doc.sections.forEach((s, i) => {
    if (!isObj(s)) return e(`sections[${i}] must be an object {id, status, items}.`);
    for (const k of Object.keys(s)) if (!['id', 'status', 'items', 'reason'].includes(k)) e(`Section ${s.id ?? i}: unknown key "${k}".`);
    const def = defs.get(s.id);
    if (!def) return e(`Section "${s.id}" is not in question-set.json for this task (sections: ${[...defs.keys()].join(', ')}).`);
    if (seen.has(s.id)) e(`Section ${s.id} appears twice.`); seen.add(s.id);
    if (!STATUSES.includes(s.status)) e(`Section ${s.id}: status must be one of ${STATUSES.join(', ')}.`);
    if (s.status === 'not_applicable' && !(typeof s.reason === 'string' && s.reason.trim().length >= 10)) e(`Section ${s.id}: not_applicable needs a "reason" of at least 10 characters.`);
    if (s.items !== undefined && !Array.isArray(s.items)) return e(`Section ${s.id}: "items" must be a list.`);
    if ((s.status === 'not_discussed' || s.status === 'not_applicable') && (s.items || []).length) e(`Section ${s.id}: a ${s.status} section has no items.`);
    const fields = new Map(def.fields.map(f => [f.id, f])); const per = new Map();
    (s.items || []).forEach((it, j) => {
      const at = `${s.id} item ${j + 1}`;
      if (!isObj(it)) return e(`${at} must be an object {field, value, source}.`);
      for (const k of Object.keys(it)) if (!['field', 'value', 'source'].includes(k)) e(`${at}: unknown key "${k}".`);
      const f = fields.get(it.field);
      if (!f) return e(`${at}: field "${it.field}" is not a field of section ${s.id} (fields: ${[...fields.keys()].join(', ')}).`);
      const p = checkValue(f, it.value); if (p) e(`${at} (${f.id}): ${p}.`);
      per.set(f.id, (per.get(f.id) || 0) + 1);
    });
    for (const [fid, n] of per) if (n > 1 && fields.get(fid).type !== 'table') e(`Section ${s.id}: ${fid} is given ${n} times; only table fields take one item per row.`);
  });
  const list = (key, idKind, keys, check) => {
    const ids = new Set();
    (doc[key] || []).forEach((x, i) => {
      const at = `${key}[${i}]`;
      if (!isObj(x)) return e(`${at} must be an object.`);
      for (const k of Object.keys(x)) if (!keys.includes(k)) e(`${at}${x.id ? ` (${x.id})` : ''}: unknown key "${k}"${k === 'accepted_by' || k === 'resolved' || k === 'resolution' ? '. Acceptance and answers come from the operator (answers.json), not from the interview' : ''}.`);
      if (typeof x.id !== 'string' || !ID[idKind].test(x.id)) e(`${at}: id must look like ${{ assumption: 'A1', contradiction: 'C1', question: 'Q1', requirement: 'BP-01' }[idKind]}.`);
      else if (ids.has(x.id)) e(`${at}: id ${x.id} is used twice.`); else ids.add(x.id);
      if (!defs.has(x.section)) e(`${at}${x.id ? ` (${x.id})` : ''}: section "${x.section}" is not in question-set.json.`);
      check?.(x, at);
    });
  };
  const strs = (x, at, names) => { for (const n of names) if (x[n] !== undefined && typeof x[n] !== 'string') e(`${at}: "${n}" must be a text.`); };
  list('assumptions', 'assumption', ['id', 'section', 'field', 'open_item', 'assumption', 'who_confirms'], (x, at) => strs(x, at, ['field', 'open_item', 'assumption', 'who_confirms']));
  list('contradictions', 'contradiction', ['id', 'section', 'text', 'sources'], (x, at) => { strs(x, at, ['text']); if (x.sources !== undefined && !Array.isArray(x.sources)) e(`${at}: "sources" must be a list.`); });
  list('questions_for_operator', 'question', ['id', 'section', 'field', 'text'], (x, at) => { strs(x, at, ['field', 'text']); if (typeof x.text !== 'string' || !x.text.trim()) e(`${at}: "text" is the question in business words.`); const def = defs.get(x.section); if (x.field !== undefined && def && !def.fields.some(f => f.id === x.field) && x.field !== x.section) e(`${at}: field "${x.field}" is not a field of ${x.section}.`); });
  list('requirements', 'requirement', ['id', 'section', 'text', 'acceptance', 'source'], (x, at) => strs(x, at, ['text', 'acceptance']));
  return errs;
}

// ------------------------------------------------------------------ grounding

/** The files a source may cite, by the path shown in the digest (a path relative to MyMxTox/ is accepted too). */
function findEntry(index, ref) {
  const r = slash(String(ref || '')).replace(/^\.\//, '');
  return index.get(r) || index.get(mx(r)) || index.get(r.toLowerCase()) || index.get(mx(r).toLowerCase()) || null;
}
/**
 * Is a source real? file: the file is in the inventory and the quote occurs in it. operator: the quote occurs in that answer (or in the goal).
 * assumed: the assumption row exists. A pdf, image or office file is accepted but cannot be checked by code ("unverified").
 */
function groundSource(source, ctx) {
  const bad = (message, rule = 'IV004') => ({ state: 'bad', rule, message });
  if (!isObj(source)) return bad('has no source: cite a file and a quote, an operator answer, or an assumption');
  const { type, ref, quote } = source;
  for (const k of Object.keys(source)) if (!['type', 'ref', 'quote'].includes(k)) return bad(`source has an unknown key "${k}"`);
  if (type === 'assumed') {
    if (typeof ref !== 'string' || !ref) return bad('an assumed source needs ref = the id of its assumption row', 'IV007');
    return ctx.assumptions.has(ref) ? { state: 'assumed', ref } : bad(`cites assumption ${ref}, which is not in "assumptions"`, 'IV007');
  }
  const q = typeof quote === 'string' ? quote : '';
  if (type === 'file' || (type === 'operator' && /^(?:goal|MyMxTox\/goal\.md)$/i.test(String(ref || '')))) {
    const entry = type === 'operator' ? ctx.index.get(GOAL_FILE) : findEntry(ctx.index, ref);
    if (!entry) return bad(`source file "${ref}" is not in the inputs (inputs.index.json lists what can be cited)`);
    if (!checkable(entry.kind)) return typeof quote === 'string' && quote.trim() ? { state: 'unverified', ref: entry.path, kind: entry.kind } : bad(`quote the words you rely on from ${entry.path}`);
    if (q.trim().length < MIN_QUOTE) return bad(`the quote from ${entry.path} is missing or shorter than ${MIN_QUOTE} characters`);
    if (q.length > MAX_QUOTE) return bad(`the quote from ${entry.path} is longer than ${MAX_QUOTE} characters: quote only the words you rely on`);
    return quoteInNormalized(ctx.normText(entry), q) ? { state: 'verified', ref: entry.path } : bad(`the quote does not occur in ${entry.path}`);
  }
  if (type === 'operator') {
    if (q.trim().length < MIN_QUOTE) return bad('an operator source needs a quote of at least 8 characters from the answer');
    if (q.length > MAX_QUOTE) return bad(`the quote is longer than ${MAX_QUOTE} characters`);
    if (ref) {
      const a = ctx.answers.get(String(ref));
      if (!a) return bad(`operator answer "${ref}" does not exist in answers.json`);
      return quoteInNormalized(a.ntext, q) ? { state: 'verified', ref: a.id } : bad(`the quote does not occur in operator answer ${a.id}`);
    }
    return [...ctx.answers.values()].some(a => quoteInNormalized(a.ntext, q)) ? { state: 'verified', ref: '' } : bad('the quote does not occur in any operator answer');
  }
  return bad(`source type "${type}" is not file, operator or assumed`);
}

const PLACEHOLDERS = [/\b(?:TBD|TODO|FIXME)\b|\?\?\?/, /<[A-Za-z][A-Za-z0-9 _-]{0,30}>/, /(?:^|\s)(?:\.{3}|…)(?:\s|$)/, /^\s*(?:n\/?a|-|\?)\s*$/i, /\blorem ipsum\b/i];
const VAGUE = /\b(?:standard|normal|usual|typical|regular|default)\s+(?:approval|process|flow|workflow|procedure|rules?)\b|\bas (?:required|appropriate|needed|usual)\b/i;
function* stringsOf(v, at, skipKeys = ['wireframe']) {
  if (typeof v === 'string') yield [at, v];
  else if (Array.isArray(v)) for (let i = 0; i < v.length; i++) yield* stringsOf(v[i], `${at}[${i}]`, skipKeys);
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) if (!skipKeys.includes(k)) yield* stringsOf(x, `${at}.${k}`, skipKeys);
}

// ------------------------------------------------------------------ the analysis (what every command and the gate read)

const itemRows = (sec, fieldId) => (sec?.items || []).filter(it => it.field === fieldId);
const laterRows = (sections) => itemRows(sections.find(s => s.id === 'SL'), 'SL.items').filter(it => String(it.value?.feature ?? '').trim().toLowerCase() !== 'none');

/**
 * Reads the whole MyMxTox folder and returns the facts: status counts, the open items for the operator (pending), the findings
 * (error = repair it, pending = a person must answer, warning = shown only) and the data the renderers use. Writes nothing.
 */
export function analyze(root) {
  root = path.resolve(root);
  const a = { root, findings: [], pending: [], manifest: null, set: null, doc: null, domain: '', type: '', size: 'M', status: { decided: 0, open: 0, not_discussed: 0 }, notApplicable: 0, sections: [], approved: null, stale: false, ready: false, interviewHash: '', schemaOk: false, inv: null, answers: [], assumptions: [], requirements: [], later: [], stats: { verified: 0, unverified: 0, assumedAccepted: 0, assumedOpen: 0, answers: 0 } };
  const add = (rule, severity, message, file = mx('interview.json'), req = '') => a.findings.push({ rule, severity, file, message, ...(req ? { req } : {}) });
  const mf = readManifest(root);
  if (!mf.manifest || mf.problems.length) { for (const p of mf.problems) add('IV001', 'error', p, mx('manifest.json')); return a; }
  const m = a.manifest = mf.manifest; a.type = m.type; a.size = m.size; a.domain = m.type === 'auto' ? (m.domain || '') : m.type;
  a.inv = inventory(root, m);
  const baseline = m.interviewed?.inputsHash || m.inputsHash || '';
  const docFile = mxPath(root, 'interview.json');
  if (!fs.existsSync(docFile)) { add('IV002', 'error', `${mx('interview.json')} is missing. Write it (its shape and the questions are in ${mx('question-set.json')}), then run interview-finish.`); return a; }
  a.stale = Boolean(baseline) && a.inv.hash !== baseline;
  if (a.stale) add('IV009', 'error', 'The input files changed since the interview was made (a file was added, removed or edited). Run the interview again so it covers them, or let the operator keep the interview as it is.', mx('inputs.index.json'));
  a.interviewHash = sha256(fs.readFileSync(docFile));
  let doc; try { doc = JSON.parse(readText(docFile)); } catch (e) { add('IV002', 'error', `${mx('interview.json')} is not valid JSON (${e.message}).`); return a; }
  a.domain = m.type === 'auto' ? (DOMAINS.includes(doc?.domain) ? doc.domain : DOMAINS.includes(m.domain) ? m.domain : '') : m.type;
  // The set the interview is judged against: the frozen file when it is untouched, else the harness's own set for the same type and size.
  let set = null;
  const frozenFile = mxPath(root, 'question-set.json');
  if (a.domain) {
    const raw = readText(frozenFile); let frozen = null; try { frozen = JSON.parse(raw); } catch { /* none */ }
    if (frozen && frozen.type === a.domain && frozen.size === m.size && Array.isArray(frozen.sections)) {
      if (m.questionSetHash && sha256(Buffer.from(raw)) !== m.questionSetHash && sha256(Buffer.from(frozenText(frozen))) !== m.questionSetHash) add('IV001', 'warning', `${mx('question-set.json')} was edited after interview-prepare: the harness's own set for ${a.domain} is used.`, mx('question-set.json'));
      else set = frozen;
    }
    set = set || loadQuestionSet(a.domain, m.size);
  } else set = loadQuestionSet('general', m.size);
  a.set = set; a.doc = isObj(doc) ? doc : null;
  const errs = validateDoc(doc, set, m);
  if (errs.length) { for (const msg of errs.slice(0, 25)) add('IV002', 'error', msg); if (errs.length > 25) add('IV002', 'error', `${errs.length - 25} more shape problems; fix these first.`); return a; }
  a.schemaOk = true;

  // ---- what the operator said since
  const answers = readAnswers(root); a.answers = answers; a.stats.answers = answers.length;
  // Every text a quote is looked up in is normalized ONCE per analysis (an answer here, a file below), not once per quote: normalizing a big file is the expensive part.
  const ansById = new Map(answers.map(x => [x.id, { ...x, text: String(x.text ?? ''), ntext: normalize(x.text) }]));
  const last = new Map(); for (const x of answers) if (typeof x.item === 'string') last.set(x.item, x);
  const index = new Map(); for (const f of a.inv.files) { index.set(f.path, f); index.set(f.path.toLowerCase(), f); }
  const textCache = new Map(); const normText = (e) => { if (!textCache.has(e.path)) textCache.set(e.path, normalize(fileText(root, e))); return textCache.get(e.path); };
  const assumptions = doc.assumptions || []; const aById = new Map(assumptions.map(x => [x.id, x]));
  const ctx = { index, normText, answers: ansById, assumptions: aById };
  const aState = (id) => { const l = last.get(id); return !l ? 'pending' : l.accept ? 'accepted' : 'changed'; };
  a.assumptions = assumptions.map(x => ({ ...x, state: aState(x.id), accepted_by: last.get(x.id)?.accept ? last.get(x.id).by : '' }));

  // ---- items: shape is valid, now grounding
  const unverified = new Map(); const cited = new Set();
  const noteGround = (g, where, file) => {
    if (g.state === 'bad') add(g.rule, 'error', `${where}: ${g.message}.`, file);
    else if (g.state === 'unverified') unverified.set(g.ref, { kind: g.kind, n: (unverified.get(g.ref)?.n || 0) + 1 });
    else if (g.state === 'verified') { a.stats.verified++; if (g.ref && ansById.has(g.ref)) cited.add(g.ref); }
  };
  const docSections = new Map(doc.sections.map(s => [s.id, s]));
  const sections = [];
  for (const def of set.sections) {
    const ds = docSections.get(def.id);
    const declared = ds ? ds.status : 'not_discussed';
    const items = (ds?.items || []).map((it, n) => { const g = groundSource(it.source, ctx); noteGround(g, `${it.field} item ${n + 1}`, mx('interview.json')); return { ...it, n: n + 1, ground: g }; });
    const byField = new Map(); for (const it of items) byField.set(it.field, [...(byField.get(it.field) || []), it]);
    sections.push({ id: def.id, title: def.title, need: def.need, authored: Boolean(def.authored), def, declared, reason: ds?.reason || '', items, byField, status: declared, missing: [] });
  }
  a.sections = sections;
  const reqs = (doc.requirements || []).map(r => { const g = groundSource(r.source, ctx); noteGround(g, `requirement ${r.id}`, mx('interview.json')); return { ...r, ground: g }; });
  a.requirements = reqs;
  const contradictions = (doc.contradictions || []).map(c => { (c.sources || []).forEach((s, i) => noteGround(groundSource(s, ctx), `contradiction ${c.id} source ${i + 1}`, mx('interview.json'))); return c; });
  for (const [ref, u] of unverified) add('IV004', 'warning', `${u.n} item(s) cite ${ref} (${u.kind}): code cannot read it, so the quote is not checked. The operator vouches for these.`);

  // ---- assumptions (IV007)
  for (const x of assumptions) {
    const bits = [['open_item', 5], ['assumption', 5], ['who_confirms', 2]].filter(([k, n]) => !(typeof x[k] === 'string' && x[k].trim().length >= n)).map(([k]) => k);
    if (bits.length) add('IV007', 'error', `Assumption ${x.id} (${x.section}) lacks ${bits.join(' and ')}: say what is missing, what the build will use and who confirms it.`, mx('interview.json'), x.id);
  }
  // ---- placeholders (IV005) and vague rules
  const seenPh = new Set();
  const scan = (at, v) => { for (const [where, s] of stringsOf(v, at)) { if (PLACEHOLDERS.some(re => re.test(s))) { const key = `${where}`; if (!seenPh.has(key)) { seenPh.add(key); add('IV005', 'error', `${where} contains a placeholder or an open marker ("${clip(oneLine(s), 60)}"). Write the real value, or ask the operator.`); } } } };
  for (const s of sections) for (const it of s.items) scan(`${it.field} item ${it.n}`, it.value);
  for (const r of reqs) scan(`requirement ${r.id}`, { text: r.text, acceptance: r.acceptance });
  for (const x of assumptions) scan(`assumption ${x.id}`, { open_item: x.open_item, assumption: x.assumption, who_confirms: x.who_confirms });
  for (const q of doc.questions_for_operator || []) scan(`question ${q.id}`, q.text);
  for (const c of contradictions) scan(`contradiction ${c.id}`, c.text);
  for (const it of itemRows(sections.find(s => s.id === 'S04'), 'S04.rows')) {
    const row = JSON.stringify(it.value);
    if (VAGUE.test(row) && !/\d/.test(row)) add('IV005', 'error', `S04.rows item ${it.n} is vague ("${clip(oneLine(it.value.rule), 60)}"): a rule needs names, order and numbers, not "the standard flow".`);
  }

  // ---- the open items for the operator
  const pend = [];
  for (const q of doc.questions_for_operator || []) if (!last.has(q.id)) pend.push({ id: q.id, kind: 'question', section: q.section, text: oneLine(q.text), field: q.field || '' });
  for (const c of contradictions) if (!last.has(c.id)) pend.push({ id: c.id, kind: 'contradiction', section: c.section, text: oneLine(c.text) });
  for (const x of assumptions) if (aState(x.id) === 'pending') pend.push({ id: x.id, kind: 'assumption', section: x.section, text: `Please confirm: ${oneLine(x.assumption)} (open point: ${oneLine(x.open_item)}; confirms: ${oneLine(x.who_confirms)})`, field: x.field || '' });
  a.pending = pend;
  const titleOf = (id) => `${id} ${set.sections.find(s => s.id === id)?.title || ''}`.trim();
  for (const p of pend) add(p.kind === 'contradiction' ? 'IV008' : 'IV006', 'pending', p.text, titleOf(p.section), p.id);

  // ---- sections: IV003 and the effective status
  const pendingBy = (sec) => pend.filter(p => p.section === sec.id);
  const anyRef = (id) => (doc.questions_for_operator || []).some(q => q.section === id) || assumptions.some(x => x.section === id) || contradictions.some(c => c.section === id);
  for (const s of sections) {
    const inDoc = docSections.has(s.id);
    const required = s.need === 'R';
    if (!inDoc) { if (required) add('IV003', 'error', `Section ${s.id} "${s.title}" is missing from interview.json: add it, even if only as open with a question.`, mx('interview.json')); else add('IV003', 'warning', `Optional section ${s.id} "${s.title}" is not in interview.json: decide it or mark it not_applicable with a reason.`); s.status = 'not_discussed'; continue; }
    if (s.declared === 'not_applicable') {
      if (required) { add('IV003', 'error', `Section ${s.id} "${s.title}" is required for a ${a.domain || a.type} task and cannot be not_applicable.`); s.status = 'open'; } else s.status = 'not_applicable';
      continue;
    }
    if (s.declared === 'not_discussed') {
      s.status = 'not_discussed';
      add('IV003', required ? 'error' : 'warning', `Section ${s.id} "${s.title}" is not_discussed. ${required ? 'It is required: decide it from the inputs, or ask the operator and leave it open.' : 'Decide it or mark it not_applicable with a reason.'}`);
      continue;
    }
    const f = (id) => s.byField.get(id) || [];
    s.missing = s.def.fields.filter(fd => fd.required && (!fd.requiredWhen || f(fd.requiredWhen.field)[0]?.value === fd.requiredWhen.equals) && !f(fd.id).length);
    const asked = pendingBy(s);
    for (const fd of s.missing) {
      const covered = asked.some(p => (p.field && p.field === fd.id) || (!p.field && p.kind !== 'assumption'));
      if (!covered) add('IV003', 'error', `${fd.id} has no value (${fd.ask}). Decide it from the inputs, or add a question for the operator (field ${fd.id}) or an assumption with an assumed item.`);
    }
    if (!s.items.length && !s.missing.length) add('IV003', 'warning', `Section ${s.id} "${s.title}" is ${s.declared} but has no items.`);
    if (s.declared === 'open' && !anyRef(s.id)) add('IV003', 'error', `Section ${s.id} "${s.title}" is open, but no question, assumption or contradiction says what is open. Add one, or decide the section.`);
    const itemBad = s.items.some(it => it.ground.state === 'bad');
    const assumedOpen = s.items.filter(it => it.source?.type === 'assumed' && aState(it.source.ref) !== 'accepted');
    s.status = s.missing.length || itemBad || assumedOpen.length || asked.length ? 'open' : (s.items.length ? 'decided' : 'not_discussed');
    for (const it of s.items) if (it.source?.type === 'assumed' && aState(it.source.ref) === 'accepted') a.stats.assumedAccepted++;
    a.stats.assumedOpen += assumedOpen.length;
  }
  for (const s of sections) { if (s.status === 'not_applicable') a.notApplicable++; else a.status[s.status]++; }

  // ---- answers that were given but not used yet (IV013)
  const usedBy = new Set([...sections.flatMap(s => s.items.map(it => it.source)), ...reqs.map(r => r.source), ...contradictions.flatMap(c => c.sources || [])].filter(s => s?.type === 'operator' && s.ref).map(s => s.ref));
  const ids = new Set([...(doc.questions_for_operator || []).map(x => x.id), ...assumptions.map(x => x.id), ...contradictions.map(x => x.id)]);
  for (const [item, l] of last) {
    if (!ids.has(item) || l.accept || !String(l.text || '').trim() || usedBy.has(l.id)) continue;
    add('IV013', 'error', `The operator answered ${item}: "${clip(oneLine(l.text), 200)}" (answer ${l.id}). Use it: put it in the interview as an item whose source is {"type":"operator","ref":"${l.id}","quote":"words from the answer"}, and replace any assumption it overrides.`, mx('answers.json'), item);
  }

  // ---- size guard (IV010)
  const count = (sid, fid) => new Set(itemRows(sections.find(s => s.id === sid), fid).map(it => JSON.stringify(it.value))).size;
  const people = count('S02', 'S02.rows'), info = count('S05', 'S05.things'), screens = count('S06', 'S06.screens');
  a.later = laterRows(sections).map(it => it.value);
  const lim = set.limits; const over = [];
  if (people > lim.people) over.push(`${people} kinds of people (limit ${lim.people})`);
  if (info > lim.information) over.push(`${info} kinds of information (limit ${lim.information})`);
  if (screens > lim.screens) over.push(`${screens} screens (limit ${lim.screens})`);
  if (over.length && !a.later.length) add('IV010', 'error', `Version 1 is bigger than the chosen size ${set.sizeLabel}: ${over.join(', ')}. Move what is not essential to Later (section SL) with the reason, or ask the operator for a bigger size.`);

  // ---- the plan-level trace the blueprint seeds (IV011)
  if (!reqs.length) add('IV011', 'error', 'The interview has no requirements. Write one requirement BP-nn with a testable acceptance sentence for each behaviour the build must show.');
  else {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mxtox-bp-'));
    try {
      const file = path.join(dir, 'TRACE.md'); fs.writeFileSync(file, seedTraceText('', reqs));
      for (const f of checkMatrix(file, { level: 'plan', roots: [] }).findings) add('IV011', 'error', `${f.message}`, mx('interview.json'), f.req || '');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }

  // ---- approval and readiness
  const ap = m.approved;
  a.approved = ap && ap.interviewHash === a.interviewHash ? { by: ap.by, at: ap.at } : null;
  const errors = a.findings.filter(f => f.severity === 'error').length;
  a.ready = errors === 0 && pend.length === 0 && a.status.open === 0;
  return a;
}

// ------------------------------------------------------------------ rendering (pure: same input, same bytes)

const cellText = (v) => (Array.isArray(v) ? v.join(', ') : isObj(v) ? (('value' in v && 'unit' in v) ? `${v.value} ${v.unit}` : Object.entries(v).map(([k, x]) => `${k}: ${cellText(x)}`).join('; ')) : String(v ?? ''));
const mdCell = (v) => cellText(v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const sourceTag = (it) => { const s = it.source; if (!s) return 'no source'; if (s.type === 'assumed') return `assumed ${s.ref}`; if (s.type === 'operator') return `operator ${s.ref || ''}`.trim(); return `${s.ref}${it.ground?.state === 'unverified' ? ' (not checked by code)' : ''}`; };
const sectionHead = (s) => { const n = s.id.match(/^S(\d\d)$/); return n ? `${Number(n[1])}. ${s.title}` : s.id === 'SL' ? s.title : `${s.id}. ${s.title}`; };
const statusLine = (a) => `${a.status.decided} ${ICON.decided} · ${a.status.open} ${ICON.open} · ${a.status.not_discussed} ${ICON.not_discussed}`;
const acceptedCount = (a) => a.assumptions.filter(x => x.state === 'accepted').length;
const readyLine = (a) => (a.ready ? `Ready: ${statusLine(a)} · ${acceptedCount(a)} accepted assumption(s)` : `Not ready: ${statusLine(a)} · ${a.pending.length} open item(s) for the operator, ${a.findings.filter(f => f.severity === 'error').length} problem(s) to repair`);

function renderFields(s, out, withSource = true) {
  for (const fd of s.def.fields) {
    const its = s.byField.get(fd.id) || [];
    const label = fd.id.split('.')[1];
    if (!its.length) continue;
    if (fd.type === 'table') {
      const cs = cols(fd).map(c => c.id); const wire = cs.includes('wireframe');
      const plain = cs.filter(c => c !== 'wireframe');
      out.push(`**${label}**`, '', `| ${plain.join(' | ')}${withSource ? ' | source' : ''} |`, `|${plain.map(() => '---').join('|')}${withSource ? '|---' : ''}|`);
      for (const it of its) out.push(`| ${plain.map(c => mdCell(it.value[c] ?? '')).join(' | ')}${withSource ? ` | ${mdCell(sourceTag(it))}` : ''} |`);
      out.push('');
      if (wire) for (const it of its) out.push(`Wireframe of ${mdCell(it.value.name)}:`, '', '```text', String(it.value.wireframe ?? '').replace(/```/g, "'''"), '```', '');
    } else out.push(`- **${label}**: ${mdCell(its[0].value)}${withSource ? ` _(source: ${sourceTag(its[0])})_` : ''}`);
  }
  if (out[out.length - 1] !== '') out.push('');
}

/** MyMxTox/interview.md: the use-case document in the order of the template (use-case-interview.html). */
export function renderInterviewMd(a) {
  const out = [`# Use case: ${a.doc?.title || a.manifest?.title || 'untitled task'}`, '', `Domain: ${a.domain || a.type} · Version 1 size: ${a.set.sizeLabel} · Status: ${statusLine(a)}`, 'Prototype: none (the agent interview does not build one)', '', `**${readyLine(a)}**`, ''];
  const order = a.sections.filter(s => s.id !== 'SL');
  const later = a.sections.find(s => s.id === 'SL');
  for (const s of [...order, ...(later ? [later] : [])]) {
    out.push(`## ${sectionHead(s)} ${ICON[s.status]}`, '');
    if (s.id === 'SL') { const rows = laterRows(a.sections); out.push(...(rows.length ? rows.map(it => `- ${cellText(it.value.feature)}: ${cellText(it.value.why_waits)} _(source: ${sourceTag(it)})_`) : [s.status === 'decided' ? '- nothing waits for later' : 'Not discussed yet.']), ''); }
    else if (s.status === 'not_applicable') out.push(`Not applicable: ${s.reason}`, '');
    else if (!s.items.length && s.declared === 'not_discussed') out.push('Not discussed yet.', '');
    else renderFields(s, out);
    const open = [...a.pending.filter(p => p.section === s.id).map(p => `${p.id} (${p.kind}): ${p.text}`), ...s.missing.map(f => `${f.id} has no value yet`)];
    if (open.length) out.push('Open:', ...open.map(x => `- ${x}`), '');
  }
  out.push('## Open items and assumptions', '', '| # | Section | Open item | Assumption the build will use | Who confirms | Status |', '|---|---|---|---|---|---|');
  for (const x of a.assumptions) out.push(`| ${x.id} | ${x.section} | ${mdCell(x.open_item)} | ${mdCell(x.assumption)} | ${mdCell(x.who_confirms)} | ${x.state === 'accepted' ? `accepted by ${x.accepted_by}` : x.state === 'changed' ? 'changed by the operator' : 'waiting for an OK'} |`);
  if (!a.assumptions.length) out.push('| - | - | none | none | - | - |');
  out.push('', `**${readyLine(a)}**`, '');
  return out.join('\n');
}

function blueprintSections(a) {
  return a.sections.filter(s => s.id !== 'SL' && ['decided', 'open'].includes(s.status) && s.items.length).map(s => ({
    id: s.id, title: s.title, status: s.status,
    fields: Object.fromEntries(s.def.fields.filter(f => s.byField.has(f.id)).map(f => [f.id, f.type === 'table' ? s.byField.get(f.id).map(it => it.value) : s.byField.get(f.id)[0].value])),
  }));
}
/** The build contract: requirements with acceptance, the decided sections, Later, the accepted assumptions. */
export function renderBlueprint(a, approved = a.approved) {
  const status = { ...a.status };
  const acceptedIds = new Set(a.assumptions.filter(x => x.state === 'accepted').map(x => x.id));
  const json = {
    schema: 1, title: a.doc?.title || '', domain: a.domain || a.type, size: a.manifest.size, ready: a.ready, approved: approved ? { by: approved.by, at: approved.at } : null,
    status, requirements: a.requirements.map(r => ({ id: r.id, section: r.section, text: r.text, acceptance: r.acceptance, source: r.source })),
    sections: blueprintSections(a), later: a.later,
    assumptions: a.assumptions.filter(x => acceptedIds.has(x.id)).map(x => ({ id: x.id, section: x.section, assumption: x.assumption, accepted_by: x.accepted_by })),
    open: a.pending.map(p => ({ id: p.id, kind: p.kind, section: p.section, text: p.text })),
    inputsHash: a.inv.hash, interviewHash: a.interviewHash,
  };
  const md = [`# Blueprint: ${json.title || 'untitled task'}`, '', `Domain: ${json.domain} · Version 1 size: ${a.set.sizeLabel} · Status: ${statusLine(a)}`, approved ? `Approved by ${approved.by} at ${approved.at}.` : 'Not approved yet: this is a draft of the build contract.', '',
    'This is the build contract. Build what is written here and nothing else. A deviation is a question to the operator, never a silent change.', '', '## Requirements', '', '| Req | Requirement | Acceptance |', '|---|---|---|'];
  for (const r of json.requirements) md.push(`| ${r.id} | ${mdCell(r.text)} | ${mdCell(r.acceptance)} |`);
  if (!json.requirements.length) md.push('| - | none | - |');
  md.push('');
  for (const s of a.sections.filter(x => x.id !== 'SL' && ['decided', 'open'].includes(x.status) && x.items.length)) { md.push(`## ${sectionHead(s)}${s.status === 'open' ? ' (still open: not part of the contract until decided)' : ''}`, ''); renderFields(s, md, false); }
  md.push('## Later (not in version 1)', '', ...(a.later.length ? a.later.map(r => `- ${cellText(r.feature)}: ${cellText(r.why_waits)}`) : ['- nothing waits for later']), '');
  md.push('## Accepted assumptions', '', ...(json.assumptions.length ? json.assumptions.map(x => `- ${x.id} (${x.section}): ${oneLine(x.assumption)} — accepted by ${x.accepted_by}`) : ['- none']), '');
  if (json.open.length) md.push('## Open items (not part of the contract until the operator decides)', '', ...json.open.map(x => `- ${x.id} (${x.kind}, ${x.section}): ${x.text}`), '');
  return { md: md.join('\n'), json };
}

// ------------------------------------------------------------------ the trace seed

const HEAD_CELLS = ['Req', 'Requirement', 'Acceptance', 'Model', 'Test'];
const traceCell = (s) => oneLine(s).replace(/\|/g, '/');
function headerOf(text) {
  for (const line of text.split(/\r?\n/)) {
    if (!/^\s*\|/.test(line)) continue;
    const low = line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim().toLowerCase());
    if (low.some(x => /^(req|id|requirement id)$/.test(x)) && low.some(x => /accept/.test(x))) return { width: low.length, id: low.findIndex(x => /^(req|id|requirement id)$/.test(x)), text: low.findIndex(x => /^requirement$|description/.test(x)), acc: low.findIndex(x => /accept/.test(x)), model: low.findIndex(x => /model|design|implement/.test(x)), test: low.findIndex(x => /test|evidence/.test(x)) };
  }
  return null;
}
/** The text of a trace table that carries the blueprint requirements between the MYMXTOX markers. Cells the build filled in (Model, Test) survive a re-seed. */
export function seedTraceText(existing, reqs) {
  const old = String(existing || '');
  const h = headerOf(old) || { width: 5, id: 0, text: 1, acc: 2, model: 3, test: 4 };
  const b = old.indexOf(MARK_BEGIN), e = old.indexOf(MARK_END);
  const hasBlock = b >= 0 && e > b;
  const prior = new Map();
  if (hasBlock) for (const line of old.slice(b, e).split(/\r?\n/)) { if (!/^\s*\|/.test(line)) continue; const c = line.trim().replace(/^\||\|$/g, '').split('|').map(x => x.trim()); if (/^BP-\d+$/.test(c[h.id] || '')) prior.set(c[h.id], c); }
  const rows = reqs.map(r => {
    const c = Array(h.width).fill(''); const p = prior.get(r.id);
    c[h.id] = r.id; if (h.text >= 0) c[h.text] = traceCell(`${r.id}: ${r.text}`); c[h.acc] = traceCell(r.acceptance);
    if (p) for (const k of [h.model, h.test]) if (k >= 0 && p[k]) c[k] = p[k];
    return `| ${c.join(' | ')} |`;
  });
  const block = [MARK_BEGIN, '<!-- MxTox seeds these rows from MyMxTox/blueprint.json. Keep every BP row, fill in the Model and Test cells; seeding again keeps what you wrote there and refreshes only the Requirement and Acceptance text. -->', ...rows, MARK_END].join('\n');
  if (hasBlock) return `${old.slice(0, b)}${block}${old.slice(e + MARK_END.length)}`;
  const head = headerOf(old) ? '' : `| ${HEAD_CELLS.join(' | ')} |\n|${HEAD_CELLS.map(() => '---').join('|')}|\n`;
  const lead = old.trim() ? `${old.trimEnd()}\n\n` : '# Requirement trace\n\n';
  return `${lead}${head}${block}\n`;
}
function seedTraceFiles(root, a) {
  const reqs = a.requirements; const written = [];
  if (!reqs.length) return written;
  const put = (file) => { const old = (() => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } })(); writeIfChanged(file, seedTraceText(old, reqs)); written.push(slash(path.relative(root, file))); };
  if ((a.domain || a.type) === 'mendix') {
    put(mxPath(root, 'trace-seed.md'));
    const apps = path.join(root, 'mxapps');
    try { for (const d of fs.readdirSync(apps, { withFileTypes: true })) if (d.isDirectory() && fs.existsSync(path.join(apps, d.name, 'docs', 'progress'))) put(path.join(apps, d.name, 'docs', 'progress', 'TRACE.md')); } catch { /* no project yet: stage 2 copies trace-seed.md */ }
  } else put(path.join(root, 'memory', 'TRACE.md'));
  return written;
}

/** The managed block of task/00-TASK.md: a digest of the approved blueprint and a pointer. Text outside the markers is never touched. */
export function taskBlockText(a, approved) {
  const reqs = a.requirements.slice(0, 25);
  const lines = [MARK_BEGIN, '## MyMxTox blueprint (approved)', `Approved by ${approved.by} on ${String(approved.at).slice(0, 10)}${approved.by === 'headless' ? ' (headless run: the assumptions were accepted by the run, not by a person)' : ''}.`,
    `Domain: ${a.domain || a.type} | Size: ${a.set.sizeLabel} | ${a.status.decided} decided, ${a.status.open} open, ${a.status.not_discussed} not discussed, ${acceptedCount(a)} accepted assumption(s)`, '',
    'Requirements (acceptance sentences are in MyMxTox/blueprint.md):', ...reqs.map(r => `- ${r.id}: ${clip(oneLine(r.text), 140)}`), ...(a.requirements.length > 25 ? [`- and ${a.requirements.length - 25} more`] : []), '',
    `Later: ${a.later.length ? a.later.map(r => clip(oneLine(cellText(r.feature)), 60)).join('; ') : 'nothing'}`, '',
    'The approved blueprint is the build contract: it wins over everything else in this brief except a later answer of the operator. A deviation is a question to the operator. This block is rewritten by code when the interview is approved.',
    'Full text: MyMxTox/blueprint.md. The interview with its sources: MyMxTox/interview.md. The inputs: MyMxTox/inputs/.', MARK_END];
  return lines.join('\n');
}
function writeTaskBlock(root, a, approved) {
  const file = path.join(root, 'task', '00-TASK.md');
  if (!fs.existsSync(file)) { if (!fs.existsSync(path.join(root, 'task'))) return ''; }
  let old = ''; try { old = fs.readFileSync(file, 'utf8'); } catch { /* new */ }
  const block = taskBlockText(a, approved);
  const b = old.indexOf(MARK_BEGIN), e = old.indexOf(MARK_END);
  const next = b >= 0 && e > b ? `${old.slice(0, b)}${block}${old.slice(e + MARK_END.length)}` : `${old.trimEnd()}${old.trim() ? '\n\n' : ''}${block}\n`;
  writeIfChanged(file, next);
  return 'task/00-TASK.md';
}
function logDecision(root, text) {
  try { const dir = path.join(root, 'memory'); if (!fs.existsSync(dir)) return; const f = path.join(dir, 'decisions.md'); if (!fs.existsSync(f)) fs.writeFileSync(f, '# Decisions\n\n'); fs.appendFileSync(f, `- ${new Date().toISOString().replace(/\.\d+Z$/, 'Z')} ${text}\n`); } catch { /* read-only */ }
}

// ------------------------------------------------------------------ the commands

const stamp = () => new Date().toISOString();
function summary(a) {
  const pubFindings = a.findings.map(f => ({ rule: f.rule, severity: f.severity, text: f.message, ...(f.req ? { req: f.req } : {}) }));
  return { ok: true, domain: a.domain || '', type: a.type, size: a.size, status: a.status, notApplicable: a.notApplicable, ready: a.ready, approved: Boolean(a.approved), approvedBy: a.approved?.by || '', stale: a.stale,
    questionsForOperator: a.pending.map(p => ({ id: p.id, text: p.text, kind: p.kind, section: p.section })), findings: pubFindings,
    sections: a.sections.map(s => ({ id: s.id, title: s.title, need: s.need, status: s.status })), inputs: a.inv ? { count: a.inv.count, bytes: a.inv.bytes } : { count: 0, bytes: 0 } };
}

function saveManifest(root, m) { writeAtomic(mxPath(root, 'manifest.json'), `${JSON.stringify(m, null, 2)}\n`); }

/** Creates or refreshes manifest.json, inputs.index.json, digest.md and question-set.json. Returns what the agent is to read. */
export function prepare(root, { type = '', size = '' } = {}) {
  root = path.resolve(root);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new InterviewError(`The task folder does not exist: ${root}`);
  const dir = mxPath(root, ''); fs.mkdirSync(path.join(dir, 'inputs'), { recursive: true });
  const old = readJsonSettled(path.join(dir, 'manifest.json')) || {};
  const task = readJson(path.join(root, 'task.json')) || {};
  const asked = String(type || '').toLowerCase();
  if (asked && !TYPES.includes(asked)) throw new InterviewError(`Unknown task type "${type}". Types: ${TYPES.join(', ')}.`);
  if (size && !SIZES.includes(String(size).toUpperCase())) throw new InterviewError(`Unknown size "${size}". Sizes: S, M, L.`);
  let t = old.type || (TYPES.includes(String(task.domain).toLowerCase()) ? String(task.domain).toLowerCase() : 'auto');
  let domain = old.domain || '';
  if (asked) { if (t === 'auto' && asked !== 'auto') domain = asked; else if (asked !== t) { t = asked; domain = ''; } }
  const sz = (size ? String(size).toUpperCase() : old.size) || 'M';
  const m = { ...old, schema: 1, type: t, ...(domain ? { domain } : {}), size: sz, inputRoots: old.inputRoots || [mx('inputs')], created: old.created || stamp(), harness_version: harnessVersion() };
  if (!domain) delete m.domain;
  const effective = t === 'auto' ? (domain || 'auto') : t;
  const inv = inventory(root, m); m.inputsHash = inv.hash;
  const set = loadQuestionSet(effective, sz); const setText = frozenText(set); m.questionSetHash = sha256(Buffer.from(setText));
  const goal = readText(path.join(root, GOAL_FILE));
  const brief = goal ? '' : readText(path.join(root, 'task', '00-TASK.md')).replace(new RegExp(`${MARK_BEGIN}[\\s\\S]*?${MARK_END}`), '').trim();
  writeAtomic(path.join(dir, 'inputs.index.json'), `${JSON.stringify(inv, null, 2)}\n`);
  writeAtomic(path.join(dir, 'question-set.json'), setText);
  writeAtomic(path.join(dir, 'digest.md'), `${digestMarkdown({ taskRoot: root, inv, type: effective, size: sz, sizeLabel: set.sizeLabel, goal, answers: readAnswers(root), hasInterview: fs.existsSync(path.join(dir, 'interview.json')), briefFallback: brief })}\n`);
  saveManifest(root, m);
  return { ok: true, type: effective, size: sz, questionSetPath: mx('question-set.json'), digestPath: mx('digest.md'), inputs: { count: inv.count, bytes: inv.bytes }, interviewPath: mx('interview.json'), manifestPath: mx('manifest.json') };
}

/** Validates interview.json and, when its shape is right, renders interview.md and the blueprint and seeds the trace. */
export function finish(root) {
  root = path.resolve(root);
  const a = analyze(root);
  if (!a.manifest) throw new InterviewError(`${mx('manifest.json')} is missing or invalid: run interview-prepare first.`);
  const rendered = [];
  if (a.schemaOk) {
    const dir = mxPath(root, '');
    const m = a.manifest;
    const bp = renderBlueprint(a, a.approved);
    writeIfChanged(path.join(dir, 'interview.md'), `${renderInterviewMd(a)}\n`); rendered.push(mx('interview.md'));
    writeIfChanged(path.join(dir, 'blueprint.md'), `${bp.md}\n`); rendered.push(mx('blueprint.md'));
    writeIfChanged(path.join(dir, 'blueprint.json'), `${JSON.stringify(bp.json, null, 2)}\n`); rendered.push(mx('blueprint.json'));
    rendered.push(...seedTraceFiles(root, a));
    writeAtomic(path.join(dir, 'inputs.index.json'), `${JSON.stringify(a.inv, null, 2)}\n`);
    // history: one snapshot per distinct interview.json
    const hist = path.join(dir, 'history'); fs.mkdirSync(hist, { recursive: true });
    const snaps = fs.readdirSync(hist).filter(f => /^interview-\d+\.json$/.test(f)).sort();
    const lastSnap = snaps.length ? sha256(fs.readFileSync(path.join(hist, snaps[snaps.length - 1]))) : '';
    if (lastSnap !== a.interviewHash) fs.copyFileSync(mxPath(root, 'interview.json'), path.join(hist, `interview-${String(snaps.length + 1).padStart(3, '0')}.json`));
    // The interview was made from the inputs as interview-prepare digested them (m.inputsHash), not from whatever is on disk now.
    const next = { ...m, interviewed: { at: stamp(), inputsHash: m.inputsHash || a.inv.hash, interviewHash: a.interviewHash } };
    if (a.domain && m.type === 'auto') next.domain = a.domain;
    if (m.approved && m.approved.interviewHash !== a.interviewHash) delete next.approved;   // an approval belongs to the interview it was given for
    saveManifest(root, next);
  }
  return { ...summary(a), rendered };
}

export function status(root) {
  root = path.resolve(root);
  const a = analyze(root);
  if (!a.manifest) throw new InterviewError(`${mx('manifest.json')} is missing or invalid: run interview-prepare first.`);
  const s = summary(a);
  if (a.schemaOk) { const f = renderFresh(root, a); if (f) s.findings.push({ rule: f.rule, severity: f.severity, text: f.message }); }
  return s;
}
/** interview.md and blueprint.json must belong to the interview.json that is on disk. */
function renderFresh(root, a) {
  const bp = readJsonSettled(mxPath(root, 'blueprint.json'));
  return bp && bp.interviewHash === a.interviewHash ? null : { rule: 'IV002', severity: 'error', file: mx('blueprint.json'), message: 'interview.json was changed after the last interview-finish: run interview-finish so interview.md, blueprint.md and the trace are rendered from it.' };
}

/**
 * The only writer of answers.json. Under the lock it reads the file as it is now, lets `make(all, nextId)` build the new entries (ids come
 * from nextId(), one after the other, never twice) and writes them after the old ones. Returns the entries that were written.
 */
function appendAnswers(root, make) {
  return withFileLock(mxPath(root, 'answers.json'), () => {
    const all = readAnswers(root);
    let n = all.reduce((k, x) => Math.max(k, Number(String(x.id).replace(/\D/g, '')) || 0), 0);
    const add = make(all, () => `ANS-${String(++n).padStart(3, '0')}`);
    if (add.length) writeAtomic(mxPath(root, 'answers.json'), `${JSON.stringify({ schema: 1, answers: [...all, ...add] }, null, 2)}\n`);
    return add;
  });
}

export function answer(root, { item = '', text = '', accept = false, by = 'operator' } = {}) {
  root = path.resolve(root);
  if (!readManifest(root).manifest) throw new InterviewError(`${mx('manifest.json')} is missing or invalid: run interview-prepare first.`);
  if (!['operator', 'headless'].includes(by)) throw new InterviewError('--by must be operator or headless.');
  if (!/^[A-Za-z0-9][A-Za-z0-9._#-]{0,79}$/.test(item)) throw new InterviewError('--item must be the id of a question, assumption, contradiction, section or field (for example Q1, A2, S04.rows).');
  const t = String(text ?? '').trim();
  if (!accept && !t) throw new InterviewError('--text is required (or --accept-assumption to accept an assumption as it is).');
  if (t.length > 4000) throw new InterviewError('The answer is longer than 4000 characters.');
  const entry = appendAnswers(root, (all, nextId) => [{ id: nextId(), item, text: t, accept: Boolean(accept), by, at: stamp() }])[0];
  logDecision(root, `${by === 'operator' ? 'CONFIRMED' : 'ASSUMED'} (MyMxTox) ${accept ? `${by} accepted ${item}` : `${by} answered ${item}: ${clip(oneLine(t), 300)}`}`);
  return { ...status(root), answer: entry };
}

/**
 * Approves the interview when nothing blocks it (no error, nothing waiting for the operator). A headless run cannot ask: it records
 * every open item as accepted by "headless" first. Writes the approval into manifest.json and the managed block into task/00-TASK.md.
 */
export function approve(root, { by = 'operator', acceptAll = false, keepInputs = false } = {}) {
  root = path.resolve(root);
  if (!['operator', 'headless'].includes(by)) throw new InterviewError('--by must be operator or headless.');
  let a = analyze(root);
  if (!a.manifest) throw new InterviewError(`${mx('manifest.json')} is missing or invalid: run interview-prepare first.`);
  if (keepInputs && a.stale && a.inv) {   // "keep as it is": the operator accepts the interview although files changed after it
    const m0 = a.manifest; saveManifest(root, { ...m0, inputsHash: a.inv.hash, ...(m0.interviewed ? { interviewed: { ...m0.interviewed, inputsHash: a.inv.hash } } : {}) }); a = analyze(root);
  }
  if (a.schemaOk && (by === 'headless' || acceptAll) && a.pending.length) {
    // a.pending was read before the lock: an item that another process answered since is left alone (an answer is never doubled or overwritten)
    const note = by === 'headless' ? 'headless run: no operator was available, the build proceeds on the assumption' : 'accepted with the approval';
    const add = appendAnswers(root, (all, nextId) => {
      const answered = new Set(all.map(x => x.item));
      return a.pending.filter(p => (by !== 'operator' || p.kind === 'assumption') && !answered.has(p.id)).map(p => ({ id: nextId(), item: p.id, text: '', accept: true, by, at: stamp(), note }));
    });
    if (add.length) logDecision(root, `${by === 'operator' ? 'CONFIRMED' : 'ASSUMED'} (MyMxTox) ${by} accepted ${add.map(x => x.item).join(', ')}`);
    a = analyze(root);   // also when another process accepted the items first: what blocks now is what the file says now
  }
  const blocking = a.findings.filter(f => f.severity === 'error' || f.severity === 'pending');
  if (!a.schemaOk || blocking.length) return { ...summary(a), approved: false, reason: blocking.length ? `${blocking.length} finding(s) still block the approval: repair the errors and answer the open items first.` : 'interview.json is not valid yet.' };
  const approvedAt = a.approved && a.approved.by === by ? { by, at: a.approved.at } : { by, at: stamp() };   // approving again keeps the date
  const m = a.manifest;
  saveManifest(root, { ...m, approved: { ...approvedAt, interviewHash: a.interviewHash, inputsHash: a.inv.hash }, interviewed: { ...(m.interviewed || {}), at: m.interviewed?.at || approvedAt.at, inputsHash: a.inv.hash, interviewHash: a.interviewHash } });
  const done = analyze(root);
  if (!done.manifest) throw new InterviewError(`${mx('manifest.json')} could not be read after the approval was saved (another process is writing it?). Run interview-approve again.`);
  const bp = renderBlueprint(done, approvedAt);
  writeIfChanged(mxPath(root, 'interview.md'), `${renderInterviewMd(done)}\n`);
  writeIfChanged(mxPath(root, 'blueprint.md'), `${bp.md}\n`); writeIfChanged(mxPath(root, 'blueprint.json'), `${JSON.stringify(bp.json, null, 2)}\n`);
  seedTraceFiles(root, done);
  const taskFile = writeTaskBlock(root, done, approvedAt);
  logDecision(root, `${by === 'operator' ? 'CONFIRMED' : 'ASSUMED'} (MyMxTox) interview approved by ${by}: ${done.status.decided} decided, ${done.status.open} open, ${done.status.not_discussed} not discussed, ${done.requirements.length} requirement(s)`);
  return { ...summary(done), approved: true, approvedBy: by, taskFile };
}

// ------------------------------------------------------------------ the gate

const SKIPPED = { rule: 'IV000', severity: 'info', file: '', message: 'Interview skipped: this task has no MyMxTox/manifest.json (a task made before MyMxTox).' };
const LATER = { generic: new Set(['P', 'B', 'V', 'round']), mendix: new Set(['0', '1', '2', '3', '4', '5', '6', 'round']) };
const BP_STAGES = { generic: new Set(['P', 'B', 'V', 'round']), mendix: new Set(['2', '3', '4', '5', '6', 'round']) };
/** Did the engine record the interview stage (I, for Mendix P) as approved? */
function stageApproved(L, type) {
  const f = type === 'mendix' ? statePath(L.root, 'state.json') : path.join(L.root, '.agent', 'state.json');
  const st = readJson(f); const id = type === 'mendix' ? 'P' : 'I';
  return Boolean((st?.stages || []).find(s => String(s.id) === id && s.status === 'approved'));
}
/** IV012 and BP001 for the stages after the interview. */
function laterFindings(taskRoot, L, type, key) {
  const out = []; const F = (rule, message, file = '', req = '') => ({ rule, severity: 'error', file, message, ...(req ? { req } : {}) });
  const mf = readManifest(taskRoot);
  if (!mf.manifest || mf.problems.length) return (mf.problems.length ? mf.problems : ['MyMxTox/manifest.json is unreadable.']).map(p => F('IV001', p, mx('manifest.json')));
  if (mf.manifest.enforce === false) return [];
  const docFile = mxPath(taskRoot, 'interview.json');
  const hash = fs.existsSync(docFile) ? sha256(fs.readFileSync(docFile)) : '';
  const ap = mf.manifest.approved;
  const by = ap && hash && ap.interviewHash === hash ? ap.by : stageApproved(L, type) ? 'the stage review' : '';
  const first = type === 'mendix' ? 'stage P' : 'stage I';
  if (!by) out.push(F('IV012', `The interview is not approved: the operator approves it in ${first} (MyMxTox tab, or interview-approve) before the build stages run.`, mx('manifest.json')));
  if (!BP_STAGES[type === 'mendix' ? 'mendix' : 'generic'].has(key)) return out;
  const bp = readJsonSettled(mxPath(taskRoot, 'blueprint.json'));
  if (!bp || !Array.isArray(bp.requirements)) { out.push(F('IV002', `${mx('blueprint.json')} is missing: the interview was never finished (interview-finish).`, mx('blueprint.json'))); return out; }
  const have = new Set(parseMatrix(readText(L.trace)).rows.map(r => r.id));
  for (const r of bp.requirements.filter(x => !have.has(x.id)).slice(0, 25)) out.push(F('BP001', `${r.id} (${clip(oneLine(r.text), 80)}) is in the approved blueprint but not in ${path.basename(L.trace)}. Every blueprint requirement stays in the trace table: build it, or ask the operator to change the blueprint. Never delete a BP row.`, path.basename(L.trace), r.id));
  return out;
}
/**
 * MyMxTox rules for a gate. Generic stage I and Mendix stage P run the whole interview check; the stages after them check that the interview
 * was approved (IV012) and that no blueprint requirement dropped out of the trace table (BP001). Without MyMxTox/manifest.json: nothing.
 */
export function interviewFindings(L, type, key) {
  const t = type === 'mendix' ? 'mendix' : 'generic';
  const interviewStage = t === 'mendix' ? key === 'P' : key === 'I';
  const taskRoot = taskRootOf(L.root, t);
  if (!taskRoot) return interviewStage && t === 'generic' ? [SKIPPED] : [];
  if (interviewStage) {
    // the engine compares gate runs by rule, file and req: a finding without one gets its location (the start of its message), so fixing one item changes the signature
    const a = analyze(taskRoot); const out = a.findings.map(f => (f.severity === 'error' && !f.req ? { ...f, req: clip(oneLine(f.message), 60) } : f));
    if (a.schemaOk) { const f = renderFresh(taskRoot, a); if (f) out.push(f); }
    if (a.schemaOk && a.ready && !a.approved && !stageApproved(L, t)) out.push({ rule: 'IV012', severity: 'warning', file: mx('manifest.json'), message: 'Ready for the operator\'s approval: the interview is complete, but nobody has approved it yet.' });
    return out;
  }
  return LATER[t].has(key) ? laterFindings(taskRoot, L, t, key) : [];
}

/** For the stage evidence report: who vouches for what in the interview. Null when the task has no MyMxTox. */
export function interviewEvidence(root, type = 'generic') {
  const taskRoot = taskRootOf(root, type); if (!taskRoot) return null;
  const a = analyze(taskRoot); if (!a.manifest) return { applies: true, problems: a.findings.map(f => f.message) };
  return { applies: true, domain: a.domain || a.type, size: a.set?.sizeLabel || a.size, status: a.status, ready: a.ready, approved: a.approved, stale: a.stale, schemaOk: a.schemaOk,
    errors: a.findings.filter(f => f.severity === 'error').map(f => `${f.rule}: ${clip(f.message, 200)}`), pending: a.pending.length,
    vouches: { code: { verified: a.stats.verified, unverified: [...new Set(a.findings.filter(f => f.rule === 'IV004' && f.severity === 'warning').map(f => f.message))].length, requirements: a.requirements.length }, agent: { sections: a.sections.length, assumptions: a.assumptions.length }, operator: { answers: a.stats.answers, acceptedAssumptions: a.assumptions.filter(x => x.state === 'accepted').length } } };
}
