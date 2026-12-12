// The team of one task: the roles that work on it, which Claude Code sub-agent realises each role, which stages its model also runs
// as the main conversation, and a sensible model per preset. One registry, read by the CLI, the sync that writes the agent files,
// the engines (model of a stage) and the MxAgentic Settings page (the list the operator selects from).
//
// A role's model is a gateway model id ("claude-opus-5-5"). Empty means "the model of the task" and is only allowed where that is
// meaningful (the developer: the main build conversation). Tiers come from models.mjs and say how expensive a model is.
import { baseModelId, TIERS } from './models.mjs';

export const GROUPS = [
  { key: 'analysis', title: 'Analysis and design', note: 'A wrong decision here costs a rebuild, so these roles stay senior in every preset: design is where quality is won.' },
  { key: 'build', title: 'Build' },
  { key: 'qa', title: 'Quality assurance' },
  { key: 'review', title: 'Independent review', note: 'A reviewer finds more when it runs on a different model than the one that built the work.' },
  { key: 'domain', title: 'Other task types (machine learning, data, web apps, Altair)' },
];

const S = 'claude-sonnet-5-5', O = 'claude-opus-5-5', F = 'claude-fable-5-2';
// d: [economy, balanced, quality]. minTier: the lowest price tier that still does this role properly.
const R = (key, title, group, minTier, agent, types, what, main, d, extra = {}) => ({ key, title, group, minTier, agent, types, what, main, defaults: { economy: d[0], balanced: d[1], quality: d[2] }, ...extra });

export const ROLES = [
  R('analyst', 'Business analyst', 'analysis', 'standard', 'mxtox-requirements-analyst', ['mendix', 'generic'],
    'Reads the task and the source documents, asks the missing questions and writes the requirements with acceptance sentences that can be tested. Empty means the model of the task.',
    { mendix: ['P', '0', '1', '2'], generic: ['I', 'G'] }, ['', '', O], { allowInherit: true }),
  R('architect', 'Solution architect', 'analysis', 'senior', 'mxtox-mendix-architect', ['mendix'],
    'Owns stages 3 and 4: module boundaries, domain model, security, integrations, the build plan and the order of the build.',
    { mendix: ['3', '4'] }, [O, O, F]),
  R('designer', 'Senior UX and system analyst', 'analysis', 'senior', 'mxtox-mendix-designer', ['mendix'],
    'Turns every mockup into a component specification: regions, components, the widget or class that realises each, data and states. Measures the mockup instead of guessing.',
    {}, [O, O, F], { estimated: true }),
  R('widgetdesigner', 'Senior developer (widget design)', 'analysis', 'senior', 'mxtox-mendix-widget-designer', ['mendix'],
    'Designs every custom widget on paper before anyone builds it: properties, data contract, behaviour, states and how it matches its region of the mockup.',
    {}, [O, O, F], { estimated: true }),
  R('scout', 'System analyst (widget scout)', 'analysis', 'standard', 'mxtox-mendix-widget-scout', ['mendix'],
    'Looks for an existing widget or module (core, platform, Marketplace) before a custom widget is designed.',
    {}, [S, S, S]),

  R('developer', 'Developer (main build conversation)', 'build', 'standard', null, ['mendix', 'generic'],
    'Writes the model (MDL), pages, microflows and tests and runs the build stages and the defect and change rounds. Empty means the model of the task.',
    { mendix: ['5', '6', 'D', 'E'], generic: ['B', 'V', 'U'] }, ['', '', O], { allowInherit: true }),
  R('widgetbuilder', 'Widget developer', 'build', 'standard', 'mxtox-widget-builder', ['mendix'],
    'Builds and packages ONE custom widget from its approved design specification, and nothing the specification does not ask for.',
    {}, [S, S, O]),
  R('gatefix', 'Gate fixer', 'build', 'standard', 'mxtox-gate-fixer', ['mendix', 'generic'],
    'Repairs exactly the findings a gate reports, then runs the gate again.',
    {}, [S, S, S]),

  R('tests', 'QA engineer (test writer)', 'qa', 'standard', 'mxtox-test-writer', ['mendix', 'generic'],
    'Writes the acceptance tests first, one per requirement, each with a negative case.',
    {}, [S, S, O]),
  R('triage', 'Defect triager', 'qa', 'standard', 'mxtox-defect-triager', ['mendix', 'generic'],
    'Reproduces a reported defect, classifies it, finds the root cause and makes sure a regression test exists before it is closed.',
    {}, [S, S, O]),

  R('correctness', 'Correctness reviewer', 'review', 'senior', 'mxtox-delivery-reviewer', ['mendix', 'generic'],
    'Checks the work against every requirement and runs the tests itself.', {}, [S, O, O]),
  R('adversarial', 'Adversarial reviewer', 'review', 'senior', 'mxtox-adversarial-reviewer', ['mendix', 'generic'],
    'Tries to break the work: wrong input, wrong role, a test that cannot fail.', {}, [O, F, F]),
  R('design', 'Design-fidelity reviewer', 'review', 'senior', 'mxtox-mendix-design-reviewer', ['mendix'],
    'Compares the running app with the mockups, region by region, and fails every missing component.', {}, [S, O, F]),
  R('specreview', 'Design-spec reviewer', 'review', 'senior', 'mxtox-mendix-spec-reviewer', ['mendix'],
    'Reviews the component and widget specifications against the mockups BEFORE the build starts; must run on a different model than the designers.',
    {}, [S, F, O], { estimated: true }),
  R('module', 'Module reviewer (Mendix model)', 'review', 'senior', 'mxtox-mendix-model-reviewer', ['mendix'],
    'Reads one finished module back from the model and checks it against its requirements and the modelling standards.', {}, [S, O, O]),
  R('security', 'Security reviewer', 'review', 'standard', 'mxtox-security-reviewer', ['mendix', 'generic'],
    'Secrets, input handling, access rules and dependencies.', {}, [S, S, O]),
  R('cross', 'Cross-model reviewer', 'review', 'senior', 'mxtox-cross-reviewer', ['mendix', 'generic'],
    'An independent full-scope second opinion (the optional fourth reviewer).', {}, [O, F, F]),

  R('ml', 'Machine-learning reviewer', 'domain', 'senior', 'mxtox-ml-reviewer', ['generic'], 'Split before fit, baselines, leakage, metrics that match the goal.', {}, [S, O, O]),
  R('data', 'Data reviewer', 'domain', 'senior', 'mxtox-data-reviewer', ['generic'], 'Joins, filters, aggregates and the numbers in a data report.', {}, [S, O, O]),
  R('ui', 'UI reviewer (web apps)', 'domain', 'standard', 'mxtox-ui-reviewer', ['generic'], 'Accessibility, states and security of a web UI.', {}, [S, S, O]),
  R('altair', 'Altair process reviewer', 'domain', 'senior', 'mxtox-altair-reviewer', ['generic'], 'Operators, parameters and the same numbers as the Python original.', {}, [S, O, O]),
];

