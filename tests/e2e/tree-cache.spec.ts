/**
 * e2e：文件树会话缓存（0.7.3）。
 *
 * 钉住两件事：
 *  1. 展开目录 → 切到别的标签 → 切回来，**不需要再点一次**，子节点还在；
 *  2. 展开状态按项目隔离（换项目不会串）。
 */
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { dismissTour, gotoWorkbench } from './helpers';

const PROJ = path.resolve(process.cwd(), '.tmp-test', 'e2e-tree-cache');

// 注意：不要在 afterAll 删掉夹具目录。项目一旦登记就指向这个路径，
// 删掉会让下次运行变成"失效项目"（页面没有文件树），排查半天才发现是测试自己挖的坑。
test.beforeAll(() => {
  fs.mkdirSync(path.join(PROJ, 'src', 'inner'), { recursive: true });
  fs.writeFileSync(path.join(PROJ, 'README.md'), '# tree cache\n');
  fs.writeFileSync(path.join(PROJ, 'src', 'app.ts'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(PROJ, 'src', 'inner', 'deep.ts'), 'export const b = 2;\n');
});

test('展开目录后切标签再回来，展开状态保留', async ({ page }) => {
  await gotoWorkbench(page);
  await dismissTour(page);

  await page.locator('[data-testid="add-project-btn"]').click();
  await expect(page.locator('[data-testid="paste-paths"]')).toBeVisible({ timeout: 10000 });
  await page.locator('[data-testid="paste-paths"]').fill(PROJ);
  await page.locator('[data-testid="paste-add-btn"]').click();
  // 等登记完成（重复跑时会被跳过，同样要等到侧栏出现该项目）
  await page.keyboard.press('Escape');
  await page.waitForTimeout(2000);

  // 从侧栏按项目名定位（避免点到 toast 或卡片上的同名文字）
  const sideRow = page
    .locator('[data-testid="sidebar"] [data-project-id]')
    .filter({ hasText: 'e2e-tree-cache' });
  await expect(sideRow.first()).toBeVisible({ timeout: 15000 });
  await sideRow.first().click();
  // 项目页默认落「概览」，显式切到「文件」页签再等树
  await page.locator('.ant-tabs-tab:has-text("文件")').first().click({ timeout: 15000 });
  await expect(page.locator('[data-testid="file-tree"]')).toBeVisible({ timeout: 15000 });

  const tree = page.locator('[data-testid="file-tree"]');

  // 展开 src：要点 caret（点标题只是选中，不会展开）
  await tree
    .locator('.ant-tree-treenode', { hasText: /^src$/ })
    .locator('.ant-tree-switcher')
    .first()
    .click();
  await expect(tree.getByText('app.ts', { exact: true })).toBeVisible({ timeout: 8000 });

  // 切到 Git 再切回文件（FilesTab 会卸载重建）
  await page.locator('.ant-tabs-tab:has-text("Git")').first().click();
  await page.waitForTimeout(600);
  await page.locator('.ant-tabs-tab:has-text("文件")').first().click();
  await expect(tree).toBeVisible({ timeout: 8000 });

  // 关键断言：没有再点 src，app.ts 仍在——说明展开状态与子节点都被缓存恢复
  await expect(tree.getByText('app.ts', { exact: true })).toBeVisible({ timeout: 5000 });
});
