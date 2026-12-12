// Design evidence of a Mendix build, produced by code and not by an agent's opinion: for every page that DESIGN.md maps to a
// reference image, the screenshot of the BUILT page (taken from the running app) is found, checked for freshness and
// compared with the reference on what it looks like (ground colour, palette, accent, how much content it shows). A page that
// still wears the framework's default look while the design is dark navy fails the gate at stage 5, long before the final
// test stage.
//
//   docs/design/DESIGN.md   ## Screens   | Reference image | Mendix page | Role |     (written at stage 3)
//   docs/design/built/<Page>-<width>.png   screenshots of the built pages (any of SHOT_DIRS is read)
//   docs/design/deviations.json            [{ "page": "Module.Page", "reason": "...", "decision": "<text of an operator decision>" }]
//
// Gate rules: DSG001 no screenshot of a mapped page, DSG002 screenshot older than the last change of the page or the theme,
// DSG003 the page does not look like the design, DSG004 the screenshot is a copy of a reference image, DSG005 accent colour
// missing, DSG006 DESIGN.md or a reference image cannot be used (the comparison would silently not happen). A deviation the
// operator approved (its "decision" text must appear in the engine's decisions file, which agents cannot edit) turns DSG003
// and DSG005 of that page into warnings that stay visible in the report.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadImage, analyze, compareLooks, lookProblems, accentProblem, accentBlocking, LOOK_LIMITS } from './look.mjs';
import { encodePng, sideBySide, resize, pngSize } from './png.mjs';
import { statePath } from './paths.mjs';

export const SHOT_DIRS = ['docs/design/built', 'design/ui-reviews/shots'];
export const REFERENCE_DIRS = ['source/documents/04-mockups', 'docs/design/screens'];
export const REPORT_DIR = 'docs/progress/reports';
export const DEVIATIONS_FILE = 'docs/design/deviations.json';
const BOM = String.fromCharCode(0xFEFF);
const read = (f) => { try { return fs.readFileSync(f, 'utf8').replace(BOM, ''); } catch { return ''; } };
const F = (rule, message, file = '', severity = 'error') => ({ rule, severity, file, message });
const slash = (p) => p.split(path.sep).join('/');
const IMAGE = /\.(png|jpe?g|webp)$/i;
const MOBILE_WIDTH = 480;
const FILE_TOKEN = /\.(?:html?|png|jpe?g|webp|md|json|mdl|css|js|ts|scss|xml)$/i;
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

