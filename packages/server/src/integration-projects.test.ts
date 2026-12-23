/**
 * 项目导入/移出/重定位 + 项目文档多级目录扫描 的 HTTP 集成测试。
 * 覆盖：粘贴噪声清洗、批量父目录、重复/复活、盘符根确认预检、移除登记/删除文件、
 * 批量移除、监听摘除、重定位冲突、文档递归扫描与挂载去重。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { buildApp } from './app.js';
import { LibraryStore } from './db/index.js';
import { runMigrations } from './db/migrate.js';
import { createLogger } from './core/logger.js';
import { SseHub } from './core/sse.js';
import { TaskManager } from './core/tasks.js';
import { WatcherManager } from './core/watcher.js';
import { TrashService } from './core/trash.js';
import { ChangeTracker } from './core/changes.js';
import type { AppContext } from './context.js';

let root: string;
let app: FastifyInstance;
let ctx: AppContext;
const port = 7798;
const token = 'b'.repeat(48);

interface InjectResult {
  statusCode: number;
  json(): Record<string, unknown>;
}

type ApiOk<T> = { ok: true; data: T };
type ApiErr = { ok: false; error: { code: string; message: string } };

interface ProjectSummaryLike {
  id: string;
  alias: string | null;
  diskName: string;
  dirPath: string;
  status: string;
  rev: number;
  pathOk: boolean;
  collections: string[];
  tags: string[];
}

interface DocItem {
  path: string;
  mountId: string | null;
  source: 'project' | 'mount';
  label: string;
  existsOk: boolean;
  refs: number;
}

const sseEvents: Array<{ event: string; data: Record<string, unknown> }> = [];

async function inject(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  opts: { body?: Record<string, unknown> } = {},
): Promise<InjectResult> {
  const headers: Record<string, string> = {
    host: `127.0.0.1:${port}`,
    'x-ttfolio-token': token,
  };
  const res = await app.inject({ method, url, headers, payload: opts.body } as unknown as InjectOptions);
  return res as unknown as InjectResult;
}

function dataOf<T>(res: InjectResult): T {
  return (res.json() as ApiOk<T>).data;
}

function errorOf(res: InjectResult): { code: string; message: string } {
  return (res.json() as ApiErr).error;
}

function mkdir(...segs: string[]): string {
  const p = path.join(root, ...segs);
  fs.mkdirSync(p, { recursive: true });
  return p;
}

function mkproj(name: string, files: string[] = ['README.md']): string {
  const dir = mkdir(name);
  for (const f of files) {
    const full = path.join(dir, f);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, `# ${f}\n`);
  }
  return dir;
}

async function importPaths(
  paths: string[],
  extra: Record<string, unknown> = {},
): Promise<{ statusCode: number; added: string[]; skipped: Array<{ path: string; reason: string }> }> {
  const res = await inject('POST', '/api/projects', { body: { paths, ...extra } });
  if (res.statusCode !== 200) {
    return { statusCode: res.statusCode, added: [], skipped: [] };
  }
  return {
    statusCode: res.statusCode,
    ...dataOf<{ added: string[]; skipped: Array<{ path: string; reason: string }> }>(res),
  };
}

async function listActive(): Promise<ProjectSummaryLike[]> {
  return dataOf<ProjectSummaryLike[]>(await inject('GET', '/api/projects'));
}

/** 取最新 rev 再 PATCH（分析任务完成时也会 rev+1，避免测试与后台分析抢跑）。 */
async function patchProject(id: string, fields: Record<string, unknown>): Promise<InjectResult> {
  for (let i = 0; i < 8; i++) {
    const detail = await inject('GET', `/api/projects/${id}`);
    if (detail.statusCode !== 200) return detail;
    const rev = dataOf<ProjectSummaryLike>(detail).rev;
    const res = await inject('PATCH', `/api/projects/${id}`, { body: { rev, ...fields } });
    if (res.statusCode !== 409) return res;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error('patchProject 重试耗尽');
}

async function getDocs(projectId: string): Promise<DocItem[]> {
  const res = await inject('GET', `/api/projects/${projectId}/docs`);
  expect(res.statusCode).toBe(200);
  return dataOf<{ docs: DocItem[] }>(res).docs;
}

/** 等后台分析任务收尾（避免测试与异步分析抢目录句柄/rev）。 */
async function waitIdle(timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (ctx.tasks.list().length > 0 && Date.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, 40));
  }
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ttfolio-projects-it-'));
  const logDir = path.join(root, 'logs');
  const trashDir = path.join(root, 'trash');
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(logDir, { recursive: true });
  fs.mkdirSync(trashDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const store = new LibraryStore({ id: 'default', dbFile: path.join(dataDir, 'library.db') });
  const db = store.open();
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  runMigrations(db, null);

  const sse = new SseHub();
  sse.subscribe(
    (chunk) => {
      const m = /event: ([^\n]+)\ndata: (.+)\n/.exec(chunk);
      if (m !== null && m[1] !== undefined && m[2] !== undefined) {
        sseEvents.push({ event: m[1], data: JSON.parse(m[2]) as Record<string, unknown> });
      }
    },
    () => {},
  );
  const logger = createLogger(logDir);
  ctx = {
    logger,
    sse,
    tasks: new TaskManager(sse, logger),
    watcher: new WatcherManager(sse, logger),
    trash: new TrashService(trashDir),
    changes: new ChangeTracker(() => db, sse, logger),
    layout: {
      dataDir,
      dbFile: path.join(dataDir, 'library.db'),
      backupDir: path.join(dataDir, 'backups'),
      trashDir,
      thumbsDir: path.join(dataDir, 'thumbs'),
      logDir,
      runtimeFile: path.join(dataDir, 'runtime.json'),
    },
    store,
    db: () => store.get(),
    token,
    port,
    userContentPort: port + 100,
    webDist: null,
    startedAt: Date.now(),
    version: '0.0.0-test',
    dbSize: () => 0,
  };
  app = buildApp(ctx);
});

