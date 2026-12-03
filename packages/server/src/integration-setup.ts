/**
 * 集成测试共享夹具（P1 拆分，2026-12-03）。
 *
 * 原来 4 个域共用一个 1131 行文件、一份 beforeAll；拆开后每个文件各自建一份
 * 独立的临时目录 + 独立的 SQLite，互不污染，也方便按域单跑。
 * 这里只放"怎么搭"，不放任何断言。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { runMigrations } from './db/migrate.js';

export interface Harness {
  root: string;
  projDir: string;
  db: Database.Database;
}

/** 建一个临时工作区：空库 + 一个真实的 git 项目目录 */
export function makeHarness(): Harness {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ttfolio-it-'));
  const db = new Database(path.join(root, 'library.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  runMigrations(db, null);

  const projDir = path.join(root, 'demo 项目');
  fs.mkdirSync(path.join(projDir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(projDir, 'README.md'), '# Demo\n内容一\n');
  fs.writeFileSync(path.join(projDir, 'docs', 'guide.md'), '# 指南\n唯有关键词 قاهرة\n');
  fs.writeFileSync(path.join(projDir, 'app.ts'), 'export const x = 1;\n');
  fs.writeFileSync(
    path.join(projDir, 'package.json'),
    JSON.stringify({ name: 'demo', dependencies: { react: '^18' } }),
  );
  const git = (args: string[], input?: string): string =>
    execFileSync('git', args, { cwd: projDir, input, encoding: 'utf8' });
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.email', 't@t.local']);
  git(['config', 'user.name', 'T']);
  git(['add', '.']);
  git(['commit', '-q', '-m', 'init']);

  return { root, projDir, db };
}

export function disposeHarness(h: Harness): void {
  h.db.close();
  fs.rmSync(h.root, { recursive: true, force: true });
}
