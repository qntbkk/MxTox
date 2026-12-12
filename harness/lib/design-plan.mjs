// Design-first Mendix delivery: a visual reference and a widget plan exist BEFORE the model is built, and the build is
// checked against them.
//
//  Stage 3  design reference: the operator's mockups (source/documents/04-mockups) or, when there are none, an HTML
//           prototype the agent builds: the upstream toolkit's design/wireframes/*.html + design/prototype.html
//           (skills/design-artifacts.md) or docs/design/prototype/index.html. Its screens are captured as PNG in
//           docs/design/screens/ and mapped to Mendix pages in docs/design/DESIGN.md. Widget plan: docs/progress/widget-plan.json maps every UI need to a widget and where it
//           comes from (core, platform, library, marketplace, custom).
//  Stage 4  every widget still to install or to build has its own "## Widget: <Name>" section in the build plan, so the
//           widgets are built before the modules that need them.
//  Stage 5+ every planned pluggable widget is installed and used on a page of the app's own modules (mxcli catalog);
//           every custom widget has its source in widgets-src/<Name>/ and a package in widgets/.
// Projects that passed stage 3 before this check existed have no widget plan: stages 5 and later then skip these checks.
import fs from 'node:fs';
import path from 'node:path';
import { loadDeviations, DEVIATIONS_FILE } from './design-compare.mjs';

export const SOURCES = ['core', 'platform', 'library', 'marketplace', 'custom'];
export const STATUSES = ['installed', 'to-install', 'to-build', 'dropped'];
export const PLAN_FILE = 'docs/progress/widget-plan.json';
export const DESIGN_FILE = 'docs/design/DESIGN.md';
export const PROTOTYPE_DIR = 'docs/design/prototype';
export const SCREENS_DIR = 'docs/design/screens';
const PROTOTYPES = ['docs/design/prototype/index.html', 'design/prototype.html'];
export const MOCKUP_DIR = 'source/documents/04-mockups';
const DESIGN_SECTIONS = ['Visual direction', 'Design tokens', 'Screens'];
/** mxcli theme tokens a prototype must declare, so `mxcli theme create <name> --from <file>` seeds the app palette. */
export const REQUIRED_TOKENS = ['--mxt-brand', '--mxt-ground', '--mxt-surface', '--mxt-ink', '--mxt-line', '--mxt-font', '--mxt-radius'];

const BOM = String.fromCharCode(0xFEFF);
const read = (f) => { try { return fs.readFileSync(f, 'utf8').replace(BOM, ''); } catch { return ''; } };
const F = (rule, message, file = '', severity = 'error') => ({ rule, severity, file, message });
const images = (dir) => { try { return fs.readdirSync(dir).filter(f => /\.(png|jpe?g|webp)$/i.test(f)); } catch { return []; } };
const slug = (s) => String(s || '').replace(/[^A-Za-z0-9]/g, '').toLowerCase();

export function readWidgetPlan(root) {
  const file = path.join(root, PLAN_FILE); const text = read(file);
  if (!text) return { exists: false, rows: [], error: '' };
  try { const j = JSON.parse(text); const rows = Array.isArray(j) ? j : j.widgets; return Array.isArray(rows) ? { exists: true, rows } : { exists: true, rows: [], error: 'it has no "widgets" list' }; }
  catch (e) { return { exists: true, rows: [], error: e.message }; }
}

