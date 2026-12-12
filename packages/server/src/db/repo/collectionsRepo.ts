/**
 * 集合的写入能力（FR-15 / FR-16）。
 *
 * 这些 SQL 原先直接写在 `routes/projects.ts` 里：路由层因此知道表结构与列名，
 * 改表时要靠 grep 找散落的语句。收敛到此处后，路由只表达"要做什么"。
 *
 * 动态 `SET` 片段仍是拼出来的，但**列名只来自本文件的字面量**（不接受调用方传列名），
 * 参数一律走占位符。
 */
import type Database from 'better-sqlite3';
import { getAll, getOne, run } from '../sql.js';

export interface NewCollection {
  id: string;
  name: string;
  note: string | null;
  parentId: string | null;
  kind: 'manual' | 'rule';
  rulesJson: string | null;
  now: string;
}

export interface CollectionPatch {
  name?: string;
  note?: string | null;
  parentId?: string | null;
  kind?: 'manual' | 'rule';
  rulesJson?: string | null;
}

export function insertCollection(db: Database.Database, c: NewCollection): void {
  run(
    db,
    `INSERT INTO collections (id, name, note, parent_id, kind, rules_json, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    [c.id, c.name, c.note, c.parentId, c.kind, c.rulesJson, c.now, c.now],
  );
}

/** 局部更新：只有显式给出的字段会进 SET（其余保持原值） */
export function patchCollection(
  db: Database.Database,
  id: string,
  patch: CollectionPatch,
  now: string,
): void {
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (patch.name !== undefined) {
    sets.push('name = ?');
    vals.push(patch.name);
  }
  if (patch.note !== undefined) {
    sets.push('note = ?');
    vals.push(patch.note);
  }
  if (patch.parentId !== undefined) {
    sets.push('parent_id = ?');
    vals.push(patch.parentId);
  }
  if (patch.kind !== undefined) {
    sets.push('kind = ?');
    vals.push(patch.kind);
  }
  if (patch.rulesJson !== undefined) {
    sets.push('rules_json = ?');
    vals.push(patch.rulesJson);
  }
  if (sets.length === 0) return;
  sets.push('updated_at = ?');
  vals.push(now, id);
  run(db, `UPDATE collections SET ${sets.join(', ')} WHERE id = ?`, vals);
}

export function deleteCollection(db: Database.Database, id: string): void {
  run(db, 'DELETE FROM collections WHERE id = ?', [id]);
}

export function getCollectionKind(
  db: Database.Database,
  id: string,
): { id: string; kind: string } | undefined {
  return getOne<{ id: string; kind: string }>(db, 'SELECT id, kind FROM collections WHERE id = ?', [id]);
}

export function getCollectionId(db: Database.Database, id: string): { id: string } | undefined {
  return getOne<{ id: string }>(db, 'SELECT id FROM collections WHERE id = ?', [id]);
}

/** 全量重排：按传入顺序写 sort_order，单事务原子（中途失败不留半套顺序） */
export function reorderCollections(db: Database.Database, ids: string[], now: string): void {
  const tx = db.transaction(() => {
    const upd = db.prepare('UPDATE collections SET sort_order = ?, updated_at = ? WHERE id = ?');
    ids.forEach((id, i) => upd.run(i, now, id));
  });
  tx();
}

/** 成员写入：replace=true 先清空（全量替换语义），否则追加。单事务。 */
export function setCollectionMembers(
  db: Database.Database,
  collectionId: string,
  projectIds: string[],
  replace: boolean,
): void {
  const tx = db.transaction(() => {
    if (replace) {
      run(db, 'DELETE FROM collection_members WHERE collection_id = ?', [collectionId]);
    }
    let order = replace ? 0 : (nextMemberOrder(db, collectionId) as number);
    for (const pid of projectIds) {
      run(
        db,
        'INSERT OR IGNORE INTO collection_members (collection_id, project_id, sort_order) VALUES (?, ?, ?)',
        [collectionId, pid, order],
      );
      order += 1;
    }
  });
  tx();
}

/** 单个项目加入集合（批量操作台用）：幂等 */
/** 单个项目加入集合（批量操作台用）：幂等；新成员排在现有成员之后（不再写死 0） */
export function addCollectionMember(db: Database.Database, collectionId: string, projectId: string): void {
  const next = nextMemberOrder(db, collectionId);
  run(
    db,
    'INSERT OR IGNORE INTO collection_members (collection_id, project_id, sort_order) VALUES (?, ?, ?)',
    [collectionId, projectId, next],
  );
}

/** 下一个可用序号：max(sort_order) + 1（空集合从 0 开始） */
export function nextMemberOrder(db: Database.Database, collectionId: string): number {
  const row = getOne<{ m: number | null }>(
    db,
    'SELECT MAX(sort_order) AS m FROM collection_members WHERE collection_id = ?',
    [collectionId],
  );
  return (row?.m ?? -1) + 1;
}

/** 集合内拖拽排序：按传入顺序重写 sort_order（单事务，越界 id 忽略） */
export function setMemberOrder(db: Database.Database, collectionId: string, projectIds: string[]): void {
  const tx = db.transaction(() => {
    projectIds.forEach((pid, i) => {
      run(db, 'UPDATE collection_members SET sort_order = ? WHERE collection_id = ? AND project_id = ?', [
        i,
        collectionId,
        pid,
      ]);
    });
  });
  tx();
}

export function removeCollectionMember(db: Database.Database, collectionId: string, projectId: string): void {
  run(db, 'DELETE FROM collection_members WHERE collection_id = ? AND project_id = ?', [
    collectionId,
    projectId,
  ]);
}

/** 集合成员数（测试与概览用） */
export function countCollectionMembers(db: Database.Database, collectionId: string): number {
  return (
    getAll<{ c: number }>(db, 'SELECT COUNT(*) AS c FROM collection_members WHERE collection_id = ?', [
      collectionId,
    ])[0]?.c ?? 0
  );
}
