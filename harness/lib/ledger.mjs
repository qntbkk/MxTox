// Defect and rework ledger: an append-only JSONL file per task / Mendix project. Every gate run, defect and
// rework attempt is a line, so rework is measured (first-pass rate, attempts per stage) instead of guessed.
import fs from 'node:fs';
import path from 'node:path';

export const SEVERITIES = ['blocker', 'high', 'medium', 'low'];

export class Ledger {
  constructor(file) { this.file = file; }
  add(ev) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const row = { at: new Date().toISOString(), ...ev };
    fs.appendFileSync(this.file, JSON.stringify(row) + '\n');
    return row;
  }
  all() {
    let t = ''; try { t = fs.readFileSync(this.file, 'utf8'); } catch { return []; }
    return t.split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  }
  nextDefectId() { return 'DEF-' + String(this.all().filter(e => e.type === 'defect-open').length + 1).padStart(3, '0'); }
  openDefect({ text, severity = 'medium', stage = '', req = '' }) {
    if (!SEVERITIES.includes(severity)) throw new Error(`severity must be one of ${SEVERITIES.join(', ')}`);
    if (!text) throw new Error('A defect needs a text.');
    const id = this.nextDefectId(); this.add({ type: 'defect-open', id, text, severity, stage, req }); return id;
  }
  closeDefect(id, { fix = '', test = '' } = {}) {
    const d = this.defects().find(x => x.id === id); if (!d) throw new Error(`Unknown defect ${id}`);
    if (d.status === 'closed') throw new Error(`${id} is already closed.`);
    if (!test) throw new Error('Closing a defect needs the regression test that now covers it (--test <path or name>).');
    this.add({ type: 'defect-close', id, fix, test }); return id;
  }
  defects() {
    const map = new Map();
    for (const e of this.all()) {
      if (e.type === 'defect-open') map.set(e.id, { id: e.id, text: e.text, severity: e.severity, stage: e.stage, req: e.req, status: 'open', openedAt: e.at });
      else if (e.type === 'defect-close' && map.has(e.id)) Object.assign(map.get(e.id), { status: 'closed', closedAt: e.at, fix: e.fix, test: e.test });
    }
    return [...map.values()];
  }
  openDefects(severities = ['blocker', 'high']) { return this.defects().filter(d => d.status === 'open' && severities.includes(d.severity)); }
  /** Rework metrics from the gate events. */
  summary() {
    const gates = this.all().filter(e => e.type === 'gate'); const stages = {};
    for (const g of gates) {
      const s = (stages[g.stage] ||= { runs: 0, fails: 0, passes: 0, firstPass: null, rules: {} });
      s.runs++; if (g.status === 'PASS') s.passes++; else s.fails++;
      if (s.firstPass === null) s.firstPass = g.status === 'PASS';
      for (const r of g.rules || []) s.rules[r] = (s.rules[r] || 0) + 1;
    }
    const totalRuns = gates.length, fails = gates.filter(g => g.status !== 'PASS').length;
    const defects = this.defects();
    return { gateRuns: totalRuns, gateFails: fails, reworkRate: totalRuns ? +(fails / totalRuns).toFixed(2) : 0,
      firstPassStages: Object.values(stages).filter(s => s.firstPass).length, stages: Object.keys(stages).length, perStage: stages,
      defects: { open: defects.filter(d => d.status === 'open').length, closed: defects.filter(d => d.status === 'closed').length }, openList: defects.filter(d => d.status === 'open') };
  }
}