afterAll(async () => {
  await app.close();
  ctx.watcher.unwatchAll();
  // 给 fire-and-forget 的分析任务一点收尾时间，避免关库时仍在写
  await new Promise((r) => setTimeout(r, 250));
  ctx.store.close();
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
  } catch {
    /* 忽略：临时目录由系统回收 */
  }
});

describe('项目文档列表：多级目录递归扫描', () => {
  let pid: string;
  let mountDir: string;

  beforeAll(async () => {
    const dir = mkproj('docProj', [
      'EDIT_GUIDE.md',
      'README.md',
      'docs/guide.md',
      'docs/nested/deep.md',
      '教材/README.md',
      '教材/二次元插画入门教材.md',
      '教材/插图/线稿.md',
      '教材/notes.txt',
      '教材/deck.pdf',
      'node_modules/pkg/README.md',
      '.hidden/secret.md',
      '教材/.secret/b.md',
      'app.ts',
    ]);
    const r = await importPaths([dir]);
    expect(r.added).toHaveLength(1);
    pid = r.added[0] ?? '';
    mountDir = mkproj('mountDir', ['guide.md', 'sub/inner.md', 'readme.txt', 'pic.png']);
  });

  it('嵌套子目录文档（教材/README.md、docs/nested/deep.md 等）都进项目内文档', async () => {
    const docs = await getDocs(pid);
    const projectPaths = docs
      .filter((d) => d.source === 'project')
      .map((d) => d.path)
      .sort();
    expect(projectPaths).toEqual(
      [
        'EDIT_GUIDE.md',
        'README.md',
        'docs/guide.md',
        'docs/nested/deep.md',
        '教材/README.md',
        '教材/deck.pdf',
        '教材/二次元插画入门教材.md',
        '教材/插图/线稿.md',
      ].sort(),
    );
    // 内置忽略规则（node_modules）与点开头隐藏目录不下钻；项目内不收录 .txt
    expect(projectPaths.some((p) => p.includes('node_modules'))).toBe(false);
    expect(projectPaths.some((p) => p.includes('.hidden'))).toBe(false);
    expect(projectPaths.some((p) => p.includes('.secret'))).toBe(false);
    expect(projectPaths.some((p) => p.endsWith('.txt'))).toBe(false);
  });

  it('嵌套项目文档可直接读取内容（内容接口路径解析正常）', async () => {
    const res = await inject(
      'GET',
      `/api/docs/content?projectId=${pid}&path=${encodeURIComponent('教材/README.md')}`,
    );
    expect(res.statusCode).toBe(200);
    const d = dataOf<{ content: string }>(res);
    expect(d.content).toContain('# 教材/README.md');
  });

  it('目录挂载递归扫描（保留 .txt 口径），支持嵌套读取', async () => {
    const mres = await inject('POST', `/api/projects/${pid}/mounts`, {
      body: { path: mountDir, label: '外挂' },
    });
    expect(mres.statusCode).toBe(200);
    const mountId = dataOf<{ id: string }>(mres).id;
    const docs = await getDocs(pid);
    const mountDocs = docs.filter((d) => d.source === 'mount');
    expect(mountDocs.map((d) => d.label).sort()).toEqual(
      ['外挂/guide.md', '外挂/readme.txt', '外挂/sub/inner.md'].sort(),
    );
    expect(mountDocs.every((d) => d.mountId === mountId && d.existsOk)).toBe(true);
    const inner = mountDocs.find((d) => d.label === '外挂/sub/inner.md');
    expect(inner).toBeDefined();
    const content = await inject(
      'GET',
      `/api/docs/content?projectId=${pid}&mountId=${mountId}&path=${encodeURIComponent(inner?.path ?? '')}`,
    );
    expect(content.statusCode).toBe(200);
    expect(dataOf<{ content: string }>(content).content).toContain('# sub/inner.md');
  });

  it('挂在项目内子目录上的挂载不重复列出同一物理文件', async () => {
    const innerMount = path.join(root, 'docProj', '教材');
    const mres = await inject('POST', `/api/projects/${pid}/mounts`, {
      body: { path: innerMount, label: '教材' },
    });
    expect(mres.statusCode).toBe(200);
    const docs = await getDocs(pid);
    const hits = docs.filter((d) => d.path.endsWith('二次元插画入门教材.md'));
    expect(hits).toHaveLength(1);
    expect(hits[0]?.source).toBe('project');
  });
});

