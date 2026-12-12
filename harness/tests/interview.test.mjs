// MyMxTox: the question sets, the grounding check, the gate rules IV001-IV013 and BP001, the rendering, the trace seed and the CLI.
// No model calls: the "agent" is a function that writes an interview.json built from the frozen question set.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFile, execFileSync } from 'node:child_process';
import { runGate, layout } from '../lib/gate.mjs';
import { checkMatrix, parseMatrix } from '../lib/matrix.mjs';
import { planningFindings } from '../lib/planning.mjs';
import { stageRole } from '../lib/roles.mjs';
import { collectReport, renderMarkdown, renderHtml } from '../lib/stage-report.mjs';
import { analyze, answer, approve, DOMAINS, finish, interviewFindings, loadQuestionSet, MARK_BEGIN, MARK_END, prepare, renderBlueprint, renderInterviewMd, seedTraceText, status, taskRootOf, TYPES, withFileLock } from '../lib/interview.mjs';
import { normalize, quoteInNormalized, quoteOccurs } from '../lib/interview-inputs.mjs';
import { syncHarness } from '../lib/sync.mjs';

const harnessDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mxtoxRoot = path.resolve(harnessDir, '..');
const CLI = path.join(harnessDir, 'bin', 'mxtox.mjs');
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `mxtox-iv-${n}-`));
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const readJ = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

const SPEC = '# Late orders\nThe quarterly report must list every late order with its carrier.\nLate means more than 2 days after the promised date.\nCarriers are A and B. About 300 orders are shipped each week.\n';
const QUOTE = 'The quarterly report must list every late order with its carrier';
const SPEC_REF = 'MyMxTox/inputs/spec.md';
const src = (quote = QUOTE, ref = SPEC_REF) => ({ type: 'file', ref, quote });

/** A task folder as the app makes it: task.json, the brief, memory/, MyMxTox/goal.md and one input file, then interview-prepare. */
function task(domain = 'general', { size = 'M', type = domain, inputs = { 'spec.md': SPEC } } = {}) {
  const d = tmp(domain);
  put(path.join(d, 'task.json'), JSON.stringify({ task_name: 'demo', domain }));
  put(path.join(d, 'task/00-TASK.md'), '# Task\nMy own notes stay.\n');
  fs.mkdirSync(path.join(d, 'memory'), { recursive: true });
  put(path.join(d, 'MyMxTox/goal.md'), 'We want a report of late orders.');
  for (const [n, t] of Object.entries(inputs)) put(path.join(d, 'MyMxTox/inputs', n), t);
  prepare(d, { type, size });
  return d;
}
const itemFor = (f, source) => {
  const make = (value) => ({ field: f.id, value, source });
  switch (f.type) {
    case 'text': return [make(`A concrete value for ${f.id}`)];
    case 'quantity': return [make({ value: 5, unit: 'units' })];
    case 'choice': return [make(f.options[0])];
    case 'list': return [make(['English'])];
    default: return [make(Object.fromEntries(f.cols.map(c => { const id = c.replace(/\?$/, ''); return [id, f.noneOk ? 'none' : f.colEnum?.[id]?.[0] ?? (id === 'fields' ? ['id', 'name'] : `value of ${id}`)]; })))];
  }
};
/** What a diligent agent would write for the frozen question set: every field answered from the spec file. */
function completeDoc(root, over = {}) {
  const set = readJ(path.join(root, 'MyMxTox/question-set.json'));
  const doc = {
    schema: 1, ...(set.type === 'auto' ? { domain: 'general' } : {}), title: 'Late order report',
    sections: set.sections.map(s => ({ id: s.id, status: 'decided', items: s.fields.flatMap(f => itemFor(f, src())) })),
    assumptions: [], contradictions: [], questions_for_operator: [],
    requirements: [{ id: 'BP-01', section: 'S04', text: 'The report lists every late order', acceptance: 'Given 3 late orders in the input, the report lists exactly 3 rows, each with its carrier', source: src() }],
  };
  return { ...doc, ...over };
}
const writeDoc = (root, doc) => put(path.join(root, 'MyMxTox/interview.json'), JSON.stringify(doc, null, 2));
const ready = (domain = 'general', opts) => { const d = task(domain, opts); writeDoc(d, completeDoc(d)); return d; };
const rules = (r, sev) => [...new Set(r.findings.filter(f => !sev || f.severity === sev).map(f => f.rule))].sort();
const findingsOf = (root) => analyze(root).findings;
const has = (list, rule, sev) => list.some(f => f.rule === rule && (!sev || f.severity === sev));
const section = (doc, id) => doc.sections.find(s => s.id === id);
const cli = (args) => { try { return { code: 0, out: JSON.parse(execFileSync(process.execPath, [CLI, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })) }; } catch (e) { return { code: e.status, out: JSON.parse(String(e.stdout)) }; } };
/** The same call, but several can run at the same time (separate processes, like one click each in the app). */
const cliAsync = (args) => new Promise((resolve) => execFile(process.execPath, [CLI, ...args], { encoding: 'utf8' }, (err, stdout) => { let out = null; try { out = JSON.parse(stdout); } catch { /* no JSON */ } resolve({ code: err ? err.code : 0, out }); }));

// ------------------------------------------------------------------ the sets

