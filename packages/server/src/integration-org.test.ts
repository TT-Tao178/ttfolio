/**
 * 集成测试 · 组织（集合/标签/任务/活动/视图）（P1 拆分自 integration.test.ts，2026-12-03）。
 * 用例内容与拆分前一字不差；夹具见 integration-setup.ts。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import path from 'node:path';
import {
  collectionParentError,
  getProjectByPathKey,
  getProjectSummary,
  insertProject,
  listCollections,
  listProjects,
  reviveProject,
  ruleMemberProjectIds,
  softDeleteProject,
  type CollectionMeta,
} from './db/repo/projectsRepo.js';
import { pathKey } from './db/repo/docsRepo.js';
import fs from 'node:fs';
import os from 'node:os';
import { listChanges } from './core/changes.js';
import { execFileSync } from 'node:child_process';
import { listTagsWithCount } from './db/repo/tagsRepo.js';
import { runMigrations } from './db/migrate.js';
import { disposeHarness, makeHarness, type Harness } from './integration-setup.js';

function ensureProject(): string {
  const exist = getProjectByPathKey(db, pathKey(projDir));
  return exist
    ? exist.id
    : insertProject(db, {
        dirPath: projDir,
        dirPathKey: pathKey(projDir),
        diskName: path.basename(projDir),
        defaultArchDir: '架构图',
      }).id;
}

let harness: Harness;
let root: string;
let projDir: string;
let db: Database.Database;
function git(cwd: string, args: string[], input?: string): string {
  return execFileSync('git', args, { cwd, input, encoding: 'utf8' });
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ttfolio-it-'));
  const dbFile = path.join(root, 'library.db');
  db = new Database(dbFile);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  runMigrations(db, null);

  projDir = path.join(root, 'demo 项目');
  fs.mkdirSync(path.join(projDir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(projDir, 'README.md'), '# Demo\n内容一\n');
  fs.writeFileSync(path.join(projDir, 'docs', 'guide.md'), '# 指南\n唯有关键词 قاهرة\n');
  fs.writeFileSync(path.join(projDir, 'app.ts'), 'export const x = 1;\n');
  fs.writeFileSync(
    path.join(projDir, 'package.json'),
    JSON.stringify({ name: 'demo', dependencies: { react: '^18' } }),
  );
  git(projDir, ['init', '-q', '-b', 'main']);
  git(projDir, ['config', 'user.email', 't@t.local']);
  git(projDir, ['config', 'user.name', 'T']);
  git(projDir, ['add', '.']);
  git(projDir, ['commit', '-q', '-m', 'init']);
});

afterAll(() => {
  db.close();
  fs.rmSync(root, { recursive: true, force: true });
});

beforeAll(() => {
  harness = makeHarness();
  root = harness.root;
  projDir = harness.projDir;
  db = harness.db;
});

afterAll(() => {
  disposeHarness(harness);
});

describe('集合成员（0.3.5 回归锚点）', () => {
  beforeAll(() => {
    ensureProject();
  });

  it('同一项目可同时在多个集合；重复加入同集合幂等；归属字段双集合齐全', () => {
    const now = new Date().toISOString();
    for (const id of ['col-a', 'col-b']) {
      db.prepare(
        'INSERT INTO collections (id, name, note, sort_order, created_at, updated_at) VALUES (?, ?, NULL, 0, ?, ?)',
      ).run(id, `集合${id.slice(-1).toUpperCase()}`, now, now);
    }
    const proj = getProjectByPathKey(db, pathKey(projDir));
    if (proj === undefined) throw new Error('demo 项目未登记');
    // 与 POST /api/collections/:id/members 的追加路径同款 SQL（replace=false）
    const ins = db.prepare(
      'INSERT OR IGNORE INTO collection_members (collection_id, project_id, sort_order) VALUES (?, ?, 0)',
    );
    ins.run('col-a', proj.id);
    ins.run('col-b', proj.id);
    ins.run('col-a', proj.id);
    const cols = listCollections(db);
    expect(cols.find((c) => c.id === 'col-a')?.memberCount).toBe(1);
    expect(cols.find((c) => c.id === 'col-b')?.projectIds).toEqual([proj.id]);
    // 用户报障「项目没办法同时在俩集合」的核心断言：项目归属字段同时含两个集合
    const list = listProjects(db, { status: 'active' });
    expect([...(list.find((p) => p.id === proj.id)?.collections ?? [])].sort()).toEqual(['col-a', 'col-b']);
  });

  it('移除登记（软删）后集合/标签计数归零、成员列表不含已删项目（2026-10-31 报障回归）', () => {
    const now = new Date().toISOString();
    // 隔离项目：不软删共享 demo 项目（后续用例还要用）
    const dirGone = path.join(root, 'orphan 项目');
    fs.mkdirSync(dirGone, { recursive: true });
    const gone = insertProject(db, {
      dirPath: dirGone,
      dirPathKey: pathKey(dirGone),
      diskName: 'orphan 项目',
      defaultArchDir: '架构图',
    });
    db.prepare(
      'INSERT INTO collections (id, name, note, sort_order, created_at, updated_at) VALUES (?, ?, NULL, 0, ?, ?)',
    ).run('col-gone', '孤儿集合', now, now);
    db.prepare('INSERT INTO tags (id, name, color) VALUES (?, ?, NULL)').run('tag-orphan', '孤儿标签');
    db.prepare(
      'INSERT OR IGNORE INTO collection_members (collection_id, project_id, sort_order) VALUES (?, ?, 0)',
    ).run('col-gone', gone.id);
    db.prepare('INSERT OR IGNORE INTO project_tags (project_id, tag_id) VALUES (?, ?)').run(
      gone.id,
      'tag-orphan',
    );
    // 软删前：计数 1
    expect(listCollections(db).find((c) => c.id === 'col-gone')?.memberCount).toBe(1);
    expect(listTagsWithCount(db).find((t) => t.id === 'tag-orphan')?.projectCount).toBe(1);
    // 软删（= 移除登记的 repo 层动作）：成员行即删（2026-11-03 行为反转——
    // 原「成员行保留、复活归属恢复」废弃），计数/列表归零且行级别无残留
    softDeleteProject(db, gone.id);
    const col = listCollections(db).find((c) => c.id === 'col-gone');
    expect(col?.memberCount).toBe(0);
    expect(col?.projectIds).toEqual([]);
    expect(listTagsWithCount(db).find((t) => t.id === 'tag-orphan')?.projectCount).toBe(0);
    expect(
      db.prepare('SELECT COUNT(*) AS c FROM collection_members WHERE project_id = ?').get(gone.id),
    ).toEqual({ c: 0 });
    expect(db.prepare('SELECT COUNT(*) AS c FROM project_tags WHERE project_id = ?').get(gone.id)).toEqual({
      c: 0,
    });
    // 同路径再登记 = 原地复活：归属保持为空（落回公共池），不再自动回集合/标签
    const revived = reviveProject(db, gone.id, { dirPath: dirGone, diskName: 'orphan 项目' });
    expect(revived?.id).toBe(gone.id);
    expect(listCollections(db).find((c) => c.id === 'col-gone')?.memberCount).toBe(0);
    expect(listTagsWithCount(db).find((t) => t.id === 'tag-orphan')?.projectCount).toBe(0);
    expect(getProjectSummary(db, gone.id)?.collections).toEqual([]);
    expect(getProjectSummary(db, gone.id)?.tags).toEqual([]);
    // 清理自建行：共享库有全局断言（如标签中枢的 project_tags 全表计数），不留痕
    db.prepare('DELETE FROM project_tags WHERE project_id = ?').run(gone.id);
    db.prepare('DELETE FROM tags WHERE id = ?').run('tag-orphan');
    db.prepare('DELETE FROM collection_members WHERE project_id = ?').run(gone.id);
    db.prepare('DELETE FROM collections WHERE id = ?').run('col-gone');
    db.prepare('DELETE FROM projects WHERE id = ?').run(gone.id);
  });

  it('unassigned 过滤只列不属于任何集合的项目（第 93 轮「未分配」虚拟分组回归）', () => {
    const dirFree = path.join(root, 'unassigned 项目');
    fs.mkdirSync(dirFree, { recursive: true });
    const free = insertProject(db, {
      dirPath: dirFree,
      dirPathKey: pathKey(dirFree),
      diskName: 'unassigned 项目',
      defaultArchDir: '架构图',
    });
    const before = listProjects(db, { status: 'active', unassigned: true }).some((p) => p.id === free.id);
    expect(before).toBe(true);
    // 入集合后从「未分配」消失
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO collections (id, name, note, sort_order, created_at, updated_at) VALUES (?, ?, NULL, 0, ?, ?)',
    ).run('col-u', '未分配验证集合', now, now);
    db.prepare(
      'INSERT OR IGNORE INTO collection_members (collection_id, project_id, sort_order) VALUES (?, ?, 0)',
    ).run('col-u', free.id);
    expect(listProjects(db, { status: 'active', unassigned: true }).some((p) => p.id === free.id)).toBe(
      false,
    );
    // 清理自建行
    db.prepare('DELETE FROM collection_members WHERE project_id = ?').run(free.id);
    db.prepare('DELETE FROM collections WHERE id = ?').run('col-u');
    db.prepare('DELETE FROM projects WHERE id = ?').run(free.id);
  });

  it('listChanges actor 过滤 + change_event 记录发布身份（FR-16.3 / T-134）', () => {
    const dirCh = path.join(root, 'changes-actor-demo');
    fs.mkdirSync(dirCh, { recursive: true });
    const proj = insertProject(db, {
      dirPath: dirCh,
      dirPathKey: pathKey(dirCh),
      diskName: 'changes-actor-demo',
      defaultArchDir: '架构图',
    });
    const now = new Date().toISOString();
    const ins = db.prepare(
      'INSERT INTO change_event (project_id, session_id, burst_id, path, kind, first_at, last_at, change_count, bytes, source, actor) VALUES (?, NULL, ?, ?, ?, ?, ?, 1, 10, ?, ?)',
    );
    ins.run(proj.id, 'b1', 'a.ts', 'update', now, now, 'agent', 'my-agent');
    ins.run(proj.id, 'b1', 'b.ts', 'update', now, now, 'watcher', '');
    const all = listChanges(db, proj.id, { limit: 100 });
    expect(all.length).toBe(2);
    expect(all.every((e) => e.actor !== undefined)).toBe(true);
    const byAgent = listChanges(db, proj.id, { limit: 100, actor: 'my-agent' });
    expect(byAgent.length).toBe(1);
    expect(byAgent[0]?.path).toBe('a.ts');
    // 语义：actor 传空串视为「不过滤」（路由层缺失该 query 时同样不过滤）
    const byEmpty = listChanges(db, proj.id, { limit: 100, actor: '' });
    expect(byEmpty.length).toBe(2);
    // 清理
    db.prepare('DELETE FROM change_event WHERE project_id = ?').run(proj.id);
    db.prepare('DELETE FROM projects WHERE id = ?').run(proj.id);
  });

  it('默认排序为名称稳定序（第 94 轮去「点击置顶」回归）：无 sort 参数等价 sort=name', () => {
    const byDefault = listProjects(db, { status: 'active' }).map((p) => p.id);
    const byName = listProjects(db, { status: 'active', sort: 'name' }).map((p) => p.id);
    expect(byDefault).toEqual(byName);
    // 显式 last_opened 仍可用（「最近打开」视图锚点）
    expect(listProjects(db, { status: 'active', sort: 'last_opened' }).length).toBeGreaterThan(0);
  });

  it('父子集合：防环/深度/候选校验 + 含子孙聚合 + 删父提升（FR-15.1 / T-142）', () => {
    const meta = (id: string, parentId: string | null): CollectionMeta => ({
      id,
      name: id,
      note: null,
      parentId,
      kind: 'manual',
      rules: null,
      memberCount: 0,
      projectIds: [],
      sortOrder: 0,
    });
    // 新建：父不存在 / 深度第 4 层拒绝
    expect(collectionParentError([meta('a', null)], null, 'missing')).toBe('父集合不存在');
    expect(collectionParentError([meta('a', null), meta('b', 'a'), meta('c', 'b')], null, 'c')).toBe(
      '嵌套深度超限（最深 3 层）',
    );
    expect(collectionParentError([meta('a', null), meta('b', 'a'), meta('c', 'b')], null, 'b')).toBeNull();
    // 移动：父=自身 / 父在自身子树内（成环）/ 移动后子树超深 / 合法移动
    const tree = [meta('a', null), meta('b', 'a'), meta('c', 'b'), meta('d', 'a')];
    expect(collectionParentError(tree, 'a', 'a')).toBe('父集合不能是自身');
    expect(collectionParentError(tree, 'a', 'c')).toBe('不能把子孙集合设为父集合（会形成环）');
    // b(子树高 2) 挂 d：d→b→c→a = 4 层，超限拒绝；c(叶) 挂 d：d→c→a = 3 层，合法
    expect(collectionParentError(tree, 'b', 'd')).toBe('嵌套深度超限（最深 3 层）');
    expect(collectionParentError(tree, 'c', 'd')).toBeNull();
    // DB 面：建父/子集合，成员挂在子集合 → collectionIds 含父+子时聚合出成员
    const now = new Date().toISOString();
    db.pragma('foreign_keys = ON');
    db.prepare(
      'INSERT INTO collections (id, name, note, parent_id, sort_order, created_at, updated_at) VALUES (?, ?, NULL, NULL, 0, ?, ?)',
    ).run('col-p', '父集合', now, now);
    db.prepare(
      'INSERT INTO collections (id, name, note, parent_id, sort_order, created_at, updated_at) VALUES (?, ?, NULL, ?, 0, ?, ?)',
    ).run('col-c', '子集合', 'col-p', now, now);
    const dirChild = path.join(root, '父子集合项目');
    fs.mkdirSync(dirChild, { recursive: true });
    const proj = insertProject(db, {
      dirPath: dirChild,
      dirPathKey: pathKey(dirChild),
      diskName: '父子集合项目',
      defaultArchDir: '架构图',
    });
    db.prepare(
      'INSERT OR IGNORE INTO collection_members (collection_id, project_id, sort_order) VALUES (?, ?, 0)',
    ).run('col-c', proj.id);
    expect(
      listProjects(db, { status: 'active', collectionIds: ['col-p', 'col-c'] }).some((p) => p.id === proj.id),
    ).toBe(true);
    expect(
      listProjects(db, { status: 'active', collectionIds: ['col-c'] }).some((p) => p.id === proj.id),
    ).toBe(true);
    expect(listProjects(db, { status: 'active', collectionIds: [] }).length).toBe(0);
    // 删父集合：子集合 parent_id 被 FK SET NULL 自动提升顶层
    db.prepare('DELETE FROM collections WHERE id = ?').run('col-p');
    expect(listCollections(db).find((c) => c.id === 'col-c')?.parentId).toBeNull();
    // 清理自建行
    db.prepare('DELETE FROM collection_members WHERE project_id = ?').run(proj.id);
    db.prepare('DELETE FROM collections WHERE id = ?').run('col-c');
    db.prepare('DELETE FROM projects WHERE id = ?').run(proj.id);
  });

  it('规则集合：成员现算（路径/标签/语言条件）、members 拒绝在路由层、清库不留痕（FR-16.2 / T-133）', () => {
    const dirRule = path.join(root, 'rule-demo-vue');
    fs.mkdirSync(dirRule, { recursive: true });
    const proj = insertProject(db, {
      dirPath: dirRule,
      dirPathKey: pathKey(dirRule),
      diskName: 'rule-demo-vue',
      defaultArchDir: '架构图',
    });
    db.prepare('INSERT INTO tags (id, name, color) VALUES (?, ?, NULL)').run('tag-vue', 'vue');
    db.prepare('INSERT OR IGNORE INTO project_tags (project_id, tag_id) VALUES (?, ?)').run(
      proj.id,
      'tag-vue',
    );
    // 路径条件命中
    expect(ruleMemberProjectIds(db, { conditions: [{ field: 'path', value: 'rule-demo' }] })).toEqual([
      proj.id,
    ]);
    // 标签条件命中
    expect(ruleMemberProjectIds(db, { conditions: [{ field: 'tag', value: 'VU' }] })).toEqual([proj.id]);
    // 全部满足才算成员：语言不命中 → 排除
    expect(
      ruleMemberProjectIds(db, {
        conditions: [
          { field: 'path', value: 'rule-demo' },
          { field: 'language', value: 'rust' },
        ],
      }),
    ).toEqual([]);
    // 规则集合入库后 listCollections 现算成员（manual 集合不受影响）
    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO collections (id, name, note, kind, rules_json, sort_order, created_at, updated_at) VALUES ('col-rule', '规则集合', NULL, 'rule', ?, 0, ?, ?)",
    ).run(JSON.stringify({ conditions: [{ field: 'path', value: 'rule-demo' }] }), now, now);
    const rule = listCollections(db).find((c) => c.id === 'col-rule');
    expect(rule?.kind).toBe('rule');
    expect(rule?.projectIds).toEqual([proj.id]);
    expect(rule?.memberCount).toBe(1);
    // 清理自建行
    db.prepare('DELETE FROM project_tags WHERE project_id = ?').run(proj.id);
    db.prepare('DELETE FROM tags WHERE id = ?').run('tag-vue');
    db.prepare('DELETE FROM collections WHERE id = ?').run('col-rule');
    db.prepare('DELETE FROM projects WHERE id = ?').run(proj.id);
  });
});

describe('listProjects 自定义视图过滤参数（FR-4.11，第 62 轮）', () => {
  it('lang 等值 / stack 子串 / git 三态 / stale 任意天数', () => {
    // 独立夹具目录（projDir 已被首个用例登记，且分析器可能已写入语言/技术栈）
    const dirV = path.join(root, '视图夹具项目');
    fs.mkdirSync(dirV, { recursive: true });
    const id = insertProject(db, {
      dirPath: dirV,
      dirPathKey: pathKey(dirV),
      diskName: '视图夹具项目',
      defaultArchDir: '架构图',
    }).id;
    const setCols = db.prepare(
      "UPDATE projects SET primary_language = ?, tech_stack = ?, git_is_repo = ?, git_dirty = ?, last_opened_at = datetime('now', ?) WHERE id = ?",
    );
    setCols.run('TypeScript', '["React","Vite"]', 1, 1, '-40 days', id);

    expect(listProjects(db, { status: 'all', lang: 'typescript' }).some((p) => p.id === id)).toBe(true);
    expect(listProjects(db, { status: 'all', lang: 'python' }).some((p) => p.id === id)).toBe(false);
    expect(listProjects(db, { status: 'all', stack: 'react' }).some((p) => p.id === id)).toBe(true);
    expect(listProjects(db, { status: 'all', stack: 'vue' }).some((p) => p.id === id)).toBe(false);

    // 40 天没打开：stale=30 命中、stale=60 不命中（天数参数化，原硬编码只认 30）
    expect(listProjects(db, { status: 'all', staleDays: 30 }).some((p) => p.id === id)).toBe(true);
    expect(listProjects(db, { status: 'all', staleDays: 60 }).some((p) => p.id === id)).toBe(false);

    // git 三态
    expect(listProjects(db, { status: 'all', git: 'dirty' }).some((p) => p.id === id)).toBe(true);
    expect(listProjects(db, { status: 'all', git: 'clean' }).some((p) => p.id === id)).toBe(false);
    db.prepare('UPDATE projects SET git_dirty = 0 WHERE id = ?').run(id);
    expect(listProjects(db, { status: 'all', git: 'clean' }).some((p) => p.id === id)).toBe(true);
    expect(listProjects(db, { status: 'all', git: 'dirty' }).some((p) => p.id === id)).toBe(false);
    db.prepare('UPDATE projects SET git_is_repo = 0 WHERE id = ?').run(id);
    expect(listProjects(db, { status: 'all', git: 'nogit' }).some((p) => p.id === id)).toBe(true);
    softDeleteProject(db, id);
    fs.rmSync(dirV, { recursive: true, force: true });
  });
});
