/**
 * 集成测试 · 核心（迁移/集合/标签/会话/活动）（P1 拆分自 integration.test.ts，2026-12-03）。
 * 用例内容与拆分前一字不差；夹具见 integration-setup.ts。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppError } from './core/errors.js';
import { BATCH_SAMPLE_CAP, ChangeTracker, listChanges, purgeChangeEvents } from './core/changes.js';
import { SseHub } from './core/sse.js';
import { execFileSync } from 'node:child_process';
import { getSession, putSession } from './db/repo/sessionRepo.js';
import {
  getProjectByPathKey,
  insertProject,
  listProjects,
  needsReanalyze,
  patchProject,
  softDeleteProject,
} from './db/repo/projectsRepo.js';
import { pathKey } from './db/repo/docsRepo.js';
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

function register(): string {
  const row = insertProject(db, {
    dirPath: projDir,
    dirPathKey: pathKey(projDir),
    diskName: path.basename(projDir),
    defaultArchDir: '架构图',
  });
  return row.id;
}

beforeAll(() => {
  harness = makeHarness();
  root = harness.root;
  projDir = harness.projDir;
  db = harness.db;
});

afterAll(() => {
  disposeHarness(harness);
});

describe('迁移与登记', () => {
  it('迁移幂等：重复执行无副作用', () => {
    const before = db.pragma('user_version', { simple: true });
    runMigrations(db, null);
    expect(db.pragma('user_version', { simple: true })).toBe(before);
  });
  it('同一路径重复登记被唯一约束拦截', () => {
    register();
    expect(() => register()).toThrow();
  });
});

describe('打开时静默重分析判定（KNOWN-GAPS #3，第 36 轮 A1）', () => {
  it('analyzed_at 三分支：从未分析/新鲜/超 7 天', () => {
    const NOW = Date.parse('2026-10-13T12:00:00Z');
    const DAY = 24 * 60 * 60 * 1000;
    expect(needsReanalyze({ analyzed_at: null }, NOW)).toBe(false);
    expect(needsReanalyze({ analyzed_at: new Date(NOW - 6 * DAY).toISOString() }, NOW)).toBe(false);
    expect(needsReanalyze({ analyzed_at: new Date(NOW - 7 * DAY - 1000).toISOString() }, NOW)).toBe(true);
    // 恰好 7 天整不算超期；非法时间串不触发
    expect(needsReanalyze({ analyzed_at: new Date(NOW - 7 * DAY).toISOString() }, NOW)).toBe(false);
    expect(needsReanalyze({ analyzed_at: 'garbage' }, NOW)).toBe(false);
  });
});

describe('软删除与 rev 乐观锁', () => {
  it('rev 冲突路径由 repo 层保证递增', () => {
    const row = getProjectByPathKey(db, pathKey(projDir)) as { id: string; rev: number };
    const r1 = patchProject(db, row.id, { alias: 'A1' });
    expect(r1).toBe(row.rev + 1);
    softDeleteProject(db, row.id);
    expect(getProjectByPathKey(db, pathKey(projDir))).toBeUndefined();
    expect(listProjects(db, { status: 'all' }).find((p) => p.id === row.id)).toBeUndefined();
  });
});

describe('变更流水（FR-13.2 v2 / T-111）', () => {
  it('落库 + 5 秒内同路径合并 + since 回读 + 超批摘要 + 保留清理', () => {
    const dirC = path.join(root, 'change 项目');
    fs.mkdirSync(path.join(dirC, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dirC, 'src', 'a.ts'), 'export const a = 1;\n');
    const p = insertProject(db, {
      dirPath: dirC,
      dirPathKey: pathKey(dirC),
      diskName: 'change 项目',
      defaultArchDir: '架构图',
    });
    const sse = new SseHub();
    const tracker = new ChangeTracker(() => db, sse, {
      info: () => {},
      warn: () => {},
    } as unknown as import('./core/logger.js').Logger);

    const first = tracker.publish({
      projectId: p.id,
      relPaths: ['src/a.ts'],
      kind: 'update',
      source: 'watcher',
    });
    expect(first).toHaveLength(1);
    const seq1 = first[0]?.seq ?? 0;

    // 5 秒内再改同一文件：合并为一条（新 seq、计数累加、firstAt 保持）
    const second = tracker.publish({
      projectId: p.id,
      relPaths: ['src/a.ts'],
      kind: 'update',
      source: 'watcher',
    });
    expect(second[0]?.changeCount).toBe(2);
    expect(second[0]?.firstAt).toBe(first[0]?.firstAt);
    expect(second[0]?.seq).toBeGreaterThan(seq1);

    const all = listChanges(db, p.id, { limit: 100 });
    expect(all).toHaveLength(1);
    expect(all[0]?.changeCount).toBe(2);

    // since 增量：旧 seq 之后能读到合并后的新行
    const inc = listChanges(db, p.id, { since: seq1, limit: 100 });
    expect(inc).toHaveLength(1);
    expect(inc[0]?.path).toBe('src/a.ts');

    // 超批摘要：> BATCH_SAMPLE_CAP 只落样本，SSE 带 summarized
    const many = Array.from({ length: BATCH_SAMPLE_CAP + 10 }, (_, i) => `src/f${i}.ts`);
    const big = tracker.publish({ projectId: p.id, relPaths: many, kind: 'create', source: 'api' });
    expect(big).toHaveLength(BATCH_SAMPLE_CAP);

    // 保留清理：把 last_at 改旧后按天清理
    db.prepare("UPDATE change_event SET last_at = '2020-01-01T00:00:00.000Z'").run();
    expect(purgeChangeEvents(db, 7, 200000)).toBeGreaterThanOrEqual(BATCH_SAMPLE_CAP);
    expect(listChanges(db, p.id, { limit: 10 })).toHaveLength(0);
  });
});

describe('会话恢复：活动标签（FR-1.4）', () => {
  it('PUT 的 activeTabId 被记住，GET 原样返回（不再恒等于第一个标签）', () => {
    const tabs = [
      {
        id: 'tab-a',
        sortOrder: 0,
        kind: 'overview',
        projectId: null,
        targetPath: null,
        subTab: null,
        titleSnapshot: '工作台',
        scrollJson: null,
        navHistoryJson: null,
        navIndex: 0,
        isPinned: false,
      },
      {
        id: 'tab-b',
        sortOrder: 1,
        kind: 'project',
        projectId: 'p1',
        targetPath: 'src/app/store.ts',
        subTab: 'files',
        titleSnapshot: 'demo',
        scrollJson: null,
        navHistoryJson: null,
        navIndex: 1,
        isPinned: false,
      },
    ] as never;
    putSession(db, { tabs, activeTabId: 'tab-b' });
    const back = getSession(db);
    expect(back.activeTabId).toBe('tab-b');
    expect(back.tabs.map((t) => t.id)).toEqual(['tab-a', 'tab-b']);
    expect(back.tabs[1]?.targetPath).toBe('src/app/store.ts');
  });

  it('activeTabId 悬空（指向已关闭的标签）时回落到第一个标签而不是返回悬空 id', () => {
    const tabs = [
      {
        id: 'tab-x',
        sortOrder: 0,
        kind: 'overview',
        projectId: null,
        targetPath: null,
        subTab: null,
        titleSnapshot: '工作台',
        scrollJson: null,
        navHistoryJson: null,
        navIndex: 0,
        isPinned: false,
      },
    ] as never;
    putSession(db, { tabs, activeTabId: 'tab-gone' });
    expect(getSession(db).activeTabId).toBe('tab-x');
  });

  it('activeTabId 为 null（老库补列后的情形）时回落到第一个标签', () => {
    const tabs = [
      {
        id: 'tab-y',
        sortOrder: 0,
        kind: 'settings',
        projectId: null,
        targetPath: null,
        subTab: null,
        titleSnapshot: '设置',
        scrollJson: null,
        navHistoryJson: null,
        navIndex: 0,
        isPinned: false,
      },
    ] as never;
    putSession(db, { tabs, activeTabId: null });
    expect(getSession(db).activeTabId).toBe('tab-y');
  });

  it('保存空标签集合后 GET 返回空会话（activeTabId 为 null，不抛错）', () => {
    putSession(db, { tabs: [], activeTabId: null });
    expect(getSession(db)).toEqual({ tabs: [], activeTabId: null });
  });
});

describe('错误码（ERR-1）', () => {
  it('AppError 携带枚举 code 与状态码', () => {
    const e = new AppError('PATH_OUT_OF_SCOPE', '越界');
    expect(e.code).toBe('PATH_OUT_OF_SCOPE');
    expect(e.httpStatus).toBe(400);
  });
});
