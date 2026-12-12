import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { repairSchemaDrift } from './repair.js';

const dirs: string[] = [];

function tempDb(): Database.Database {
  const dir = mkdtempSync(join(tmpdir(), 'ttfolio-repair-'));
  dirs.push(dir);
  return new Database(join(dir, 'library.db'));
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

/** 复刻「0016 被跳过」的真实形态：collections 只有 parent_id，没有 kind/rules_json */
function createDriftedDb(db: Database.Database): void {
  db.exec(`
    CREATE TABLE collections (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      note TEXT,
      sort_order REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      parent_id TEXT REFERENCES collections (id) ON DELETE SET NULL
    );
    INSERT INTO collections (id, name, created_at, updated_at)
    VALUES ('c1', '旧集合', '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z');
  `);
}

describe('repairSchemaDrift：被跳过的迁移只能靠列检查补回', () => {
  it('缺 kind / rules_json 时补列，且老数据默认 manual', () => {
    const db = tempDb();
    createDriftedDb(db);
    const fixed = repairSchemaDrift(db);
    expect(fixed.map((f) => f.column).sort()).toEqual(['kind', 'rules_json']);

    const cols = (db.prepare('PRAGMA table_info(collections)').all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    expect(cols).toContain('kind');
    expect(cols).toContain('rules_json');

    const row = db.prepare("SELECT kind, rules_json FROM collections WHERE id = 'c1'").get() as {
      kind: string;
      rules_json: string | null;
    };
    expect(row.kind).toBe('manual');
    expect(row.rules_json).toBeNull();
    db.close();
  });

  it('幂等：第二次调用不再执行任何修复', () => {
    const db = tempDb();
    createDriftedDb(db);
    expect(repairSchemaDrift(db).length).toBe(2);
    expect(repairSchemaDrift(db)).toEqual([]);
    db.close();
  });

  it('健康库（列齐全）不动它', () => {
    const db = tempDb();
    db.exec(`
      CREATE TABLE collections (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, note TEXT,
        sort_order REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        parent_id TEXT, kind TEXT NOT NULL DEFAULT 'manual', rules_json TEXT
      );
    `);
    expect(repairSchemaDrift(db)).toEqual([]);
    db.close();
  });

  it('表不存在时跳过（交给迁移建表）', () => {
    const db = tempDb();
    expect(repairSchemaDrift(db)).toEqual([]);
    db.close();
  });
});