/** Structural checks of the widget plan rows. */
export function widgetPlanFindings(root) {
  const plan = readWidgetPlan(root);
  if (!plan.exists) return [F('WGT001', `${PLAN_FILE} is missing. Map every UI need of the screens (lists, filters, charts, maps, uploads, timelines, badges ...) to a widget before building: core widget, platform/Marketplace widget, one from the shared widget library, or a custom pluggable widget to build.`, PLAN_FILE)];
  if (plan.error) return [F('WGT001', `${PLAN_FILE} is not valid: ${plan.error}.`, PLAN_FILE)];
  if (!plan.rows.length) return [F('WGT002', `${PLAN_FILE} lists no widgets. Every screen needs at least the widgets that show its data.`, PLAN_FILE)];
  const out = [];
  plan.rows.forEach((r, i) => {
    const at = `row ${i + 1}${r?.widget ? ` (${r.widget})` : ''}`;
    if (!r || typeof r !== 'object') { out.push(F('WGT002', `${at} is not an object.`, PLAN_FILE)); return; }
    for (const k of ['need', 'widget', 'source', 'status']) if (!String(r[k] || '').trim()) out.push(F('WGT002', `${at} has no "${k}".`, PLAN_FILE));
    if (!Array.isArray(r.screens) || !r.screens.length) out.push(F('WGT002', `${at} names no screens ("screens": ["..."]).`, PLAN_FILE));
    if (r.source && !SOURCES.includes(r.source)) out.push(F('WGT003', `${at}: source "${r.source}" is not one of ${SOURCES.join(', ')}.`, PLAN_FILE));
    if (r.status && !STATUSES.includes(r.status)) out.push(F('WGT003', `${at}: status "${r.status}" is not one of ${STATUSES.join(', ')}.`, PLAN_FILE));
    if (['platform', 'marketplace', 'library', 'custom'].includes(r.source) && r.status !== 'dropped' && !String(r.widgetId || '').includes('.')) out.push(F('WGT004', `${at}: a pluggable widget needs its "widgetId" (e.g. com.mendix.widget.web.datagrid.Datagrid; see \`mxcli widget list\`).`, PLAN_FILE));
    if (r.source === 'marketplace' && r.status !== 'dropped' && !r.marketplaceId && r.status !== 'installed') out.push(F('WGT004', `${at}: a Marketplace widget needs its "marketplaceId" (content id) and a compatible version.`, PLAN_FILE));
    if (r.source === 'custom' && r.status === 'to-install') out.push(F('WGT003', `${at}: a custom widget is "to-build", not "to-install".`, PLAN_FILE));
    if (r.status === 'dropped' && !String(r.reason || '').trim()) out.push(F('WGT002', `${at} is dropped without a "reason".`, PLAN_FILE));
  });
  return out;
}

