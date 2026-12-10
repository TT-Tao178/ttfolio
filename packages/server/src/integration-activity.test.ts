/**
 * 集成测试 · 活动（标签/任务/活动流水/未完成清单）（P1 拆分自 integration.test.ts，2026-12-03）。
 * 用例内容与拆分前一字不差；夹具见 integration-setup.ts。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import path from 'node:path';
import { getProjectByPathKey, insertProject, softDeleteProject } from './db/repo/projectsRepo.js';
import { pathKey } from './db/repo/docsRepo.js';
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createTodo, listTodos, patchTodo } from './db/repo/sessionRepo.js';
import {
  failStaleRunningTaskRuns,
  finishTaskRun,
  getTaskRun,
  insertTaskRun,
  purgeOldTaskRuns,
} from './db/repo/taskRunRepo.js';
import {
  getSetting,
  listActivity,
  listRecentFiles,
  logActivity,
  recordRecentFile,
  setSetting,
} from './db/repo/metaRepo.js';
import { deleteTag, listTagsWithCount, mergeTag, renameTag } from './db/repo/tagsRepo.js';
import { runMigrations } from './db/migrate.js';
import { disposeHarness, makeHarness, type Harness } from './integration-setup.js';

function ensureProject(): string {
  const exist = getProjectByPathKey(db, pathKey(projDir));
  return exist
    ? exist.id
    : insertProject(db, {
        dirPath: projDir,
        dirPathKey: pathKey(projDir),
        diskName: path.basename(projDir),
        defaultArchDir: '架构图',
      }).id;
}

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
  ensureProject();
});

afterAll(() => {
  disposeHarness(harness);
});

describe('跨项目未完成清单（FR-9.3 / T-109）', () => {
  it('scope=all 跨项目聚合、includeDone=0 只留未完成、已移除项目剔除', () => {
    const dirA = path.join(root, 'todo 项目甲');
    const dirB = path.join(root, 'todo 项目乙');
    fs.mkdirSync(dirA, { recursive: true });
    fs.mkdirSync(dirB, { recursive: true });
    const pa = insertProject(db, {
      dirPath: dirA,
      dirPathKey: pathKey(dirA),
      diskName: 'todo 项目甲',
      defaultArchDir: '架构图',
    });
    const pb = insertProject(db, {
      dirPath: dirB,
      dirPathKey: pathKey(dirB),
      diskName: 'todo 项目乙',
      defaultArchDir: '架构图',
    });
    createTodo(db, { projectId: pa.id, title: '甲任务', category: null, dueOn: '2026-10-01', sortOrder: 1 });
    createTodo(db, { projectId: pb.id, title: '乙任务', category: null, dueOn: null, sortOrder: 2 });
    const doneOne = createTodo(db, {
      projectId: pb.id,
      title: '乙已完成',
      category: null,
      dueOn: null,
      sortOrder: 3,
    });
    expect(patchTodo(db, doneOne.id, { done: true })).toBe(true);

    const open = listTodos(db, { scopeAll: true, includeDone: false });
    expect(open.map((t) => t.title)).toEqual(['甲任务', '乙任务']);
    expect(open.every((t) => !t.done)).toBe(true);

    // 软删项目后其清单不再出现在跨项目视图（JOIN projects 剔除）
    softDeleteProject(db, pb.id);
    const after = listTodos(db, { scopeAll: true, includeDone: false });
    expect(after.map((t) => t.title)).toEqual(['甲任务']);
  });
});

describe('活动查询与最近查看（FR-13.8 / T-105）', () => {
  it('listActivity 过滤（kind 前缀/级别/offset）；recent_files 计数与项目过滤；pins 存取', () => {
    logActivity(db, { kind: 'git.commit', level: 'L2' });
    logActivity(db, { kind: 'trash.empty', level: 'L3' });
    // recent_files 外键指向 projects，须用真实项目行
    const dirR = path.join(root, 'recent 项目');
    fs.mkdirSync(dirR, { recursive: true });
    const pr = insertProject(db, {
      dirPath: dirR,
      dirPathKey: pathKey(dirR),
      diskName: 'recent 项目',
      defaultArchDir: '架构图',
    });
    recordRecentFile(db, pr.id, 'docs/a.md');
    recordRecentFile(db, pr.id, 'docs/a.md');

    const all = listActivity(db, { limit: 100 });
    expect(all.length).toBeGreaterThanOrEqual(2);
    const gitOnly = listActivity(db, { limit: 100, kindPrefix: 'git.' });
    expect(gitOnly).toHaveLength(1);
    expect(gitOnly[0]?.kind).toBe('git.commit');
    const l3 = listActivity(db, { limit: 100, level: 'L3' });
    expect(l3.length).toBeGreaterThanOrEqual(1);
    expect(l3.every((e) => e.level === 'L3')).toBe(true);
    const paged = listActivity(db, { limit: 1, offset: 1 });
    expect(paged).toHaveLength(1);
    expect(paged[0]?.id).not.toBe(all[0]?.id);

    const recent = listRecentFiles(db, 10);
    const ax = recent.find((r) => r.path === 'docs/a.md');
    expect(ax?.openCount).toBe(2);
    expect(ax?.projectId).toBe(pr.id);
    const onlyR = listRecentFiles(db, 10, pr.id);
    expect(onlyR.length).toBeGreaterThan(0);
    expect(onlyR.every((r) => r.projectId === pr.id)).toBe(true);

    setSetting(db, 'recent_pins', JSON.stringify([`${pr.id}|docs/a.md`]));
    expect(getSetting(db, 'recent_pins')).toBe(`["${pr.id}|docs/a.md"]`);
  });
});

describe('标签中枢（FR-13.10 / T-107）', () => {
  it('rename：重名拒绝/不存在；merge：引用迁移去重 + 源删除；delete：级联计数', () => {
    const dirT = path.join(root, 'tag 项目');
    fs.mkdirSync(dirT, { recursive: true });
    const pt = insertProject(db, {
      dirPath: dirT,
      dirPathKey: pathKey(dirT),
      diskName: 'tag 项目',
      defaultArchDir: '架构图',
    });
    const ins = db.prepare('INSERT INTO tags (id, name) VALUES (?, ?)');
    ins.run('tag-a', '前端');
    ins.run('tag-b', 'fe');
    ins.run('tag-c', '孤立');
    const link = db.prepare('INSERT OR IGNORE INTO project_tags (project_id, tag_id) VALUES (?, ?)');
    link.run(pt.id, 'tag-a');
    link.run(pt.id, 'tag-b');

    // 重命名：重名冲突 / 不存在 / 正常
    expect(renameTag(db, 'tag-a', 'fe')).toBe('conflict');
    expect(renameTag(db, 'tag-x', '新名')).toBe('notfound');
    expect(renameTag(db, 'tag-a', '前端栈')).toBe('ok');

    // 合并：tag-b 引用迁到 tag-a（项目已挂 tag-a → OR IGNORE 去重，moved=0 但引用保留）
    const r = mergeTag(db, 'tag-b', 'tag-a');
    expect(r).toEqual({ status: 'ok', moved: 0 });
    expect(mergeTag(db, 'tag-a', 'tag-a')).toEqual({ status: 'same' });
    expect(mergeTag(db, 'tag-x', 'tag-a')).toEqual({ status: 'missing' });
    const refs = db
      .prepare<[string], { c: number }>('SELECT COUNT(*) AS c FROM project_tags WHERE tag_id = ?')
      .get('tag-a');
    expect(refs?.c).toBe(1);
    expect(db.prepare('SELECT id FROM tags WHERE id = ?').get('tag-b')).toBeUndefined();

    // 删除：返回受影响项目数，级联清引用
    expect(deleteTag(db, 'tag-c')).toBe(0);
    expect(deleteTag(db, 'tag-a')).toBe(1);
    expect(db.prepare('SELECT COUNT(*) AS c FROM project_tags').get()).toEqual({ c: 0 });
    const listed = listTagsWithCount(db).find((t) => t.id === 'tag-a');
    expect(listed).toBeUndefined();
  });
});

describe('任务历史（FR-13.11 / T-108）', () => {
  it('task_runs 落库/完成/崩溃判死/保留清理', () => {
    insertTaskRun(db, {
      id: 'tr-1',
      kind: 'index',
      title: '建立内容索引：demo',
      startedAt: new Date().toISOString(),
    });
    finishTaskRun(db, {
      id: 'tr-1',
      status: 'error',
      error: '文件被占用',
      finishedAt: new Date().toISOString(),
      done: 3,
      total: 10,
    });
    const row = getTaskRun(db, 'tr-1');
    expect(row?.status).toBe('error');
    expect(row?.error).toBe('文件被占用');
    expect(row?.durationMs).not.toBeNull();

    // 崩溃遗留：started_at 很旧的 running 判死为 error
    insertTaskRun(db, { id: 'tr-2', kind: 'analyze', title: 'x', startedAt: '2020-01-01T00:00:00.000Z' });
    failStaleRunningTaskRuns(db);
    expect(getTaskRun(db, 'tr-2')?.status).toBe('error');

    // 保留清理：30 天内的留下、超期的删除
    purgeOldTaskRuns(db, 30);
    expect(getTaskRun(db, 'tr-2')).toBeNull();
    expect(getTaskRun(db, 'tr-1')).not.toBeNull();
  });
});
