// Mendix model quality, measured on the model itself (not on the MDL scripts that built it):
//  - selected `mxcli lint` rules fail the gate even though mxcli reports them as warnings (N+1 work in loops, swallowed
//    errors, overlapping or escaped activities, microflows too long or too complex, form inputs outside a layout grid);
//  - every microflow, nanoflow and domain model of the app's own modules must be laid out (`mxcli layout ... --dry-run`
//    reports nothing to move). `mxtox layout` fixes that, and `mxtox exec` runs it after every successful write;
//  - widgetUsage() reads which widget types the app's pages use from mxcli's catalog (filled by `mxcli lint`).
// Marketplace and System modules are never judged: they are not the builder's code.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
export const LINT_RULES_DIR = path.join(here, '..', 'lint-rules');

/** mxcli lint rules that fail the MxTox gate, with the fix the builder should apply. */
export const GATE_RULES = {
  MXTOX001: 'Retrieve the list once before the loop and use Find/Filter, aggregate with XPath/OQL, or commit a list once after the loop.',
  CONV011: 'Collect the objects in a list inside the loop and commit the list once after the loop.',
  CONV014: 'Do not swallow errors with "Continue": use a custom error handler that logs and shows a message.',
  MPR008: 'Activities overlap on the canvas. Run `mxtox layout` (or remove hand-written @position values).',
  MPR011: 'An activity sits outside the loop box that holds it. Run `mxtox layout`.',
  QUAL001: 'Split the decision logic into sub-microflows (SUB_) so each flow stays readable (McCabe <= 10).',
  QUAL003: 'Split the microflow into named sub-microflows (SUB_) of one responsibility each (<= 25 activities).',
  MPR010: 'Put the data view inputs in a layout grid (or use a form layout snippet) so labels and inputs align.',
};
/** Reported back to the builder with the gate findings, but they do not fail the gate. */
export const ADVICE_RULES = new Set(['CONV009', 'CONV021', 'MPR003', 'CONV020', 'QUAL004']);

