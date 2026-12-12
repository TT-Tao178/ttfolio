/**
 * 维护类写入（清空索引库等）。
 *
 * 这里唯一需要"动态表名"的地方：清表要遍历一批表执行 `DELETE FROM <t>`。
 * 表名**只来自本文件的常量白名单**，绝不接受来自请求的字符串——
 * 拼接用户输入的表名等于把 SQL 注入口开在最危险的位置（L3 清库接口）。
 */
import type Database from 'better-sqlite3';
import { run } from '../sql.js';

/**
 * 清库白名单：只清"索引与派生数据"，不碰用户资产（项目登记行由 caller 决定，
 * 这里不含 projects / settings / project_tags 之外的业务主表）。
 */
export const CLEARABLE_TABLES = [
  'analysis_runs',
  'collections',
  'collection_members',
  'tags',
  'project_tags',
  'doc_roots',
  'project_paths',
  'archives',
  'todos',
  'editor_drafts',
  'sessions',
  'session_tabs',
  'recent_files',
  'content_fts',
  'content_index_state',
] as const;

/** 清空白名单内的全部表（调用方负责事务与善后，如重建默认会话） */
export function clearIndexTables(db: Database.Database): void {
  for (const t of CLEARABLE_TABLES) run(db, `DELETE FROM ${t}`);
}

/** 重建默认会话（清库后必须有一条可用会话，否则界面打开即空） */
export function ensureDefaultSession(db: Database.Database, now: string): void {
  run(
    db,
    `INSERT INTO sessions (id, name, is_active, created_at, updated_at) VALUES ('default', '默认会话', 1, ?, ?)`,
    [now, now],
  );
}
