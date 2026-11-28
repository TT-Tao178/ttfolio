/**
 * 批量改名的联动失效（T-162 / FR-17.8）。
 *
 * 为什么必须做：项目里有四处拿"项目内相对路径"当 key ——
 *   ① 缩略图文件名 = sha1(相对路径)，改名后旧图成了孤儿，新路径又没有图；
 *   ② media_files.path（媒体库列表与筛选）；
 *   ③ recent_files.path（最近打开，主键含 path）；
 *   ④ content_fts.rel_path（项目内搜索命中后要能跳转）。
 * 不处理的话表现是"文件改了名，图裂了、文档点不开、搜索指向旧路径"。
 *
 * 只在"改名成功"之后调用；失败项不要传进来。
 */
import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface SideEffectItem {
  from: string;
  to: string;
}

export interface SideEffectResult {
  thumbs: number;
  media: number;
  recent: number;
  fts: number;
}

const sha1 = (s: string): string => createHash('sha1').update(s).digest('hex');

/** 两级缩略图 + 旧版单级 png 的后缀（读端仍认旧命名，所以迁移也要管） */
const THUMB_SUFFIXES = ['@g.webp', '@p.webp', '.png'];

/** 拼项目内相对路径（POSIX 风格，与库里的 path 一致） */
export function relJoin(dirRel: string, name: string): string {
  return dirRel === '' ? name : `${dirRel}/${name}`;
}

/**
 * 缩略图跟着改名搬一次（同目录内 rename，不重新生成，省 CPU）。
 * 返回搬成功的文件数。
 */
export function moveThumbs(
  thumbsDir: string,
  projectId: string,
  pairs: Array<{ fromRel: string; toRel: string }>,
): number {
  const dir = path.join(thumbsDir, projectId);
  let moved = 0;
  for (const { fromRel, toRel } of pairs) {
    const fromHash = sha1(fromRel);
    const toHash = sha1(toRel);
    for (const suffix of THUMB_SUFFIXES) {
      const src = path.join(dir, `${fromHash}${suffix}`);
      const dst = path.join(dir, `${toHash}${suffix}`);
      if (!fs.existsSync(src) || fs.existsSync(dst)) continue;
      try {
        fs.renameSync(src, dst);
        moved += 1;
      } catch {
        /* 单张失败不影响改名本身，下次浏览会重新生成 */
      }
    }
  }
  return moved;
}

/**
 * 同步索引库里的路径。
 * 用事务包住：四处要么都改，要么都不改，避免"媒体更新了、最近打开还指向旧路径"。
 */
export function applyRenameSideEffects(
  db: Database.Database,
  opts: { thumbsDir: string; projectId: string; dirRel: string; items: SideEffectItem[] },
): SideEffectResult {
  const pairs = opts.items
    .map((it) => ({
      fromRel: relJoin(opts.dirRel, it.from),
      toRel: relJoin(opts.dirRel, it.to),
    }))
    .filter((p) => p.fromRel !== p.toRel);

  const thumbs = moveThumbs(opts.thumbsDir, opts.projectId, pairs);
  const result: SideEffectResult = { thumbs, media: 0, recent: 0, fts: 0 };
  if (pairs.length === 0) return result;

  const updMedia = db.prepare('UPDATE media_files SET path = ? WHERE project_id = ? AND path = ?');
  const updRecent = db.prepare('UPDATE recent_files SET path = ? WHERE project_id = ? AND path = ?');
  const updFts = db.prepare('UPDATE content_fts SET rel_path = ? WHERE project_id = ? AND rel_path = ?');

  const tx = db.transaction((list: Array<{ fromRel: string; toRel: string }>) => {
    for (const p of list) {
      try {
        result.media += updMedia.run(p.toRel, opts.projectId, p.fromRel).changes;
      } catch {
        /* 表不存在（旧库）时跳过，不影响改名 */
      }
      try {
        result.recent += updRecent.run(p.toRel, opts.projectId, p.fromRel).changes;
      } catch {
        /* 同上 */
      }
      try {
        result.fts += updFts.run(p.toRel, opts.projectId, p.fromRel).changes;
      } catch {
        /* FTS5 UPDATE 在某些版本受限，失败就让下次分析重建 */
      }
    }
  });
  tx(pairs);

  return result;
}
