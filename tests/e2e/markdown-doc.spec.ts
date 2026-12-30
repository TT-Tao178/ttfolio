/** e2e：Markdown 默认渲染 + 编辑态 + 大纲 + md 内图片（T-171 / T-172）。 */
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { dismissTour, gotoWorkbench } from './helpers';

const FIXTURE = path.resolve(process.cwd(), '.tmp-test', 'e2e-fixture-md');
// 1x1 PNG：够验证图片请求成功（naturalWidth > 0）
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const BODY = [
  '# 渲染总览',
  '',
  '这是**加粗**与 `行内代码`。',
  '',
  '## 表格',
  '',
  '| 名称 | 说明 |',
  '| --- | --- |',
  '| 甲 | 第一项 |',
  '',
  '## 代码',
  '',
  '```ts',
  'const n = 1;',
  '```',
  '',
  '## 图片',
  '',
  '同目录：![同目录](img/pic.png)',
  '',
  '缺图：![缺图](img/missing.png)',
  '',
].join('\n');

test.beforeAll(() => {
  fs.rmSync(FIXTURE, { recursive: true, force: true });
  fs.mkdirSync(path.join(FIXTURE, 'img'), { recursive: true });
  fs.mkdirSync(path.join(FIXTURE, 'docs', 'sub'), { recursive: true });
  fs.writeFileSync(path.join(FIXTURE, 'img', 'pic.png'), PNG);
  fs.writeFileSync(path.join(FIXTURE, 'README.md'), BODY);
  fs.writeFileSync(
    path.join(FIXTURE, 'docs', 'sub', 'guide.md'),
    '# 子目录指南\n\n上级图：![上级](../../img/pic.png)\n',
  );
});

test.afterAll(() => {
  fs.rmSync(FIXTURE, { recursive: true, force: true });
});

test('文件页签与文档页签：md 默认渲染、图片可见、切编辑保存后回查看', async ({ page }) => {
  await gotoWorkbench(page);
  await dismissTour(page);
  await page.locator('[data-testid="add-project-btn"]').click();
  await expect(page.locator('[data-testid="paste-paths"]')).toBeVisible({ timeout: 10000 });
  await page.locator('[data-testid="paste-paths"]').fill(FIXTURE);
  await page.locator('[data-testid="paste-add-btn"]').click();
  const card = page.locator('[data-testid="project-card"]', { hasText: 'e2e-fixture-md' }).first();
  await expect(card).toBeVisible({ timeout: 15000 });
  await card.click();
  await expect(page.locator('[data-testid="project-subtab"]')).toHaveAttribute('data-active', 'files');

  // ---- 文件页签：打开 README.md → 默认渲染态（不出现源码符号） ----
  await page.locator('[data-testid="file-tree"] .ant-tree-title', { hasText: 'README.md' }).first().click();
  const view = page.locator('[data-testid="markdown-view"]');
  await expect(view).toBeVisible({ timeout: 10000 });
  await expect(view.locator('h1')).toHaveText('渲染总览');
  await expect(view.locator('table')).toBeVisible();
  await expect(view.locator('[data-testid="md-codeblock"]')).toBeVisible();
  await expect(view).not.toContainText('**加粗**');

  // 图片：同目录图片加载成功；缺图出占位（不裂图）
  await view.evaluate((el) => {
    (el as HTMLElement).scrollTop = (el as HTMLElement).scrollHeight;
  });
  const img = view.locator('img[data-testid="md-image"]').first();
  await expect(img).toBeVisible({ timeout: 10000 });
  await expect
    .poll(async () => img.evaluate((i) => (i as HTMLImageElement).naturalWidth), { timeout: 10000 })
    .toBeGreaterThan(0);
  await expect(view.locator('[data-testid="md-image-missing"]')).toContainText('缺图');

  // ---- 切编辑 → 追加 → Ctrl+S → Ctrl+E 回查看能看到新内容 ----
  await page.locator('[data-testid="editor-pane"] [data-testid="edit-btn"]').click();
  const cm = page.locator('[data-testid="editor-pane"] .cm-content');
  await expect(cm).toBeVisible({ timeout: 5000 });
  await cm.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n\n新增段落 E2E-DOC');
  await expect(page.locator('[data-testid="dirty-dot"]')).toBeVisible();
  await page.keyboard.press('Control+s');
  await expect(page.locator('[data-testid="dirty-dot"]')).toBeHidden({ timeout: 10000 });
  expect(fs.readFileSync(path.join(FIXTURE, 'README.md'), 'utf8')).toContain('新增段落 E2E-DOC');
  await page.keyboard.press('Control+e');
  await expect(view).toBeVisible({ timeout: 5000 });
  await expect(view).toContainText('新增段落 E2E-DOC');

  // ---- 文档页签：默认渲染 + 大纲锚点 + 子目录 ../ 图片 ----
  await page.locator('[data-testid="project-tabs"] .ant-tabs-tab', { hasText: '文档' }).click();
  await page.locator('.ant-list-item', { hasText: 'README.md' }).first().click();
  await expect(view).toBeVisible({ timeout: 8000 });
  // 左侧大纲默认关闭，点头部侧栏图标才展开；可反复开关
  const outline = page.locator('[data-testid="md-outline"]');
  const outlineToggle = page.locator('[data-testid="md-outline-toggle"]');
  await expect(outline).toHaveCount(0);
  await outlineToggle.click();
  await expect(outline).toBeVisible();
  await expect(page.locator('[data-testid="md-outline-item"]').first()).toHaveText('渲染总览');
  await expect(page.locator('[data-testid="md-outline-item"]')).toHaveCount(4);
  await outline.locator('[data-testid="md-outline-close"]').click();
  await expect(outline).toHaveCount(0);
  await outlineToggle.click();
  await expect(outline).toBeVisible();
  await view.evaluate((el) => {
    (el as HTMLElement).scrollTop = 0;
  });
  await page.locator('[data-testid="md-outline-item"]').nth(2).click();
  await expect
    .poll(async () => view.evaluate((el) => (el as HTMLElement).scrollTop), { timeout: 5000 })
    .toBeGreaterThan(0);

  await page.locator('.ant-list-item', { hasText: 'docs/sub/guide.md' }).first().click();
  await expect(view.locator('h1')).toHaveText('子目录指南', { timeout: 8000 });
  const subImg = view.locator('img[data-testid="md-image"]').first();
  await expect
    .poll(async () => subImg.evaluate((i) => (i as HTMLImageElement).naturalWidth), {
      timeout: 10000,
    })
    .toBeGreaterThan(0);
});