export const ROLE_KEYS = ROLES.map(r => r.key);
export const roleOf = (key) => ROLES.find(r => r.key === key) || null;
export const PRESETS = ['economy', 'balanced', 'quality'];
export const DEFAULT_PRESET = 'balanced';
export const PRESET_TITLES = { economy: 'Economy', balanced: 'Balanced (recommended)', quality: 'Quality (highest cost)' };

/** Every role's model for a preset, as { role: modelId }. */
export function presetModels(preset = DEFAULT_PRESET) {
  if (!PRESETS.includes(preset)) throw new Error(`Unknown preset "${preset}". Presets: ${PRESETS.join(', ')}`);
  return Object.fromEntries(ROLES.map(r => [r.key, r.defaults[preset]]));
}

/**
 * The role whose model runs the main conversation of a stage ('' for stages without one: the task's own model is used).
 * A role only runs stages of a task type it exists for (`types`): the plan stage of a standard task used to take the model of
 * the Mendix-only architect, a setting that Settings -> Models never showed for it. Standard-task stages with no role of their
 * own (the plan) now run on the task's model, like the manual and the memory hand-over.
 */
export function stageRole(type, stage) {
  const t = type === 'mendix' ? 'mendix' : 'generic'; const s = String(stage);
  const key = /^[DE]\d*$/.test(s) ? s[0] : s;
  const hit = ROLES.find(r => r.types.includes(t) && ((r.main?.[t] || []).includes(key) || (t === 'generic' && /^[DE]\d*$/.test(s) && r.key === 'developer')));
  return hit ? hit.key : '';
}
/** The role a sub-agent file belongs to. */
// the widget builder was called icx-widget-builder before the rename; logs of older builds still use that name
const OLD_AGENT_NAMES = { 'icx-widget-builder': 'widgetbuilder' };
export const roleOfAgent = (agent) => ROLES.find(r => r.agent === agent)?.key || OLD_AGENT_NAMES[agent] || '';

const rank = (tier) => TIERS.indexOf(tier);
/** True when the model's price tier is below what the role needs (a hint, never a block). */
export function belowRecommended(role, model) { return !!role && !!model && rank(model.tier) < rank(role.minTier); }

/** Problems with a { role: model } map, as messages: unknown roles, ids that are not in the catalog, designers reviewing themselves. */
export function checkAssignment(models, catalog) {
  const out = [];
  for (const [role, id] of Object.entries(models || {})) {
    const r = roleOf(role);
    if (!r) { out.push(`Unknown role "${role}".`); continue; }
    if (!id) { if (!r.allowInherit) out.push(`${r.title}: choose a model.`); continue; }
    const m = catalog?.byId?.get(baseModelId(id));
    if (!m) { out.push(`${r.title}: "${id}" is not in the price list.`); continue; }
    if (belowRecommended(r, m)) out.push(`${r.title}: ${m.label} is a ${m.tier} model; this role needs ${r.minTier} or better.`);
  }
  const specReviewer = models?.specreview;
  for (const d of ['designer', 'widgetdesigner']) if (specReviewer && models?.[d] && baseModelId(specReviewer) === baseModelId(models[d])) out.push(`The design-spec reviewer runs on the same model as the ${roleOf(d).title.toLowerCase()}; use a different one so it is an independent check.`);
  if (models?.correctness && models?.adversarial && baseModelId(models.correctness) === baseModelId(models.adversarial)) out.push('The correctness and adversarial reviewers run on the same model; the gate needs two different models.');
  return out;
}
