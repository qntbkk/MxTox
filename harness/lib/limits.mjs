// How many agents may work in parallel on ONE task. Derived from this laptop, overridable by the operator.
import os from 'node:os';

export const HARD_MAX = 8;
/** auto = min(logical cores / 2, free-ish memory / 2 GB, HARD_MAX), at least 1. Each agent is a Claude Code process plus tools (mxcli, mxbuild). */
export function autoLimit(cpus = os.cpus().length, totalMemGb = os.totalmem() / 2 ** 30) {
  const byCpu = Math.floor(cpus / 2);
  const byMem = Math.floor((totalMemGb - 4) / 2); // keep 4 GB for Windows + the app
  return Math.max(1, Math.min(byCpu, byMem, HARD_MAX));
}
/** setting: 'auto' | number. Returns {limit, auto, source}. */
export function resolveLimit(setting, hw = { cpus: os.cpus().length, totalMemGb: os.totalmem() / 2 ** 30 }) {
  const auto = autoLimit(hw.cpus, hw.totalMemGb);
  const n = Number(setting);
  if (setting === undefined || setting === null || setting === 'auto' || !Number.isFinite(n) || n < 1) return { limit: auto, auto, source: 'auto' };
  return { limit: Math.min(Math.floor(n), HARD_MAX), auto, source: 'configured' };
}
export const hardware = () => ({ cpus: os.cpus().length, totalMemGb: Math.round((os.totalmem() / 2 ** 30) * 10) / 10 });

/** Split Mendix work into lanes so agents do not edit the same thing: one lane per module, first lane = shared domain model. */
export function planLanes(modules, limit) {
  const mods = [...new Set(modules.filter(Boolean))];
  if (!mods.length) return [{ lane: 1, owns: ['*'], note: 'single lane' }];
  const n = Math.max(1, Math.min(limit, mods.length));
  const lanes = Array.from({ length: n }, (_, i) => ({ lane: i + 1, owns: [] }));
  mods.forEach((m, i) => lanes[i % n].owns.push(m));
  return lanes;
}
