/**
 * e2e：批量重命名（FR-17 / T-163）
 * 覆盖：行内改名 + 键盘（Tab/Enter/Esc）、三向循环、冲突拦截 + 勾选 + 自动避让、仅大小写、
 * 规则条（替换 / 撤销本次修改 / 重置）、隐藏项开关、确认落盘、撤销复原。
 *
 * 断言以**磁盘真实文件名 / 文件内容**为准，不只看界面——界面刷新成功但盘上没改才是真事故。
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { dismissTour, gotoWorkbench } from './helpers';

const FIXTURE = path.resolve(process.cwd(), '.tmp-test', 'e2e-fixture-rename');
const BASE = process.env['TTFOLIO_E2E_URL'] ?? 'http://127.0.0.1:7733';
const DATA = process.env['TTFOLIO_E2E_DATA'] ?? path.resolve(process.cwd(), '.tmp-test', 'e2e-data');

const dirOf = (name: string): string => path.join(FIXTURE, name);

test.beforeAll(() => {
  fs.rmSync(FIXTURE, { recursive: true, force: true });
  fs.mkdirSync(path.join(FIXTURE, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(FIXTURE, 'docs', '文档-甲.md'), 'a');
  fs.writeFileSync(path.join(FIXTURE, 'docs', '文档-乙.md'), 'b');
  fs.writeFileSync(path.join(FIXTURE, 'docs', '文档-丙.md'), 'c');

  fs.mkdirSync(path.join(FIXTURE, 'loop'), { recursive: true });
  fs.writeFileSync(path.join(FIXTURE, 'loop', 'a.md'), 'A');
  fs.writeFileSync(path.join(FIXTURE, 'loop', 'b.md'), 'B');
  fs.writeFileSync(path.join(FIXTURE, 'loop', 'c.md'), 'C');

  fs.mkdirSync(path.join(FIXTURE, 'pick'), { recursive: true });
  fs.writeFileSync(path.join(FIXTURE, 'pick', 'keep.md'), 'k');
  fs.writeFileSync(path.join(FIXTURE, 'pick', 'edit.md'), 'e');
  fs.writeFileSync(path.join(FIXTURE, 'pick', 'other.md'), 'o');

  fs.mkdirSync(path.join(FIXTURE, 'case'), { recursive: true });
  fs.writeFileSync(path.join(FIXTURE, 'case', 'lower.md'), 'l');

  fs.mkdirSync(path.join(FIXTURE, 'hidden'), { recursive: true });
  fs.writeFileSync(path.join(FIXTURE, 'hidden', 'visible.md'), 'v');
  fs.writeFileSync(path.join(FIXTURE, 'hidden', '.secret.md'), 's');
  fs.mkdirSync(path.join(FIXTURE, 'hidden', 'node_modules'), { recursive: true });
  fs.writeFileSync(path.join(FIXTURE, 'hidden', 'node_modules', 'dep.js'), 'x');
});

test.afterAll(() => {
  fs.rmSync(FIXTURE, { recursive: true, force: true });
});

/** 登记夹具项目（直接用接口，避免每个用例重复走 UI 登记流程） */
async function registerProject(request: APIRequestContext): Promise<void> {
  const runtime = JSON.parse(fs.readFileSync(path.join(DATA, 'runtime.json'), 'utf8')) as { token: string };
  const r = await request.post(`${BASE}/api/projects`, {
    headers: { 'x-ttfolio-token': runtime.token },
    data: { paths: [FIXTURE] },
  });
  expect(r.ok()).toBeTruthy();
}

/** 工作台 → 项目卡片 → 文件页 → 批量重命名 → 列 dir 目录 */
async function openRename(page: Page, dir: string): Promise<void> {
  await gotoWorkbench(page);
  await dismissTour(page);
  const card = page.locator('[data-testid="project-card"]', { hasText: 'e2e-fixture-rename' }).first();
  await expect(card).toBeVisible({ timeout: 15000 });
  await card.click();
  await page.waitForTimeout(600);
  const filesTab = page.locator('.ant-tabs-tab:has-text("文件")').first();
  await filesTab.click({ timeout: 3000 }).catch(() => undefined);
  await page.locator('button:has-text("批量重命名")').first().click();
  const dirInput = page.getByPlaceholder('项目内目录，留空=项目根');
  await expect(dirInput).toBeVisible({ timeout: 8000 });
  await dirInput.fill(dir);
  await page.locator('button:has-text("列出")').click();
}

