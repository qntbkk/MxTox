// Design specifications of a Mendix app, checked by code. A wrong design is the most expensive mistake of a build, so the design is written down
// in a fixed form BEFORE anything is built, reviewed by a different model than the one that wrote it, and compared with what was built.
//
//   docs/design/COMPONENTS.md          one "## Screen: <image> -> <Module.Page>" section per reference image: a table of every component   (DSN001-DSN003)
//   docs/design/widgets/<Name>.md      one design specification per custom widget of the widget plan, eight required sections             (DSN004-DSN005)
//   docs/design/MEASURED.md            measured facts of the mockups, written by `mxtox mockup-measure`                                   (DSN006)
//   review role "specreview"           the independent review of all of this, hash-bound to docs/design, the widget plan and the blueprint  (DSN010-DSN011)
//   build plan "## Widget: <Name>"     names its specification ("Spec: docs/design/widgets/<Name>.md")                                    (DSN012)
//   widgets-src/<Name>/src/<Name>.xml  declares the properties of the specification's data contract                                         (DSN020-DSN021)
//   COMPONENTS.md "## Departures"      each departure is DEP-n and waits for the operator                                                  (DSN030)
//
// Stages 3 and 4 always check; stage 5 and later check only when the project has a COMPONENTS.md (a project that passed stage 3 before these rules existed is not
// blocked retroactively).
import fs from 'node:fs';
import path from 'node:path';
import { parseScreens, loadDeviations, SHOT_DIRS, REFERENCE_DIRS } from './design-compare.mjs';
import { readWidgetPlan } from './design-plan.mjs';
import { pngSize } from './png.mjs';
import { checkReviews, readStamp, roleFile } from './review.mjs';
import { loadPolicy } from './policy.mjs';
import { baseModelId } from './models.mjs';

export const COMPONENTS_FILE = 'docs/design/COMPONENTS.md';
export const WIDGET_SPEC_DIR = 'docs/design/widgets';
export const MEASURED_FILE = 'docs/design/MEASURED.md';
export const SPEC_SECTIONS = ['Purpose and mockup mapping', 'Visual specification', 'Data contract', 'Behaviour and states', 'Mendix integration', 'Test plan', 'Acceptance checklist', 'Decisions and risks'];
export const MIN_COMPONENT_ROWS = 3;
const MIN_SPEC_CHARS = 1200, MIN_SECTION_CHARS = 60, MIN_TESTS = 3;
const IMAGE = /[^\s|<>,;()`]+?\.(?:png|jpe?g|webp)\b/gi;
const BOM = String.fromCharCode(0xFEFF);
const read = (f) => { try { return fs.readFileSync(f, 'utf8').replace(BOM, ''); } catch { return ''; } };
const F = (rule, message, file = '', severity = 'error') => ({ rule, severity, file, message });
const slash = (p) => p.split(path.sep).join('/');
const clean = (s) => String(s || '').replace(/[`*_]/g, '').trim();
const PLACEHOLDER = /^(?:-+|tbd|todo|\?+|n\/a|none|\.{2,}|…)?$/i;

/** The folder name of a custom widget: the widget plan's "widget" with everything but letters, digits, _ and - removed (as widgets-src/ is named). */
export const widgetFolder = (name) => String(name || '').replace(/[^A-Za-z0-9_-]/g, '');
const customWidgets = (root) => readWidgetPlan(root).rows.filter(r => r && r.source === 'custom' && r.status !== 'dropped' && widgetFolder(r.widget));

