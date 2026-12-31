/** 媒体仓储（FR-13.5 / T-099，EN-7：SQL 收敛于此）。
 * 只记路径与元数据（bytes/mtime + w/h/duration/hasAudio/animated/poster），不复制媒体本体。 */
import type { MediaItem, MediaKind } from '@ttfolio/shared';
import type Database from 'better-sqlite3';
import { getAll, run } from '../sql.js';
import { ulid } from '../../core/ulid.js';
import type { MediaFileRow } from '../rowTypes.js';

function mapItem(r: MediaFileRow): MediaItem {
  // FR-15.4：派生数据回读（colors_json 解析失败视为未回填，不炸清单）
  let colors: Record<string, number> | null = null;
  if (r.colors_json !== null) {
    try {
      const parsed: unknown = JSON.parse(r.colors_json);
      if (parsed !== null && typeof parsed === 'object') colors = parsed as Record<string, number>;
    } catch {
      colors = null;
    }
  }
  return {
    path: r.path,
    kind: r.kind as MediaKind,
    bytes: r.bytes,
    mtime: r.mtime,
    w: r.w,
    h: r.h,
    durationMs: r.duration_ms,
    hasAudio: r.has_audio === null ? null : r.has_audio === 1,
    animated: r.animated === null ? null : r.animated === 1,
    poster: r.poster,
    phash: r.phash,
    colors,
  };
}

/** 分析器写入的媒体行（T-168：除路径外可带探测元数据与首帧封面）。 */
export interface MediaReplaceEntry {
  rel: string;
  kind: MediaKind;
  bytes: number;
  mtime: string | null;
  w?: number | null;
  h?: number | null;
  durationMs?: number | null;
  hasAudio?: boolean | null;
  animated?: boolean | null;
  poster?: string | null;
  posterKey?: string | null;
  probedAt?: string | null;
}

/**
 * 全量重写（分析器事务内调用）：重分析幂等，文件消失即从索引移除。
 * phash / colors_json 是前端逐张解码算出的派生数据、不是分析产物 → 按路径快照后带回，
 * 避免重分析（含打开项目时的 7 天静默重分析）把主色筛选与「找相似」清空。
 */
export function replaceMediaFiles(
  db: Database.Database,
  projectId: string,
  files: MediaReplaceEntry[],
): void {
  const prev = new Map<string, { phash: string | null; colors: string | null }>();
  for (const r of getAll<{ path: string; phash: string | null; colors_json: string | null }>(
    db,
    'SELECT path, phash, colors_json FROM media_files WHERE project_id = ?',
    [projectId],
  )) {
    if (r.phash !== null || r.colors_json !== null)
      prev.set(r.path, { phash: r.phash, colors: r.colors_json });
  }
  run(db, 'DELETE FROM media_files WHERE project_id = ?', [projectId]);
  const ins = db.prepare(
    `INSERT INTO media_files
      (id, project_id, path, kind, bytes, mtime, w, h, duration_ms, has_audio, animated, poster, poster_key, probed_at, phash, colors_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const f of files) {
    const old = prev.get(f.rel);
    ins.run(
      ulid(),
      projectId,
      f.rel,
      f.kind,
      f.bytes,
      f.mtime,
      f.w ?? null,
      f.h ?? null,
      f.durationMs ?? null,
      f.hasAudio === null || f.hasAudio === undefined ? null : f.hasAudio ? 1 : 0,
      f.animated === null || f.animated === undefined ? null : f.animated ? 1 : 0,
      f.poster ?? null,
      f.posterKey ?? null,
      f.probedAt ?? null,
      old?.phash ?? null,
      old?.colors ?? null,
    );
  }
}

export function listMedia(db: Database.Database, projectId: string): MediaItem[] {
  return getAll<MediaFileRow>(db, 'SELECT * FROM media_files WHERE project_id = ? ORDER BY path', [
    projectId,
  ]).map(mapItem);
}

/** 派生数据回填（FR-15.4 / T-145）：按 project+path 定位（路径跨重分析稳定，id 会全量重写）。 */
export function setMediaDerivative(
  db: Database.Database,
  projectId: string,
  path: string,
  phash: string,
  colorsJson: string,
): void {
  run(db, 'UPDATE media_files SET phash = ?, colors_json = ? WHERE project_id = ? AND path = ?', [
    phash,
    colorsJson,
    projectId,
    path,
  ]);
}

export function mediaCount(db: Database.Database, projectId: string): number {
  const c = getAll<{ c: number }>(db, 'SELECT COUNT(*) AS c FROM media_files WHERE project_id = ?', [
    projectId,
  ]);
  return c[0]?.c ?? 0;
}