describe('导入项目：粘贴噪声、批量、跳过与复活', () => {
  it('带引号/首尾空白/\\\\?\\ 前缀的路径都能登记', async () => {
    const dir = mkproj('alpha 项目');
    const r1 = await importPaths([`  "${dir}"  `]);
    expect(r1.added).toHaveLength(1);
    const list = await listActive();
    expect(list.find((p) => p.id === r1.added[0])?.diskName).toBe('alpha 项目');

    const dirG = mkproj('gamma 项目');
    const r2 = await importPaths([`\\\\?\\${dirG}`]);
    expect(r2.added).toHaveLength(1);
    expect((await listActive()).some((p) => p.id === r2.added[0])).toBe(true);
  });

  it('同批重复 + 已登记重复：只新增未登记的，其余进 skipped 并给出原因', async () => {
    const dirA = path.join(root, 'alpha 项目');
    const dirB = mkproj('beta 项目');
    const r = await importPaths([dirA, dirB, dirB]);
    expect(r.added).toHaveLength(1);
    expect(r.skipped).toHaveLength(2);
    expect(r.skipped.every((s) => s.reason.includes('已登记为'))).toBe(true);
    const list = await listActive();
    expect(list.filter((p) => p.diskName === 'beta 项目')).toHaveLength(1);
  });

  it('文件与不存在的路径被跳过，不影响其他合法路径', async () => {
    const file = path.join(root, 'not-a-dir.txt');
    fs.writeFileSync(file, 'x');
    const okDir = mkproj('mixed 项目');
    const missing = path.join(root, '不存在的目录-xyz');
    const r = await importPaths([file, missing, okDir]);
    expect(r.added).toHaveLength(1);
    expect(r.skipped).toHaveLength(2);
    const fileReason = r.skipped.find((s) => s.path === file)?.reason ?? '';
    expect(fileReason).toContain('不是文件夹');
    expect(r.skipped.some((s) => s.path === missing && s.reason.length > 0)).toBe(true);
  });

  it('父目录批量登记：parentPath 带引号/空白也能登记勾选的子目录', async () => {
    const parent = mkdir('batchParent');
    fs.mkdirSync(path.join(parent, 'kid one'));
    fs.mkdirSync(path.join(parent, 'kid two'));
    fs.writeFileSync(path.join(parent, 'a-file.txt'), 'x');
    const res = await inject('POST', '/api/projects', {
      body: {
        parentPath: `  "${parent}"  `,
        children: ['kid one', 'kid two', 'a-file.txt'],
      },
    });
    expect(res.statusCode).toBe(200);
    const d = dataOf<{ added: string[]; skipped: Array<{ path: string; reason: string }> }>(res);
    expect(d.added).toHaveLength(2);
    expect(d.skipped).toHaveLength(1);
    const list = await listActive();
    const names = list.map((p) => p.diskName);
    expect(names).toContain('kid one');
    expect(names).toContain('kid two');
  });

  it('盘符根目录确认预检：整单先拒收，合法项目不会被半途落库', async () => {
    if (process.platform !== 'win32') return;
    const dir = mkproj('before-root 项目');
    const res = await inject('POST', '/api/projects', { body: { paths: [dir, 'C:\\'] } });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).code).toBe('CONFIRM_REQUIRED');
    const list = await listActive();
    expect(list.some((p) => p.dirPath === fs.realpathSync(dir))).toBe(false);
  });

  it('移除登记后再导入同目录：原地复活（保留别名、复位归档状态、归属不回填）', async () => {
    const dir = mkproj('revive 项目');
    const first = await importPaths([dir]);
    const id = first.added[0] ?? '';
    expect(id).not.toBe('');

    // 归属：加入集合与标签，以便验证移除后清空、复活后不回填
    const col = dataOf<{ id: string }>(
      await inject('POST', '/api/collections', { body: { name: '复活测试集合' } }),
    );
    const memberRes = await inject('POST', `/api/collections/${col.id}/members`, {
      body: { projectIds: [id] },
    });
    expect(memberRes.statusCode).toBe(200);
    const tag = dataOf<{ id: string }>(
      await inject('POST', `/api/projects/${id}/tags`, { body: { name: '复活标签' } }),
    );

    // 设置别名并归档
    const p1 = await patchProject(id, { alias: '我的别名', status: 'archived' });
    expect(p1.statusCode).toBe(200);

    const del = await inject('DELETE', `/api/projects/${id}?mode=unregister`);
    expect(del.statusCode).toBe(200);
    expect((await listActive()).some((p) => p.id === id)).toBe(false);
    expect(fs.existsSync(dir)).toBe(true);

    const again = await importPaths([dir]);
    expect(again.added).toEqual([id]);
    const after = await listActive();
    const revived = after.find((p) => p.id === id);
    expect(revived).toBeDefined();
    expect(revived?.alias).toBe('我的别名');
    expect(revived?.status).toBe('active');
    expect(revived?.collections).toEqual([]);
    expect(revived?.tags).toEqual([]);
    expect(tag.id).toBeTruthy();
  });
});