test('行内改名：键盘 Tab/Enter/Esc、确认落盘、撤销复原', async ({ page, request }) => {
  await registerProject(request);
  await openRename(page, 'docs');
  await expect(page.locator('.ant-table-tbody tr')).toHaveCount(3, { timeout: 10000 });

  // 行序按 readdir 原名顺序（中文案首字排序），不假定具体哪一行在前，取第一行原名做断言
  const original = fs.readdirSync(dirOf('docs')).sort();
  const inputs = page.locator('input[data-rename-input]');
  const firstBase = (await inputs.first().inputValue()).replace(/\.md$/, '');
  await inputs.first().click();
  await page.keyboard.press('End');
  await page.keyboard.type('-改');
  await expect(page.locator('.ant-table-tbody .ant-tag:has-text("可执行")').first()).toBeVisible();

  // Tab 移到下一行，输入后 Esc 只回滚当前格
  await page.keyboard.press('Tab');
  await expect(inputs.nth(1)).toBeFocused();
  const secondBase = await inputs.nth(1).inputValue();
  await page.keyboard.type('-丢');
  await expect(inputs.nth(1)).toHaveValue(`${secondBase}-丢`);
  await page.keyboard.press('Escape');
  await expect(inputs.nth(1)).toHaveValue(secondBase);
  // Enter 下移到第三行
  await inputs.nth(1).click();
  await page.keyboard.press('Enter');
  await expect(inputs.nth(2)).toBeFocused();

  await page.locator('button:has-text("确认重命名")').click();
  await expect(page.locator('button:has-text("撤销本次改名")')).toBeEnabled({ timeout: 15000 });
  expect(fs.readdirSync(dirOf('docs'))).toContain(`${firstBase}-改.md`);
  expect(fs.readdirSync(dirOf('docs')).filter((n) => n.endsWith('-丢.md'))).toHaveLength(0);

  await page.locator('button:has-text("撤销本次改名")').click();
  await expect(page.locator('button:has-text("撤销本次改名")')).toBeDisabled({ timeout: 15000 });
  expect(fs.readdirSync(dirOf('docs')).sort()).toEqual(original);
});

test('三向循环改名（A→B→C→A）落盘正确，撤销复原', async ({ page, request }) => {
  await registerProject(request);
  await openRename(page, 'loop');
  await expect(page.locator('.ant-table-tbody tr')).toHaveCount(3, { timeout: 10000 });

  const rowInput = (name: string): ReturnType<Page['locator']> =>
    page.locator('.ant-table-tbody tr', { hasText: name }).locator('input[data-rename-input]');
  await rowInput('a.md').fill('b');
  await rowInput('b.md').fill('c');
  await rowInput('c.md').fill('a');
  await expect(page.locator('.ant-table-tbody .ant-tag:has-text("可执行")')).toHaveCount(3);

  await page.locator('button:has-text("确认重命名")').click();
  await expect(page.locator('button:has-text("撤销本次改名")')).toBeEnabled({ timeout: 15000 });
  const read = (n: string): string => fs.readFileSync(path.join(dirOf('loop'), n), 'utf8');
  // a→b、b→c、c→a：a 拿到 C 的内容，b 拿到 A，c 拿到 B
  expect(read('a.md')).toBe('C');
  expect(read('b.md')).toBe('A');
  expect(read('c.md')).toBe('B');

  await page.locator('button:has-text("撤销本次改名")').click();
  await expect(page.locator('button:has-text("撤销本次改名")')).toBeDisabled({ timeout: 15000 });
  expect(read('a.md')).toBe('A');
  expect(read('b.md')).toBe('B');
  expect(read('c.md')).toBe('C');
});

