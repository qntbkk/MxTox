// Server-only helpers: find task folders, read their state, start/stop the PowerShell engine,
// pass answers. The console never runs arbitrary commands: only the whitelisted AGENT.ps1 actions.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import type { Ask, Deliverable, LogChunk, Screen, Stage, TaskDetail, TaskPhase, TaskSummary } from './types';

export const HUB = path.resolve(process.env.AGENT_HUB || path.join(process.cwd(), '..'));
const EXTRA_TASK_DIRS = (process.env.AGENT_TASK_DIRS || 'C:\\AgentTasks').split(';').filter(Boolean);

export const ACTIONS: Record<string, string[]> = {
  run: ['-Run'],
  hold: ['-Hold'],
};

const STAGE_NAMES: Record<string, string> = { P: 'Plan', B: 'Build', V: 'Verify', U: 'UI test', G: 'Release', M: 'Memory' };

function readJson<T = any>(file: string): T | null {
  try {
    const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    return raw.trim() ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function asArray<T>(v: T | T[] | null | undefined): T[] {
  if (v === null || v === undefined) return [];
  return Array.isArray(v) ? v : [v];
}

function isAlive(pid: number): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e: any) {
    return e?.code === 'EPERM';
  }
}

/** All task folders: the hub registry plus folders with AGENT.ps1 in the default task directories. */
export function listTaskFolders(): { id: string; path: string }[] {
  const seen = new Map<string, string>();
  for (const r of asArray(readJson<any>(path.join(HUB, '.hub', 'registry.json')))) {
    if (r?.path && fs.existsSync(path.join(r.path, 'AGENT.ps1'))) seen.set(path.resolve(r.path).toLowerCase(), path.resolve(r.path));
  }
  for (const dir of EXTRA_TASK_DIRS) {
    if (!fs.existsSync(dir)) continue;
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, d.name);
      if (d.isDirectory() && fs.existsSync(path.join(p, 'AGENT.ps1')) && fs.existsSync(path.join(p, 'task.json'))) seen.set(p.toLowerCase(), p);
    }
  }
  const out: { id: string; path: string }[] = [];
  const used = new Set<string>();
  for (const p of seen.values()) {
    let id = path.basename(p);
    let n = 2;
    while (used.has(id.toLowerCase())) id = `${path.basename(p)}-${n++}`;
    used.add(id.toLowerCase());
    out.push({ id, path: p });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export function resolveTask(id: string): string | null {
  const t = listTaskFolders().find((x) => x.id.toLowerCase() === String(id).toLowerCase());
  return t ? t.path : null;
}

function rate(taskPath: string): number {
  const local = readJson<any>(path.join(taskPath, 'script', 'config.local.json'));
  const example = readJson<any>(path.join(taskPath, 'script', 'config.example.json'));
  const r = Number(local?.usd_to_eur ?? example?.usd_to_eur ?? 0.87);
  return r > 0 ? r : 0.87;
}

function runInfo(taskPath: string): { running: boolean; action: string; pid: number } {
  const r = readJson<any>(path.join(taskPath, '.agent', 'web-run.json'));
  const pid = Number(r?.pid || 0);
  const running = !!r && r.state === 'running' && isAlive(pid);
  return { running, action: running ? String(r.action || '') : '', pid };
}

function readAsk(taskPath: string): Ask | null {
  const a = readJson<any>(path.join(taskPath, '.agent', 'ask.json'));
  if (!a?.id) return null;
  return {
    id: String(a.id), created: String(a.created || ''), kind: (a.kind || 'text') as Ask['kind'], stage: String(a.stage || ''),
    text: String(a.text || ''), hint: String(a.hint || ''), questions: asArray<string>(a.questions).map(String),
    screens: asArray<any>(a.screens).filter((s) => s?.path).map((s) => ({ path: String(s.path), title: String(s.title || '') })),
    summary: String(a.summary || ''), error: String(a.error || ''),
  };
}

function phaseOf(stages: Stage[], running: boolean, ask: Ask | null, closed: string): { phase: TaskPhase; text: string } {
  if (running && ask) {
    const what: Record<string, string> = {
      questions: 'Questions for you', review: 'Review needed', 'ui-review': 'UI screenshots to review', release: 'Release to approve',
      pause: 'Paused: decision needed', 'stage-paused': 'Paused: decision needed', hold: 'Released: waiting for your feedback', text: 'Waiting for your reply',
    };
    return { phase: 'waiting', text: what[ask.kind] || 'Waiting for you' };
  }
  if (running) {
    const cur = stages.find((s) => s.status === 'running');
    return { phase: 'working', text: cur ? `Working: ${cur.name}` : 'Working' };
  }
  if (closed) return { phase: 'closed', text: 'Closed' };
  const g = stages.find((s) => s.id === 'G');
  const main = stages.filter((s) => ['P', 'B', 'V', 'U', 'G'].includes(s.id));
  if (g && g.status === 'approved') return { phase: 'released', text: 'Released (open session ended)' };
  if (!main.length || main.every((s) => s.status === 'not_started')) return { phase: 'not_started', text: 'Not started' };
  const stuck = stages.find((s) => ['running', 'paused', 'needs_input', 'review'].includes(s.status));
  if (stuck) {
    const why: Record<string, string> = { running: 'interrupted', paused: 'paused', needs_input: 'questions open', review: 'review open' };
    const reason: Record<string, string> = { noresult: 'no result file', interrupted: 'interrupted', budget: 'step budget used', totalcap: 'budget used up', ratelimit: 'rate limit', transient: 'network problem', blocked: 'blocked', auth: 'API key rejected', credit: 'credit exhausted' };
    const r = stuck.status === 'paused' && stuck.pauseReason ? reason[stuck.pauseReason] || stuck.pauseReason : (why[stuck.status] || stuck.status);
    return { phase: 'paused', text: `Stopped in ${stuck.name}: ${r}` };
  }
  return { phase: 'stopped', text: 'Stopped' };
}

export function readSummary(id: string, taskPath: string): TaskSummary {
  const task = readJson<any>(path.join(taskPath, 'task.json')) || {};
  const state = readJson<any>(path.join(taskPath, '.agent', 'state.json'));
  const r = rate(taskPath);
  const stages: Stage[] = asArray<any>(state?.stages).map((s) => ({
    id: String(s.id), name: STAGE_NAMES[s.id] || String(s.name || s.id), status: String(s.status || 'not_started'),
    runs: Number(s.runs || 0), costEur: Math.round(Number(s.cost_usd || 0) * r * 100) / 100,
    summary: String(s.summary || ''), pauseReason: String(s.pause_reason || ''),
  }));
  const ri = runInfo(taskPath);
  const ask = ri.running ? readAsk(taskPath) : null;
  const closed = String(state?.closed || '');
  const ph = phaseOf(stages, ri.running, ask, closed);
  return {
    id, name: String(task.task_name || id), path: taskPath, domain: String(task.domain || 'auto'),
    phase: ph.phase, phaseText: ph.text, running: ri.running, runningAction: ri.action, ask, stages,
    spentEur: Math.round(Number(state?.total_cost_usd || 0) * r * 100) / 100,
    budgetEur: Number(state?.max_total_eur ?? task.max_euro ?? 0), updated: String(state?.updated || ''), closed,
  };
}

function screensOf(taskPath: string, rel: string): Screen[] {
  const dir = path.join(taskPath, rel);
  const manifest = asArray<any>(readJson<any>(path.join(dir, 'manifest.json')));
  const out = manifest.filter((m) => m?.file && fs.existsSync(path.join(dir, m.file)))
    .map((m) => ({ path: `${rel}/${m.file}`.replace(/\\/g, '/'), title: String(m.title || m.file) }));
  if (out.length || !fs.existsSync(dir)) return out;
  return fs.readdirSync(dir).filter((f) => /\.(png|jpe?g)$/i.test(f)).sort().map((f) => ({ path: `${rel}/${f}`, title: f }));
}

function approvedRun(taskPath: string): string {
  try {
    const t = fs.readFileSync(path.join(taskPath, 'screens', 'APPROVED.md'), 'utf8');
    const m = t.match(/Run:\s*(screens\/run-\d+)/);
    if (m) return m[1];
  } catch { /* none approved */ }
  const runs = fs.existsSync(path.join(taskPath, 'screens'))
    ? fs.readdirSync(path.join(taskPath, 'screens')).filter((d) => /^run-\d+$/.test(d)).sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)))
    : [];
  return runs.length ? `screens/${runs[runs.length - 1]}` : '';
}

