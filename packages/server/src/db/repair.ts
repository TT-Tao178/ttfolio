/**
 * 表结构漂移修复（schema drift rescue）。
 *
 * 背景（0.7.6 实测）：用户的库里 `PRAGMA user_version = 20`，但 `collections`
 * 表**没有 `kind` / `rules_json` 列**——`0016_collection_kind.sql` 被跳过了。
 * 典型成因：迁移文件晚于该库的版本号加入（库从 15 直接走到 17），于是 0016
 * 永远满足不了 `version > current` 的条件，此后所有读写 kind 的地方全部
 * `SQLITE_ERROR: no such column: kind`。
 *
 * 为什么不在迁移里补：
 * - `ALTER TABLE ... ADD COLUMN` 没有 `IF NOT EXISTS`，在**健康库**上会因
 *   `duplicate column name` 直接失败 → 迁移事务回滚 → 应用启动不了；
 * - 重建表（CREATE/COPY/DROP/RENAME）会触发外键级联，有丢成员关系的风险。
 *
 * 所以放在启动前做一次"按列缺失补齐"：读 `PRAGMA table_info`，缺什么补什么。
 * 幂等、不动 user_version、只加列不改数据。
 */
import type Database from 'better-sqlite3';

export interface SchemaFix {
  table: string;
  column: string;
  sql: string;
}

interface ExpectedColumn {
  table: string;
  column: string;
  /** 加列语句（只在列确实缺失时执行） */
  sql: string;
}

/**
 * 已知会因"迁移被跳过"而缺失的列。
 * 只登记**可安全补加**的列（有默认值或允许 NULL），不登记需要重建表的改动。
 */
const EXPECTED_COLUMNS: ExpectedColumn[] = [
  {
    table: 'collections',
    column: 'kind',
    sql: "ALTER TABLE collections ADD COLUMN kind TEXT NOT NULL DEFAULT 'manual'",
  },
  {
    table: 'collections',
    column: 'rules_json',
    sql: 'ALTER TABLE collections ADD COLUMN rules_json TEXT',
  },
  // projects.watch_mode（0021 文件监听三态）：同一类风险——迁移文件比库版本"晚出生"就永不执行
  { table: 'projects', column: 'watch_mode', sql: 'ALTER TABLE projects ADD COLUMN watch_mode TEXT' },
];

function tableExists(db: Database.Database, table: string): boolean {
  const row = db
    .prepare<[string, string], { c: number }>(
      'SELECT COUNT(*) AS c FROM sqlite_master WHERE type = ? AND name = ?',
    )
    .get('table', table);
  return (row?.c ?? 0) > 0;
}

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === column);
}

/**
 * 补齐缺失列，返回本次实际执行了哪些修复（用于启动日志）。
 * 表不存在时跳过——那种情况交给迁移建表。
 */
export function repairSchemaDrift(db: Database.Database): SchemaFix[] {
  const fixed: SchemaFix[] = [];
  for (const e of EXPECTED_COLUMNS) {
    if (!tableExists(db, e.table)) continue;
    if (hasColumn(db, e.table, e.column)) continue;
    const tx = db.transaction(() => {
      db.exec(e.sql);
    });
    tx();
    fixed.push({ table: e.table, column: e.column, sql: e.sql });
  }
  return fixed;
}
