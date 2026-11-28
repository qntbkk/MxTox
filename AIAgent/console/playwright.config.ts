import { defineConfig } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

// Scratch hub + task folder with the FAKE agent (no tokens), isolated LINE/key settings.
const root = path.join(__dirname, 'e2e', '.tmp');
const template = path.resolve(__dirname, '..', 'AgentTemplate');
const task = path.join(root, 'tasks', 'E2ETask');
const data = path.join(root, 'data');

if (!process.env.E2E_FIXTURE_READY) {
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(task, { recursive: true });
  fs.mkdirSync(data, { recursive: true });
  fs.cpSync(template, task, { recursive: true, filter: (src) => !/[\\/](\.agent|node_modules)([\\/]|$)/.test(src.slice(template.length)) });
  fs.mkdirSync(path.join(task, '.agent'), { recursive: true });
  const tj = JSON.parse(fs.readFileSync(path.join(task, 'task.json'), 'utf8').replace(/^﻿/, ''));
  Object.assign(tj, { task_name: 'E2ETask', domain: 'webapp', approve: 'plan-and-delivery', max_euro: 5, web_research: false, learn_to_template: false });
  fs.writeFileSync(path.join(task, 'task.json'), JSON.stringify(tj, null, 2));
  fs.writeFileSync(path.join(task, 'task', '00-TASK.md'), '# Task\n\nA small visitor log web app (end-to-end test of the console).\n');
  const cmd = path.join(task, '.agent', 'fake-claude.cmd');
  fs.writeFileSync(cmd, `@powershell -NoProfile -ExecutionPolicy Bypass -File "${path.join(task, 'script', 'tests', 'fake-claude.ps1')}" %*\r\n`);
  fs.writeFileSync(path.join(task, 'script', 'config.local.json'), JSON.stringify({ claude: cmd, transient_retries: 0, notify_heartbeat_minutes: 0 }, null, 2));
  process.env.E2E_FIXTURE_READY = '1';
}

export const E2E = { root, task, data };

export default defineConfig({
  testDir: './e2e',
  timeout: 240_000,
  expect: { timeout: 90_000 },
  workers: 1,
  reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:3199', viewport: { width: 1440, height: 900 }, screenshot: 'only-on-failure' },
  webServer: {
    command: 'node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3199',
    url: 'http://127.0.0.1:3199/api/tasks',
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      AGENT_HUB: root,
      AGENT_TASK_DIRS: path.join(root, 'tasks'),
      AGENT_DATA_DIR: data,
      AGENT_LLM_API_KEY: 'sk-ant-test-e2e-00000000000000',
      AGENT_FAKE_LOG: path.join(root, 'fake.log'),
      // plan question, plan done, build, verify, UI run 1, UI run 2 (after comments), release
      AGENT_FAKE_PLAN: 'needs,ok,ok,ok,ui,ui,guide',
      NEXT_TELEMETRY_DISABLED: '1',
    },
  },
});