/** Sections of "## <heading>" (levels 2-3): [{ title, body }] */
function sectionsOf(md, level = '#{2,3}') {
  const re = new RegExp(`^${level}[ \\t]+(.+?)[ \\t]*$`, 'gm'); const marks = [...String(md || '').matchAll(re)];
  return marks.map((m, i) => ({ title: m[1].trim(), body: md.slice(m.index + m[0].length, i + 1 < marks.length ? marks[i + 1].index : md.length) }));
}
/** Markdown table rows of a text: arrays of cells, without the header separator. The first row is the header. */
export function tableRows(body) {
  const rows = [];
  for (const line of String(body || '').split(/\r?\n/)) {
    if (!/^\s*\|/.test(line) || /^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
    rows.push(line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
  }
  return rows;
}

/** The sections "## Screen: <images> -> <Module.Page>" of COMPONENTS.md with their component rows. */
export function parseComponents(md) {
  const out = [];
  for (const s of sectionsOf(md)) {
    const m = /^Screen:\s*(.+)$/i.exec(s.title); if (!m) continue;
    const head = m[1]; const images = [...head.matchAll(IMAGE)].map(x => x[0]);
    const page = (/(?:->|→|=>)\s*([A-Za-z][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*)/.exec(head) || [])[1] || '';
    const rows = tableRows(s.body); const header = (rows[0] || []).map(c => clean(c).toLowerCase());
    const realised = header.findIndex(c => /realis|realiz/.test(c));
    out.push({ title: s.title, images, page, header, realisedCol: realised, rows: rows.slice(1), body: s.body });
  }
  return out;
}

const referenceWidth = (root, name) => {
  for (const d of REFERENCE_DIRS) { try { return pngSize(fs.readFileSync(path.join(root, d, name))).width; } catch { /* next folder */ } }
  return 0;
};
/** Reference images that need a component section: mapped to a page, not a mobile variant (390 px) and not "not a page". */
export function screensToSpecify(root) {
  const md = read(path.join(root, 'docs/design/DESIGN.md'));
  return parseScreens(md).filter(s => s.page && !s.explicitNone && !(/mobile/i.test(s.reference) || (referenceWidth(root, s.reference) > 0 && referenceWidth(root, s.reference) <= 480)));
}

/** DSN001-DSN003, DSN006, DSN030: COMPONENTS.md against the screens DESIGN.md maps to pages. */
export function componentSpecFindings(root) {
  const screens = screensToSpecify(root); if (!screens.length) return [];
  const md = read(path.join(root, COMPONENTS_FILE));
  if (!md.trim()) return [F('DSN001', `${COMPONENTS_FILE} is missing. Before any page is built, the senior designer (agent mxtox-mendix-designer) writes one "## Screen: <image> -> <Module.Page>" section per reference image with a table of EVERY component the image shows: region (position and size), component, realised by, data, states (skill mxtox-mendix-design-specs). Run \`mxtox mockup-measure\` first.`, COMPONENTS_FILE)];
  const out = []; const sections = parseComponents(md);
  const byImage = new Map(); for (const s of sections) for (const img of s.images) byImage.set(img.toLowerCase(), s);
  for (const s of screens) {
    const sec = byImage.get(s.reference.toLowerCase());
    if (!sec) { out.push(F('DSN002', `${COMPONENTS_FILE} has no section for ${s.reference} (page ${s.page}). Add "## Screen: ${s.reference} -> ${s.page}" with a table of every component of that image.`, COMPONENTS_FILE)); continue; }
    if (sec.page && sec.page.toLowerCase() !== s.page.toLowerCase()) out.push(F('DSN002', `The section of ${s.reference} says page ${sec.page}, DESIGN.md maps it to ${s.page}.`, COMPONENTS_FILE));
  }
  for (const sec of new Set(byImage.values())) {
    const at = `Section "${sec.title}"`;
    if (sec.realisedCol < 0 || sec.header.length < 6) { out.push(F('DSN002', `${at}: the table needs the six columns # | Region (position, size) | Component | Realised by | Data | States.`, COMPONENTS_FILE)); continue; }
    if (sec.rows.length < MIN_COMPONENT_ROWS) out.push(F('DSN002', `${at} lists ${sec.rows.length} component row(s); a screen has at least ${MIN_COMPONENT_ROWS} (header, content, actions ...). Walk the image region by region.`, COMPONENTS_FILE));
    sec.rows.forEach((r, i) => { if (PLACEHOLDER.test(clean(r[sec.realisedCol])) ) out.push(F('DSN003', `${at}, row ${i + 1} (${clean(r[2]).slice(0, 50) || 'no component'}) has no "Realised by": name the widget, layout or theme class that realises it.`, COMPONENTS_FILE)); });
  }
  if (!fs.existsSync(path.join(root, MEASURED_FILE)) && screens.length) out.push(F('DSN006', `${MEASURED_FILE} is missing: run \`mxtox mockup-measure --root .\` so the specifications cite measured sizes and colours instead of estimates.`, MEASURED_FILE, 'warn'));
  out.push(...departureItems(root, md));
  return out;
}

/** "## Departures": every bullet is "DEP-n ..." and waits for the operator until docs/design/deviations.json has an approved entry for that id. */
function departureItems(root, md) {
  const sec = sectionsOf(md).find(s => /^departures\b/i.test(s.title)); if (!sec) return [];
  const bullets = sec.body.split(/\r?\n/).map(l => l.trim()).filter(l => /^[-*]\s+\S/.test(l)).map(l => l.replace(/^[-*]\s+/, ''));
  if (!bullets.length) return [];
  const out = []; const open = [];
  const approved = new Set(loadDeviations(root).filter(d => d.approved).map(d => d.page.toUpperCase()));
  for (const b of bullets) {
    const id = (/^(DEP-\d+)\b/i.exec(b) || [])[1];
    if (!id) { out.push(F('DSN002', `A departure needs an id: "- DEP-1 <what the mockup shows and you propose not to build or to build differently> - <why>". Found: "${b.slice(0, 80)}".`, COMPONENTS_FILE)); continue; }
    if (!approved.has(id.toUpperCase())) open.push(`${id.toUpperCase()}: ${b.replace(/^DEP-\d+[\s:.-]*/i, '').slice(0, 200)}`);
  }
  if (open.length) out.push(F('DSN030', `The specification proposes to depart from the operator's mockups and the operator has not decided: ${open.join(' | ')}. Ask them (build it as shown, or accept the departure). If they accept, add {"page":"DEP-1","reason":"...","decision":"<their sentence, copied from their answer>"} to docs/design/deviations.json; it only counts when that text appears in the operator decisions (.mxtox/decisions.md). If they want it as shown, remove the departure and specify the component.`, COMPONENTS_FILE, 'pending'));
  return out;
}

/** The data contract's property keys from a widget specification: the first column of the table under "Data contract". */
export function specPropertyKeys(md) {
  const sec = sectionsOf(md).find(s => /^data contract\b/i.test(s.title)); if (!sec) return [];
  return tableRows(sec.body).slice(1).map(r => clean(r[0])).filter(k => /^[A-Za-z][A-Za-z0-9_]*$/.test(k));
}
const widgetXmlKeys = (root, folder) => {
  const dir = path.join(root, 'widgets-src', folder, 'src');
  let files = []; try { files = fs.readdirSync(dir).filter(f => /\.xml$/i.test(f) && !/^package\.xml$/i.test(f)); } catch { return null; }
  if (!files.length) return null;
  const xml = read(path.join(dir, files.find(f => f.toLowerCase() === `${folder.toLowerCase()}.xml`) || files[0]));
  return [...xml.matchAll(/<property\b[^>]*\bkey="([^"]+)"/g)].map(m => m[1]);
};

/** DSN004-DSN005 (the specification of every custom widget) and, with built = true, DSN020-DSN021 (the built widget against its specification). */
export function widgetSpecFindings(root, { built = false } = {}) {
  const out = []; const refs = parseScreens(read(path.join(root, 'docs/design/DESIGN.md'))).map(s => s.reference.toLowerCase());
  for (const w of customWidgets(root)) {
    const folder = widgetFolder(w.widget); const rel = `${WIDGET_SPEC_DIR}/${folder}.md`; const md = read(path.join(root, rel));
    if (!md.trim()) { out.push(F('DSN004', `Custom widget "${w.widget}" has no design specification ${rel}. The senior developer (agent mxtox-mendix-widget-designer) writes it BEFORE the widget is built: purpose and mockup mapping, measured visual specification, data contract, behaviour and states, Mendix integration, test plan, acceptance checklist, decisions (skill mxtox-mendix-design-specs).`, rel)); continue; }
    const secs = sectionsOf(md); const missing = []; const thin = [];
    for (const name of SPEC_SECTIONS) {
      const s = secs.find(x => x.title.toLowerCase().startsWith(name.toLowerCase()));
      if (!s) missing.push(name); else if (clean(s.body).replace(/\s+/g, ' ').length < MIN_SECTION_CHARS) thin.push(name);
    }
    if (missing.length) out.push(F('DSN005', `${rel} lacks the section(s): ${missing.join(', ')}.`, rel));
    if (thin.length) out.push(F('DSN005', `${rel}: the section(s) ${thin.join(', ')} are only headings or a few words; write what the builder needs to know.`, rel));
    if (md.trim().length < MIN_SPEC_CHARS) out.push(F('DSN005', `${rel} is ${md.trim().length} characters; a widget specification that a developer can build from is longer than ${MIN_SPEC_CHARS}.`, rel));
    const named = [...md.matchAll(IMAGE)].map(m => m[0].toLowerCase());
    if (refs.length && !named.some(n => refs.includes(n))) out.push(F('DSN005', `${rel} names no reference image of DESIGN.md ## Screens. Say which regions of which mockup the widget realises.`, rel));
    const keys = specPropertyKeys(md);
    if (!keys.length) out.push(F('DSN005', `${rel}: the "Data contract" section needs a table "Property key | Type | Required | Description" with at least one property.`, rel));
    const tests = secs.find(x => /^test plan\b/i.test(x.title));
    if (tests && tests.body.split(/\r?\n/).filter(l => /^\s*(?:[-*]|\d+[.)]|\|)\s*\S/.test(l) && !/^\s*\|[\s:|-]+\|\s*$/.test(l)).length < MIN_TESTS) out.push(F('DSN005', `${rel}: the "Test plan" needs at least ${MIN_TESTS} checks (selector, the number or text to assert).`, rel));
    if (built && keys.length) {
      const have = widgetXmlKeys(root, folder);
      if (have) {
        const missingKeys = keys.filter(k => !have.includes(k)); const extra = have.filter(k => !keys.includes(k));
        if (missingKeys.length) out.push(F('DSN020', `Widget ${folder}: the specification declares the properties ${missingKeys.join(', ')} but widgets-src/${folder}/src/*.xml has no property with that key. Build what the specification says (or change the specification and have it reviewed again).`, `widgets-src/${folder}`));
        if (extra.length) out.push(F('DSN021', `Widget ${folder} declares properties the specification does not list: ${extra.join(', ')}. Add them to the data contract or remove them.`, `widgets-src/${folder}`, 'warn'));
      }
    }
  }
  return out;
}

/** DSN012 (stage 4): the build plan's "## Widget: <Name>" of a custom widget names its specification. */
export function buildPlanSpecFindings(root) {
  const bp = read(path.join(root, 'docs/progress/build-plan.md')); if (!bp) return [];
  const out = [];
  for (const w of customWidgets(root).filter(x => x.status === 'to-build')) {
    const folder = widgetFolder(w.widget);
    const sec = sectionsOf(bp, '##').find(s => /^widget:\s*/i.test(s.title) && widgetFolder(s.title.replace(/^widget:\s*/i, '')).toLowerCase() === folder.toLowerCase());
    if (sec && !new RegExp(`${WIDGET_SPEC_DIR}/${folder}\\.md`, 'i').test(sec.body)) out.push(F('DSN012', `"## Widget: ${w.widget}" in the build plan must name its specification: a line "Spec: ${WIDGET_SPEC_DIR}/${folder}.md".`, 'docs/progress/build-plan.md'));
  }
  return out;
}

/** DSN010-DSN011: the independent review of the specifications (role specreview), on a different model than the designers. */
export function specReviewFindings(L) {
  const root = L.root; const out = [];
  if (!screensToSpecify(root).length && !customWidgets(root).length) return out;
  const found = checkReviews({ file: L.review, traceFile: L.trace, treeDirs: L.treeDirs, excludePrefix: L.excludePrefix, roles: ['specreview'], minModels: 1 })
    .map(f => ({ ...f, rule: f.rule === 'REV000' ? 'DSN010' : f.rule, message: f.rule === 'REV000' ? 'The design specifications have not been reviewed yet. Run the design-spec reviewer (agent mxtox-mendix-spec-reviewer, role specreview) BEFORE the build starts; it finishes with `mxtox review-stamp --role specreview`.' : f.message.replace(/^\[specreview\]\s*/, '[design-spec review] ') }));
  out.push(...found);
  const stamp = readStamp(roleFile(L.review, 'specreview'));
  if (stamp && stamp.model && stamp.model !== 'unknown') {
    const pol = loadPolicy(root);
    for (const d of ['designer', 'widgetdesigner']) if (pol.models[d] && baseModelId(pol.models[d]) === baseModelId(stamp.model)) { out.push(F('DSN011', `The design-spec review ran on ${stamp.model}, the same model as the ${d === 'designer' ? 'senior designer' : 'widget designer'}. An independent review needs a different model: change one of them in Settings -> Models and review again.`, 'REVIEW-specreview.md')); break; }
  }
  return out;
}

/** The checks of a stage: 3 and 4 always; 5 and later only for projects that have a COMPONENTS.md. */
export function designSpecFindings(L, stage) {
  const root = L.root; const s = String(stage);
  if (!['3', '4'].includes(s) && !fs.existsSync(path.join(root, COMPONENTS_FILE))) return [];
  const out = [...componentSpecFindings(root), ...widgetSpecFindings(root, { built: !['3', '4'].includes(s) })];
  if (s === '4') out.push(...buildPlanSpecFindings(root));
  out.push(...specReviewFindings(L));
  return out;
}