export function readDetail(id: string, taskPath: string): TaskDetail {
  const sum = readSummary(id, taskPath);
  let events: TaskDetail['events'] = [];
  try {
    const lines = fs.readFileSync(path.join(taskPath, '.agent', 'events.jsonl'), 'utf8').split('\n').filter(Boolean).slice(-60);
    events = lines.map((l) => { try { const o = JSON.parse(l.replace(/^\uFEFF/, '')); return { t: String(o.t), text: String(o.text), kind: String(o.kind || 'info') }; } catch { return null; } })
      .filter(Boolean).reverse() as TaskDetail['events'];
  } catch { /* no events yet */ }
  const d = (label: string, rel: string, kind: Deliverable['kind']): Deliverable => ({ label, path: rel, exists: fs.existsSync(path.join(taskPath, rel)), kind });
  const deliverables = [
    d('Launcher (START.ps1)', 'START.ps1', 'script'),
    d('User guide (HTML)', 'USER-GUIDE.html', 'html'),
    d('User guide (Markdown)', 'USER-GUIDE.md', 'doc'),
    d('Final acceptance test', 'release/FINAL-TEST.md', 'doc'),
    d('Release notes', 'release/RELEASE-NOTES.md', 'doc'),
    d('Delivery notes', 'DELIVERY.md', 'doc'),
    d('Plan', 'memory/PLAN.md', 'doc'),
    d('Cost report', 'COST-REPORT.md', 'doc'),
  ];
  const ar = approvedRun(taskPath);
  let taskText = '';
  try { taskText = fs.readFileSync(path.join(taskPath, 'task', '00-TASK.md'), 'utf8').slice(0, 4000); } catch { /* none */ }
  return { ...sum, events, deliverables, approvedScreens: ar ? screensOf(taskPath, ar) : [], releaseScreens: screensOf(taskPath, 'release/screens'), taskText };
}

