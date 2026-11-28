/**
 * e2e：批量重命名（FR-17 / T-163）
 * 登记项目 → 打开「批量重命名」→ 列出 docs → 行内改名 → 确认（磁盘生效）→ 撤销（复原）。
 *
 * 断言以**磁盘真实文件名**为准，不只看界面——界面刷新成功但盘上没改才是真事故。
 */
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { dismissTour, gotoWorkbench } from './helpers';

const FIXTURE = path.resolve(process.cwd(), '.tmp-test', 'e2e-fixture-rename');
const DOCS = path.join(FIXTURE, 'docs');

test.beforeAll(() => {
  fs.rmSync(FIXTURE, { recursive: true, force: true });
  fs.mkdirSync(DOCS, { recursive: true });
  fs.writeFileSync(path.join(DOCS, '文档-甲.md'), 'a');
  fs.writeFileSync(path.join(DOCS, '文档-乙.md'), 'b');
  fs.writeFileSync(path.join(DOCS, '文档-丙.md'), 'c');
});

test.afterAll(() => {
  fs.rmSync(FIXTURE, { recursive: true, force: true });
});

test('批量重命名：改名落到磁盘，撤销后复原', async ({ page }) => {
  await gotoWorkbench(page);
  await dismissTour(page);

  // 登记项目（已存在则跳过，卡片照样在）
  await page.locator('[data-testid="add-project-btn"]').click();
  await expect(page.locator('[data-testid="paste-paths"]')).toBeVisible({ timeout: 10000 });
  await page.locator('[data-testid="paste-paths"]').fill(FIXTURE);
  await page.locator('[data-testid="paste-add-btn"]').click();
  await page.waitForTimeout(2500);

  const card = page.locator('[data-testid="project-card"]', { hasText: 'e2e-fixture-rename' }).first();
  await expect(card).toBeVisible({ timeout: 15000 });
  await card.click();
  await page.waitForTimeout(1200);

  // 文件页 → 批量重命名
  await page
    .locator('.ant-tabs-tab:has-text("文件")')
    .first()
    .click()
    .catch(() => {});
  await page.locator('button:has-text("批量重命名")').first().click();
  await expect(page.getByPlaceholder('项目内目录，留空=项目根')).toBeVisible({ timeout: 8000 });

  // 列 docs
  await page.getByPlaceholder('项目内目录，留空=项目根').fill('docs');
  await page.locator('button:has-text("列出")').click();
  await expect(page.locator('.ant-table-tbody tr')).toHaveCount(3, { timeout: 10000 });

  // 改第一行：光标落末尾后追加 "-改"
  const first = page.locator('.ant-table-tbody input').first();
  await first.click();
  await page.keyboard.press('End');
  await page.keyboard.type('-改');
  await expect(page.locator('.ant-table-tbody .ant-tag:has-text("可执行")').first()).toBeVisible();

  await page.locator('button:has-text("确认重命名")').click();
  await expect(page.locator('button:has-text("撤销本次改名")')).toBeEnabled({ timeout: 15000 });

  // 磁盘确实多了一个 "-改" 文件
  const after = fs.readdirSync(DOCS).filter((n) => n.endsWith('-改.md'));
  expect(after).toHaveLength(1);
  test.info().annotations.push({ type: 'renamed', description: after[0] });

  // 撤销 → 复原
  await page.locator('button:has-text("撤销本次改名")').click();
  await expect(page.locator('button:has-text("撤销本次改名")')).toBeDisabled({ timeout: 15000 });
  const back = fs.readdirSync(DOCS).sort();
  expect(back).toEqual(['文档-丙.md', '文档-乙.md', '文档-甲.md']);
});
