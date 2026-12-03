/**
 * e2e：侧栏导航回归基线（P1-② 拆分前的安全网）。
 *
 * Sidebar.tsx 有 1092 行、且此前**没有任何测试**。拆之前先把"能用的行为"钉住：
 * 项目行渲染、筛选框过滤、点击项目开标签。拆完必须仍然通过。
 */
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { dismissTour, gotoWorkbench } from './helpers';

const A = path.resolve(process.cwd(), '.tmp-test', 'e2e-sidebar-a');
const B = path.resolve(process.cwd(), '.tmp-test', 'e2e-sidebar-b');

test.beforeAll(() => {
  for (const [dir, name] of [
    [A, 'side-a'],
    [B, 'side-b'],
  ]) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'README.md'), `# ${name}\n`);
  }
});

test.afterAll(() => {
  fs.rmSync(A, { recursive: true, force: true });
  fs.rmSync(B, { recursive: true, force: true });
});

async function addProject(page: import('@playwright/test').Page, dir: string): Promise<void> {
  await page.locator('[data-testid="add-project-btn"]').click();
  await expect(page.locator('[data-testid="paste-paths"]')).toBeVisible({ timeout: 10000 });
  await page.locator('[data-testid="paste-paths"]').fill(dir);
  await page.locator('[data-testid="paste-add-btn"]').click();
  await page.waitForTimeout(2200);
}

test('侧栏：项目行、筛选、点击打开标签', async ({ page }) => {
  await gotoWorkbench(page);
  await dismissTour(page);

  await addProject(page, A);
  await addProject(page, B);

  // 侧栏容器存在（拆分后这个 testid 必须还在）
  const sidebar = page.locator('[data-testid="sidebar"]');
  await expect(sidebar).toBeVisible({ timeout: 10000 });

  // 项目行：两个 fixture 都在
  const rows = sidebar.locator('[data-project-id]');
  await expect.poll(async () => rows.count(), { timeout: 15000 }).toBeGreaterThanOrEqual(2);
  await expect(sidebar.getByText('e2e-sidebar-a').first()).toBeVisible();
  await expect(sidebar.getByText('e2e-sidebar-b').first()).toBeVisible();

  // 筛选：输入 b 只剩 b（a 不再可见）
  const filter = sidebar.locator('[data-testid="sidebar-project-filter"]');
  await filter.fill('e2e-sidebar-b');
  await expect(sidebar.getByText('e2e-sidebar-a')).toHaveCount(0, { timeout: 5000 });
  await expect(sidebar.getByText('e2e-sidebar-b').first()).toBeVisible();
  await filter.fill('');
  await expect(sidebar.getByText('e2e-sidebar-a').first()).toBeVisible({ timeout: 5000 });

  // 点击项目行 → 打开项目标签（标题含项目名）
  await sidebar.locator('[data-project-id]').first().click();
  await expect(
    page.locator('[data-testid="tab-bar"] [data-testid="tab-title"]', { hasText: 'e2e-sidebar-' }).first(),
  ).toBeVisible({ timeout: 10000 });
  // 项目页默认落"文件"页签
  await expect(page.locator('.ant-tabs-tab:has-text("文件")').first()).toBeVisible({ timeout: 8000 });
});