/** Start a whitelisted AGENT.ps1 action in the background with -Web; output goes to .agent\console.log. */
export function startAction(taskPath: string, action: string): { ok: boolean; message: string } {
  const args = ACTIONS[action];
  if (!args) return { ok: false, message: `Unknown action ${action}` };
  if (runInfo(taskPath).running) return { ok: false, message: 'The agent is already running for this task.' };
  const agentDir = path.join(taskPath, '.agent');
  fs.mkdirSync(agentDir, { recursive: true });
  for (const f of ['ask.json', 'answer.json']) { try { fs.rmSync(path.join(agentDir, f)); } catch { /* none */ } }
  const logFile = path.join(agentDir, 'console.log');
  fs.appendFileSync(logFile, `\n===== ${new Date().toISOString()}  console: ${action} =====\n`);
  const out = fs.openSync(logFile, 'a');
  const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(taskPath, 'AGENT.ps1'), ...args, '-Web'], {
    // Not detached: Windows PowerShell 5.1 exits silently without a console. Children are not in a job object,
    // so agents keep running when the console server stops (Console.ps1 -Stop kills only the server).
    cwd: taskPath, windowsHide: true, stdio: ['ignore', out, out], env: { ...process.env, NO_COLOR: '1' },
  });
  child.on('exit', (code) => {
    const f = path.join(agentDir, 'web-run.json');
    const cur = readJson<any>(f);
    if (cur && cur.pid === child.pid) fs.writeFileSync(f, JSON.stringify({ ...cur, state: 'exited', exitCode: code, ended: new Date().toISOString() }, null, 2));
  });
  child.unref();
  fs.closeSync(out);
  fs.writeFileSync(path.join(agentDir, 'web-run.json'), JSON.stringify({ pid: child.pid, action, state: 'running', started: new Date().toISOString() }, null, 2));
  return { ok: true, message: `Started ${action}.` };
}