test('drift: the numbered titles, Later and Open items of base.json equal the template of use-case-interview.html', () => {
  const html = fs.readFileSync(path.join(mxtoxRoot, 'use-case-interview.html'), 'utf8');
  const pre = html.slice(html.indexOf('<h2>The template</h2>')).match(/<pre>([\s\S]*?)<\/pre>/)[1];
  const text = pre.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const heads = [...text.matchAll(/^## (.+)$/gm)].map(m => m[1].replace(/\s*[\u{1F7E0}-\u{1F7E2}⚪/]+\s*$/u, '').trim());
  const numbered = heads.filter(h => /^\d+\. /.test(h)).map(h => h.replace(/^\d+\. /, ''));
  const base = readJ(path.join(harnessDir, 'interview/base.json'));
  assert.equal(numbered.length, 11);
  assert.deepEqual(base.sections.filter(s => /^S\d\d$/.test(s.id)).map(s => s.title), numbered);
  assert.deepEqual(base.sections.filter(s => /^S\d\d$/.test(s.id)).map(s => s.id), numbered.map((_, i) => `S${String(i + 1).padStart(2, '0')}`));
  assert.equal(base.sections.find(s => s.id === 'SL').title, heads.find(h => /^Later/.test(h)));
  assert.equal(base.sections.find(s => s.id === 'SA').title, heads.find(h => /^Open items/.test(h)));
});

test('sets: every type and size loads, required fields exist, the frozen set stays small', () => {
  for (const t of TYPES) for (const size of ['S', 'M', 'L']) {
    const s = loadQuestionSet(t, size);
    assert.ok(s.sections.length >= 9, `${t} has ${s.sections.length} sections`);
    assert.ok(s.sections.every(x => x.fields.length && x.fields.every(f => f.id.startsWith(`${x.id}.`) && f.ask)), `${t}: every section has fields with an ask`);
    assert.ok(s.sections.some(x => x.id === 'S01' && x.need === 'R') && s.sections.some(x => x.id === 'SX' && x.need === 'R') && s.sections.some(x => x.id === 'SL'), `${t}: universal sections`);
    assert.ok(JSON.stringify(s).length < 11000, `${t} set is ${JSON.stringify(s).length} characters (about 3k tokens at most)`);
  }
  const own = { mendix: 'MX', webapp: 'WR', altair: 'AL', ml: 'ML', dl: 'DL', data: 'DQ', python: 'PY', general: 'GD' };
  for (const [t, id] of Object.entries(own)) assert.ok(loadQuestionSet(t).sections.some(s => s.id === id && s.need === 'R'), `${t} asks ${id}`);
  assert.ok(loadQuestionSet('dl').sections.some(s => s.id === 'ML') && loadQuestionSet('dl').sections.some(s => s.id === 'DL'));
  const need = (t, id) => loadQuestionSet(t).sections.find(s => s.id === id)?.need || 'X';
  assert.deepEqual(['mendix', 'webapp', 'altair', 'general'].map(t => need(t, 'S06')), ['R', 'R', 'O', 'X']);
  assert.deepEqual(['mendix', 'webapp', 'ml'].map(t => need(t, 'S07')), ['R', 'R', 'X']);
  assert.deepEqual(['mendix', 'webapp'].map(t => need(t, 'S08')), ['R', 'O']);
  const ml = loadQuestionSet('ml').sections.find(s => s.id === 'S10');
  assert.deepEqual(ml.fields.map(f => f.id), ['S10.volume', 'S10.runtime', 'S10.retention'], 'S10 is "lite" outside apps');
  assert.throws(() => loadQuestionSet('cobol'), /Unknown task type/);
  assert.equal(loadQuestionSet('mendix', 'S').limits.screens, 5); assert.equal(loadQuestionSet('mendix', 'L').limits.slice, true);
  assert.ok(loadQuestionSet('auto').classify.domains.includes('ml'));
});

test('lint: the question sets hold no company data, absolute paths, secrets, prices or placeholders (the repository is public)', () => {
  const dir = path.join(harnessDir, 'interview');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
  assert.ok(files.length >= 9);
  const bad = [
    [/[A-Za-z]:[\\/]/, 'drive path'], [/(?:^|[\s"'(])\/(?:home|Users|mnt|opt|var|etc|tmp)\//, 'absolute path'], [/\\\\[A-Za-z0-9_.-]+\\/, 'network path'],
    [/https?:\/\//i, 'URL'], [/[\w.+-]+@[\w-]+\.[\w.-]+/, 'e-mail address'], [/[€$£¥]\s?\d|\d\s?(?:EUR|USD|GBP|euro|dollar)s?\b/i, 'price'],
    [/\b(?:TBD|TODO|FIXME)\b|\?\?\?/, 'open marker'], [/<[A-Za-z][A-Za-z0-9 _-]{0,30}>/, 'angle-bracket placeholder'], [/\b(?:api[_-]?key|secret|token|password)\s*[:=]\s*\S+/i, 'secret'], [/\b[A-Za-z0-9+/]{40,}={0,2}\b/, 'long token'],
  ];
  for (const f of files) {
    const t = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const [re, what] of bad) assert.ok(!re.test(t), `${f} contains a ${what}: ${t.match(re)?.[0]}`);
    JSON.parse(t);
  }
});

test('quotes: matching ignores case, spacing and markdown emphasis, and needs real words', () => {
  assert.ok(quoteOccurs('The **Quarterly report**\n  must   list it', 'the quarterly report must list'));
  assert.ok(!quoteOccurs('The report lists it', 'the quarterly report'));
  assert.ok(!quoteOccurs('abc defg', 'abc'), 'a quote under 8 characters proves nothing');
  assert.equal(normalize('“Quoted” – text'), '"quoted" - text');
});

// ------------------------------------------------------------------ the grounding check (IV004)

test('grounding: a real quote passes, an invented quote, an unknown file and a missing source fail IV004', () => {
  const d = ready();
  assert.deepEqual(rules({ findings: findingsOf(d) }, 'error'), [], 'the complete interview has no error');
  const doc = completeDoc(d);
  section(doc, 'S01').items[0].source = src('The quarterly report must list every cancelled order');          // invented
  section(doc, 'S04').items[0].source = src(QUOTE, 'MyMxTox/inputs/not-there.md');                           // file not in the inventory
  delete section(doc, 'S11').items[0].source;                                                                   // no source at all
  writeDoc(d, doc);
  const f = findingsOf(d).filter(x => x.rule === 'IV004' && x.severity === 'error');
  assert.equal(f.length, 3, JSON.stringify(f.map(x => x.message)));
  assert.match(f.find(x => /S01/.test(x.message)).message, /quote does not occur in MyMxTox\/inputs\/spec\.md/);
  assert.match(f.find(x => /not-there/.test(x.message)).message, /not in the inputs/);
  assert.match(f.find(x => /has no source/.test(x.message)).message, /cite a file/);
  const gate = interviewFindings(layout(d, 'generic'), 'generic', 'I').filter(x => x.rule === 'IV004' && x.severity === 'error');
  assert.equal(new Set(gate.map(x => x.req)).size, 3, 'each finding has its own location, so the engine can tell progress from a repeat');
  // a path relative to MyMxTox/ is accepted, and the operator's goal text can be cited as the operator
  const ok = completeDoc(d); section(ok, 'S01').items[0].source = src(QUOTE, 'inputs/spec.md'); section(ok, 'S01').items[1].source = { type: 'operator', ref: 'goal', quote: 'a report of late orders' };
  writeDoc(d, ok); assert.ok(!has(findingsOf(d), 'IV004', 'error'));
});

test('grounding: an operator quote must occur in that answer; a pdf is accepted but flagged as not checked', () => {
  const d = ready('general', { inputs: { 'spec.md': SPEC, 'contract.pdf': 'not really a pdf' } });
  answer(d, { item: 'Q9', text: 'The volume is about 500 orders a week' });
  const doc = completeDoc(d);
  section(doc, 'S10').items[0].source = { type: 'operator', ref: 'ANS-001', quote: 'about 500 orders a week' };
  section(doc, 'S01').items[0].source = { type: 'operator', ref: 'ANS-001', quote: 'about 900 orders a week' };
  section(doc, 'S11').items[0].source = { type: 'file', ref: 'MyMxTox/inputs/contract.pdf', quote: 'clause 4' };
  writeDoc(d, doc);
  const f = findingsOf(d);
  assert.equal(f.filter(x => x.rule === 'IV004' && x.severity === 'error').length, 1);
  assert.match(f.find(x => x.rule === 'IV004' && x.severity === 'error').message, /does not occur in operator answer ANS-001/);
  assert.match(f.find(x => x.rule === 'IV004' && x.severity === 'warning').message, /contract\.pdf \(pdf\).*not checked/);
});

// ------------------------------------------------------------------ one fixture per rule

test('IV001: a manifest that is not valid', () => {
  const d = ready();
  const mf = readJ(path.join(d, 'MyMxTox/manifest.json'));
  put(path.join(d, 'MyMxTox/manifest.json'), JSON.stringify({ ...mf, size: 'XL' }));
  assert.ok(has(findingsOf(d), 'IV001', 'error'));
  put(path.join(d, 'MyMxTox/manifest.json'), JSON.stringify({ ...mf, inputRoots: ['../outside'] }));
  assert.match(findingsOf(d).find(f => f.rule === 'IV001').message, /inside the task/);
  put(path.join(d, 'MyMxTox/manifest.json'), '{ not json');
  assert.ok(has(findingsOf(d), 'IV001', 'error'));
});

test('IV002: interview.json missing, not JSON, or not the shape of the question set', () => {
  const d = task();
  assert.match(findingsOf(d)[0].message, /interview\.json is missing/);
  put(path.join(d, 'MyMxTox/interview.json'), '{ "sections": [');
  assert.match(findingsOf(d)[0].message, /not valid JSON/);
  const doc = completeDoc(d);
  doc.sections.push({ id: 'S99', status: 'decided', items: [] });
  section(doc, 'S01').items.find(i => i.field === 'S01.number').value = { value: 'many', unit: 'x' };   // quantity expected
  section(doc, 'S04').items[0].field = 'S04.nope';
  doc.assumptions = [{ id: 'A1', section: 'S04', open_item: 'an open point', assumption: 'what the build uses', who_confirms: 'the lead', accepted_by: 'operator' }];   // the agent cannot accept its own assumption
  writeDoc(d, doc);
  const m = findingsOf(d).filter(f => f.rule === 'IV002').map(f => f.message).join('\n');
  assert.match(m, /Section "S99" is not in question-set/); assert.match(m, /quantity/); assert.match(m, /S04\.nope/); assert.match(m, /unknown key "accepted_by".*not from the interview/);
  // a domain is required for the type auto
  const a = task('auto', { type: 'auto' }); const da = completeDoc(a); delete da.domain; writeDoc(a, da);
  assert.match(findingsOf(a).find(f => f.rule === 'IV002').message, /"domain" is required/);
});

test('IV003: a required section or field that was skipped', () => {
  const d = task();
  const doc = completeDoc(d);
  section(doc, 'S09').status = 'not_discussed'; section(doc, 'S09').items = [];
  doc.sections = doc.sections.filter(s => s.id !== 'S11');
  section(doc, 'S04').items = section(doc, 'S04').items.slice(0, 0);                    // decided, but no rows
  section(doc, 'S03').status = 'not_applicable'; section(doc, 'S03').reason = 'not for this task at all'; section(doc, 'S03').items = [];   // optional in general: fine
  section(doc, 'SX').status = 'not_applicable'; section(doc, 'SX').reason = 'we do not care about the environment'; section(doc, 'SX').items = [];   // required: not allowed
  writeDoc(d, doc);
  const m = findingsOf(d).filter(f => f.rule === 'IV003' && f.severity === 'error').map(f => f.message).join('\n');
  assert.match(m, /Section S09 .* is not_discussed/); assert.match(m, /Section S11 .* is missing/); assert.match(m, /S04\.rows has no value/); assert.match(m, /Section SX .* cannot be not_applicable/);
  assert.ok(!/Section S03/.test(m));
  // an open section must say what is open
  const e = completeDoc(d); section(e, 'S10').status = 'open'; writeDoc(d, e);
  assert.match(findingsOf(d).find(f => f.rule === 'IV003').message, /Section S10 .* is open, but no question/);
});

test('IV005: placeholders, open markers and vague rules', () => {
  const d = ready('webapp');
  const doc = completeDoc(d);
  section(doc, 'S01').items[0].value = 'TBD, the customer will say';
  section(doc, 'S11').items[0].value = 'The <customer name> sends the file';
  section(doc, 'S11').items[1].value = 'from ... somewhere';
  section(doc, 'S04').items[0].value = { rule: 'Approval', when: 'always', then: 'the standard approval flow applies' };
  writeDoc(d, doc);
  const m = findingsOf(d).filter(f => f.rule === 'IV005').map(f => f.message);
  assert.equal(m.length, 4, m.join('\n'));
  assert.ok(m.some(x => /vague/.test(x)));
  // a number makes the same rule concrete; a wireframe may use angle brackets
  section(doc, 'S01').items[0].value = 'Reports take two weeks'; section(doc, 'S11').items[0].value = 'The customer sends the file'; section(doc, 'S11').items[1].value = 'from the shared mailbox';
  section(doc, 'S04').items[0].value = { rule: 'Approval', when: 'above 5000 units', then: 'the standard approval flow applies, two signatures' };
  section(doc, 'S06').items[0].value = { name: 'Home', wireframe: '+-----+\n| <Save> |\n+-----+', used_by: 'everyone' };
  writeDoc(d, doc); assert.ok(!has(findingsOf(d), 'IV005'));
});

test('IV006: an open question becomes a PENDING finding with the question as its text; the gate says PENDING', () => {
  const d = task();
  const doc = completeDoc(d);
  section(doc, 'S10').items = section(doc, 'S10').items.filter(i => i.field !== 'S10.volume'); section(doc, 'S10').status = 'open';
  doc.questions_for_operator = [{ id: 'Q1', section: 'S10', field: 'S10.volume', text: 'About how many orders are shipped in a week?' }];
  writeDoc(d, doc);
  const a = analyze(d);
  assert.equal(a.findings.filter(f => f.rule === 'IV006').length, 1);
  assert.equal(a.findings.find(f => f.rule === 'IV006').severity, 'pending');
  assert.equal(a.findings.find(f => f.rule === 'IV006').message, 'About how many orders are shipped in a week?');
  assert.deepEqual(a.pending.map(p => p.id), ['Q1']); assert.equal(a.sections.find(s => s.id === 'S10').status, 'open'); assert.equal(a.ready, false);
  finish(d);   // the engine renders before it runs the gate
  const g = runGate({ root: d, stage: 'I', type: 'generic', record: false });
  assert.equal(g.status, 'PENDING'); assert.equal(g.findings.filter(f => f.severity === 'error').length, 0, JSON.stringify(g.findings.filter(f => f.severity === 'error')));
});

test('IV007: an assumption row needs the open item, the assumption and who confirms it; an assumed item needs its row', () => {
  const d = task();
  const doc = completeDoc(d);
  doc.assumptions = [{ id: 'A1', section: 'S04', open_item: 'The limit is not stated', assumption: '', who_confirms: '' }];
  section(doc, 'S04').items[0].source = { type: 'assumed', ref: 'A1' };
  section(doc, 'S05').items[0].source = { type: 'assumed', ref: 'A7' };
  writeDoc(d, doc);
  const m = findingsOf(d).filter(f => f.rule === 'IV007').map(f => f.message).join('\n');
  assert.match(m, /Assumption A1 \(S04\) lacks assumption and who_confirms/); assert.match(m, /cites assumption A7, which is not in "assumptions"/);
});

test('IV008: a contradiction waits for the operator until it is answered', () => {
  const d = task();
  const doc = completeDoc(d);
  doc.contradictions = [{ id: 'C1', section: 'S04', text: 'The spec says late means 2 days, the goal says 3 days. Which is true?', sources: [src('Late means more than 2 days'), src('We want a report of late orders', 'MyMxTox/goal.md')] }];
  writeDoc(d, doc);
  const f = findingsOf(d).find(x => x.rule === 'IV008');
  assert.equal(f.severity, 'pending'); assert.equal(f.req, 'C1');
  answer(d, { item: 'C1', text: 'Two days is right' });
  assert.ok(!has(findingsOf(d), 'IV008'));
  assert.ok(has(findingsOf(d), 'IV013', 'error'), 'the answer must be used in the interview');
});

test('IV009: a file added after the interview makes it stale; keeping it as it is clears that', () => {
  const d = ready(); finish(d);
  assert.ok(!has(findingsOf(d), 'IV009'));
  put(path.join(d, 'MyMxTox/inputs/new-rules.md'), 'The operator added a rule: refunds need two signatures.');
  const a = analyze(d); assert.equal(a.stale, true); assert.ok(has(a.findings, 'IV009', 'error'));
  assert.equal(status(d).stale, true);
  assert.equal(approve(d, { by: 'operator' }).approved, false, 'a stale interview cannot be approved');
  assert.equal(approve(d, { by: 'operator', keepInputs: true }).approved, true);
  assert.equal(status(d).stale, false);
});

test('IV010: version 1 bigger than the chosen size needs a Later list', () => {
  const d = task('webapp', { size: 'S' });
  const doc = completeDoc(d);
  const rows = (id, f, n) => { const s = section(doc, id); const base = s.items.find(i => i.field === f); s.items = s.items.filter(i => i.field !== f).concat(Array.from({ length: n }, (_, k) => ({ ...base, value: { ...base.value, [Object.keys(base.value)[0]]: `kind ${k}` } }))); };
  rows('S02', 'S02.rows', 3); rows('S06', 'S06.screens', 6);
  writeDoc(d, doc);
  const m = findingsOf(d).find(f => f.rule === 'IV010');
  assert.match(m.message, /3 kinds of people \(limit 2\).*6 screens \(limit 5\)/);
  section(doc, 'SL').items = [{ field: 'SL.items', value: { feature: 'Reporting dashboard', why_waits: 'not needed in the first week' }, source: src() }];
  writeDoc(d, doc); assert.ok(!has(findingsOf(d), 'IV010'));
  // the same interview fits a Medium task
  const m2 = task('webapp', { size: 'M' }); const doc2 = JSON.parse(JSON.stringify(doc)); section(doc2, 'SL').items = [{ field: 'SL.items', value: { feature: 'none', why_waits: 'none' }, source: src() }]; writeDoc(m2, doc2);
  assert.ok(!has(findingsOf(m2), 'IV010'));
});

test('IV011: the blueprint needs requirements whose acceptance passes the plan-level trace check', () => {
  const d = task();
  writeDoc(d, completeDoc(d, { requirements: [] }));
  assert.match(findingsOf(d).find(f => f.rule === 'IV011').message, /no requirements/);
  writeDoc(d, completeDoc(d, { requirements: [{ id: 'BP-01', section: 'S04', text: 'It works', acceptance: 'works', source: src() }, { id: 'BP-02', section: 'S04', text: 'Short', acceptance: 'is ok', source: src() }] }));
  const f = findingsOf(d).filter(x => x.rule === 'IV011');
  assert.equal(f.length, 2); assert.deepEqual(f.map(x => x.req), ['BP-01', 'BP-02']);
});

test('IV012: after the interview, a stage needs it approved (by the operator or by the stage review), and the interview stage only warns', () => {
  const d = ready(); finish(d);
  const L = layout(d, 'generic');
  assert.ok(has(interviewFindings(L, 'generic', 'P'), 'IV012', 'error'));
  const warn = interviewFindings(L, 'generic', 'I').find(f => f.rule === 'IV012');
  assert.equal(warn.severity, 'warning', 'at stage I the approval is the next step, not a failure');
  assert.equal(runGate({ root: d, stage: 'I', type: 'generic', record: false }).status, 'PASS');
  // the engine's own stage review counts
  put(path.join(d, '.agent/state.json'), JSON.stringify({ stages: [{ id: 'I', status: 'approved' }] }));
  assert.ok(!has(interviewFindings(L, 'generic', 'P'), 'IV012'));
  fs.rmSync(path.join(d, '.agent/state.json'));
  assert.ok(has(interviewFindings(L, 'generic', 'B'), 'IV012', 'error'));
  assert.equal(approve(d, { by: 'operator' }).approved, true);
  assert.ok(!has(interviewFindings(L, 'generic', 'P'), 'IV012'));
  // a changed interview voids the approval; documentation-only tasks (enforce:false) are not held back
  const doc = completeDoc(d, { title: 'Another title' }); writeDoc(d, doc);
  assert.ok(has(interviewFindings(L, 'generic', 'P'), 'IV012', 'error'));
  const mf = readJ(path.join(d, 'MyMxTox/manifest.json')); put(path.join(d, 'MyMxTox/manifest.json'), JSON.stringify({ ...mf, enforce: false }));
  assert.deepEqual(interviewFindings(L, 'generic', 'P'), []);
  assert.deepEqual(interviewFindings(L, 'generic', 'U'), [], 'the UI and guide stages have no interview rule');
});

test('IV013: an answer the operator gave must be used in the interview', () => {
  const d = task();
  const doc = completeDoc(d);
  section(doc, 'S10').items = section(doc, 'S10').items.filter(i => i.field !== 'S10.volume'); section(doc, 'S10').status = 'open';
  doc.questions_for_operator = [{ id: 'Q1', section: 'S10', field: 'S10.volume', text: 'About how many orders are shipped in a week?' }];
  writeDoc(d, doc);
  answer(d, { item: 'Q1', text: 'About 300 orders every week' });
  let f = findingsOf(d);
  assert.ok(has(f, 'IV013', 'error')); assert.ok(has(f, 'IV003', 'error'), 'the field is still empty'); assert.ok(!has(f, 'IV006'), 'it is answered, nothing waits for the operator');
  assert.match(f.find(x => x.rule === 'IV013').message, /"ref":"ANS-001"/);
  section(doc, 'S10').items.push({ field: 'S10.volume', value: { value: 300, unit: 'orders per week' }, source: { type: 'operator', ref: 'ANS-001', quote: 'About 300 orders every week' } });
  writeDoc(d, doc); f = findingsOf(d);
  assert.deepEqual(rules({ findings: f }, 'error'), []);
  assert.equal(analyze(d).sections.find(s => s.id === 'S10').status, 'decided');
});

test('BP001: every blueprint requirement stays in the trace table; deleting a BP row fails the gate', () => {
  const d = ready();
  const doc = completeDoc(d); doc.requirements.push({ id: 'BP-02', section: 'S03', text: 'Carriers are shown', acceptance: 'Each row of the report names carrier A or B', source: src() }); writeDoc(d, doc);
  approve(d, { by: 'headless' });
  const L = layout(d, 'generic');
  assert.deepEqual(parseMatrix(fs.readFileSync(L.trace, 'utf8')).rows.map(r => r.id), ['BP-01', 'BP-02']);
  assert.deepEqual(interviewFindings(L, 'generic', 'P'), []);
  const t = fs.readFileSync(L.trace, 'utf8');
  fs.writeFileSync(L.trace, t.split('\n').filter(l => !l.startsWith('| BP-02')).join('\n'));
  const f = interviewFindings(L, 'generic', 'B'); assert.deepEqual(f.map(x => `${x.rule} ${x.req}`), ['BP001 BP-02']);
  assert.equal(runGate({ root: d, stage: 'B', type: 'generic', record: false }).findings.filter(x => x.rule === 'BP001').length, 1, 'wired into the real gate');
  assert.deepEqual(interviewFindings(L, 'generic', 'U'), [], 'only P, B, V and rounds check the trace');
});

// ------------------------------------------------------------------ rendering and the trace seed

test('render: the same interview gives the same bytes, in any folder; the Ready line counts what the items say', () => {
  const a1 = ready(); const a2 = ready();
  finish(a1); finish(a2);
  for (const f of ['interview.md', 'blueprint.md', 'blueprint.json']) assert.equal(fs.readFileSync(path.join(a1, 'MyMxTox', f), 'utf8'), fs.readFileSync(path.join(a2, 'MyMxTox', f), 'utf8'), f);
  const md = fs.readFileSync(path.join(a1, 'MyMxTox/interview.md'), 'utf8');
  assert.match(md, /^# Use case: Late order report/); assert.match(md, /^## 1\. Problem today \u{1F7E2}/mu); assert.match(md, /^## 11\. Data on day one /m); assert.match(md, /^## Later \(not in version 1\) /m); assert.match(md, /^## Open items and assumptions$/m);
  assert.match(md, /Ready: \d+ \u{1F7E2} · 0 \u{1F7E0} · 0 ⚪ · 0 accepted assumption/u);
  assert.match(md, /_\(source: MyMxTox\/inputs\/spec\.md\)_/);
  const bp = readJ(path.join(a1, 'MyMxTox/blueprint.json'));
  assert.equal(bp.ready, true); assert.equal(bp.requirements[0].id, 'BP-01'); assert.equal(bp.approved, null);
  assert.equal(renderInterviewMd(analyze(a1)), renderInterviewMd(analyze(a1)));
  assert.equal(finish(a1).ready, true);
});

test('render: an open section and an assumption show as open until the operator accepts it', () => {
  const d = task();
  const doc = completeDoc(d);
  doc.assumptions = [{ id: 'A1', section: 'S04', field: 'S04.rows', open_item: 'The late limit is not in the spec', assumption: 'The limit is 2 days', who_confirms: 'the service manager' }];
  section(doc, 'S04').items[0].source = { type: 'assumed', ref: 'A1' };
  writeDoc(d, doc);
  let r = finish(d);
  assert.equal(r.ready, false); assert.equal(r.status.open, 1); assert.equal(r.status.not_discussed, 0); assert.equal(r.questionsForOperator[0].id, 'A1'); assert.equal(r.questionsForOperator[0].kind, 'assumption');
  let md = fs.readFileSync(path.join(d, 'MyMxTox/interview.md'), 'utf8');
  assert.match(md, /Not ready/); assert.match(md, /\| A1 \| S04 .* waiting for an OK \|/);
  const s = answer(d, { item: 'A1', accept: true });
  assert.equal(s.ready, true); assert.equal(s.status.open, 0); assert.equal(s.answer.id, 'ANS-001');
  r = finish(d); md = fs.readFileSync(path.join(d, 'MyMxTox/interview.md'), 'utf8');
  assert.match(md, /Ready: .* 1 accepted assumption/); assert.match(md, /accepted by operator/);
  const bp = readJ(path.join(d, 'MyMxTox/blueprint.json')); assert.equal(bp.assumptions[0].id, 'A1');
});

test('trace seed: the rows pass the plan-level matrix check, a rewrite keeps Model and Test cells, text outside the markers survives', () => {
  const d = ready();
  put(path.join(d, 'memory/TRACE.md'), '# My trace\n\nNotes of the agent that stay.\n');
  finish(d);
  const f = path.join(d, 'memory/TRACE.md');
  const t1 = fs.readFileSync(f, 'utf8');
  assert.ok(t1.startsWith('# My trace') && t1.includes('Notes of the agent that stay.') && t1.includes(MARK_BEGIN) && t1.includes(MARK_END));
  assert.equal(checkMatrix(f, { level: 'plan', roots: [] }).findings.length, 0);
  assert.match(t1, /\| BP-01 \| BP-01: The report lists every late order \| Given 3 late orders/);
  // the build fills in Model and Test; seeding again keeps them and does not duplicate the block
  fs.writeFileSync(f, t1.replace(/(\| BP-01 .*?\| )\s*\| \s*\|\s*$/m, '$1workspace/src/report.py | workspace/tests/test_report.py::test_late |'));
  finish(d);
  const t2 = fs.readFileSync(f, 'utf8');
  assert.match(t2, /workspace\/src\/report\.py/); assert.equal(t2.split(MARK_BEGIN).length, 2);
  assert.equal(fs.readFileSync(f, 'utf8'), t2);
  // an existing table with other column order is honoured
  const other = seedTraceText('| Test | Req | Acceptance | Requirement | Model |\n|---|---|---|---|---|\n', [{ id: 'BP-01', text: 'x y z', acceptance: 'Given input the output has 3 rows' }]);
  assert.match(other, /\|\s*\| BP-01 \| Given input the output has 3 rows \| BP-01: x y z \|\s*\|/);
});

// ------------------------------------------------------------------ approval, the task brief, legacy folders

test('approve: the operator needs every open item answered; headless accepts them and says so; 00-TASK.md keeps its own text', () => {
  const d = task();
  const doc = completeDoc(d);
  doc.assumptions = [{ id: 'A1', section: 'S04', field: 'S04.rows', open_item: 'The late limit is not in the spec', assumption: 'The limit is 2 days', who_confirms: 'the service manager' }];
  section(doc, 'S04').items[0].source = { type: 'assumed', ref: 'A1' };
  section(doc, 'S10').items = section(doc, 'S10').items.filter(i => i.field !== 'S10.volume'); section(doc, 'S10').status = 'open';
  doc.questions_for_operator = [{ id: 'Q1', section: 'S10', field: 'S10.volume', text: 'About how many orders are shipped in a week?' }];
  writeDoc(d, doc); finish(d);
  const blocked = approve(d, { by: 'operator' });
  assert.equal(blocked.approved, false); assert.equal(blocked.questionsForOperator.length, 2);
  assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'MyMxTox/manifest.json'), 'utf8')).approved, undefined);
  // "OK to all assumptions" does not answer a question
  assert.equal(approve(d, { by: 'operator', acceptAll: true }).approved, false);
  // headless: no operator to ask, but a required field with no value is still an error, so the agent has to repair first
  const h = approve(d, { by: 'headless' });
  assert.equal(h.approved, false); assert.ok(h.findings.some(f => f.rule === 'IV003'));
  const fixed = readJ(path.join(d, 'MyMxTox/interview.json')); section(fixed, 'S10').items.push({ field: 'S10.volume', value: { value: 300, unit: 'orders per week' }, source: { type: 'assumed', ref: 'A2' } });
  fixed.assumptions.push({ id: 'A2', section: 'S10', field: 'S10.volume', open_item: 'The weekly volume', assumption: 'About 300 orders a week', who_confirms: 'the shipping lead' }); writeDoc(d, fixed);
  const ok = approve(d, { by: 'headless' });
  assert.equal(ok.approved, true, JSON.stringify(ok.findings)); assert.equal(ok.approvedBy, 'headless'); assert.equal(ok.taskFile, 'task/00-TASK.md');
  const answers = readJ(path.join(d, 'MyMxTox/answers.json')).answers;
  assert.ok(answers.length >= 3 && answers.every(a => a.accept === true) && answers.filter(a => a.by === 'headless').length === answers.length - 1, 'the operator accepted A1 with "accept all", headless the rest');
  const man = readJ(path.join(d, 'MyMxTox/manifest.json')); assert.equal(man.approved.by, 'headless'); assert.ok(man.approved.interviewHash);
  const brief = fs.readFileSync(path.join(d, 'task/00-TASK.md'), 'utf8');
  assert.ok(brief.startsWith('# Task\nMy own notes stay.')); assert.match(brief, /MyMxTox blueprint \(approved\)/); assert.match(brief, /headless run/); assert.match(brief, /- BP-01: The report lists every late order/);
  // writing the block again changes nothing and edits outside the markers survive
  fs.writeFileSync(path.join(d, 'task/00-TASK.md'), `${brief.replace('My own notes stay.', 'My own notes stay, and more.')}\nAfter the block.\n`);
  approve(d, { by: 'operator' });
  const again = fs.readFileSync(path.join(d, 'task/00-TASK.md'), 'utf8');
  assert.match(again, /My own notes stay, and more\./); assert.match(again, /After the block\./); assert.equal(again.split(MARK_BEGIN).length, 2);
  assert.equal(readJson2(d).approved.by, 'operator', 'an operator approval replaces a headless one'); const at = readJson2(d).approved.at; approve(d, { by: 'operator' }); assert.equal(readJson2(d).approved.at, at, 'approving again does not move the approval');
  const decisions = fs.readFileSync(path.join(d, 'memory/decisions.md'), 'utf8');
  assert.match(decisions, /^- \d{4}-\d\d-\d\dT[\d:]+Z ASSUMED \(MyMxTox\)/m);
});
const readJson2 = (d) => readJ(path.join(d, 'MyMxTox/manifest.json'));

test('legacy: a folder without MyMxTox/manifest.json is skipped by every interview rule and gate P behaves as before', () => {
  const d = tmp('legacy');
  put(path.join(d, 'memory/PLAN.md'), 'Plan: build the importer, test it with real CSV files, document it. '.repeat(8));
  put(path.join(d, 'memory/TRACE.md'), '| Req | Requirement | Acceptance | Model | Test |\n|---|---|---|---|---|\n| REQ-01 | text | Given 3 bad rows the report lists exactly 3 rejects | - | - |\n');
  const L = layout(d, 'generic');
  assert.equal(taskRootOf(d), '');
  assert.deepEqual(interviewFindings(L, 'generic', 'P'), []); assert.deepEqual(interviewFindings(L, 'generic', 'B'), []); assert.deepEqual(interviewFindings(L, 'mendix', 'P'), []);
  const i = runGate({ root: d, stage: 'I', type: 'generic', record: false });
  assert.equal(i.status, 'PASS'); assert.deepEqual(i.findings.map(f => f.rule), ['IV000']); assert.equal(i.findings[0].severity, 'info');
  const p = runGate({ root: d, stage: 'P', type: 'generic', record: false });
  assert.equal(p.status, 'PASS'); assert.deepEqual(p.findings, []);
  assert.equal(collectReport({ root: d, type: 'generic', stage: 'I' }).interview, null);
});

test('Mendix: the project lives below the task folder; stage P adds the interview rules, stages 2-6 check approval and BP001', () => {
  const t = task('mendix', { type: 'mendix' });
  const proj = path.join(t, 'mxapps/App'); fs.mkdirSync(path.join(proj, 'docs/progress'), { recursive: true });
  const L = layout(proj, 'mendix');
  assert.equal(taskRootOf(proj, 'mendix'), t); assert.equal(taskRootOf(proj, 'generic'), '');
  let f = interviewFindings(L, 'mendix', 'P');
  assert.ok(has(f, 'IV002', 'error'), 'no interview.json yet');
  assert.deepEqual(interviewFindings(L, 'mendix', 'M'), []);
  writeDoc(t, completeDoc(t)); finish(t);
  assert.ok(fs.existsSync(path.join(t, 'MyMxTox/trace-seed.md')), 'the project does not need to exist for the seed');
  assert.ok(fs.readFileSync(path.join(proj, 'docs/progress/TRACE.md'), 'utf8').includes('BP-01'), 'a project that exists is seeded');
  assert.deepEqual(rules({ findings: interviewFindings(L, 'mendix', 'P') }, 'error'), []);
  assert.ok(has(interviewFindings(L, 'mendix', '2'), 'IV012', 'error'));
  put(path.join(proj, '.mxtox/state.json'), JSON.stringify({ stages: [{ id: 'P', status: 'approved' }] }));
  assert.deepEqual(interviewFindings(L, 'mendix', '2'), []);
  fs.writeFileSync(L.trace, '| Req | Requirement | Acceptance | Model | Test |\n|---|---|---|---|---|\n');
  assert.deepEqual(interviewFindings(L, 'mendix', '3').map(x => x.rule), ['BP001']);
  assert.deepEqual(interviewFindings(L, 'mendix', '1'), [], 'stage 1 checks approval only');
  const g = runGate({ root: proj, stage: 'P', type: 'mendix', record: false });
  assert.ok(!g.findings.some(x => x.rule.startsWith('IV')), 'the existing P gate result is the same plus no interview findings when the interview is complete');
});

// ------------------------------------------------------------------ planning, roles, evidence report

test('READY005 accepts the domain the interview decided; roles: the analyst runs stage I', () => {
  const d = tmp('ready'); const old = process.env.MXA_PROFILE_GATE; process.env.MXA_PROFILE_GATE = '1';
  try {
    put(path.join(d, 'task.json'), JSON.stringify({ domain: 'auto' })); put(path.join(d, '.agent/results/stage-P.json'), JSON.stringify({ status: 'ready' }));
    put(path.join(d, 'memory/PLAN.md'), 'x');
    const L = layout(d, 'generic');
    const has5 = () => planningFindings(L, 'generic', 'P').some(f => f.rule === 'READY005');
    assert.equal(has5(), true);
    put(path.join(d, 'MyMxTox/manifest.json'), JSON.stringify({ schema: 1, type: 'auto', domain: 'ml', size: 'M' }));
    assert.equal(has5(), false);
  } finally { if (old === undefined) delete process.env.MXA_PROFILE_GATE; else process.env.MXA_PROFILE_GATE = old; }
  assert.equal(stageRole('generic', 'I'), 'analyst'); assert.equal(stageRole('generic', 'G'), 'analyst'); assert.equal(stageRole('mendix', 'P'), 'analyst');
});

test('stage report: stage I carries an Interview section that says who vouches for what', () => {
  const d = ready(); answer(d, { item: 'Q9', text: 'Operator said a thing' }); finish(d);
  const r = collectReport({ root: d, type: 'generic', stage: 'I' });
  assert.equal(r.stageName, 'Interview'); assert.equal(r.interview.schemaOk, true); assert.ok(r.interview.vouches.code.verified >= 10);
  assert.ok(r.checks.some(c => c.label === 'Interview grounded in the inputs' && c.ok && c.by === 'code'));
  const md = renderMarkdown(r); assert.match(md, /## Interview/); assert.match(md, /checked by code \| \d+ quote\(s\) found/); assert.match(md, /confirmed by the operator \| 1 answer/);
  assert.match(renderHtml(r), /<h2>Interview<\/h2>/);
  assert.equal(r.trace.level, 'plan');
});

// ------------------------------------------------------------------ the CLI, end to end

test('CLI: prepare, finish, status, answer and approve each print one JSON object; usage errors exit 2', () => {
  const d = task('ml', { type: 'auto' });
  const p = cli(['interview-prepare', '--root', d, '--type', 'ml', '--size', 'S']);
  assert.equal(p.code, 0); assert.deepEqual(Object.keys(p.out).slice(0, 6), ['ok', 'type', 'size', 'questionSetPath', 'digestPath', 'inputs']);
  assert.equal(p.out.type, 'ml'); assert.equal(p.out.size, 'S'); assert.equal(p.out.inputs.count, 2); assert.equal(p.out.questionSetPath, 'MyMxTox/question-set.json');
  assert.equal(readJ(path.join(d, 'MyMxTox/manifest.json')).type, 'auto', 'the manifest keeps type auto and records the domain');
  assert.equal(readJ(path.join(d, 'MyMxTox/manifest.json')).domain, 'ml');
  assert.equal(readJ(path.join(d, 'MyMxTox/question-set.json')).type, 'ml');
  assert.ok(fs.readFileSync(path.join(d, 'MyMxTox/digest.md'), 'utf8').includes('spec.md'));
  assert.ok(readJ(path.join(d, 'MyMxTox/inputs.index.json')).files.some(f => f.path === SPEC_REF && /^[0-9a-f]{64}$/.test(f.sha256)));

  const miss = cli(['interview-finish', '--root', d]);
  assert.equal(miss.code, 0); assert.equal(miss.out.ok, true); assert.equal(miss.out.ready, false); assert.equal(miss.out.findings[0].rule, 'IV002'); assert.deepEqual(Object.keys(miss.out.findings[0]).slice(0, 3), ['rule', 'severity', 'text']);

  const doc = completeDoc(d, { domain: 'ml' });
  section(doc, 'S10').items = section(doc, 'S10').items.filter(i => i.field !== 'S10.volume'); section(doc, 'S10').status = 'open';
  doc.questions_for_operator = [{ id: 'Q1', section: 'S10', field: 'S10.volume', text: 'About how many orders are shipped in a week?' }];
  writeDoc(d, doc);
  const f = cli(['interview-finish', '--root', d]);
  assert.equal(f.code, 0); assert.equal(f.out.domain, 'ml'); assert.equal(f.out.ready, false);
  assert.deepEqual(f.out.questionsForOperator.map(q => [q.id, q.text]), [['Q1', 'About how many orders are shipped in a week?']]);
  assert.ok(f.out.status.decided >= 10 && f.out.status.open === 1 && f.out.status.not_discussed === 0);
  for (const file of ['interview.md', 'blueprint.md', 'blueprint.json']) assert.ok(fs.existsSync(path.join(d, 'MyMxTox', file)), file);
  assert.ok(fs.readFileSync(path.join(d, 'memory/TRACE.md'), 'utf8').includes(MARK_BEGIN));
  const again = cli(['interview-finish', '--root', d]); assert.deepEqual(again.out.status, f.out.status);
  assert.equal(fs.readdirSync(path.join(d, 'MyMxTox/history')).length, 1, 'one snapshot for one distinct interview');

  const s = cli(['interview-status', '--root', d, '--json']);
  assert.equal(s.out.approved, false); assert.equal(s.out.stale, false); assert.equal(s.out.questionsForOperator.length, 1);
  const a = cli(['interview-answer', '--root', d, '--item', 'Q1', '--text', 'About 300 orders every week']);
  assert.equal(a.code, 0); assert.equal(a.out.answer.id, 'ANS-001'); assert.equal(a.out.questionsForOperator.length, 0);
  assert.equal(readJ(path.join(d, 'MyMxTox/answers.json')).answers.length, 1);
  const a2 = cli(['interview-answer', '--root', d, '--item', 'Q2', '--text', 'Another one']);
  assert.equal(readJ(path.join(d, 'MyMxTox/answers.json')).answers.map(x => x.id).join(), 'ANS-001,ANS-002', 'append only');
  assert.equal(a2.code, 0);
  // the agent is resumed and cites the answer
  section(doc, 'S10').items.push({ field: 'S10.volume', value: { value: 300, unit: 'orders per week' }, source: { type: 'operator', ref: 'ANS-001', quote: 'About 300 orders every week' } });
  writeDoc(d, doc);
  assert.equal(cli(['interview-finish', '--root', d]).out.ready, true);
  const ap = cli(['interview-approve', '--root', d, '--by', 'operator']);
  assert.equal(ap.code, 0); assert.equal(ap.out.approved, true); assert.equal(ap.out.approvedBy, 'operator');
  assert.equal(cli(['interview-status', '--root', d, '--json']).out.approved, true);
  assert.match(fs.readFileSync(path.join(d, 'task/00-TASK.md'), 'utf8'), /Approved by operator on \d{4}-\d\d-\d\d\./);
  assert.equal(readJ(path.join(d, 'MyMxTox/blueprint.json')).approved.by, 'operator');
  // the gate command of the engine
  const g = JSON.parse(execFileSync(process.execPath, [CLI, 'gate', 'I', '--root', d, '--type', 'generic', '--json'], { encoding: 'utf8' }));
  assert.equal(g.status, 'PASS');

  for (const bad of [['interview-status', '--root', path.join(d, 'nowhere')], ['interview-answer', '--root', d, '--item', 'Q1'], ['interview-approve', '--root', d, '--by', 'robot'], ['interview-prepare', '--root', d, '--type', 'cobol'], ['interview-prepare', '--root', d, '--size', 'XL'], ['interview-answer', '--root', d, '--item', '../x', '--text', 'y']]) {
    const r = cli(bad); assert.equal(r.code, 2, bad.join(' ')); assert.equal(r.out.ok, false); assert.ok(r.out.error);
  }
});

test('CLI: headless approval records every open item as accepted by headless', () => {
  const d = task('general');
  const doc = completeDoc(d);
  doc.assumptions = [{ id: 'A1', section: 'S04', field: 'S04.rows', open_item: 'The late limit is not in the spec', assumption: 'The limit is 2 days', who_confirms: 'the service manager' }];
  section(doc, 'S04').items[0].source = { type: 'assumed', ref: 'A1' };
  writeDoc(d, doc);
  assert.equal(cli(['interview-finish', '--root', d]).out.ready, false);
  assert.equal(cli(['interview-approve', '--root', d, '--by', 'operator']).out.approved, false);
  const r = cli(['interview-approve', '--root', d, '--by', 'headless']);
  assert.equal(r.code, 0); assert.equal(r.out.approved, true); assert.equal(r.out.approvedBy, 'headless');
  assert.deepEqual(readJ(path.join(d, 'MyMxTox/answers.json')).answers.map(a => [a.item, a.by, a.accept]), [['A1', 'headless', true]]);
  assert.equal(readJ(path.join(d, 'MyMxTox/blueprint.json')).assumptions[0].accepted_by, 'headless');
  assert.equal(runGate({ root: d, stage: 'I', type: 'generic', record: false }).status, 'PASS');
});

test('prepare: refreshing keeps the manifest, size guard and digest are code, and a tampered question set is not trusted', () => {
  const d = task('webapp', { size: 'M' });
  const m1 = readJ(path.join(d, 'MyMxTox/manifest.json'));
  prepare(d, {}); const m2 = readJ(path.join(d, 'MyMxTox/manifest.json'));
  assert.equal(m2.created, m1.created); assert.equal(m2.size, 'M'); assert.equal(m2.type, 'webapp');
  put(path.join(d, 'MyMxTox/inputs/big.csv'), `a,b\n${Array.from({ length: 500 }, (_, i) => `${i},x`).join('\n')}\n`);
  put(path.join(d, 'MyMxTox/inputs/_ignored.md'), 'hidden'); put(path.join(d, 'MyMxTox/inputs/scan.pdf'), '%PDF-1.4'); put(path.join(d, 'MyMxTox/inputs/photo.png'), 'png');
  prepare(d, {});
  const digest = fs.readFileSync(path.join(d, 'MyMxTox/digest.md'), 'utf8');
  assert.match(digest, /big\.csv\ncsv, .*500 data rows; header and first rows shown/); assert.ok(!digest.includes('_ignored'));
  assert.match(digest, /scan\.pdf\npdf, .*not extracted by code: open it with the Read tool/); assert.match(digest, /photo\.png\nimage/);
  assert.ok(digest.length < 48000 + 4000);
  // the agent weakens the frozen set: the gate falls back to the harness's set and says so
  const f = path.join(d, 'MyMxTox/question-set.json'); const set = readJ(f); set.sections = set.sections.filter(s => s.id !== 'S09'); fs.writeFileSync(f, JSON.stringify(set));
  writeDoc(d, completeDoc(d, { sections: completeDoc(d).sections.filter(s => s.id !== 'S09') }));
  const a = analyze(d);
  assert.ok(a.findings.some(x => x.rule === 'IV001' && x.severity === 'warning' && /edited after interview-prepare/.test(x.message)));
  assert.ok(a.findings.some(x => x.rule === 'IV003' && /Section S09/.test(x.message)), 'the required section is still required');
  assert.ok(DOMAINS.includes('webapp'));
  // the digest has a hard size cap
  for (let i = 0; i < 12; i++) put(path.join(d, `MyMxTox/inputs/note-${i}.md`), Array.from({ length: 70 }, (_, k) => `note ${i} line ${k} ${'word '.repeat(18)}`).join('\n'));
  prepare(d, {});
  const big = fs.readFileSync(path.join(d, 'MyMxTox/digest.md'), 'utf8');
  assert.ok(big.length <= 48000 + 2500, `digest is ${big.length} characters`); assert.match(big, /digest left out \(size cap\)/);
});

test('the engine contract: renderBlueprint and the TRACE seed need no clock and no absolute path', () => {
  const d = ready(); const a = analyze(d);
  const bp = renderBlueprint(a); const text = bp.md + JSON.stringify(bp.json) + renderInterviewMd(a);
  assert.ok(!text.includes(d) && !/[A-Za-z]:[\\/]/.test(text), 'no absolute path leaks into the rendered files');
  assert.ok(!/\d{4}-\d\d-\d\dT/.test(text), 'no timestamp in an unapproved render');
});

// ------------------------------------------------------------------ fix round: one writer at a time, one normalization per file, a generic skill

test('answers.json: parallel interview-answer processes lose no answer and hand out no id twice', async () => {
  const d = task('general');
  const items = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q8'];
  const rs = await Promise.all(items.map(i => cliAsync(['interview-answer', '--root', d, '--item', i, '--text', `The answer for ${i}`])));
  assert.ok(rs.every(r => r.code === 0 && r.out?.ok), JSON.stringify(rs.map(r => r.out?.error)));
  const all = readJ(path.join(d, 'MyMxTox/answers.json')).answers;
  assert.equal(all.length, items.length, `answers kept: ${all.map(a => a.item).join()}`);
  assert.equal(new Set(all.map(a => a.id)).size, items.length, `ids: ${all.map(a => a.id).join()}`);
  assert.deepEqual(all.map(a => a.item).sort(), items);
  assert.deepEqual(all.map(a => a.id), items.map((_, k) => `ANS-${String(k + 1).padStart(3, '0')}`).sort(), 'ids are consecutive in file order');
  assert.deepEqual(rs.map(r => r.out.answer.id).sort(), all.map(a => a.id).sort(), 'every caller was told the id it really got');
  assert.ok(!fs.existsSync(path.join(d, 'MyMxTox/answers.json.lock')), 'the lock file is gone');
});

test('answers.json: parallel headless approvals accept every open item exactly once', async () => {
  const d = task('general');
  const doc = completeDoc(d);
  doc.assumptions = [
    { id: 'A1', section: 'S04', field: 'S04.rows', open_item: 'The late limit is not in the spec', assumption: 'The limit is 2 days', who_confirms: 'the service manager' },
    { id: 'A2', section: 'S05', field: section(doc, 'S05').items[0].field, open_item: 'The list of things is not complete', assumption: 'Only the things in the spec', who_confirms: 'the service manager' }];
  section(doc, 'S04').items[0].source = { type: 'assumed', ref: 'A1' }; section(doc, 'S05').items[0].source = { type: 'assumed', ref: 'A2' };
  writeDoc(d, doc); assert.equal(cli(['interview-finish', '--root', d]).out.ready, false);
  // the app polls interview-status while the operator clicks: those reads must not fail because a file is being replaced at that moment
  const polls = [1, 2, 3, 4].map(() => cliAsync(['interview-status', '--root', d, '--json']));
  const rs = await Promise.all([1, 2, 3, 4].map(() => cliAsync(['interview-approve', '--root', d, '--by', 'headless'])));
  assert.ok(rs.every(r => r.code === 0 && r.out?.approved === true), JSON.stringify(rs.map(r => r.out?.error || r.out?.reason)));
  const seen = await Promise.all(polls); assert.ok(seen.every(r => r.code === 0 && r.out?.ok === true), JSON.stringify(seen.map(r => r.out?.error)));
  const all = readJ(path.join(d, 'MyMxTox/answers.json')).answers;
  assert.deepEqual(all.map(a => a.item).sort(), ['A1', 'A2'], `answers: ${all.map(a => `${a.id}:${a.item}`).join()}`);
  assert.equal(new Set(all.map(a => a.id)).size, 2);
});

test('withFileLock: it waits for a live holder, removes the lock of a dead process, and always releases', async () => {
  const d = tmp('lock'); const f = path.join(d, 'x.json'); const lock = `${f}.lock`;
  // a lock nobody renews for longer than the stale limit belongs to a process that died
  put(lock, '99999'); const old = new Date(Date.now() - 120000); fs.utimesSync(lock, old, old);
  assert.equal(withFileLock(f, () => { assert.ok(fs.existsSync(lock)); return 7; }), 7);
  assert.ok(!fs.existsSync(lock));
  assert.throws(() => withFileLock(f, () => { throw new Error('boom'); }), /boom/); assert.ok(!fs.existsSync(lock), 'a failing job releases the lock');
  // another process holds it for a while: this call must not run its job before the holder is done
  const lib = pathToFileURL(path.join(harnessDir, 'lib', 'interview.mjs')).href;
  const holder = `import(${JSON.stringify(lib)}).then(m => m.withFileLock(${JSON.stringify(f)}, () => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 700); }))`;
  const child = execFile(process.execPath, ['-e', holder]); const exited = new Promise(r => child.on('exit', r));
  const t0 = Date.now(); while (!fs.existsSync(lock) && Date.now() - t0 < 10000) await new Promise(r => setTimeout(r, 10));
  assert.ok(fs.existsSync(lock), 'the other process took the lock');
  const t1 = Date.now(); let ran = 0; withFileLock(f, () => { ran = Date.now(); });
  assert.ok(ran - t1 >= 300, `the job waited ${ran - t1} ms for the holder`);
  await exited; assert.ok(!fs.existsSync(lock));
});

test('quotes: a big input is normalized once per analysis, not once per quote', () => {
  const lines = Array.from({ length: 36000 }, (_, i) => `Order ${String(i).padStart(6, '0')} ships with carrier ${'AB'[i % 2]} and is promised for day ${(i % 28) + 1}.`);
  const big = `${lines.join('\n')}\n`;
  const d = task('general', { inputs: { 'spec.md': SPEC, 'orders.txt': big } });
  const N = 60;
  const reqs = Array.from({ length: N }, (_, k) => ({ id: `BP-${String(k + 1).padStart(2, '0')}`, section: 'S04', text: `Order ${k * 500 + 7} is listed`, acceptance: 'Given 3 late orders in the input, the report lists exactly 3 rows, each with its carrier', source: src(lines[k * 500 + 7], 'MyMxTox/inputs/orders.txt') }));
  writeDoc(d, completeDoc(d, { requirements: reqs }));
  let t = process.hrtime.bigint(); normalize(big); const one = Number(process.hrtime.bigint() - t) / 1e6;   // what normalizing this file once costs here
  t = process.hrtime.bigint(); const a = analyze(d); const took = Number(process.hrtime.bigint() - t) / 1e6;
  assert.equal(a.findings.filter(f => f.rule === 'IV004' && f.severity === 'error').length, 0, JSON.stringify(a.findings.filter(f => f.rule === 'IV004').slice(0, 2)));
  assert.ok(a.stats.verified >= N, `${a.stats.verified} quotes verified`);
  // once per quote would cost about N x one; once per file costs about one plus reading and hashing
  assert.ok(took < 12 * one + 1000, `analyze took ${Math.round(took)} ms for ${N} quotes against a file that takes ${Math.round(one)} ms to normalize`);
  // a quote that is not in the big file still fails, and a quote that is in it passes, through the shared normalized text
  const nt = normalize(big);
  assert.ok(quoteInNormalized(nt, lines[1234])); assert.ok(!quoteInNormalized(nt, 'Order 999999 ships with carrier Z')); assert.ok(!quoteInNormalized(nt, 'Order'), 'short quotes prove nothing');
  for (const q of [lines[5], 'ORDER 000005 SHIPS with   carrier B', 'not in the text at all', '**Order** 000005']) assert.equal(quoteInNormalized(nt, q), quoteOccurs(big, q), q);
});

test('the interview skill is generic: Mendix words come only from the Mendix addendum, which only a Mendix task receives', () => {
  const core = fs.readFileSync(path.join(harnessDir, 'skills/mxtox-stage-interview/SKILL.md'), 'utf8');
  assert.doesNotMatch(core, /mendix|mxapps/i); assert.doesNotMatch(core, /\bstage P\b/);
  const extra = fs.readFileSync(path.join(harnessDir, 'addenda/mendix/skills/mxtox-stage-interview.md'), 'utf8');
  assert.match(extra, /stage P \(Kickoff\)/); assert.match(extra, /above `mxapps\/`/); assert.match(extra, /trace-seed\.md/);
  for (const domain of ['webapp', 'altair', 'ml', 'dl', 'data', 'python', 'general']) {
    const d = tmp(`sync-${domain}`); put(path.join(d, 'task.json'), JSON.stringify({ task_name: 'T', domain }));
    const written = syncHarness({ harnessDir, target: d, type: 'generic', version: '1.0.0' });
    assert.ok(written.includes('.claude/skills/mxtox-stage-interview/SKILL.md'), domain);
    const text = fs.readFileSync(path.join(d, '.claude/skills/mxtox-stage-interview/SKILL.md'), 'utf8');
    assert.match(text, /interview\.json/); assert.doesNotMatch(text, /mendix|mxapps|trace-seed/i, `${domain} task: the interview skill carries Mendix text`);
  }
  const m = tmp('sync-mendix'); put(path.join(m, 'task.json'), JSON.stringify({ task_name: 'T', domain: 'mendix' }));
  syncHarness({ harnessDir, target: m, type: 'mendix', version: '1.0.0' });
  const mtext = fs.readFileSync(path.join(m, '.claude/skills/mxtox-stage-interview/SKILL.md'), 'utf8');
  assert.match(mtext, /interview\.json/); assert.match(mtext, /stage P \(Kickoff\)/); assert.match(mtext, /above `mxapps\/`/);
  assert.ok(mtext.startsWith(core.split('\n')[0]), 'the core text comes first');
});
