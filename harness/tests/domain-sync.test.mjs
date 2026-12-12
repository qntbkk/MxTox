import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncHarness, domainsOf } from '../lib/sync.mjs';

// What a task receives from the harness depends on its domain: a standard (Altair, ML, data, web) task gets no Mendix agent, no Mendix
// skill and no Mendix words inside the shared agents; a Mendix task gets everything, the Mendix addenda included.
const here = path.dirname(fileURLToPath(import.meta.url));
const HARNESS = path.resolve(here, '..');
const tmp = (p = 'sync') => fs.mkdtempSync(path.join(os.tmpdir(), `mxtox-${p}-`));
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const task = (domain) => { const d = tmp(domain || 'none'); if (domain) put(path.join(d, 'task.json'), JSON.stringify({ task_name: 'T', domain })); return d; };
const MENDIX_WORDS = /mxcli|mxbuild|toolkit|\bmdl\b|mendix|LAY001|MXQ-|WGT0|DES0/i;
// KNOWN: shared files that still carry Mendix words and are waiting for the same split (core file + addenda/mendix/skills/<name>.md).
// Empty: the interview skill was split (its Mendix sentences are in addenda/mendix/skills/mxtox-stage-interview.md). A NEW leak is not in this list and fails the tests.
const KNOWN = new Set();
const isKnown = (rel) => [...KNOWN].some(n => rel.replace(/\\/g, '/').includes(`/${n}/`) || rel.replace(/\\/g, '/').includes(`/${n}.md`));

test('a standard task gets no Mendix agent, skill, tool or word, whatever its domain', () => {
  for (const domain of ['altair', 'ml', 'python', 'web', 'data', 'auto', '']) {
    const d = task(domain); const written = syncHarness({ harnessDir: HARNESS, target: d, type: 'generic', version: '1.0.0' });
    assert.ok(written.length > 8, `${domain || '(none)'}: agents and skills are installed`);
    const names = written.join('\n');
    assert.doesNotMatch(names, /mendix|widget/i, `${domain}: ${names}`);
    for (const f of files(path.join(d, '.claude'))) {
      const text = fs.readFileSync(f, 'utf8');
      if (!isKnown(path.relative(d, f))) assert.doesNotMatch(text, MENDIX_WORDS, `${domain}: ${path.relative(d, f)} mentions ${text.match(MENDIX_WORDS)?.[0]}`);
      assert.doesNotMatch(text, /^domains:/m, `${path.relative(d, f)} still has the domains key`);
    }
    const meta = JSON.parse(fs.readFileSync(path.join(d, '.claude/mxtox.json'), 'utf8'));
    assert.equal(meta.domain, domain && domain !== 'auto' ? domain : 'general'); assert.equal(meta.type, 'generic');
    fs.rmSync(d, { recursive: true, force: true });
  }
});

test('a Mendix task gets the Mendix agents and skills, with the Mendix addendum appended to the shared ones', () => {
  const d = task('mendix'); const written = syncHarness({ harnessDir: HARNESS, target: d, type: 'mendix', version: '1.0.0' });
  const has = (rel) => written.includes(rel);
  for (const name of ['mxtox-mendix-architect', 'mxtox-mendix-designer', 'mxtox-mendix-model-reviewer', 'mxtox-widget-builder']) assert.ok(has(`.claude/agents/${name}.md`), name);
  assert.ok(has('.claude/skills/mxtox-mendix-stages/SKILL.md')); assert.ok(has('.claude/skills/mxtox-mendix-design-specs/SKILL.md'));
  const fixer = fs.readFileSync(path.join(d, '.claude/agents/mxtox-gate-fixer.md'), 'utf8');
  assert.match(fixer, /LAY001/); assert.match(fixer, /MXQ-/); assert.match(fixer, /WGT0/);
  assert.match(fs.readFileSync(path.join(d, '.claude/skills/mxtox-requirements-trace/SKILL.md'), 'utf8'), /Mendix/);
  const interview = fs.readFileSync(path.join(d, '.claude/skills/mxtox-stage-interview/SKILL.md'), 'utf8');   // stage P is the interview of a Mendix app
  assert.match(interview, /stage P \(Kickoff\)/); assert.match(interview, /above `mxapps\/`/); assert.match(interview, /trace-seed\.md/);
  for (const f of files(path.join(d, '.claude'))) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /^domains:/m, `${path.relative(d, f)} still has the domains key`);
  assert.equal(JSON.parse(fs.readFileSync(path.join(d, '.claude/mxtox.json'), 'utf8')).domain, 'mendix');
  fs.rmSync(d, { recursive: true, force: true });
});

