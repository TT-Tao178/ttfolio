/**
 * 集成测试 · Git 与重分析（P1 拆分自 integration.test.ts，2026-12-03）。
 * 用例内容与拆分前一字不差；夹具见 integration-setup.ts。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppError } from './core/errors.js';
import { commit, diff } from './core/git.js';
import { execFileSync } from 'node:child_process';
import { runMigrations } from './db/migrate.js';
import { disposeHarness, makeHarness, type Harness } from './integration-setup.js';

let harness: Harness;
let root: string;
let projDir: string;
let db: Database.Database;
function git(cwd: string, args: string[], input?: string): string {
  return execFileSync('git', args, { cwd, input, encoding: 'utf8' });
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ttfolio-it-'));
  const dbFile = path.join(root, 'library.db');
  db = new Database(dbFile);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  runMigrations(db, null);

  projDir = path.join(root, 'demo 项目');
  fs.mkdirSync(path.join(projDir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(projDir, 'README.md'), '# Demo\n内容一\n');
  fs.writeFileSync(path.join(projDir, 'docs', 'guide.md'), '# 指南\n唯有关键词 قاهرة\n');
  fs.writeFileSync(path.join(projDir, 'app.ts'), 'export const x = 1;\n');
  fs.writeFileSync(
    path.join(projDir, 'package.json'),
    JSON.stringify({ name: 'demo', dependencies: { react: '^18' } }),
  );
  git(projDir, ['init', '-q', '-b', 'main']);
  git(projDir, ['config', 'user.email', 't@t.local']);
  git(projDir, ['config', 'user.name', 'T']);
  git(projDir, ['add', '.']);
  git(projDir, ['commit', '-q', '-m', 'init']);
});

afterAll(() => {
  db.close();
  // Windows 上 git 子进程的句柄释放有延迟，直接删会撞 EBUSY；重试几次即可
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
});

beforeAll(() => {
  harness = makeHarness();
  root = harness.root;
  projDir = harness.projDir;
  db = harness.db;
});

afterAll(() => {
  disposeHarness(harness);
});

describe('Git 单文件 diff（0.3.5 体检回归锚点）', () => {
  it('未暂存与已暂存 diff 均返回 patch 与增删行数', async () => {
    fs.writeFileSync(path.join(projDir, 'diff-probe.txt'), 'line1\n');
    git(projDir, ['add', 'diff-probe.txt']);
    const stagedDiff = await diff(projDir, 'diff-probe.txt', true);
    expect(stagedDiff.additions).toBe(1);
    expect(stagedDiff.patch).toContain('+line1');
    fs.writeFileSync(path.join(projDir, 'diff-probe.txt'), 'line1\nline2\n');
    const unstagedDiff = await diff(projDir, 'diff-probe.txt', false);
    expect(unstagedDiff.additions).toBe(1);
    expect(unstagedDiff.patch).toContain('+line2');
    // 增删统计来自 --numstat（0.3.5 前该调用参数错位必抛 IO_ERROR）
    expect(stagedDiff.truncated).toBe(false);
  });

  it('无已暂存内容时提交抛 NO_STAGED（不再落入 IO_ERROR 500）', async () => {
    // 当前暂存区在上一用例后已提交？未提交——diff-probe.txt 仍处已暂存状态，先清场
    git(projDir, ['commit', '-q', '-m', 'flush staged']);
    fs.writeFileSync(path.join(projDir, 'untracked-only.txt'), 'x\n');
    try {
      await commit(projDir, 'should fail');
      throw new Error('应当抛出 NO_STAGED');
    } catch (e) {
      expect((e as AppError).code).toBe('NO_STAGED');
    }
  });

  it('diff 分块懒加载（FR-5.2 / KNOWN-GAPS #6）：offset/limit/totalLines/hasMore 与上限', async () => {
    // 30 行改动文件（先 add 使其进入已暂存 diff；未跟踪文件 git diff 不显示）
    const lines = Array.from({ length: 30 }, (_, i) => `第${i + 1}行内容`);
    fs.writeFileSync(path.join(projDir, 'chunk-probe.txt'), `${lines.join('\n')}\n`);
    git(projDir, ['add', 'chunk-probe.txt']);
    const full = await diff(projDir, 'chunk-probe.txt', true, undefined, {});
    expect(full.hasMore).toBe(false);
    expect(full.offset).toBe(0);
    expect(full.totalLines).toBe(full.patch.split('\n').length);
    expect(full.patch).toContain('+第30行内容');

    // 取第二页（起 10 行，页大小 8）
    const page2 = await diff(projDir, 'chunk-probe.txt', true, undefined, {
      offsetLines: 10,
      limitLines: 8,
    });
    expect(page2.offset).toBe(10);
    expect(page2.hasMore).toBe(true);
    expect(page2.patch.split('\n').length).toBe(8);
    // 分页切片与全量 patch 对应行完全一致
    expect(page2.patch).toBe(full.patch.split('\n').slice(10, 18).join('\n'));

    // 末页：hasMore=false
    const total = full.totalLines ?? 0;
    const lastPage = await diff(projDir, 'chunk-probe.txt', true, undefined, {
      offsetLines: total - 2,
      limitLines: 8,
    });
    expect(lastPage.hasMore).toBe(false);
    expect(lastPage.patch).toContain('+第30行内容');

    // limitLines 超过服务端硬上限 5000 → 按 5000 计（此处 patch 不足 5000 行，等效全量）
    const capped = await diff(projDir, 'chunk-probe.txt', true, undefined, {
      offsetLines: 0,
      limitLines: 99_999,
    });
    expect(capped.patch.split('\n').length).toBe(full.patch.split('\n').length);
    fs.rmSync(path.join(projDir, 'chunk-probe.txt'), { force: true });
  });
});

describe('Git 基线 ref diff（FR-13.2 动态页签的「与基线对照」锚点）', () => {
  it('diff 指定 ref 时返回「基线 → 工作区」的单文件差异', async () => {
    git(projDir, ['add', '.']);
    git(projDir, ['commit', '-q', '-m', 'baseline for ref diff', '--allow-empty']);
    const baseline = git(projDir, ['rev-parse', 'HEAD']).trim();
    // 工作区相对基线多一行
    fs.writeFileSync(path.join(projDir, 'diff-probe.txt'), 'line1\nline2\nline3\n');
    const changed = await diff(projDir, 'diff-probe.txt', false, baseline);
    expect(changed.additions).toBe(1);
    expect(changed.patch).toContain('+line3');
    // 工作区回到基线内容 → 无差异
    fs.writeFileSync(path.join(projDir, 'diff-probe.txt'), 'line1\nline2\n');
    const reverted = await diff(projDir, 'diff-probe.txt', false, baseline);
    expect(reverted.additions).toBe(0);
    expect(reverted.deletions).toBe(0);
  });
});
