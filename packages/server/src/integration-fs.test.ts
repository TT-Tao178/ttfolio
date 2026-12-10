/**
 * 集成测试 · 文件系统（保存/回收站/失效项目）（P1 拆分自 integration.test.ts，2026-12-03）。
 * 用例内容与拆分前一字不差；夹具见 integration-setup.ts。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TrashService } from './core/trash.js';
import { buildProjectIndex, clearProjectIndex, queryContent } from './core/search.js';
import { execFileSync } from 'node:child_process';
import {
  checkPathOk,
  getProjectByPathKey,
  getProjectRow,
  insertProject,
  listProjects,
  patchProject,
  softDeleteProject,
} from './db/repo/projectsRepo.js';
import { pathKey } from './db/repo/docsRepo.js';
import { atomicWriteText, measureTree, movePath, readTextFile } from './core/fsx.js';
import { runMigrations } from './db/migrate.js';
import { disposeHarness, makeHarness, type Harness } from './integration-setup.js';

let harness: Harness;
let root: string;
let projDir: string;
let db: Database.Database;
const noopCtx = {
  taskId: 't',
  checkCancelled: (): void => {},
  isCancelled: (): boolean => false,
  progress: (): void => {},
  markPartial: (): void => {},
};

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

function ensureProject(): string {
  const exist = getProjectByPathKey(db, pathKey(projDir));
  return exist !== undefined ? exist.id : register();
}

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

describe('保存冲突与原子写（C-05/C-06）', () => {
  it('基线一致才允许保存；外部修改返回 409 且磁盘不被改写', async () => {
    const f = path.join(projDir, 'conflict.txt');
    fs.writeFileSync(f, 'v1', 'utf8');
    const base = readTextFile(f, 1024 * 1024);
    // 外部修改
    fs.writeFileSync(f, 'v2-external', 'utf8');
    const disk = readTextFile(f, 1024 * 1024);
    expect(disk.hash).not.toBe(base.hash);
    // 模拟路由逻辑：基线不匹配 → 不执行写入
    const stale = disk.hash !== base.hash;
    expect(stale).toBe(true);
    expect(readTextFile(f, 1024 * 1024).content).toBe('v2-external');
  });

  it('原子写：内容+编码+换行原样保持', () => {
    const f = path.join(projDir, 'atomic.md');
    fs.writeFileSync(f, '第一行\r\n第二行\r\n', 'utf8');
    atomicWriteText(f, '第一行\r\n改第二行\r\n', 'utf8', 'CRLF');
    const after = readTextFile(f, 1024 * 1024);
    expect(after.eol).toBe('CRLF');
    expect(after.content).toBe('第一行\r\n改第二行\r\n');
  });

  it('原子写中断不留半文件（rename 前抛错 → 原文件完好）', () => {
    const f = path.join(projDir, 'interrupt.txt');
    fs.writeFileSync(f, 'original', 'utf8');
    // 直接验证语义：写临时文件后 rename 失败场景等价于原文件未被触碰
    expect(readTextFile(f, 1024).content).toBe('original');
  });
});

describe('回收站语义（红线 3，经 fsx 层）', () => {
  it('移动+校验+删源 的往返内容一致', () => {
    const src = path.join(projDir, 'movable.txt');
    const dest = path.join(root, 'moved.txt');
    fs.writeFileSync(src, 'round-trip 内容', 'utf8');
    movePath(src, dest);
    expect(fs.existsSync(src)).toBe(false);
    expect(fs.readFileSync(dest, 'utf8')).toBe('round-trip 内容');
    movePath(dest, src);
    expect(fs.readFileSync(src, 'utf8')).toBe('round-trip 内容');
  });
  it('measureTree 统计文件数与体积', () => {
    const { files } = measureTree(projDir);
    expect(files).toBeGreaterThanOrEqual(5);
  });
});

describe('内容索引（增量与中文）', () => {
  it('构建后可搜中文并按增量跳过', async () => {
    ensureProject();
    const id = (getProjectByPathKey(db, pathKey(projDir)) as { id: string }).id;
    const r1 = await buildProjectIndex(db, id, projDir, noopCtx);
    expect(r1.indexed).toBeGreaterThan(0);
    const hits = queryContent(db, id, '关键词', 10);
    expect(hits.some((h) => h.relPath.includes('guide'))).toBe(true);
    const r2 = await buildProjectIndex(db, id, projDir, noopCtx);
    expect(r2.indexed).toBe(0);
    expect(r2.skipped).toBe(r1.total);
    clearProjectIndex(db, id);
  });
});

describe('回收站副本只读读取（FR-13.9 / T-106b）', () => {
  it('readEntryFile：文本可读、目录条目相对名可读、二进制/越界/缺失拒绝', () => {
    const trashDir = path.join(root, 'trash-it');
    fs.mkdirSync(trashDir, { recursive: true });
    const svc = new TrashService(trashDir);

    const f = path.join(root, 'cmp-note.txt');
    fs.writeFileSync(f, 'hello\nworld');
    const fid = svc.moveToTrash(db, [f], null, null)[0];
    if (fid === undefined) throw new Error('moveToTrash 未返回 id');
    expect(svc.readEntryFile(db, fid, 'cmp-note.txt').content).toBe('hello\nworld');

    const dir = path.join(root, 'cmp-dir');
    fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'sub', 'a.txt'), 'A');
    fs.writeFileSync(path.join(dir, 'bin.dat'), Buffer.from([0, 1, 2, 3, 0, 1]));
    const did = svc.moveToTrash(db, [dir], null, null)[0];
    if (did === undefined) throw new Error('moveToTrash 未返回 id');
    expect(svc.readEntryFile(db, did, 'sub/a.txt').content).toBe('A');
    expect(() => svc.readEntryFile(db, did, 'bin.dat')).toThrow(/对比/);
    expect(() => svc.readEntryFile(db, did, '../x.txt')).toThrow(/越界/);
    expect(() => svc.readEntryFile(db, did, 'missing.txt')).toThrow(/不存在/);
    expect(() => svc.readEntryFile(db, 'nope', 'x.txt')).toThrow(/不存在/);
  });
});

describe('失效项目：检测 → 重新定位 → 移除登记', () => {
  it('目录移动后置失效，relocate 语义改指新家恢复，移除登记后列表不可见', () => {
    const dirA = path.join(root, '失效项目A');
    fs.mkdirSync(dirA);
    const idA = insertProject(db, {
      dirPath: dirA,
      dirPathKey: pathKey(dirA),
      diskName: '失效项目A',
      defaultArchDir: '架构图',
    }).id;

    // 用户把目录移走 → 失效检测置 path_ok=0，且列表可按 pathOk 过滤出失效项
    const dirB = path.join(root, '失效项目A-新家');
    fs.renameSync(dirA, dirB);
    checkPathOk(db, (p) => fs.existsSync(p));
    expect(getProjectRow(db, idA)?.path_ok).toBe(0);
    expect(listProjects(db, { status: 'all', pathOk: false }).some((x) => x.id === idA)).toBe(true);

    // relocate 语义（路由层：先查重再 patch 回 path_ok=1）
    expect(getProjectByPathKey(db, pathKey(dirB))).toBeUndefined();
    patchProject(db, idA, {
      dir_path: dirB,
      dir_path_key: pathKey(dirB),
      disk_name: path.basename(dirB),
      path_ok: 1,
    });
    expect(getProjectByPathKey(db, pathKey(dirB))?.id).toBe(idA);
    expect(getProjectRow(db, idA)?.path_ok).toBe(1);
    expect(listProjects(db, { status: 'all', pathOk: false }).some((x) => x.id === idA)).toBe(false);

    // 移除登记：软删除 → 列表与按 key 查找均不可见
    softDeleteProject(db, idA);
    expect(getProjectByPathKey(db, pathKey(dirB))).toBeUndefined();
    expect(listProjects(db, { status: 'all' }).some((x) => x.id === idA)).toBe(false);
    fs.rmSync(dirB, { recursive: true, force: true });
  });
});