/** Rows of the "## Screens" table of DESIGN.md: reference image, Mendix page (Module.Page or null), role, note. */
export function parseScreens(md) {
  const m = String(md || '').match(/^##[ \t]+Screens[^\n]*\n([\s\S]*?)(?=^##[ \t]|(?![\s\S]))/im); if (!m) return [];
  const rows = [];
  for (const line of m[1].split(/\r?\n/)) {
    if (!/^\s*\|/.test(line) || /^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
    if (cells.length < 2 || /^reference/i.test(cells[0])) continue;
    const plain = cells[0].replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/`/g, '');
    // a file name may hold spaces and brackets: the whole cell when it ends with an image extension, else the first image-looking word
    const cell0 = plain.trim(); const reference = IMAGE.test(cell0) ? cell0 : (cell0.match(/([^\s|<>]+?\.(?:png|jpe?g|webp))\b/i) || [])[1]; if (!reference) continue;
    const explicitNone = /^\s*not a page/i.test(cells[1]);
    let page = null;
    if (!explicitNone) for (const t of cells[1].matchAll(/\b([A-Za-z][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*)\b/g)) { if (!FILE_TOKEN.test(t[1]) && !/^(?:e\.g|i\.e)$/i.test(t[1])) { page = t[1]; break; } }
    rows.push({ reference, page, role: cells[2] || '', note: cells[1], explicitNone });
  }
  return rows;
}

function listFiles(root, dirs, pattern, depth = 2) {
  const out = [];
  const walk = (dir, rel, d) => { let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; } for (const e of entries) { if (e.isDirectory()) { if (d < depth) walk(path.join(dir, e.name), `${rel}/${e.name}`, d + 1); } else if (pattern.test(e.name)) out.push({ rel: `${rel}/${e.name}`, abs: path.join(dir, e.name), name: e.name }); } };
  for (const d of dirs) walk(path.join(root, d), d, 0);
  return out;
}
const widthOf = (f) => { try { return pngSize(fs.readFileSync(f.abs)).width; } catch { return 0; } };

/** One walk over the project's MDL scripts: for every page short name, when did a recorded model write last mention it? */
function touchIndex(root, ledger, shorts) {
  // Only the scripts the ledger names are read, and the search stops when all are found; build output and tool folders are not searched.
  const needed = new Set((ledger?.all?.() || []).filter(e => e.type === 'exec' && e.ok !== false && e.script).map(e => e.script)); const texts = new Map();
  const skip = new Set(['node_modules', '.git', 'deployment', 'theme-cache', '.mxtox', '.icx', '.mxcli', '.mxtk', '.mpr-snapshots', 'mprcontents', '.docker', 'widgets-src', '.next', 'javasource', 'javascriptsource', 'userlib', 'releases', '.claude', 'resources']);
  const walk = (dir, d) => { if (texts.size >= needed.size) return; let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; } for (const e of entries) { if (e.isDirectory()) { if (!skip.has(e.name) && d < 6) walk(path.join(dir, e.name), d + 1); } else if (needed.has(e.name) && !texts.has(e.name)) texts.set(e.name, read(path.join(dir, e.name))); } };
  if (needed.size) walk(root, 0);
  const words = new Map(shorts.map(s => [s, new RegExp(`\\b${esc(s)}\\b`)])); const at = new Map();
  for (const e of ledger?.all?.() || []) {
    if (e.type !== 'exec' || e.ok === false || !e.script) continue;
    const t = Date.parse(e.at || ''); const text = texts.get(e.script); if (!t || !text) continue;
    for (const [s, re] of words) if (t > (at.get(s)?.at || 0) && re.test(text)) at.set(s, { at: t, what: e.script });
  }
  // the theme is worn by every page
  let theme = { at: 0, what: '' }; const note = (p, rel) => { try { const st = fs.statSync(p); if (st.isFile() && st.mtimeMs > theme.at) theme = { at: st.mtimeMs, what: rel }; } catch { /* none */ } };
  for (const f of ['theme/web/main.scss', 'theme/web/custom-variables.scss']) note(path.join(root, f), f);
  try { const dir = path.join(root, 'theme/mxcli-themes'); for (const e of fs.readdirSync(dir, { recursive: true })) note(path.join(dir, String(e)), `theme/mxcli-themes/${slash(String(e))}`); } catch { /* none */ }
  return (short) => { const a = at.get(short); return a && a.at > theme.at ? a : theme; };
}

/** Operator-approved deviations from the design. The decision text must appear in the engine's own decisions file. */
export function loadDeviations(root) {
  let list = []; try { const j = JSON.parse(read(path.join(root, DEVIATIONS_FILE))); list = Array.isArray(j) ? j : j.deviations || []; } catch { /* none */ }
  const norm = (t) => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const decisions = norm(read(statePath(root, 'decisions.md')));
  return list.filter(d => d && d.page).map(d => ({ page: String(d.page), reason: String(d.reason || ''), decision: String(d.decision || ''), approved: norm(d.decision).length >= 12 && decisions.includes(norm(d.decision)) }));
}

const signature = (img) => resize(img, 24, 24).data;
const sigDistance = (a, b) => { let t = 0, n = 0; for (let i = 0; i < a.length; i += 4) { t += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n += 3; } return t / n; };

/** Everything the gate and the report need to know about the design evidence. compose: also write the side-by-side images. */
function computeEvidence(root, { ledger = null, limits = LOOK_LIMITS, compose = false } = {}) {
  const md = read(path.join(root, 'docs/design/DESIGN.md')); const screens = parseScreens(md);
  const mapped = screens.filter(s => s.page);
  const issues = [];
  const refFiles = listFiles(root, REFERENCE_DIRS, IMAGE); const shotFiles = listFiles(root, SHOT_DIRS, /\.png$/i);
  if (!mapped.length && !screens.length) return { applies: false, pages: [], issues, reason: !md ? 'no docs/design/DESIGN.md' : 'DESIGN.md has no "## Screens" table' };
  for (const s of screens.filter(x => !x.page && !x.explicitNone)) issues.push(F('DSG006', `DESIGN.md row for ${s.reference} names no Mendix page (write Module.Page, or "Not a page: ..." when it is only context).`, 'docs/design/DESIGN.md', 'warn'));
  if (!mapped.length) return { applies: false, pages: [], issues, reason: 'DESIGN.md maps no reference image to a page' };
  const refByName = new Map(); for (const f of refFiles) if (!refByName.has(f.name.toLowerCase())) refByName.set(f.name.toLowerCase(), f);
  const loaded = new Map();
  const loadRef = (file) => {
    if (!loaded.has(file.abs)) {
      let rec = null;
      if (!/\.png$/i.test(file.name)) issues.push(F('DSG006', `The reference image ${file.rel} is not a PNG. The comparison reads PNG only: convert it to PNG (and keep the original).`, file.rel));
      else { try { const img = loadImage(file.abs); rec = { stats: analyze(img), img: compose ? img : null, sig: signature(img), hash: sha(file.abs), width: img.width }; } catch (e) { issues.push(F('DSG006', `The reference image ${file.rel} cannot be read (${e.message}).`, file.rel)); } }
      loaded.set(file.abs, rec);
    }
    return loaded.get(file.abs);
  };
  const byPage = new Map(); for (const s of mapped) byPage.set(s.page, [...(byPage.get(s.page) || []), s]);
  const shortCount = new Map(); for (const p of byPage.keys()) { const s = p.split('.').pop().toLowerCase(); shortCount.set(s, (shortCount.get(s) || 0) + 1); }
  const touched = touchIndex(root, ledger, [...byPage.keys()].map(p => p.split('.').pop()));
  const deviations = loadDeviations(root);
  const pages = [];
  for (const [page, rows] of byPage) {
    const [module, short] = [page.split('.')[0], page.split('.').pop()];
    const qualified = shortCount.get(short.toLowerCase()) > 1;
    const claim = new RegExp(`^${qualified ? `${esc(module)}[._]` : `(?:${esc(module)}[._])?`}${esc(short)}(?:-[A-Za-z][A-Za-z0-9]*)*${qualified ? '-\\d{3,4}' : '(?:-\\d{3,4})?'}$`, 'i');
    const refs = [];
    for (const r of rows) {
      const file = refByName.get(r.reference.toLowerCase());
      if (!file) { issues.push(F('DSG006', `DESIGN.md maps ${r.reference} to ${page}, but no such image exists in ${REFERENCE_DIRS.join(' or ')}.`, 'docs/design/DESIGN.md')); continue; }
      if (!/\.png$/i.test(file.name)) { if (!issues.some(i => i.file === file.rel)) issues.push(F('DSG006', `The reference image ${file.rel} is not a PNG. The comparison reads PNG only: convert it to PNG (and keep the original).`, file.rel)); continue; }
      refs.push({ ...r, file, width: widthOf(file) });
    }
    const desktopRefs = refs.filter(r => r.width > MOBILE_WIDTH);
    const entry = { page, role: rows.map(r => r.role).filter(Boolean).join(' / '), references: rows.map(r => r.reference), shot: null, status: 'ok', problems: [], advice: [], blocking: [], best: null };
    const deviation = deviations.find(d => d.page.toLowerCase() === page.toLowerCase());
    if (deviation) entry.deviation = { reason: deviation.reason, decision: deviation.decision, approved: deviation.approved };
    if (!refs.length) { entry.status = 'skipped'; entry.skipReason = 'none of its reference images could be found'; pages.push(entry); continue; }
    if (!desktopRefs.length) { entry.status = 'skipped'; entry.skipReason = 'only mobile reference images'; pages.push(entry); continue; }
    const shots = shotFiles.filter(f => claim.test(f.name.replace(/\.png$/i, '')) && widthOf(f) > MOBILE_WIDTH).map(f => ({ ...f, mtime: fs.statSync(f.abs).mtimeMs })).sort((a, b) => b.mtime - a.mtime);
    if (!shots.length) { entry.status = 'missing'; pages.push(entry); continue; }
    const shot = shots[0]; entry.shot = { file: shot.rel, mtime: new Date(shot.mtime).toISOString() };
    const touch = touched(short);
    if (touch.at && shot.mtime + 2000 < touch.at) { entry.status = 'stale'; entry.touch = { what: touch.what, at: new Date(touch.at).toISOString() }; }
    let builtImg, built; try { builtImg = loadImage(shot.abs); built = analyze(builtImg); } catch (e) { entry.status = 'unreadable'; entry.error = `the screenshot cannot be read (${e.message})`; pages.push(entry); continue; }
    entry.shot.width = builtImg.width; entry.shot.height = builtImg.height;
    const builtHash = sha(shot.abs), builtSig = signature(builtImg);
    let best = null;
    for (const r of desktopRefs) {
      const ref = loadRef(r.file); if (!ref) continue;
      if (ref.hash === builtHash || sigDistance(ref.sig, builtSig) < 3) { entry.status = 'copy'; entry.copyOf = r.reference; break; }
      const cmp = compareLooks(ref.stats, built); const probs = lookProblems(cmp, ref.stats, built, limits); const score = cmp.paletteOverlap - cmp.groundDeltaE / 400;
      if (!best || score > best.score) best = { score, ref: r, loaded: ref, cmp, probs };
    }
    if (entry.status === 'copy' || !best) { if (!best && entry.status !== 'copy') { entry.status = entry.status === 'stale' ? 'stale' : 'unreadable'; entry.error = entry.error || 'none of its reference images could be read'; } pages.push(entry); continue; }
    entry.best = { reference: best.ref.reference, ...best.cmp, builtGround: built.ground.hex, refGround: best.loaded.stats.ground.hex, builtBrightness: built.meanLum, refBrightness: best.loaded.stats.meanLum };
    entry.problems = best.probs;
    const acc = accentProblem(best.cmp, best.loaded.stats, built, limits);
    if (acc) (accentBlocking(best.cmp, best.loaded.stats, built, limits) ? entry.blocking : entry.advice).push(acc);
    if (entry.problems.length && entry.status === 'ok') entry.status = 'off-design';
    if (compose && best.loaded.img) {
      try { const img = sideBySide(best.loaded.img, builtImg, { height: 560 }); const dir = path.join(root, REPORT_DIR, 'design'); fs.mkdirSync(dir, { recursive: true }); const file = path.join(dir, `${page.replace(/[^A-Za-z0-9_.-]/g, '_')}.png`); fs.writeFileSync(file, encodePng(img.width, img.height, img.data)); entry.comparison = slash(path.relative(root, file)); } catch { /* no image for this page */ }
    }
    pages.push(entry);
  }
  return { applies: pages.length > 0, pages, issues, limits };
}

// The gate and the report ask for the same evidence one after the other in one process: it is computed once while its inputs are unchanged
// (the same files with the same sizes and times, the same ledger length). A request for the side-by-side images is also served by it.
let memo = null;
function inputsKey(root, ledger) {
  const stat = (p) => { try { const s = fs.statSync(p); return `${s.size}:${s.mtimeMs}`; } catch { return '-'; } };
  const parts = [path.resolve(root), String(ledger?.all?.().length ?? 0), stat(path.join(root, 'docs/design/DESIGN.md')), stat(path.join(root, DEVIATIONS_FILE)), stat(statePath(root, 'decisions.md')), stat(path.join(root, 'theme/web/main.scss')), stat(path.join(root, 'theme/web/custom-variables.scss'))];
  for (const f of [...listFiles(root, REFERENCE_DIRS, IMAGE), ...listFiles(root, SHOT_DIRS, /\.png$/i)]) parts.push(`${f.abs}:${stat(f.abs)}`);
  return parts.join('|');
}
export function designEvidence(root, opts = {}) {
  const key = inputsKey(root, opts.ledger); const limitsKey = JSON.stringify(opts.limits || LOOK_LIMITS);
  if (memo && memo.key === key && memo.limitsKey === limitsKey && (memo.compose || !opts.compose)) return memo.value;
  const value = computeEvidence(root, opts); memo = { key, limitsKey, compose: Boolean(opts.compose), value }; return value;
}

/** Gate findings of the design evidence (stage 5 and later). The side-by-side images are written on every gate run, so they are never out of date. */
export function designEvidenceFindings(root, ledger) {
  let ev; try { ev = designEvidence(root, { ledger, compose: true }); } catch (e) { return [F('DSG000', `The design evidence could not be read: ${e.message}`, 'docs/design/DESIGN.md')]; }
  if (!ev.applies && !ev.issues.length) return [];
  const out = [...ev.issues];
  for (const p of ev.pages) {
    const where = `${p.page} (reference ${p.references.join(', ')})`;
    const approved = p.deviation?.approved;
    // a deviation the operator approved keeps the finding visible but does not block
    const sev = (s) => approved && s === 'error' ? 'warn' : s;
    const note = approved ? ` [approved deviation: ${p.deviation.reason || 'see docs/design/deviations.json'}]` : p.deviation ? ' [docs/design/deviations.json lists this page, but its "decision" text is not in the operator decisions (.mxtox/decisions.md), so it does not count]' : '';
    if (p.status === 'missing') out.push(F('DSG001', `No screenshot of the built page ${where}. Run the app, open the page as ${p.role || 'a user who can see it'} at 1440 px width and save the screenshot as docs/design/built/${p.page.split('.').pop()}-1440.png. It must come from the running Mendix app, not from a wireframe.`, 'docs/design/built'));
    else if (p.status === 'stale') out.push(F('DSG002', `The screenshot ${p.shot.file} of ${p.page} is older than the last change to the page or the theme (${p.touch.what}, ${p.touch.at}). Take it again from the running app.`, p.shot.file));
    else if (p.status === 'copy') out.push(F('DSG004', `The screenshot ${p.shot.file} of ${p.page} is the same picture as the reference image ${p.copyOf}. It must be a capture of the built page.`, p.shot.file));
    else if (p.status === 'unreadable') out.push(F('DSG001', `The screenshot of ${p.page} cannot be used: ${p.error}.`, p.shot?.file || 'docs/design/built'));
    if (p.problems?.length && !['copy', 'unreadable'].includes(p.status)) out.push(F('DSG003', `${p.page} does not look like its design (${p.best.reference}): ${p.problems.join('; ')}. The theme must bring the design to the page: ground, surfaces, cards, accent colours (see skill mxtox-mendix-stages, "Design first"), then take the screenshot again.${note}`, p.shot.file, sev('error')));
    for (const a of p.blocking || []) out.push(F('DSG005', `${p.page}: ${a}.${note}`, p.shot?.file || '', sev('error')));
    for (const a of p.advice || []) out.push(F('DSG005', `${p.page}: ${a}.`, p.shot?.file || '', 'warn'));
  }
  return out;
}