test('冲突拦截、勾选清零与自动避让预览一致', async ({ page, request }) => {
  await registerProject(request);
  await openRename(page, 'pick');
  await expect(page.locator('.ant-table-tbody tr')).toHaveCount(3, { timeout: 10000 });

  const edit = page
    .locator('.ant-table-tbody tr', { hasText: 'edit.md' })
    .locator('input[data-rename-input]');
  await edit.fill('keep');
  await expect(page.locator('.ant-table-tbody .ant-tag:has-text("目标已存在")').first()).toBeVisible();
  await expect(page.locator('button:has-text("确认重命名")')).toBeDisabled();

  // 清零 → 没有勾选任何行，仍不可提交
  await page.locator('button:has-text("清零")').click();
  await expect(page.getByText(/已选 0 \/ 3 项/)).toBeVisible();
  await expect(page.locator('button:has-text("确认重命名")')).toBeDisabled();
  // 全选 → 冲突行也被选中 → 仍不可提交（单条忽略靠取消勾选该行）
  await page.locator('button:has-text("全选")').click();
  await expect(page.getByText(/已选 3 \/ 3 项/)).toBeVisible();
  await expect(page.locator('button:has-text("确认重命名")')).toBeDisabled();

  // 打开自动避让：预览立刻给出避让名，按钮可提交
  await page.locator('[data-testid="rename-auto-suffix"]').click();
  await expect(page.locator('.ant-table-tbody .ant-tag:has-text("避让为 keep-1.md")')).toBeVisible();
  await expect(page.locator('button:has-text("确认重命名")')).toBeEnabled();
  await page.locator('button:has-text("确认重命名")').click();
  await expect(page.locator('button:has-text("撤销本次改名")')).toBeEnabled({ timeout: 15000 });
  expect(fs.readdirSync(dirOf('pick')).sort()).toContain('keep-1.md');

  await page.locator('button:has-text("撤销本次改名")').click();
  await expect(page.locator('button:has-text("撤销本次改名")')).toBeDisabled({ timeout: 15000 });
  expect(fs.readdirSync(dirOf('pick')).sort()).toEqual(['edit.md', 'keep.md', 'other.md']);
});

test('仅大小写改名落盘并撤销', async ({ page, request }) => {
  await registerProject(request);
  await openRename(page, 'case');
  await expect(page.locator('.ant-table-tbody tr')).toHaveCount(1, { timeout: 10000 });

  const one = page.locator('input[data-rename-input]').first();
  await one.fill('LOWER');
  await expect(page.locator('.ant-table-tbody .ant-tag:has-text("仅大小写")')).toBeVisible();
  await page.locator('button:has-text("确认重命名")').click();
  await expect(page.locator('button:has-text("撤销本次改名")')).toBeEnabled({ timeout: 15000 });
  expect(fs.readdirSync(dirOf('case'))).toContain('LOWER.md');

  await page.locator('button:has-text("撤销本次改名")').click();
  await expect(page.locator('button:has-text("撤销本次改名")')).toBeDisabled({ timeout: 15000 });
  expect(fs.readdirSync(dirOf('case'))).toEqual(['lower.md']);
});

test('规则条：替换、撤销本次修改、重置全部', async ({ page, request }) => {
  await registerProject(request);
  await openRename(page, 'pick');
  await expect(page.locator('.ant-table-tbody tr')).toHaveCount(3, { timeout: 10000 });

  const edit = page
    .locator('.ant-table-tbody tr', { hasText: 'edit.md' })
    .locator('input[data-rename-input]');
  await page.getByPlaceholder('查找').fill('e');
  await page.getByPlaceholder('替换为，留空=删除').fill('X');
  await page.locator('[data-testid="rename-apply-replace"]').click();
  await expect(edit).toHaveValue('Xdit');
  await expect(page.locator('.ant-table-tbody .ant-tag:has-text("可执行")')).toHaveCount(3);

  // 撤销本次修改：回到上一步规则之前的状态
  await page.locator('button:has-text("撤销本次修改")').click();
  await expect(edit).toHaveValue('edit');
  await expect(page.locator('.ant-table-tbody .ant-tag:has-text("可执行")')).toHaveCount(0);

  // 重置全部：手工改动也回到原名
  await edit.fill('renamed');
  await expect(edit).toHaveValue('renamed');
  await page.locator('button:has-text("重置全部")').click();
  await expect(edit).toHaveValue('edit');
});

test('隐藏项开关：默认不列点开头条目，可切换显示', async ({ page, request }) => {
  await registerProject(request);
  await openRename(page, 'hidden');
  await expect(page.locator('.ant-table-tbody tr')).toHaveCount(1, { timeout: 10000 });
  await expect(page.getByText(/隐藏 1/)).toBeVisible();

  await page.locator('label:has-text("显示隐藏项")').click();
  await expect(page.locator('.ant-table-tbody tr')).toHaveCount(2, { timeout: 10000 });
});