export function stopAction(taskPath: string): Promise<{ ok: boolean; message: string }> {
  const ri = runInfo(taskPath);
  return new Promise((resolve) => {
    if (!ri.running) return resolve({ ok: true, message: 'Nothing is running.' });
    execFile('taskkill', ['/PID', String(ri.pid), '/T', '/F'], { windowsHide: true }, () => {
      const f = path.join(taskPath, '.agent', 'web-run.json');
      const cur = readJson<any>(f) || {};
      fs.writeFileSync(f, JSON.stringify({ ...cur, state: 'stopped', ended: new Date().toISOString() }, null, 2));
      try { fs.rmSync(path.join(taskPath, '.agent', 'ask.json')); } catch { /* none */ }
      fs.appendFileSync(path.join(taskPath, '.agent', 'console.log'), `\n===== ${new Date().toISOString()}  stopped from the console =====\n`);
      resolve({ ok: true, message: 'Stopped. Run again to continue where it stopped.' });
    });
  });
}

export function writeAnswer(taskPath: string, askId: string, text: string): { ok: boolean; message: string } {
  const ask = readAsk(taskPath);
  if (!ask) return { ok: false, message: 'The agent is not waiting for an answer anymore.' };
  if (ask.id !== askId) return { ok: false, message: 'This question was already answered or replaced; the page will refresh.' };
  const t = String(text || '').trim();
  if (!t) return { ok: false, message: 'Empty answer.' };
  if (t.length > 20000) return { ok: false, message: 'Answer too long.' };
  const f = path.join(taskPath, '.agent', 'answer.json');
  fs.writeFileSync(f + '.tmp', JSON.stringify({ id: askId, text: t, at: new Date().toISOString(), via: 'web' }));
  fs.renameSync(f + '.tmp', f);
  return { ok: true, message: 'Sent.' };
}

export function readLog(taskPath: string, offset: number): LogChunk {
  const f = path.join(taskPath, '.agent', 'console.log');
  if (!fs.existsSync(f)) return { text: '', offset: 0, size: 0 };
  const size = fs.statSync(f).size;
  let start = offset >= 0 && offset <= size ? offset : Math.max(0, size - 64 * 1024);
  if (size - start > 256 * 1024) start = size - 256 * 1024;
  const fd = fs.openSync(f, 'r');
  try {
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    // eslint-disable-next-line no-control-regex
    const text = buf.toString('utf8').replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').replace(/\r/g, '');
    return { text, offset: size, size };
  } finally {
    fs.closeSync(fd);
  }
}

const TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.html': 'text/html; charset=utf-8',
  '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8',
  '.ps1': 'text/plain; charset=utf-8', '.json': 'application/json; charset=utf-8',
};

/** A file inside the task folder (deliverables, screenshots). Refuses anything outside it or secrets. */
export function taskFile(taskPath: string, rel: string): { file: string; type: string } | null {
  if (!rel || rel.includes('\0')) return null;
  const file = path.resolve(taskPath, rel);
  const root = path.resolve(taskPath) + path.sep;
  if (!file.startsWith(root)) return null;
  const lower = file.toLowerCase();
  if (lower.includes(`${path.sep}node_modules${path.sep}`) || lower.includes(`${path.sep}.venv${path.sep}`) || /\.env$|config\.local\.json$|\.dat$/.test(lower)) return null;
  const type = TYPES[path.extname(lower)];
  if (!type || !fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  return { file, type };
}