describe('移除登记 / 移除并删除 / 批量移除', () => {
  it('移除登记：软删、文件保留、列表与详情不可见、二次移除 404、集合标签计数归零', async () => {
    const dir = mkproj('remove 项目', ['README.md', 'docs/a.md']);
    const id = (await importPaths([dir])).added[0] ?? '';
    const col = dataOf<{ id: string }>(
      await inject('POST', '/api/collections', { body: { name: '移除测试集合' } }),
    );
    await inject('POST', `/api/collections/${col.id}/members`, { body: { projectIds: [id] } });
    await inject('POST', `/api/projects/${id}/tags`, { body: { name: '移除标签' } });

    const del = await inject('DELETE', `/api/projects/${id}?mode=unregister`);
    expect(del.statusCode).toBe(200);
    expect(dataOf<{ removed: boolean; mode: string }>(del)).toEqual({ removed: true, mode: 'unregister' });
    expect(fs.existsSync(dir)).toBe(true);
    expect((await listActive()).some((p) => p.id === id)).toBe(false);
    expect((await inject('GET', `/api/projects/${id}`)).statusCode).toBe(404);
    expect((await inject('GET', `/api/projects/${id}/docs`)).statusCode).toBe(404);
    expect((await inject('DELETE', `/api/projects/${id}?mode=unregister`)).statusCode).toBe(404);

    const cols = dataOf<Array<{ id: string; memberCount: number }>>(await inject('GET', '/api/collections'));
    expect(cols.find((c) => c.id === col.id)?.memberCount).toBe(0);
    const tags = dataOf<Array<{ name: string; projectCount: number }>>(await inject('GET', '/api/tags'));
    expect(tags.find((t) => t.name === '移除标签')?.projectCount).toBe(0);

    // 移除登记广播 project.updated
    expect(sseEvents.some((e) => e.event === 'project.updated' && e.data['projectId'] === id)).toBe(true);
  });

  it('移除登记会摘掉文件监听', async () => {
    const dir = mkproj('watch-unregister 项目');
    const id = (await importPaths([dir])).added[0] ?? '';
    const p = await patchProject(id, { watchMode: 'on' });
    expect(p.statusCode).toBe(200);
    expect(ctx.watcher.isWatching(id)).toBe(true);

    await inject('DELETE', `/api/projects/${id}?mode=unregister`);
    expect(ctx.watcher.isWatching(id)).toBe(false);
  });

  it('删除需 confirm=1：未确认时 400 且项目/监听/磁盘均保持原状', async () => {
    const dir = mkproj('delete-guard 项目');
    const id = (await importPaths([dir])).added[0] ?? '';
    await patchProject(id, { watchMode: 'on' });
    expect(ctx.watcher.isWatching(id)).toBe(true);

    const noConfirm = await inject('DELETE', `/api/projects/${id}?mode=delete`);
    expect(noConfirm.statusCode).toBe(400);
    expect(errorOf(noConfirm).code).toBe('CONFIRM_REQUIRED');
    expect(fs.existsSync(dir)).toBe(true);
    expect((await listActive()).some((p) => p.id === id)).toBe(true);
    expect(ctx.watcher.isWatching(id)).toBe(true);
  });

  it('移除并删除：目录移入回收站、项目软删、监听摘除、trash.changed 广播', async () => {
    const dir = mkproj('delete 项目', ['README.md']);
    const id = (await importPaths([dir])).added[0] ?? '';
    await patchProject(id, { watchMode: 'on' });

    const res = await inject('DELETE', `/api/projects/${id}?mode=delete&confirm=1`);
    expect(res.statusCode).toBe(200);
    expect(dataOf<{ mode: string }>(res).mode).toBe('delete');
    expect(fs.existsSync(dir)).toBe(false);
    expect(ctx.watcher.isWatching(id)).toBe(false);
    expect((await listActive()).some((p) => p.id === id)).toBe(false);

    const trash = dataOf<Array<{ id: string; originPath: string; projectId: string | null }>>(
      await inject('GET', '/api/trash'),
    );
    const entry = trash.find((t) => t.originPath === dir);
    expect(entry).toBeDefined();
    expect(entry?.projectId).toBe(id);
    expect(sseEvents.some((e) => e.event === 'trash.changed')).toBe(true);
  });

  it('批量移除登记：逐条软删+摘监听+广播，不存在的 id 记 failed，磁盘文件保留', async () => {
    const dirA = mkproj('batch-a');
    const dirB = mkproj('batch-b');
    const idA = (await importPaths([dirA])).added[0] ?? '';
    const idB = (await importPaths([dirB])).added[0] ?? '';
    await patchProject(idA, { watchMode: 'on' });
    await patchProject(idB, { watchMode: 'on' });
    expect(ctx.watcher.isWatching(idA)).toBe(true);
    expect(ctx.watcher.isWatching(idB)).toBe(true);
    sseEvents.length = 0;

    const res = await inject('POST', '/api/projects/batch-action', {
      body: { projectIds: [idA, 'no-such-id', idB], action: 'unregister' },
    });
    expect(res.statusCode).toBe(200);
    const d = dataOf<{ done: number; failed: string[] }>(res);
    expect(d.done).toBe(2);
    expect(d.failed).toEqual(['no-such-id']);
    expect(fs.existsSync(dirA)).toBe(true);
    expect(fs.existsSync(dirB)).toBe(true);
    expect(ctx.watcher.isWatching(idA)).toBe(false);
    expect(ctx.watcher.isWatching(idB)).toBe(false);
    const list = await listActive();
    expect(list.some((p) => p.id === idA || p.id === idB)).toBe(false);
    for (const id of [idA, idB]) {
      expect(sseEvents.some((e) => e.event === 'project.updated' && e.data['projectId'] === id)).toBe(true);
    }
  });
});

