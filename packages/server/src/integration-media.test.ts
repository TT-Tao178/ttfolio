/**
 * 集成测试 · 分析与媒体（P1 拆分自 integration.test.ts，2026-12-03）。
 * 用例内容与拆分前一字不差；夹具见 integration-setup.ts。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SseHub } from './core/sse.js';
import { analyzeProject } from './core/analyzer/index.js';
import { buildProjectIndex, queryContent } from './core/search.js';
import { buildProjectReport } from './routes/contract.js';
import { execFileSync } from 'node:child_process';
import { getProjectByPathKey, insertProject, listProjects, patchProject } from './db/repo/projectsRepo.js';
import { listMedia } from './db/repo/mediaRepo.js';
import { getArchiveViewSnapshot, pathKey, setArchiveViewSnapshot } from './db/repo/docsRepo.js';
import { hashFile, readTextFile } from './core/fsx.js';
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
  fs.rmSync(root, { recursive: true, force: true });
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

describe('分析器（红线 2/5/7）', () => {
  it('分析产出类型/语言/技术栈/Git 摘要且幂等', async () => {
    ensureProject();
    const id = (getProjectByPathKey(db, pathKey(projDir)) as { id: string }).id;
    const sse = new SseHub();
    const r1 = await analyzeProject(
      db,
      { id, dirPath: projDir, typeSource: 'analyzed', defaultArchDir: '架构图' },
      sse,
      noopCtx,
    );
    expect(r1.ok).toBe(true);
    const snap1 = listProjects(db, {})[0];
    if (snap1 === undefined) throw new Error('project missing');
    const r2 = await analyzeProject(
      db,
      { id, dirPath: projDir, typeSource: 'analyzed', defaultArchDir: '架构图' },
      sse,
      noopCtx,
    );
    const snap2 = listProjects(db, {})[0];
    if (snap2 === undefined) throw new Error('project missing');
    expect(r2.ok).toBe(true);
    expect(snap2.type).toBe(snap1.type);
    expect(snap2.techStack).toEqual(snap1.techStack);
    expect(snap2.languages.map((l) => l.language)).toEqual(snap1.languages.map((l) => l.language));
    expect(snap1.type).toBe('frontend');
    expect(snap1.gitIsRepo).toBe(true);
    expect(snap1.gitBranch).toBe('main');
  });

  it('分析前后仓库状态零变化（红线 5 前半）', async () => {
    ensureProject();
    const before = git(projDir, ['status', '--porcelain=v2']);
    const id = (getProjectByPathKey(db, pathKey(projDir)) as { id: string }).id;
    const sse = new SseHub();
    await analyzeProject(
      db,
      { id, dirPath: projDir, typeSource: 'analyzed', defaultArchDir: '架构图' },
      sse,
      noopCtx,
    );
    const after = git(projDir, ['status', '--porcelain=v2']);
    expect(after).toBe(before);
  });

  it('浏览/搜索不改项目目录（红线 2：哈希清单对比）', async () => {
    ensureProject();
    const manifest = (): Record<string, string> => {
      const out: Record<string, string> = {};
      const walk = (dir: string): void => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          if (e.name === '.git') continue;
          const full = path.join(dir, e.name);
          if (e.isDirectory()) walk(full);
          else out[path.relative(projDir, full)] = hashFile(full);
        }
      };
      walk(projDir);
      return out;
    };
    const before = manifest();
    // 只读操作：读文件、建索引、查询
    readTextFile(path.join(projDir, 'README.md'), 1024 * 1024);
    const id = (getProjectByPathKey(db, pathKey(projDir)) as { id: string }).id;
    await buildProjectIndex(db, id, projDir, noopCtx);
    queryContent(db, id, '内容一', 5);
    expect(manifest()).toEqual(before);
  });
});

describe('架构图查看快照（FR-13.9 ③ / T-106c）', () => {
  it('迁移 0007 就位；快照写读往返、坏 JSON 降级 null', () => {
    expect(db.pragma('user_version', { simple: true })).toBeGreaterThanOrEqual(7);
    // 快照表外键指向 archives，须先插一条真实图集行
    const dirA = path.join(root, 'snap-arch');
    fs.mkdirSync(dirA, { recursive: true });
    const p = insertProject(db, {
      dirPath: dirA,
      dirPathKey: pathKey(dirA),
      diskName: 'snap-arch',
      defaultArchDir: '架构图',
    });
    db.prepare(
      'INSERT INTO archives (id, project_id, dir_path, dir_path_key, entry_source, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run('arch-x', p.id, dirA, pathKey(dirA), 'list', new Date().toISOString());

    setArchiveViewSnapshot(db, 'arch-x', ['index.html', 'b.html'], '2026-10-21T00:00:00.000Z');
    expect(getArchiveViewSnapshot(db, 'arch-x')).toEqual({
      viewedAt: '2026-10-21T00:00:00.000Z',
      files: ['index.html', 'b.html'],
    });
    db.prepare(
      "UPDATE archive_view_snapshots SET html_files_json = '{bad' WHERE archive_id = 'arch-x'",
    ).run();
    expect(getArchiveViewSnapshot(db, 'arch-x')).toBeNull();
    expect(getArchiveViewSnapshot(db, 'arch-none')).toBeNull();
  });
});

describe('项目报告与外链（FR-13.12 / T-110）', () => {
  it('buildProjectReport 汇聚速览/外链/上下文包；外链 JSON 坏值回落空数组', () => {
    const dirR = path.join(root, '报告项目');
    fs.mkdirSync(dirR, { recursive: true });
    const p = insertProject(db, {
      dirPath: dirR,
      dirPathKey: pathKey(dirR),
      diskName: '报告项目',
      defaultArchDir: '架构图',
    });
    patchProject(db, p.id, {
      external_links_json: JSON.stringify([{ label: 'wiki', url: 'https://example.com/w' }]),
    });
    const md = buildProjectReport(db, p.id);
    expect(md).not.toBeNull();
    expect(md).toContain('# 报告项目 项目报告');
    expect(md).toContain('https://example.com/w');
    expect(md).toContain('项目上下文包');
    expect(md).toContain('未完成清单');
    // 坏 JSON 回落空数组，报告仍可生成
    patchProject(db, p.id, { external_links_json: '{bad' });
    expect(buildProjectReport(db, p.id)).not.toBeNull();
  });
});

describe('媒体扫描与索引（FR-13.5 / T-099）', () => {
  it('分析后图/音/视频入 media_files，重分析幂等；删除文件后从索引移除', async () => {
    const sse2 = new SseHub();
    // 用独立目录：projDir 在「失效项目」用例里已被软删除（dir_path_key 唯一约束）
    const mediaDir = path.join(root, 'media-demo');
    fs.mkdirSync(mediaDir, { recursive: true });
    const id = insertProject(db, {
      dirPath: mediaDir,
      dirPathKey: pathKey(mediaDir),
      diskName: 'media-demo',
      defaultArchDir: '架构图',
    }).id;
    fs.writeFileSync(path.join(mediaDir, 'pic.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    fs.mkdirSync(path.join(mediaDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(mediaDir, 'assets', 'clip.mp4'), Buffer.alloc(1024, 1));
    fs.writeFileSync(path.join(mediaDir, 'assets', 'bg.mp3'), Buffer.alloc(256, 2));
    fs.writeFileSync(path.join(mediaDir, 'note.md'), '# x');

    const r = await analyzeProject(
      db,
      { id, dirPath: mediaDir, typeSource: 'analyzed', defaultArchDir: '架构图' },
      sse2,
      noopCtx,
    );
    expect(r.ok).toBe(true);
    const items = listMedia(db, id);
    const kinds = new Map(items.map((m) => [m.path, m.kind]));
    expect(kinds.get('pic.png')).toBe('image');
    expect(kinds.get('assets/clip.mp4')).toBe('video');
    expect(kinds.get('assets/bg.mp3')).toBe('audio');
    expect(kinds.has('note.md')).toBe(false);
    expect(items.every((m) => m.bytes > 0)).toBe(true);
    expect(items.every((m) => m.mtime !== null)).toBe(true);

    // 重分析幂等（路径唯一约束 + 全量重写）
    const r2 = await analyzeProject(
      db,
      { id, dirPath: mediaDir, typeSource: 'analyzed', defaultArchDir: '架构图' },
      sse2,
      noopCtx,
    );
    expect(r2.ok).toBe(true);
    expect(listMedia(db, id)).toHaveLength(items.length);

    // 文件删除后重分析 → 索引移除
    fs.rmSync(path.join(mediaDir, 'assets', 'bg.mp3'));
    await analyzeProject(
      db,
      { id, dirPath: mediaDir, typeSource: 'analyzed', defaultArchDir: '架构图' },
      sse2,
      noopCtx,
    );
    const after = listMedia(db, id);
    expect(after.some((m) => m.path === 'assets/bg.mp3')).toBe(false);
  });
});
