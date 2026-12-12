import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const upstreamMode = () => process.env.MXA_MENDIX_TOOLKIT_MODE === 'upstream';

// The toolkit evaluates every stage on each call (minutes on a busy PC); a timeout must not look like a toolkit verdict.
export function toolkitCommand(script, project, args, timeout = 600000) {
  const bash = process.env.MXA_MENDIX_BASH;
  if (!bash || !fs.existsSync(script)) return { code: null, text: 'The pinned upstream toolkit or Git Bash is missing.' };
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(?:ANTHROPIC_|AGENT_LLM_|ICX_LLM_|MXTOX_LLM_|MENDIX_PAT$|MXTK_|BASH_ENV$|ENV$|SKIP_LINT$|ALLOW_UNVERIFIED$|PROJECT_ROOT$|MPR_FILE$)/i.test(key)) delete env[key];
  }
  Object.assign(env, { MXTK_NO_FETCH: '1', MXTK_NO_INSTALL: '1', MXTK_LINT_GATE: 'hard', ALLOW_UNVERIFIED: '0', GIT_TERMINAL_PROMPT: '0', LANG: 'C.UTF-8' });
  const child = spawnSync(bash, ['--noprofile', '--norc', script.replaceAll('\\', '/'), ...args], {
    cwd: project, env, windowsHide: true, encoding: 'utf8', maxBuffer: 6 * 1024 * 1024, timeout, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const timedOut = child.error?.code === 'ETIMEDOUT' ? Math.round(timeout / 60000) : 0;
  return { code: child.status, timedOut, text: [child.stdout, child.stderr, child.error?.message].filter(Boolean).join('\n').replace(/\x1b\[[0-9;]*m/g, '') };
}

export function interpretToolkitGate(stage, result) {
  const verdict = result.text.split(/\r?\n/).map(line => line.trim()).find(line => line.startsWith(`Stage ${stage} (`));
  const match = verdict?.match(/\): (PASS|FAIL|PENDING|MANUAL|WAIVED)\b.*? — (.*)$/);
  const surfaced = match?.[1];
  if (result.timedOut) return { status: 'ERROR', detail: `The toolkit check was stopped after ${result.timedOut} min, before it reported stage ${stage} (the PC was busy or asleep). Run the gate again.` };
  const status = stage === 'build-ready' ? (result.code === 0 && /^BUILD-READY: PASS\b/m.test(result.text) ? 'PASS' : 'FAIL') : surfaced;
  const last = result.text.split(/\r?\n/).filter(line => /(?:blocked|build-ready:|error:|fault|cannot)/i.test(line)).slice(-4).join(' ').slice(0, 620);
  const detail = status === 'PASS' && result.code !== 0 ? last || match?.[2] : match?.[2] || last || result.text.trim().slice(-620);
  if (status === 'PASS' && result.code === 0) return { status, detail: detail || 'Verified by the toolkit.' };
  // Upstream intentionally leaves Stage 5 manual. MxTox still requires the model write, lint and module reviews.
  if (stage === '5' && result.code === 2 && status === 'MANUAL' && !/never looked at/i.test(detail)) return { status: 'MANUAL', detail };
  if (!status || result.code === null) return { status: 'ERROR', detail: detail || 'The toolkit did not report a stage result.' };
  return { status: ['PASS', 'MANUAL'].includes(status) ? 'FAIL' : status, detail: detail || `Toolkit exited ${result.code}.` };
}

export function toolkitGate(project, stage, run = toolkitCommand) {
  const folder = process.env.MXA_MENDIX_TOOLKIT;
  if (!folder) return { status: 'ERROR', detail: 'The pinned upstream checkout is unavailable.' };
  const script = path.join(folder, 'bin/gate-check.sh');
  const target = stage === 'D' || stage === 'E' || /^[DE]\d+$/.test(stage) ? '6' : stage;
  return interpretToolkitGate(target, run(script, project, ['--no-html', project.replaceAll('\\', '/'), target]));
}
