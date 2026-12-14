import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  getGlobalWatchEnabled,
  getProjectWatchMode,
  isWatchEnabled,
  setProjectWatchMode,
} from './watchRepo.js';

const dirs: string[] = [];

function tempDb(): Database.Database {
  const dir = mkdtempSync(join(tmpdir(), 'ttfolio-watch-'));
  dirs.push(dir);
  const db = new Database(join(dir, 'library.db'));
  db.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE projects (
      id TEXT PRIMARY KEY,
      deleted_at TEXT,
      updated_at TEXT,
      watch_mode TEXT
    );
    INSERT INTO projects (id) VALUES ('p1'), ('p2');
  `);
  return db;
}

function setGlobal(db: Database.Database, value: string): void {
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('watch_enabled', ?)").run(value);
}

afterEach(() => {
  for (const d of dirs.splice(0)) {
    try {
      rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* 尽力而为 */
    }
  }
});

describe('文件监听三态（全局默认关 + 项目覆盖）', () => {
  it('全局缺省视为关闭', () => {
    const db = tempDb();
    expect(getGlobalWatchEnabled(db)).toBe(false);
    db.close();
  });

  it('follow：跟随全局', () => {
    const db = tempDb();
    setGlobal(db, '0');
    expect(isWatchEnabled(db, 'p1')).toBe(false);
    setGlobal(db, '1');
    expect(isWatchEnabled(db, 'p1')).toBe(true);
    db.close();
  });

  it('项目 on：全局关也能单独开（用户核心诉求）', () => {
    const db = tempDb();
    setGlobal(db, '0');
    setProjectWatchMode(db, 'p1', 'on');
    expect(getProjectWatchMode(db, 'p1')).toBe('on');
    expect(isWatchEnabled(db, 'p1')).toBe(true);
    // 其它项目仍关
    expect(isWatchEnabled(db, 'p2')).toBe(false);
    db.close();
  });

  it('项目 off：全局开也不监听', () => {
    const db = tempDb();
    setGlobal(db, '1');
    setProjectWatchMode(db, 'p2', 'off');
    expect(isWatchEnabled(db, 'p2')).toBe(false);
    expect(isWatchEnabled(db, 'p1')).toBe(true);
    db.close();
  });

  it('写 follow 存 NULL，读回仍是 follow', () => {
    const db = tempDb();
    setProjectWatchMode(db, 'p1', 'on');
    setProjectWatchMode(db, 'p1', 'follow');
    const row = db.prepare("SELECT watch_mode FROM projects WHERE id = 'p1'").get() as {
      watch_mode: string | null;
    };
    expect(row.watch_mode).toBeNull();
    expect(getProjectWatchMode(db, 'p1')).toBe('follow');
    db.close();
  });
});