// Words with which a design plan announces that it departs from the operator's mockups ("the pilot deliberately uses the light page",
// "purposeful differences from the mockups"). A live task planned a light page against dark mockups in exactly these words, was
// approved at stage 3 without anyone noticing, and cost days of rework: the operator's mockups are the target, so a departure is the
// operator's decision, never the agent's.
const DEPARTURE = /purposeful(?:ly)?\s+differen|deliberate(?:ly)?\s+(?:uses?|keeps?|chooses?|differs?|departs?|drops?|skips?|omits?)|(?:deviat\w+|differ\w*|depart\w*)\s+from\s+the\s+(?:operator'?s?\s+)?(?:mockups?|reference|design)|instead\s+of\s+the\s+mockups?|not\s+(?:the\s+)?same\s+as\s+the\s+mockups?/i;
const DEPARTURE_PAGE = /^(?:\*|plan|all|design|visual direction)$/i;

/**
 * With operator mockups as the reference: DESIGN.md may not announce a departure from them unless the operator accepted it.
 * Acceptance is a deviations.json entry for page "*" whose "decision" text is the operator's own words in the engine's decisions file
 * (agents cannot edit it, the same proof as a per-page deviation). Without it the stage waits for a person (PENDING), with the text.
 */
export function departureFindings(root) {
  if (!images(path.join(root, MOCKUP_DIR)).length) return [];
  const design = read(path.join(root, DESIGN_FILE)); if (!design) return [];
  const sentences = design.replace(/\r?\n/g, ' ').split(/(?<=[.!?])\s+|\s{2,}|\s\|\s/).filter(s => DEPARTURE.test(s));
  if (!sentences.length) return [];
  if (loadDeviations(root).some(d => DEPARTURE_PAGE.test(d.page.trim()) && d.approved)) return [];
  const quoted = sentences.slice(0, 3).map(s => s.trim().slice(0, 240)).join(' / ');
  const offered = loadDeviations(root).some(d => DEPARTURE_PAGE.test(d.page.trim()));
  return [F('DES020', `${DESIGN_FILE} departs from the operator's mockups: "${quoted}". The mockups are the target, so this is the operator's decision. Ask them (follow the mockups, or accept exactly these differences); do not decide it yourself. If they accept, write their own sentence into ${DEVIATIONS_FILE} as {"page":"*","reason":"what differs","decision":"<their sentence, copied from their answer>"}: it only counts when that text appears in the operator decisions (.mxtox/decisions.md).${offered ? ` (An entry for page "*" exists, but its decision text is not in the operator decisions.)` : ''} If they want the mockups followed, remove the departure from ${DESIGN_FILE} and plan the pages as the mockups show them.`, DESIGN_FILE, 'pending')];
}

/** The design reference: operator mockups, or the agent's prototype with screenshots, described in DESIGN.md. */
export function designFindings(root) {
  const out = [...departureFindings(root)];
  const mockups = images(path.join(root, MOCKUP_DIR));
  const shots = images(path.join(root, SCREENS_DIR));
  if (!mockups.length) {
    const wireframes = (() => { try { return fs.readdirSync(path.join(root, 'design/wireframes')).some(f => f.endsWith('.html')); } catch { return false; } })();
    if (!wireframes && !PROTOTYPES.some(p => fs.existsSync(path.join(root, p)))) out.push(F('DES001', `No design reference. Without operator mockups in ${MOCKUP_DIR}, build an HTML prototype of the main screens (design/wireframes/*.html assembled into design/prototype.html as in the toolkit's design-artifacts skill, or ${PROTOTYPE_DIR}/index.html). Product quality: real layout, spacing, typography, colours, charts and empty/error states with realistic sample data, like a hand-built Next.js page.`, PROTOTYPE_DIR));
    const protoFile = PROTOTYPES.map(p => path.join(root, p)).find(p => fs.existsSync(p));
    if (protoFile) {
      let css = read(protoFile);
      try { css += fs.readdirSync(path.dirname(protoFile)).filter(f => f.endsWith('.css')).map(f => read(path.join(path.dirname(protoFile), f))).join('\n'); } catch { /* html only */ }
      const missingTokens = REQUIRED_TOKENS.filter(t => !css.includes(t + ':') && !css.includes(t + ' :'));
      if (missingTokens.length) out.push(F('DES005', `The prototype does not declare the theme tokens ${missingTokens.join(', ')} as CSS custom properties in :root. Use the mxcli theme vocabulary (mxcli theme show signal) so "mxcli theme create <name> --from <prototype>" builds the Mendix theme from the same values.`, path.relative(root, protoFile).split(path.sep).join('/')));
    }
    if (!shots.length) out.push(F('DES002', `No screenshots of the design reference in ${SCREENS_DIR}/ (one PNG per main screen, taken from the prototype in a browser at 1440 px width). They are the target the Mendix pages are compared with.`, SCREENS_DIR));
  }
  const design = read(path.join(root, DESIGN_FILE));
  if (!design) out.push(F('DES003', `${DESIGN_FILE} is missing: describe the visual direction, the design tokens (colours, type, spacing, radius) and map each screen to its reference image and its Mendix page.`, DESIGN_FILE));
  else {
    const heads = new Set([...design.matchAll(/^##[ \t]+(.+)$/gm)].map(m => m[1].trim().toLowerCase()));
    for (const h of DESIGN_SECTIONS) if (![...heads].some(x => x.startsWith(h.toLowerCase()))) out.push(F('DES003', `${DESIGN_FILE} needs a "## ${h}" section.`, DESIGN_FILE));
    const refs = mockups.length ? mockups : shots;
    const missing = refs.filter(f => !design.includes(f));
    if (missing.length) out.push(F('DES004', `${DESIGN_FILE} ## Screens does not map these reference images to Mendix pages: ${missing.slice(0, 8).join(', ')}.`, DESIGN_FILE));
  }
  return out;
}

/** Stage 5+: with a design reference, the app wears a theme built from it: a project-owned theme in
 *  theme/mxcli-themes/<name>/ (mxcli theme create --from) that theme/web/main.scss applies. */
export function themeFindings(root) {
  if (!fs.existsSync(path.join(root, DESIGN_FILE))) return [];
  let own = [];
  try { own = fs.readdirSync(path.join(root, 'theme/mxcli-themes'), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch { /* none */ }
  if (!own.length) return [F('DES010', 'No project theme built from the design. Run "./mxcli.exe theme create <name> -p <app>.mpr --from <prototype or tokens file>", then "./mxcli.exe theme apply <name> -p <app>.mpr".', 'theme/mxcli-themes')];
  const applied = [...read(path.join(root, 'theme/web/main.scss')).matchAll(/mxcli:theme:begin\s+([A-Za-z0-9_-]+)/g)].map(m => m[1]);
  if (!applied.some(n => own.includes(n))) return [F('DES011', `The design theme (${own.join(', ')}) is created but not applied: theme/web/main.scss uses ${applied.join(', ') || 'no mxcli theme'}. Run "./mxcli.exe theme apply <name> -p <app>.mpr".`, 'theme/web/main.scss')];
  return [];
}

/** Stage 4: every widget still to install or build is a build-plan item of its own, placed before the modules. */
export function widgetBuildPlanFindings(root) {
  const plan = readWidgetPlan(root); if (!plan.exists || plan.error) return widgetPlanFindings(root);
  const bp = read(path.join(root, 'docs/progress/build-plan.md'));
  const sections = new Map(bp.split(/^##[ \t]+Widget:[ \t]*/mi).slice(1).map(s => { const [name, ...rest] = s.split(/\r?\n/); return [slug(name), rest.join('\n').split(/^##[ \t]/m)[0].trim()]; }));
  const firstModule = bp.search(/^##[ \t]+Module:/mi); const out = [];
  for (const r of plan.rows.filter(x => ['to-build', 'to-install'].includes(x?.status))) {
    const body = sections.get(slug(r.widget));
    if (body === undefined) { out.push(F('WGT010', `docs/progress/build-plan.md needs a "## Widget: ${r.widget}" section (${r.status}): what to ${r.status === 'to-build' ? 'build (properties, data source, library and licence)' : 'install (Marketplace id, version)'} and how it is verified.`, 'build-plan.md')); continue; }
    if (body.length < 40) out.push(F('WGT011', `"## Widget: ${r.widget}" in the build plan is too short: say what is built or installed and how it is verified.`, 'build-plan.md'));
    const pos = bp.search(new RegExp(`^##[ \\t]+Widget:[ \\t]*${String(r.widget).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'mi'));
    if (firstModule >= 0 && pos > firstModule) out.push(F('WGT012', `"## Widget: ${r.widget}" comes after the first module in the build plan. Widgets are built or installed before the modules that place them.`, 'build-plan.md'));
  }
  return out;
}

/** Stage 5+: planned widgets are installed and used; custom widgets have source and a package. usage: Set of widget
 *  types from the mxcli catalog, or null when unknown. */
export function widgetDeliveryFindings(root, usage) {
  const plan = readWidgetPlan(root); if (!plan.exists) return [];
  if (plan.error) return widgetPlanFindings(root);
  const out = []; const pkgs = (() => { try { return fs.readdirSync(path.join(root, 'widgets')).filter(f => f.endsWith('.mpk')); } catch { return []; } })();
  for (const r of plan.rows) {
    if (!r || r.status === 'dropped' || r.source === 'core') continue;
    if (r.source === 'custom') {
      const name = String(r.widget || ''); const src = path.join(root, 'widgets-src', name.replace(/[^A-Za-z0-9_-]/g, ''));
      if (!fs.existsSync(path.join(src, 'package.json'))) out.push(F('WGT020', `Custom widget "${name}" has no source in widgets-src/${path.basename(src)}/ (package.json, src/, README with licences).`, 'widgets-src'));
      if (!pkgs.some(p => slug(p).includes(slug(name)))) out.push(F('WGT021', `Custom widget "${name}" has no built package in widgets/ (npm run build, then copy the .mpk).`, 'widgets'));
    }
    if (usage && r.widgetId && !usage.has(r.widgetId)) out.push(F('WGT022', `Planned widget "${r.widget}" (${r.widgetId}) is not used on any page of the app. Place it on ${(r.screens || []).join(', ') || 'its screens'}, or set status "dropped" with a reason.`, PLAN_FILE));
  }
  if (usage === null) out.push(F('WGT023', 'Widget use could not be read from .mxcli/catalog.db (run `mxcli lint` first). Planned widgets were not checked.', '.mxcli/catalog.db', 'warn'));
  return out;
}
