/**
 * 变更来源判定（FR-13.2 v2）。
 *
 * 为什么不只是"改个徽标"：来源决定用户能不能分辨"这是我自己点的"和"这是 AI 改的"。
 * 早先所有路由都硬编码 `source: 'api'`，于是 agent 改文件也显示"本应用"——
 * 想回答"AI 这轮动了什么"就无从判断。现在交给 ChangeTracker 按 actor 推断。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runMigrations } from '../db/migrate.js';
import { ChangeTracker, listChanges } from './changes.js';
import { SseHub } from './sse.js';
import { insertProject } from '../db/repo/projectsRepo.js';
import { pathKey } from '../db/repo/docsRepo.js';
import { runAs } from './actor.js';

let root = '';
let db: Database.Database;
let projectId = '';
let tracker: ChangeTracker;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ttfolio-chg-'));
  db = new Database(join(root, 'library.db'));
  db.pragma('foreign_keys = ON');
  runMigrations(db, null);
  const dir = join(root, 'proj');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a.md'), 'x');
  projectId = insertProject(db, {
    dirPath: dir,
    dirPathKey: pathKey(dir),
    diskName: 'proj',
    defaultArchDir: '架构图',
  }).id;
  // logger 只用于 warn：用桩，避免 pino 异步落盘与临时目录清理竞争
  const logger = { warn: () => {}, error: () => {}, info: () => {} } as never;
  tracker = new ChangeTracker(() => db, new SseHub(), logger);
  tracker.invalidateRoot(projectId);
});

afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

const sourceOf = (): string | undefined => listChanges(db, projectId, { limit: 10 })[0]?.source;

describe('变更来源：按 actor 推断', () => {
  it('本机用户操作 → api', () => {
    runAs({ actor: 'local', ownerId: null }, () => {
      tracker.publish({ projectId, relPaths: ['a.md'], kind: 'update' });
    });
    expect(sourceOf()).toBe('api');
  });

  it('agent 身份调用 → agent（不再一律标本应用）', () => {
    runAs({ actor: 'claude-code', ownerId: null }, () => {
      tracker.publish({ projectId, relPaths: ['a.md'], kind: 'update' });
    });
    expect(sourceOf()).toBe('agent');
  });

  it('调用方显式指定 watcher 时不被推断覆盖', () => {
    runAs({ actor: 'claude-code', ownerId: null }, () => {
      tracker.publish({ projectId, relPaths: ['a.md'], kind: 'update', source: 'watcher' });
    });
    expect(sourceOf()).toBe('watcher');
  });
});