const defaultRun = (exe, args, cwd, timeout = 600000) => {
  try { return { code: 0, out: execFileSync(exe, args, { cwd, encoding: 'utf8', timeout, windowsHide: true, maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }) }; }
  catch (e) { return { code: e.status ?? 1, out: String(e.stdout || '') + String(e.stderr || e.message) }; }
};
const F = (rule, message, file = '', severity = 'error') => ({ rule, severity, file, message });
const jsonPart = (text) => { const i = text.search(/[[{]/); if (i < 0) throw new Error('no JSON in mxcli output'); return JSON.parse(text.slice(i)); };

export function findMprIn(root) { try { const f = fs.readdirSync(root).find(x => x.endsWith('.mpr')); return f ? path.join(root, f) : ''; } catch { return ''; } }

/** The app's own modules (not System, not Marketplace). Returns null when mxcli cannot list them. */
export function userModules({ mxcli, mpr, run = defaultRun }) {
  const r = run(mxcli, ['show', 'modules', '-p', mpr, '--json', '-q'], path.dirname(mpr), 120000);
  if (r.code !== 0) return null;
  try {
    return jsonPart(r.out).filter(m => m && m.Module && m.Module !== 'System' && !/^marketplace/i.test(String(m.Source || ''))).map(m => String(m.Module));
  } catch { return null; }
}

/** Lint findings of the app's own modules from parsed `mxcli lint --format json` violations: gate rules as errors,
 *  advice rules as warnings. */
export function qualityFromViolations(violations, modules) {
  const own = modules ? new Set(modules) : null; const seen = new Set(); const out = [];
  for (const v of violations || []) {
    if (own && v.module && !own.has(v.module)) continue;
    // One-off demo data loaders (names containing "Seed") may commit in a loop: advice, not a gate failure.
    const seed = v.ruleId === 'CONV011' && /Seed/.test(String(v.document || ''));
    const gate = v.ruleId in GATE_RULES && !seed; if (!gate && !ADVICE_RULES.has(v.ruleId) && !seed) continue;
    const where = [v.module, v.document].filter(Boolean).join('.');
    const key = `${v.ruleId}|${where}|${v.message}`; if (seen.has(key)) continue; seen.add(key);
    out.push(F(`MXQ-${v.ruleId}`, `${String(v.message).slice(0, 300)} Fix: ${GATE_RULES[v.ruleId] || v.suggestion || 'see mxcli lint'}`, where, gate ? 'error' : 'warn'));
  }
  return out;
}

const RULE_FILE = /^mxtox\d+_.*\.star$/;
const ownRules = () => { try { return fs.readdirSync(LINT_RULES_DIR).filter(f => RULE_FILE.test(f)); } catch { return []; } };

/** Removes MxTox rule copies from <project>/.claude/lint-rules. The rules must never stay there: the upstream toolkit's
 *  lint ratchet (bin/lint-gate.sh) counts every rule mxcli loads, so a rule it has no baseline for looks like a rise and
 *  would make the toolkit refuse an unrelated model write. */
export function removeTransientRules(project) {
  const dir = path.join(project, '.claude', 'lint-rules'); const removed = [];
  for (const f of ownRules()) { const p = path.join(dir, f); try { if (fs.readFileSync(p, 'utf8').includes('RULE_ID = "MXTOX')) { fs.unlinkSync(p); removed.push(f); } } catch { /* not there */ } }
  return removed;
}

/** Runs fn with the MxTox Starlark rules present in <project>/.claude/lint-rules (where mxcli loads them), then removes
 *  them again, so only MxTox's own lint runs see them. */
export function withMxtoxRules(project, fn) {
  const dir = path.join(project, '.claude', 'lint-rules'); const added = [];
  try {
    if (fs.existsSync(project)) for (const f of ownRules()) {
      const p = path.join(dir, f); if (fs.existsSync(p)) continue;
      fs.mkdirSync(dir, { recursive: true }); fs.copyFileSync(path.join(LINT_RULES_DIR, f), p); added.push(p);
    }
    return fn();
  } finally { for (const p of added) fs.rmSync(p, { force: true }); }
}

/** Runs `mxcli lint --format json` with the MxTox rules; returns the parsed result or null (then `out` holds the raw text). */
export function lintJson({ mxcli, mpr, run = defaultRun }) {
  const r = fs.existsSync(mpr) ? withMxtoxRules(path.dirname(mpr), () => run(mxcli, ['lint', '-p', mpr, '--format', 'json', '-q'], path.dirname(mpr)))
    : run(mxcli, ['lint', '-p', mpr, '--format', 'json', '-q'], path.dirname(mpr));
  try { return { code: r.code, out: r.out, data: jsonPart(r.out) }; } catch { return { code: r.code, out: r.out, data: null }; }
}

export function qualityFindings({ mxcli, mpr, modules, run = defaultRun }) {
  const r = lintJson({ mxcli, mpr, run });
  if (!r.data) return [F('MXQ000', `mxcli lint --format json gave no readable result (exit ${r.code}): ${r.out.split(/\r?\n/).filter(Boolean).slice(0, 3).join(' | ').slice(0, 300)}`, path.basename(mpr))];
  return qualityFromViolations(r.data.violations, modules);
}

const parseMoves = (text) => text.split(/\r?\n/).map(l => l.trim()).filter(l => /would (?:move|change)/i.test(l) && !/^Dry run:/i.test(l) && !/@mxcli-layout/i.test(l));
const parseCount = (text, noun) => { const m = text.match(new RegExp(`Dry run:\\s*(\\d+)\\s+${noun}`, 'i')); return m ? Number(m[1]) : null; };

/** Flows and domain models of the given modules that are not laid out. */
export function layoutFindings({ mxcli, mpr, modules, run = defaultRun }) {
  if (!modules?.length) return [];
  const out = []; const mods = modules.flatMap(m => ['--module', m]); const cwd = path.dirname(mpr);
  const flows = run(mxcli, ['layout', 'flows', '-p', mpr, ...mods, '--dry-run', '-q'], cwd);
  const nFlows = parseCount(flows.out, 'flows?');
  if (nFlows === null) out.push(F('LAY000', `mxcli layout flows --dry-run gave no result (exit ${flows.code}): ${flows.out.trim().split(/\r?\n/).slice(-2).join(' | ').slice(0, 300)}`, path.basename(mpr), 'warn'));
  else if (nFlows > 0) out.push(F('LAY001', `${nFlows} microflow(s)/nanoflow(s) are not laid out, so lines cross and the flow is hard to read: ${parseMoves(flows.out).map(l => l.split(':')[0]).slice(0, 12).join(', ')}. Run \`mxtox layout\` (it runs mxcli layout flows) and do not write @position by hand.`, path.basename(mpr)));
  const dm = run(mxcli, ['layout', '-p', mpr, ...mods, '--dry-run', '-q'], cwd);
  const nEnt = parseCount(dm.out, 'entit(?:y|ies)');
  if (nEnt === null) out.push(F('LAY000', `mxcli layout --dry-run gave no result (exit ${dm.code}).`, path.basename(mpr), 'warn'));
  else if (nEnt > 0) out.push(F('LAY002', `${nEnt} entities of the domain model are not laid out (association lines cross). Run \`mxtox layout\`.`, path.basename(mpr)));
  return out;
}

/** Modules a script writes to: qualified names Module.Name or Module."Name" in CREATE/ALTER statements. */
export function modulesInScript(text, known) {
  const found = new Set();
  for (const m of text.matchAll(/\b(?:create|alter)\b[^;]*?\b([A-Za-z][A-Za-z0-9_]*)\s*\.\s*"?[A-Za-z_]/gi)) found.add(m[1]);
  return known ? [...found].filter(x => known.includes(x)) : [...found];
}

/** Lays out flows and domain models of the modules (default: all own modules). Only positions change. Nothing is
 *  committed: like the toolkit's exec wrapper, the change stays in the working tree for the builder's next model commit. */
export function applyLayout({ project, mxcli, modules, run = defaultRun }) {
  const mpr = findMprIn(project); const notes = [];
  if (!mxcli || !fs.existsSync(mxcli) || !mpr) return { ok: false, notes: ['mxcli or the .mpr is missing'] };
  const mods = modules?.length ? modules : userModules({ mxcli, mpr, run }) || [];
  if (!mods.length) return { ok: true, modules: [], notes: ['no own modules to lay out'] };
  const args = mods.flatMap(m => ['--module', m]);
  const flows = run(mxcli, ['layout', 'flows', '-p', mpr, ...args, '-q'], project);
  const dm = run(mxcli, ['layout', '-p', mpr, ...args, '-q'], project);
  if (flows.code !== 0) notes.push('layout flows: ' + flows.out.trim().split(/\r?\n/).slice(-1)[0]);
  if (dm.code !== 0) notes.push('layout: ' + dm.out.trim().split(/\r?\n/).slice(-1)[0]);
  return { ok: flows.code === 0 && dm.code === 0, modules: mods, notes };
}

/** All model-quality findings for a gate: lint rules + layout. */
export function modelQuality({ root, mxcli, mpr, run = defaultRun }) {
  if (!mxcli) return [];
  const file = mpr || findMprIn(root); if (!file) return [];
  const modules = userModules({ mxcli, mpr: file, run });
  return [...qualityFindings({ mxcli, mpr: file, modules, run }), ...layoutFindings({ mxcli, mpr: file, modules: modules || [], run })];
}

/** Widget types used on the pages and snippets of the app's own modules, from mxcli's catalog (.mxcli/catalog.db, filled
 *  by a full `mxcli lint`). Returns null when the catalog or node:sqlite is unavailable. */
export function widgetUsage(root, modules) {
  const db = path.join(root, '.mxcli', 'catalog.db'); if (!fs.existsSync(db)) return null;
  let sqlite; try { sqlite = createRequire(import.meta.url)('node:sqlite'); } catch { return null; }
  const conn = new sqlite.DatabaseSync(db, { readOnly: true });
  try {
    const rows = conn.prepare('SELECT DISTINCT WidgetType AS t, ModuleName AS m FROM widgets').all();
    const own = modules ? new Set(modules) : null;
    return new Set(rows.filter(r => !own || own.has(r.m)).map(r => String(r.t)));
  } catch { return null; } finally { conn.close(); }
}

/** Installs (only when the project has none) the layout style into <project>/.claude/. The MxTox lint rules are not
 *  installed: they are added for MxTox's own lint runs only (withMxtoxRules). */
export function installQualityFiles(target) {
  const written = [];
  removeTransientRules(target);
  const cfg = path.join(target, '.claude', 'layout-config.yaml');
  const beside = fs.existsSync(target) && fs.readdirSync(target).includes('layout-config.yaml');
  if (!fs.existsSync(cfg) && !beside) { fs.mkdirSync(path.dirname(cfg), { recursive: true }); fs.copyFileSync(path.join(LINT_RULES_DIR, 'layout-config.yaml'), cfg); written.push('.claude/layout-config.yaml'); }
  return written;
}
