import { test, expect, Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { E2E } from '../playwright.config';

const shots = path.join(__dirname, '..', 'test-results', 'screens');
fs.mkdirSync(shots, { recursive: true });
const snap = (page: Page, name: string) => page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });

async function waitForAsk(page: Page, kind: string) {
  const panel = page.getByTestId('ask-panel');
  await expect(panel).toHaveAttribute('data-kind', kind);
  return panel;
}

test('whole flow from the browser: questions, plan, UI screenshots, release, open session, done', async ({ page }) => {
  page.on('dialog', (d) => d.accept());

  await page.goto('/');
  const card = page.getByTestId('task-card-E2ETask');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Not started');
  await snap(page, '01-dashboard');

  await card.click();
  await expect(page.getByTestId('task-page')).toBeVisible();
  await page.getByTestId('btn-run').click();

  // P: questions
  const q = await waitForAsk(page, 'questions');
  await expect(q).toContainText('Which target column?');
  await q.getByLabel('Answer to question 1').fill('visitor_status');
  await q.getByLabel('Answer to question 2').fill('recall');
  await snap(page, '02-questions');
  await q.getByRole('button', { name: 'Send answers' }).click();

  // P: plan review
  const r = await waitForAsk(page, 'review');
  await snap(page, '03-plan-review');
  await r.getByRole('button', { name: 'Approve' }).click();

  // U: UI review with real screenshot images, comment on #2
  let u = await waitForAsk(page, 'ui-review');
  const imgs = u.locator('.shot img');
  await expect(imgs).toHaveCount(2);
  await expect.poll(() => imgs.nth(1).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await u.getByLabel('Comment on screenshot 2').fill('make the header blue');
  await snap(page, '04-ui-review');
  await u.getByRole('button', { name: 'Send screenshot comments' }).click();

  // U again (re-captured), approve
  await expect(page.getByTestId('ask-panel')).toHaveCount(0, { timeout: 30_000 }).catch(() => {});
  u = await waitForAsk(page, 'ui-review');
  await expect(u).toContainText('run-2');
  await u.getByRole('button', { name: 'Approve design' }).click();

  // G: release with HOW TO START + guide screenshots
  const g = await waitForAsk(page, 'release');
  await expect(g).toContainText('HOW TO START');
  await expect(g).toContainText('12/12');
  await expect(g.locator('.shot img')).toHaveCount(3);
  await snap(page, '05-release');
  await g.getByRole('button', { name: 'Approve release' }).click();

  // Open session -> done
  const h = await waitForAsk(page, 'hold');
  await snap(page, '06-open-session');
  await h.getByRole('button', { name: 'Done: close the task' }).click();
  await expect(page.getByText('Closed', { exact: true }).first()).toBeVisible();
  await snap(page, '07-closed');

  const decisions = fs.readFileSync(path.join(E2E.task, 'memory', 'decisions.md'), 'utf8');
  expect(decisions).toContain('(via web) Q1 visitor_status');
  expect(decisions).toContain('(via web) 2 make the header blue');
  expect(decisions).toContain('Task closed by the operator');

  // Wait for feedback again, then Stop from the browser
  await page.getByTestId('btn-hold').click();
  await waitForAsk(page, 'hold');
  await page.getByTestId('btn-stop').click();
  await expect(page.getByTestId('no-ask')).toBeVisible();
  await expect(page.getByTestId('btn-run')).toBeEnabled();
  expect(fs.existsSync(path.join(E2E.task, '.agent', 'ask.json'))).toBe(false);

  // live activity shows the engine output
  await expect(page.getByTestId('activity-log')).toContainText('Answer received from the web console');
});

test('API refuses cross-site writes and files outside the task', async ({ request }) => {
  const bad = await request.post('/api/tasks/E2ETask/run', { data: { action: 'run' }, headers: { Origin: 'https://evil.example' } });
  expect(bad.status()).toBe(403);
  const unknown = await request.post('/api/tasks/E2ETask/run', { data: { action: 'rm -rf' } });
  expect(unknown.status()).toBe(409);
  const outside = await request.get(`/api/tasks/E2ETask/file?path=${encodeURIComponent('..\\..\\data\\x.dat')}`);
  expect(outside.status()).toBe(404);
  const secret = await request.get(`/api/tasks/E2ETask/file?path=${encodeURIComponent('script/config.local.json')}`);
  expect(secret.status()).toBe(404);
});
