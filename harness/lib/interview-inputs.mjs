// MyMxTox inputs: the inventory of the files an interview is grounded in, the digest the interviewing agent reads instead of the
// files themselves, and the quote check. Everything here is code (zero tokens): hashes, counts, line excerpts, text matching.
//   inventory(taskRoot, manifest)  -> every input file with bytes, sha256, kind and a combined hash (the staleness test)
//   digestMarkdown(...)            -> MyMxTox/digest.md: goal, operator answers, first lines of every text file (capped)
//   quoteOccurs(text, quote)       -> does the quote really occur in the text (case, whitespace and markdown emphasis ignored)
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const INTERVIEW_DIR = 'MyMxTox';
export const GOAL_FILE = `${INTERVIEW_DIR}/goal.md`;
const BOM = String.fromCharCode(0xFEFF);
export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
export const slash = (p) => String(p).split(path.sep).join('/');
export const readText = (f) => { try { return fs.readFileSync(f, 'utf8').replace(BOM, ''); } catch { return ''; } };
export const readJson = (f) => { try { return JSON.parse(readText(f)); } catch { return null; } };

const TEXT_EXT = new Set(['.md', '.markdown', '.txt', '.rst', '.log', '.ini', '.cfg', '.toml', '.yaml', '.yml', '.xml', '.html', '.htm', '.svg', '.sql', '.py', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.java', '.cs', '.ps1', '.psm1', '.sh', '.bat', '.json', '.jsonl', '.ipynb', '.rmp', '.mdl', '.feature', '.tex', '.css', '.scss', '.r', '.eml']);
const CSV_EXT = new Set(['.csv', '.tsv']);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.tif', '.tiff']);
const OFFICE_EXT = new Set(['.docx', '.doc', '.xlsx', '.xls', '.xlsm', '.pptx', '.ppt', '.odt', '.ods', '.odp', '.rtf']);
const SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'agent-skills']);
const MAX_FILES = 1000, MAX_TEXT_BYTES = 8 * 1024 * 1024, MAX_HASH_BYTES = 64 * 1024 * 1024, MAX_DEPTH = 8;

/** What a file is, from its extension (an unknown extension is text when the first bytes hold no NUL). */
export function kindOf(file) {
  const ext = path.extname(file).toLowerCase();
  if (CSV_EXT.has(ext)) return 'csv';
  if (TEXT_EXT.has(ext)) return 'text';
  if (ext === '.pdf') return 'pdf';
  if (IMAGE_EXT.has(ext)) return 'image';
  if (OFFICE_EXT.has(ext)) return 'office';
  try { const fd = fs.openSync(file, 'r'); try { const b = Buffer.alloc(4096); const n = fs.readSync(fd, b, 0, 4096, 0); return b.subarray(0, n).includes(0) ? 'binary' : 'text'; } finally { fs.closeSync(fd); } } catch { return 'binary'; }
}
/** Kinds whose text code can read, so a quote from them can be checked. Others (pdf, image, office, binary) are read directly by the agent. */
export const checkable = (kind) => kind === 'text' || kind === 'csv' || kind === 'goal';

/** The text of a checkable file, or '' (too big files are read up to the cap: a quote from the rest is reported as not found). */
export function fileText(taskRoot, entry) {
  if (!entry || !checkable(entry.kind)) return '';
  const f = path.join(taskRoot, entry.path);
  try {
    const fd = fs.openSync(f, 'r');
    try { const size = Math.min(fs.fstatSync(fd).size, MAX_TEXT_BYTES); const b = Buffer.alloc(size); fs.readSync(fd, b, 0, size, 0); return b.toString('utf8').replace(BOM, ''); } finally { fs.closeSync(fd); }
  } catch { return ''; }
}

