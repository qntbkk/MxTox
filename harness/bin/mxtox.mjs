#!/usr/bin/env node
// MxTox harness CLI (Node 18+, no dependencies).
//   node harness/bin/mxtox.mjs trace <requirementsDir> [evidenceDir...]   accuracy gate: exit 0 PASS, 1 FAIL, 2 PENDING
//   node harness/bin/mxtox.mjs limits [auto|N]                            parallel agent limit for this PC
//   node harness/bin/mxtox.mjs lanes <limit> <Module...>                  split modules into lanes
//   node harness/bin/mxtox.mjs learn [--budget N] [--data DIR]            search GitHub (token: env MXTOX_GITHUB_TOKEN)
//   node harness/bin/mxtox.mjs proposals [--data DIR] | approve|skip <id> [--data DIR]
//   node harness/bin/mxtox.mjs release <major|minor|patch> [--dry] "note" ["note"...]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { traceCheck, renderReport } from '../lib/trace.mjs';
import { resolveLimit, hardware, planLanes } from '../lib/limits.mjs';
import { learn, LearnStore } from '../lib/learn.mjs';
import { release, tryPush } from '../lib/release.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const [cmd, ...rest] = process.argv.slice(2);
const flag = (name, def) => { const i = rest.indexOf(name); if (i < 0) return def; const v = rest[i + 1]; rest.splice(i, 2); return v; };
const bool = (name) => { const i = rest.indexOf(name); if (i < 0) return false; rest.splice(i, 1); return true; };
const dataDir = () => path.resolve(flag('--data', path.join(root, 'harness', 'learn-data')));
const print = (o) => console.log(typeof o === 'string' ? o : JSON.stringify(o, null, 2));

switch (cmd) {
  case 'trace': {
    const [req, ...ev] = rest; if (!req) { console.error('usage: trace <requirementsDir> [evidenceDir...]'); process.exit(64); }
    const r = traceCheck(path.resolve(req), ev.map(e => path.resolve(e))); process.stdout.write(renderReport(r));
    process.exit(r.status === 'PASS' ? 0 : r.status === 'PENDING' ? 2 : 1);
  }
  case 'limits': print({ ...resolveLimit(rest[0]), hardware: hardware() }); break;
  case 'lanes': print(planLanes(rest.slice(1), Number(rest[0]) || 1)); break;
  case 'learn': {
    const budget = Number(flag('--budget', 40000)); const store = new LearnStore(dataDir());
    print(await learn({ store, token: process.env.MXTOX_GITHUB_TOKEN || '', budgetTokens: budget })); break;
  }
  case 'proposals': { const store = new LearnStore(dataDir()); print(store.proposals().map(({ excerpt, ...p }) => p)); break; }
  case 'approve': case 'skip': { const store = new LearnStore(dataDir()); print(store.setStatus(rest[0], cmd === 'approve' ? 'approved' : 'skipped')); break; }
  case 'release': {
    const dry = bool('--dry'); const [kind, ...notes] = rest; const r = release(root, kind, notes, { dryRun: dry });
    print(dry ? r : { ...r, push: tryPush(root) }); break;
  }
  case 'version': print(fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim()); break;
  default: console.error(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 9).join('\n')); process.exit(64);
}