test('the gate fixer is split: the shared file has no Mendix repair list, the Mendix addendum has it', () => {
  const core = fs.readFileSync(path.join(HARNESS, 'agents/mxtox-gate-fixer.md'), 'utf8');
  const extra = fs.readFileSync(path.join(HARNESS, 'addenda/mendix/agents/mxtox-gate-fixer.md'), 'utf8');
  assert.doesNotMatch(core, MENDIX_WORDS);
  assert.match(core, /\{\{MXTOX\}\} gate/);                              // the generic procedure is still complete: it re-runs the gate
  assert.match(extra, /LAY001/); assert.match(extra, /MXQ-/);
  // every core agent and skill of the harness is free of Mendix words unless it declares the Mendix domain
  const installed = [...files(path.join(HARNESS, 'agents')).filter(f => /[\\/]mxtox-[^\\/]*\.md$/.test(f)), ...files(path.join(HARNESS, 'skills')).filter(f => /[\\/]mxtox-[^\\/]*[\\/]SKILL\.md$/.test(f))];
  assert.ok(installed.length > 15);
  for (const f of installed) {
    const text = fs.readFileSync(f, 'utf8');
    if (domainsOf(text).includes('mendix') || /mendix|widget/i.test(path.basename(f)) || /mendix/i.test(path.basename(path.dirname(f))) || isKnown(f)) continue;
    assert.doesNotMatch(text, MENDIX_WORDS, `${path.relative(HARNESS, f)} is installed for every domain but mentions ${text.match(MENDIX_WORDS)?.[0]}`);
  }
});

test('the domains front matter key decides who gets a file; without it the file is for everyone but Mendix-named ones stay Mendix-only', () => {
  const h = tmp('harness'); const agent = (name, fm, body = 'Do the work.') => put(path.join(h, 'agents', `${name}.md`), `---\nname: ${name}\n${fm}description: d\n---\n${body}\n`);
  agent('mxtox-alpha', 'domains: altair\n'); agent('mxtox-beta', 'domains: [ml, altair]\n'); agent('mxtox-gamma', ''); agent('mxtox-mendix-delta', ''); agent('mxtox-epsilon', 'domains: Mendix, python\n');
  put(path.join(h, 'skills/mxtox-zeta/SKILL.md'), '---\nname: mxtox-zeta\ndomains: ml\n---\nSkill.\n'); put(path.join(h, 'skills/mxtox-mendix-eta/SKILL.md'), '---\nname: mxtox-mendix-eta\n---\nSkill.\n');
  put(path.join(h, 'skills/mxtox-theta/SKILL.md'), '---\nname: mxtox-theta\n---\nSkill.\n');
  put(path.join(h, 'addenda/ml/agents/mxtox-gamma.md'), 'ML-ONLY-TEXT');
  const names = (domain, type = 'generic') => { const d = task(domain); const w = syncHarness({ harnessDir: h, target: d, type, version: 'v', domain }); fs.rmSync(d, { recursive: true, force: true }); return w.filter(f => !/mxtox\.json|layout|quality/i.test(f) && /agents|skills/.test(f)).map(f => path.basename(f.replace(/\/SKILL\.md$/, '')).replace(/\.md$/, '')).sort(); };
  assert.deepEqual(names('altair'), ['mxtox-alpha', 'mxtox-beta', 'mxtox-gamma', 'mxtox-theta']);
  assert.deepEqual(names('ml'), ['mxtox-beta', 'mxtox-gamma', 'mxtox-theta', 'mxtox-zeta']);
  assert.deepEqual(names('python'), ['mxtox-epsilon', 'mxtox-gamma', 'mxtox-theta']);
  assert.deepEqual(names('mendix', 'mendix'), ['mxtox-epsilon', 'mxtox-gamma', 'mxtox-mendix-delta', 'mxtox-mendix-eta', 'mxtox-theta']);
  // an addendum is appended for its own domain only
  const m = task('ml'); syncHarness({ harnessDir: h, target: m, type: 'generic', version: 'v' });
  assert.match(fs.readFileSync(path.join(m, '.claude/agents/mxtox-gamma.md'), 'utf8'), /ML-ONLY-TEXT/);
  const a = task('altair'); syncHarness({ harnessDir: h, target: a, type: 'generic', version: 'v' });
  assert.doesNotMatch(fs.readFileSync(path.join(a, '.claude/agents/mxtox-gamma.md'), 'utf8'), /ML-ONLY-TEXT/);
  assert.deepEqual(domainsOf('---\ndomains: [ML, Altair]\n---\nx'), ['ml', 'altair']); assert.deepEqual(domainsOf('no front matter\ndomains: x'), []);
});

test('a file with an unresolved placeholder is still refused', () => {
  const h = tmp('harness2'); put(path.join(h, 'agents/mxtox-bad.md'), '---\nname: mxtox-bad\n---\nUse {{NOPE}}.\n');
  assert.throws(() => syncHarness({ harnessDir: h, target: task('ml'), type: 'generic', version: 'v' }), /unresolved placeholders: \{\{NOPE\}\}/);
});