/** One text form for both sides of a quote comparison. */
export function normalize(s) {
  return String(s ?? '').normalize('NFKC')
    .replace(/[‘’‚′]/g, "'").replace(/[“”„″]/g, '"').replace(/[‐-―−]/g, '-')
    .replace(/[*`_]+/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}
export const MIN_QUOTE = 8;
export const MAX_QUOTE = 600;
/** A quote counts when it is long enough to mean something and occurs in the text as one contiguous piece. */
export function quoteOccurs(text, quote) {
  const q = normalize(quote);
  if (q.length < MIN_QUOTE) return false;
  return normalize(text).includes(q);
}
/**
 * The same test against a text that normalize() has already been run over. Normalizing a big file costs far more than searching it, so a
 * caller that checks many quotes against one file (the grounding check) normalizes the file once and calls this for every quote.
 */
export function quoteInNormalized(normalizedText, quote) {
  const q = normalize(quote);
  return q.length >= MIN_QUOTE && String(normalizedText).includes(q);
}

function walk(root, rel, out, depth) {
  if (out.length >= MAX_FILES || depth > MAX_DEPTH) return;
  const abs = path.join(root, rel);
  let entries = [];
  try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    if (out.length >= MAX_FILES) return;
    if (e.name.startsWith('.') || e.name.startsWith('_') || e.isSymbolicLink()) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(root, r, out, depth + 1); } else if (e.isFile()) out.push(r);
  }
}
function lineStats(text) { const lines = text.split(/\r?\n/); if (lines.length && lines[lines.length - 1] === '') lines.pop(); return lines.length; }

/** The input roots of a manifest as safe relative paths (no absolute paths, no "..", forward slashes). */
export function safeRoots(manifest) {
  const roots = Array.isArray(manifest?.inputRoots) && manifest.inputRoots.length ? manifest.inputRoots : [`${INTERVIEW_DIR}/inputs`];
  return roots.map(r => slash(String(r)).replace(/^\.\//, '').replace(/\/+$/, '')).filter(r => r && !path.isAbsolute(r) && !/(^|\/)\.\.(\/|$)/.test(r) && !/^[A-Za-z]:/.test(r));
}

/**
 * Every input file of the task: the goal text plus the files under the manifest's input roots. Paths are relative to the task root
 * with forward slashes: that is the form an interview item cites. `hash` changes when any file is added, removed or edited.
 */
export function inventory(taskRoot, manifest) {
  const files = [];
  const add = (rel, kind) => {
    const abs = path.join(taskRoot, rel);
    let st; try { st = fs.statSync(abs); } catch { return; }
    if (!st.isFile()) return;
    let hash;
    if (st.size <= MAX_HASH_BYTES) { try { hash = sha256(fs.readFileSync(abs)); } catch { return; } } else hash = `stat-${sha256(`${st.size}:${Math.round(st.mtimeMs)}`)}`;
    const k = kind || kindOf(abs); const entry = { path: rel, bytes: st.size, sha256: hash, kind: k };
    if (checkable(k)) {
      const text = fileText(taskRoot, entry);
      entry.lines = lineStats(text);
      if (k === 'csv') entry.rows = Math.max(0, entry.lines - 1);
      if (st.size > MAX_TEXT_BYTES) entry.partial = true;
    }
    files.push(entry);
  };
  add(GOAL_FILE, 'goal');
  const seen = new Set([GOAL_FILE]);
  let truncated = false;
  for (const root of safeRoots(manifest)) {
    const list = []; walk(taskRoot, root, list, 0);
    if (list.length >= MAX_FILES) truncated = true;
    for (const rel of list) { if (!seen.has(rel)) { seen.add(rel); add(rel); } }
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const hash = sha256(files.map(f => `${f.path}\0${f.sha256}`).join('\n'));
  return { schema: 1, roots: safeRoots(manifest), count: files.length, bytes: files.reduce((a, f) => a + f.bytes, 0), hash, truncated, files };
}

const kb = (n) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
export const DIGEST_MAX_CHARS = 48000;   // about 12k tokens
const FILE_MAX_CHARS = 6000, GOAL_MAX_CHARS = 6000;

/** The excerpt of one file: first 60 lines (CSV: header, row count, first rows). pdf, images and office files are marked "read directly". */
export function excerptOf(taskRoot, entry) {
  if (entry.kind === 'pdf' || entry.kind === 'image') return { note: 'not extracted by code: open it with the Read tool when you need it (a quote from it cannot be checked by code)', body: '' };
  if (entry.kind === 'office' || entry.kind === 'binary') return { note: 'not readable here: ask the operator for a text, CSV or PDF export (a quote from it cannot be checked by code)', body: '' };
  const text = fileText(taskRoot, entry);
  const lines = text.split(/\r?\n/); while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (entry.kind === 'csv') {
    const head = lines.slice(0, 6).map(l => clip(l, 400));
    return { note: `${entry.rows} data rows; header and first rows shown`, body: head.join('\n') };
  }
  const shown = lines.slice(0, 60).map(l => clip(l, 400));
  return { note: lines.length > 60 ? `first 60 of ${entry.lines} lines` : `${entry.lines} lines`, body: shown.join('\n') };
}

/**
 * MyMxTox/digest.md: the only thing the interviewing agent reads about the inputs. Built by code, capped at DIGEST_MAX_CHARS.
 * opts: {type, size, sizeLabel, goal, answers, hasInterview, inv, taskRoot}
 */
export function digestMarkdown({ taskRoot, inv, type, size, sizeLabel, goal, answers = [], hasInterview = false, briefFallback = '' }) {
  const out = [];
  out.push('# MyMxTox digest', '', 'Generated by code from the inputs. Do not edit. Cite a file by the path shown in its heading; a quote must be exact words from the file.', '',
    `Task type: ${type} | Version 1 size: ${sizeLabel || size} | Inputs: ${inv.count} file(s), ${kb(inv.bytes)} | inputs hash: ${inv.hash.slice(0, 12)}`, '');
  const goalText = String(goal || '').trim();
  out.push('## Goal (the operator\'s own words)', '', goalText ? clip(goalText, GOAL_MAX_CHARS) : (briefFallback ? `${clip(briefFallback, GOAL_MAX_CHARS)}\n\n(no ${GOAL_FILE}: the brief of the task is shown instead)` : '(no goal text: ask the operator)'), '');
  if (answers.length) {
    out.push('## Operator answers so far', '', 'Cite an answer as source type operator, ref = its id, quote = words from it.', '');
    for (const a of answers.slice(-60)) out.push(`- ${a.id}${a.item ? ` (for ${a.item})` : ''}${a.accept ? ' [accepted the assumption]' : ''} by ${a.by}: ${clip(String(a.text || '').replace(/\s+/g, ' '), 600) || '(no text)'}`);
    out.push('');
  }
  if (hasInterview) out.push('## Earlier interview', '', 'MyMxTox/interview.json exists. Update it instead of starting again: keep decided items whose source files did not change, and re-emit only what changed or was answered.', '');
  out.push('## Inputs', '');
  if (!inv.files.some(f => f.kind !== 'goal')) out.push('No input files. Everything not in the goal text is a question for the operator or an assumption.', '');
  let used = out.join('\n').length;
  for (const e of inv.files) {
    if (e.kind === 'goal') continue;
    const ex = excerptOf(taskRoot, e);
    const head = `### ${e.path}\n${e.kind}, ${kb(e.bytes)}, sha ${String(e.sha256).slice(0, 8)}${ex.note ? `: ${ex.note}` : ''}`;
    const body = ex.body ? `\n\`\`\`text\n${clip(ex.body, FILE_MAX_CHARS)}\n\`\`\`` : '';
    const block = `${head}${body}\n`;
    if (used + block.length > DIGEST_MAX_CHARS) { out.push(`### ${e.path}\n${e.kind}, ${kb(e.bytes)}: digest left out (size cap); read the file directly when you need it.\n`); used += 120; continue; }
    out.push(block); used += block.length;
  }
  return out.join('\n');
}
