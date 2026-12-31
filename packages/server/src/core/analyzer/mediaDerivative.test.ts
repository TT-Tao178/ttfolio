/**
 * 重分析保护媒体派生数据（phash / colors_json）回归（T-145）。
 * 背景：打开超过 7 天未打开的项目会触发后台静默重分析，分析器整表重写 media_files；
 * 若不清点快照带回，主色筛选与「找相似」会在重分析后被清空（0.8.9 实测复现）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { analyzeProject } from './index.js';
import { SseHub } from '../sse.js';
import { insertProject } from '../../db/repo/projectsRepo.js';
import { pathKey } from '../../db/repo/docsRepo.js';
import { listMedia, replaceMediaFiles, setMediaDerivative } from '../../db/repo/mediaRepo.js';
import { disposeHarness, makeHarness, type Harness } from '../../integration-setup.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

let h: Harness;
let db: Database.Database;
let pid = '';

const noopCtx = {
  taskId: 't',
  checkCancelled: (): void => {},
  isCancelled: (): boolean => false,
  progress: (): void => {},
  markPartial: (): void => {},
};

function analyze(): Promise<{ ok: boolean }> {
  return analyzeProject(
    db,
    { id: pid, dirPath: h.projDir, typeSource: 'analyzed', defaultArchDir: '架构图' },
    new SseHub(),
    noopCtx,
  );
}

beforeAll(() => {
  h = makeHarness();
  db = h.db;
  fs.mkdirSync(path.join(h.projDir, '素材'), { recursive: true });
  fs.writeFileSync(path.join(h.projDir, '素材', 'cover.png'), PNG);
  fs.writeFileSync(path.join(h.projDir, '素材', 'icon.png'), PNG);
  pid = insertProject(db, {
    dirPath: h.projDir,
    dirPathKey: pathKey(h.projDir),
    diskName: path.basename(h.projDir),
    defaultArchDir: '架构图',
  }).id;
});

afterAll(() => disposeHarness(h));

describe('重分析保留媒体派生数据（phash / colors_json）', () => {
  it('写入派生数据后再次分析，phash 与 colors 仍在', async () => {
    await analyze();
    setMediaDerivative(db, pid, '素材/cover.png', 'deadbeefcafebabe', '{"7":1}');
    setMediaDerivative(db, pid, '素材/icon.png', '0123456789abcdef', '{"0":0.5}');
    const before = listMedia(db, pid);
    expect(before).toHaveLength(2);

    await analyze();
    const items = listMedia(db, pid);
    expect(items.find((m) => m.path === '素材/cover.png')?.phash).toBe('deadbeefcafebabe');
    expect(items.find((m) => m.path === '素材/cover.png')?.colors).toEqual({ 7: 1 });
    expect(items.find((m) => m.path === '素材/icon.png')?.colors).toEqual({ 0: 0.5 });
  });

  it('文件消失后重分析，对应派生随行移除（不残留）', async () => {
    fs.rmSync(path.join(h.projDir, '素材', 'icon.png'));
    await analyze();
    expect(listMedia(db, pid).map((m) => m.path)).toEqual(['素材/cover.png']);
  });

  it('replaceMediaFiles 全量重写同样按路径保留派生', () => {
    replaceMediaFiles(db, pid, [
      { rel: '素材/cover.png', kind: 'image', bytes: PNG.length, mtime: null },
      { rel: '素材/new.png', kind: 'image', bytes: PNG.length, mtime: null },
    ]);
    const items = listMedia(db, pid);
    expect(items.find((m) => m.path === '素材/cover.png')?.phash).toBe('deadbeefcafebabe');
    expect(items.find((m) => m.path === '素材/cover.png')?.colors).toEqual({ 7: 1 });
    expect(items.find((m) => m.path === '素材/new.png')?.phash).toBeNull();
  });
});