describe('重定位与磁盘改名', () => {
  it('重定位到「已移除登记」项目的旧址返回 409 而非 UNIQUE 500', async () => {
    const dirA = mkproj('reloc-a');
    const dirB = mkproj('reloc-b');
    const idA = (await importPaths([dirA])).added[0] ?? '';
    const idB = (await importPaths([dirB])).added[0] ?? '';
    await inject('DELETE', `/api/projects/${idB}?mode=unregister`);

    const res = await inject('POST', `/api/projects/${idA}/relocate`, { body: { dirPath: dirB } });
    expect(res.statusCode).toBe(409);
    expect(errorOf(res).code).toBe('DUPLICATE_PROJECT');
    expect(errorOf(res).message).toContain('已移除登记');
    // 项目仍在原路径
    const list = await listActive();
    expect(list.find((p) => p.id === idA)?.dirPath).toBe(fs.realpathSync(dirA));
  });

  it('重定位到其他在用项目目录 409；到盘符根目录 400；带引号目标路径可成功', async () => {
    const dirA = mkproj('reloc2-a');
    const dirC = mkproj('reloc2-c');
    const dirD = mkproj('reloc2-d');
    const idA = (await importPaths([dirA])).added[0] ?? '';
    await importPaths([dirC]);

    const dup = await inject('POST', `/api/projects/${idA}/relocate`, { body: { dirPath: dirC } });
    expect(dup.statusCode).toBe(409);
    expect(errorOf(dup).code).toBe('DUPLICATE_PROJECT');

    if (process.platform === 'win32') {
      const rootDrive = await inject('POST', `/api/projects/${idA}/relocate`, {
        body: { dirPath: 'C:\\' },
      });
      expect(rootDrive.statusCode).toBe(400);
      expect(errorOf(rootDrive).code).toBe('BAD_REQUEST');
    }

    const ok = await inject('POST', `/api/projects/${idA}/relocate`, {
      body: { dirPath: `  "${dirD}" ` },
    });
    expect(ok.statusCode).toBe(200);
    const detail = dataOf<ProjectSummaryLike>(await inject('GET', `/api/projects/${idA}`));
    expect(detail.dirPath).toBe(fs.realpathSync(dirD));
    expect(detail.diskName).toBe('reloc2-d');

    const missing = await inject('POST', '/api/projects/nope/relocate', { body: { dirPath: dirD } });
    expect(missing.statusCode).toBe(404);
  });

  it('磁盘改名撞上「已删除进回收站」项目的旧址：返回 INVALID_NAME 而不是 500', async () => {
    await waitIdle();
    const parent = mkdir('renameParent');
    const dirA = path.join(parent, 'renA');
    const dirB = path.join(parent, 'renB');
    fs.mkdirSync(dirA);
    fs.mkdirSync(dirB);
    const idA = (await importPaths([dirA])).added[0] ?? '';
    const idB = (await importPaths([dirB])).added[0] ?? '';
    await waitIdle();
    // 把 B 连目录一起删进回收站（软删行仍占着 dir_path_key）
    const del = await inject('DELETE', `/api/projects/${idB}?mode=delete&confirm=1`);
    expect(del.statusCode).toBe(200);

    const clash = await inject('POST', `/api/projects/${idA}/rename-disk`, {
      body: { confirmText: 'renA', newName: 'renB' },
    });
    expect(clash.statusCode).toBe(400);
    expect(errorOf(clash).code).toBe('INVALID_NAME');
    expect(fs.existsSync(dirA)).toBe(true);

    const ok = await inject('POST', `/api/projects/${idA}/rename-disk`, {
      body: { confirmText: 'renA', newName: 'renC' },
    });
    expect(ok.statusCode).toBe(200);
    expect(fs.existsSync(path.join(parent, 'renC'))).toBe(true);
    const detail = dataOf<ProjectSummaryLike>(await inject('GET', `/api/projects/${idA}`));
    expect(detail.diskName).toBe('renC');
  });
});
