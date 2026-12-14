/**
 * 文件监听的有效开关（0.8.2）——全局默认 + 项目三态覆盖。
 *
 * 语义与资源仓库（0011 的 agent_repo_mode）一致，避免同一产品里两套"三态"说法：
 * - 全局 `settings.watch_enabled`：默认 **关**（0013 迁移的决策，性能优先）；
 * - 项目 `projects.watch_mode`：NULL/'follow' 跟随全局 | 'on' 强制开 | 'off' 强制关。
 *
 * 为什么需要项目级：监听是递归遍历，大项目开销明显。但"要么全开、要么全关"会逼用户
 * 为了盯一个 agent 把十几个项目全开——这正是用户 2026-12-14 指出的问题。
 */
import type Database from 'better-sqlite3';
import { getOne, run } from '../sql.js';

export type WatchMode = 'follow' | 'on' | 'off';

/** 全局开关：只有显式 '1' 才算开（0013 之后默认关） */
export function getGlobalWatchEnabled(db: Database.Database): boolean {
  const row = getOne<{ value: string | null }>(db, "SELECT value FROM settings WHERE key = 'watch_enabled'");
  return row?.value === '1';
}

/** 项目三态；未设置 = follow */
export function getProjectWatchMode(db: Database.Database, projectId: string): WatchMode {
  const row = getOne<{ watch_mode: string | null }>(
    db,
    'SELECT watch_mode FROM projects WHERE id = ? AND deleted_at IS NULL',
    [projectId],
  );
  const m = row?.watch_mode;
  return m === 'on' || m === 'off' ? m : 'follow';
}

/** 该项目实际是否监听：项目强制 on/off 优先，follow 才看全局 */
export function isWatchEnabled(db: Database.Database, projectId: string): boolean {
  const mode = getProjectWatchMode(db, projectId);
  if (mode === 'off') return false;
  if (mode === 'on') return true;
  return getGlobalWatchEnabled(db);
}

/** 写项目三态；null = 恢复 follow */
export function setProjectWatchMode(db: Database.Database, projectId: string, mode: WatchMode | null): void {
  run(db, 'UPDATE projects SET watch_mode = ?, updated_at = ? WHERE id = ?', [
    mode === 'follow' ? null : mode,
    new Date().toISOString(),
    projectId,
  ]);
}
