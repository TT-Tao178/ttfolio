/** 项目路由：登记/列表/属性/移除/分析/重定位/磁盘改名/目录枚举/集合/标签。 */
import type { FastifyPluginAsync } from 'fastify';
import path from 'node:path';
import type { AppContext } from '../context.js';
import { ok, fail, toApiError, rewatchProject } from './helpers.js';
import {
  getGlobalWatchEnabled,
  getProjectWatchMode,
  isWatchEnabled,
  setProjectWatchMode,
} from '../db/repo/watchRepo.js';
import { AppError } from '../core/errors.js';
import * as fsx from '../core/fsx.js';
import { assertSafeName, isDriveRoot, validateRegistrableRoot } from '../core/pathGuard.js';
import {
  addProjectsSchema,
  projectPatchSchema,
  relocateSchema,
  renameDiskSchema,
  collectionCreateSchema,
  collectionMembersSchema,
  collectionMembersReorderSchema,
  collectionReorderSchema,
  batchActionSchema,
  tagPatchSchema,
  tagMergeSchema,
} from '@ttfolio/shared';
import {
  renameTag,
  setTagColor,
  mergeTag,
  deleteTag,
  listTagsWithCount,
  findTagByName,
  findTagById,
  createTag,
  attachTag,
  detachTag,
} from '../db/repo/tagsRepo.js';
import {
  insertCollection,
  patchCollection,
  deleteCollection,
  getCollectionKind,
  getCollectionId,
  reorderCollections,
  setCollectionMembers,
  addCollectionMember,
  removeCollectionMember,
  setMemberOrder,
  type CollectionPatch,
} from '../db/repo/collectionsRepo.js';
import {
  listProjects,
  getProjectRow,
  getProjectSummary,
  getProjectByPathKey,
  getRemovedProjectByPathKey,
  reviveProject,
  insertProject,
  patchProject,
  softDeleteProject,
  markOpened,
  needsReanalyze,
  listCollections,
  collectionParentError,
  type ListFilters,
} from '../db/repo/projectsRepo.js';
import { avatarInfo, isSafeProjectId, removeAvatar, saveAvatar } from '../core/projectAvatar.js';
import {
  logActivity,
  recordRecentFile,
  listRecentFiles,
  getSetting,
  setSetting,
} from '../db/repo/metaRepo.js';
import {
  getAgentRepoEnabled,
  getProjectRepoMode,
  getGlobalRepoMode,
  setAgentRepoMode,
} from '../db/repo/agentSessionRepo.js';
import { clearProjectThumbs } from '../core/thumbs.js';
import { listMounts, listArchives, toArchiveInfo } from '../db/repo/docsRepo.js';
import { listTodos } from '../db/repo/sessionRepo.js';
import { pathKey } from '../db/repo/docsRepo.js';
import { analyzeProjects } from '../core/analyzer/runner.js';
import { currentActor } from '../core/actor.js';
import { ulid } from '../core/ulid.js';
import { computeArchiveMeta } from '../core/analyzer/index.js';

export const projectsRoutes: FastifyPluginAsync = async (app) => {
  const ctx = app.ttfolio as AppContext;

  app.get('/api/projects', async (req) => {
    const q = req.query as Record<string, string | undefined>;
    // stale 天数放宽为 1..3650（FR-4.11 自定义视图需要任意 N；原硬编码只认 '30'）
    const staleN = q.stale === undefined || q.stale === '' ? NaN : Number(q.stale);
    // 父子集合（FR-15.1）：集合过滤默认含全部子孙集合（includeChildren=0 切回仅本集合）；
    // 规则集合（FR-16.2）：成员现算（listCollections 已带），直接作 collectionIds
    let collectionFilter = q.collection;
    let collectionIds: string[] | undefined;
    if (collectionFilter !== undefined && collectionFilter !== '') {
      const cols = listCollections(ctx.db());
      const target = cols.find((c) => c.id === collectionFilter);
      if (target?.kind === 'rule') {
        collectionIds = target.projectIds;
        collectionFilter = undefined;
      } else if (q.includeChildren !== '0') {
        const ids = [collectionFilter];
        for (let i = 0; i < ids.length; i++) {
          for (const c of cols) if (c.parentId === ids[i] && !ids.includes(c.id)) ids.push(c.id);
        }
        collectionIds = ids;
        collectionFilter = undefined;
      }
    }
    const filters: ListFilters = {
      status: q.status === 'archived' ? 'archived' : q.status === 'all' ? 'all' : 'active',
      type: q.type as ListFilters['type'],
      collectionId: collectionFilter,
      collectionIds,
      unassigned: q.unassigned === '1' ? true : undefined,
      tagId: q.tag,
      dirty:
        q.dirty === '1' || q.dirty === 'true'
          ? true
          : q.dirty === '0' || q.dirty === 'false'
            ? false
            : undefined,
      hasDocs: q.hasDocs === '1' ? true : q.hasDocs === '0' ? false : undefined,
      hasArch: q.hasArch === '1' ? true : q.hasArch === '0' ? false : undefined,
      pathOk: q.pathOk === '0' ? false : undefined,
      analyzed: q.analyzed === '0' ? false : undefined,
      staleDays: Number.isInteger(staleN) && staleN >= 1 && staleN <= 3650 ? staleN : undefined,
      lang: q.lang,
      stack: q.stack,
      git: q.git === 'dirty' || q.git === 'clean' || q.git === 'nogit' ? q.git : undefined,
      q: q.q,
      sort: q.sort as ListFilters['sort'],
    };
    const list = listProjects(ctx.db(), filters);
    // 项目头像（可选功能）：存在 avatars/<id>.png 才附 hasAvatar/avatarV（mtime 作缓存穿透）
    const withAvatar = await Promise.all(
      list.map(async (p) => {
        const mtime = await avatarInfo(ctx.layout.dataDir, p.id);
        return mtime === null ? p : { ...p, hasAvatar: true, avatarV: mtime };
      }),
    );
    return ok(withAvatar);
  });

  app.post('/api/projects', async (req) => {
    const parsed = addProjectsSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const db = ctx.db();
    const body = parsed.data;
    // 粘贴/批量输入里的父目录同样清掉引号、首尾空白与 \\?\ 前缀（此前只清洗了单条 paths，
    // 带引号的 parentPath 能列出子目录却登记失败——path.join 拼出非法路径）
    const candidates: string[] = (() => {
      if ('paths' in body) return body.paths;
      const parent = cleanPastedPath(body.parentPath);
      if (parent === '') return [];
      return body.children.map((c) => path.join(parent, cleanPastedPath(c)));
    })();
    const cleaned: string[] = [];
    for (const raw of candidates) {
      const p = cleanPastedPath(raw);
      if (p !== '') cleaned.push(p);
    }
    // 盘符根目录护栏预检：整单先确认再落库。否则根目录排在中间时，前面的项目已入库、
    // 却因中途抛错跳过收尾的 analyzeProjects（登记了但永远不分析），前端也收不到 added。
    if (body.confirmRoot !== true) {
      for (const p of cleaned) {
        try {
          const abs = path.resolve(p);
          const absReal = await validateRegistrableRoot(abs);
          const st = fsx.statSafe(absReal);
          if (st === null || !st.isDir) continue;
          if (!isDriveRoot(absReal)) continue;
          if (getProjectByPathKey(db, pathKey(absReal)) !== undefined) continue;
          throw new AppError('CONFIRM_REQUIRED', driveRootConfirmMessage(absReal));
        } catch (err) {
          if (err instanceof AppError && err.code === 'CONFIRM_REQUIRED') throw err;
          // 其余错误（不存在/非法路径）留给主循环逐条记入 skipped
        }
      }
    }
    const added: string[] = [];
    const skipped: Array<{ path: string; reason: string }> = [];
    for (const p of cleaned) {
      try {
        // 登记 = 定义新的白名单根：必须与"打开"用同一套危险段规则（P0-1）。
        // 否则会出现"能导入、却永远打不开"的项目（Windows 保留名根 / UNC 路径），
        // 且卡片显示 pathOk=true，用户完全看不出问题。
        const abs = path.resolve(p);
        const absReal = await validateRegistrableRoot(abs);
        const st = fsx.statSafe(absReal);
        if (st === null || !st.isDir) throw new AppError('NOT_FOUND', `不是目录：${p}`);
        const key = pathKey(absReal);
        const dup = getProjectByPathKey(db, key);
        if (dup !== undefined) {
          skipped[skipped.length] = { path: p, reason: `已登记为「${dup.alias ?? dup.disk_name}」` };
          continue;
        }
        // 盘符根目录护栏：登记 D:// 等于把整盘交给分析器与文件操作白名单，
        // 必须先让用户知道代价（递归扫描 + 整盘可写），确认后才继续。
        if (isDriveRoot(absReal) && body.confirmRoot !== true) {
          throw new AppError('CONFIRM_REQUIRED', driveRootConfirmMessage(absReal));
        }
        // 之前"移除登记"过的同一目录：原地复活（保留别名/备注/清单），而不是撞 UNIQUE 约束
        const removed = getRemovedProjectByPathKey(db, key);
        if (removed !== undefined) {
          const revived = reviveProject(db, removed.id, {
            dirPath: absReal,
            diskName: diskNameOf(absReal),
          });
          if (revived !== undefined) {
            added[added.length] = revived.id;
            // 体检 P1：复活的项目立即纳入监听（原先重启前收不到任何 fs/git 事件）
            ctx.changes.invalidateRoot(revived.id);
            rewatchProject(db, ctx.watcher, revived.id, absReal);
            logActivity(db, {
              kind: 'project.add',
              level: 'L1',
              projectId: revived.id,
              targetPath: absReal,
              detail: { revived: true, alias: revived.alias },
              actor: currentActor().actor,
            });
            continue;
          }
        }
        const row = insertProject(db, {
          dirPath: absReal,
          dirPathKey: key,
          diskName: diskNameOf(absReal),
          defaultArchDir: defaultArchDirName(db),
        });
        added[added.length] = row.id;
        // 体检 P1：新登记的项目立即纳入监听（原先重启前无监听）
        ctx.changes.invalidateRoot(row.id);
        rewatchProject(db, ctx.watcher, row.id, absReal);
        logActivity(db, {
          kind: 'project.add',
          level: 'L1',
          projectId: row.id,
          targetPath: absReal,
          actor: currentActor().actor,
        });
      } catch (err) {
        const e = toApiError(err);
        // 根目录确认不是"这条跳过"而是"整单待确认"：必须冒泡给前端弹窗，
        // 否则会被当成 skipped 静默吞掉，用户永远看不到那句说明。
        if (e.code === 'CONFIRM_REQUIRED') throw err;
        skipped[skipped.length] = { path: p, reason: e.message };
      }
    }
    // 添加时自动分析一次（异步）
    if (added.length > 0) {
      void analyzeProjects(ctx, added);
    }
    return ok({ added, skipped });
  });

  app.get('/api/projects/:id', async (req) => {
    const { id } = req.params as { id: string };
    const db = ctx.db();
    const summary = getProjectSummary(db, id);
    if (summary === null) return fail('NOT_FOUND', '项目不存在', 404);
    const archives = listArchives(db, id).map((row) => {
      const meta = computeArchiveMeta(row.dir_path, row.entry_source === 'manual' ? row.entry_rel : null);
      const countChanged = meta.htmlFiles.length !== row.html_count;
      const entryChanged =
        row.entry_rel !== null && meta.htmlFiles.some((f) => f.rel === row.entry_rel && false);
      return toArchiveInfo(
        row,
        meta.htmlFiles,
        meta.htmlFiles
          .filter((f) => f.hasSourceJson)
          .map((f) => f.rel.replace(/\.html?$/i, '.architecture.json')),
        countChanged || entryChanged,
        meta.imageFiles,
        meta.textFiles,
      );
    });
    return ok({
      ...summary,
      defaultArchDir: getProjectRow(db, id)?.default_arch_dir ?? '架构图',
      agentRepoEnabled: getAgentRepoEnabled(db, id),
      agentRepoMode: getProjectRepoMode(db, id),
      globalRepoMode: getGlobalRepoMode(db),
      watchMode: getProjectWatchMode(db, id),
      watchEnabled: isWatchEnabled(db, id),
      globalWatchEnabled: getGlobalWatchEnabled(db),
      mounts: listMounts(db, id),
      archives,
      todoOpenCount: listTodos(db, { projectId: id, includeDone: false }).length,
    });
  });

  app.patch('/api/projects/:id', async (req) => {
    const { id } = req.params as { id: string };
    const parsed = projectPatchSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const db = ctx.db();
    const row = getProjectRow(db, id);
    if (row === undefined) return fail('NOT_FOUND', '项目不存在', 404);
    if (parsed.data.rev !== row.rev) {
      return fail('REV_CONFLICT', '该项目已被其他窗口修改', 409, { currentRev: row.rev });
    }
    const b = parsed.data;
    const fields: Record<string, unknown> = {};
    if (b.alias !== undefined) fields['alias'] = b.alias === '' ? null : b.alias;
    if (b.type !== undefined) {
      fields['type'] = b.type;
      if (b.typeSource !== 'analyzed') fields['type_source'] = 'manual';
    }
    if (b.typeSource === 'analyzed') fields['type_source'] = 'analyzed';
    if (b.notes !== undefined) fields['notes'] = b.notes;
    if (b.isPinned !== undefined) fields['is_pinned'] = b.isPinned ? 1 : 0;
    if (b.status !== undefined) fields['status'] = b.status;
    if (b.defaultArchDir !== undefined) {
      const name = assertSafeName(b.defaultArchDir);
      fields['default_arch_dir'] = name;
    }
    if (b.agentRepoEnabled !== undefined) setAgentRepoMode(db, id, b.agentRepoEnabled ? 'on' : 'off');
    // 三态（FR-13.3 v2）：follow → 写 NULL（跟随全局）
    if (b.agentRepoMode !== undefined) {
      setAgentRepoMode(
        db,
        id,
        b.agentRepoMode === null || b.agentRepoMode === 'follow' ? null : b.agentRepoMode,
      );
    }
    // 文件监听三态（0.8.2）：写在 patchProject 之前，保证 rewatch 读到的就是新值
    if (b.watchMode !== undefined) {
      setProjectWatchMode(db, id, b.watchMode === null || b.watchMode === 'follow' ? null : b.watchMode);
    }
    if (b.externalLinks !== undefined) fields['external_links_json'] = JSON.stringify(b.externalLinks);
    const rev = patchProject(db, id, fields);
    // 监听三态变更即时生效：开启→建监听；关闭/回落全局关→摘掉监听
    if (b.watchMode !== undefined) rewatchProject(db, ctx.watcher, id, row.dir_path);
    ctx.sse.publish('project.updated', { projectId: id });
    return ok({ id, rev });
  });

  app.delete('/api/projects/:id', async (req) => {
    const { id } = req.params as { id: string };
    const q = req.query as { mode?: string };
    const mode = q.mode === 'delete' ? 'delete' : 'unregister';
    const db = ctx.db();
    const row = getProjectRow(db, id);
    if (row === undefined) return fail('NOT_FOUND', '项目不存在', 404);
    if (mode === 'delete') {
      const q2 = req.query as { confirm?: string };
      if (q2.confirm !== '1') return fail('CONFIRM_REQUIRED', '移除并删除文件需要 confirm=1');
    }
    // 先摘监听并等句柄释放：此前移除登记/移入回收站不 unwatch，watcher 会继续对已移除项目
    // 广播 fs.changed 并写变更流水；Windows 上 chokidar 没关完就 rename 还会 EBUSY
    await ctx.watcher.unwatchAndWait(id);
    if (mode === 'delete') {
      try {
        // 后台分析（git 子进程 cwd 在工作目录内）或外部编辑器短暂占用时稍候重试
        await withBusyRetry(() => {
          ctx.trash.moveToTrash(db, [row.dir_path], id, row.dir_path);
        });
      } catch (err) {
        rewatchProject(db, ctx.watcher, id, row.dir_path);
        return fail(...toApiErrorTuple(err));
      }
      ctx.sse.publish('trash.changed', {});
    }
    softDeleteProject(db, id);
    ctx.changes.invalidateRoot(id);
    // 缩略图是派生数据：移除登记即级联清理（需重开项目时按需重建）
    clearProjectThumbs(ctx.layout.thumbsDir, id);
    // 头像：unregister 保留（同路径再登记复活）；硬删（remove_and_delete）一并清理
    if (mode === 'delete') await removeAvatar(ctx.layout.dataDir, id);
    logActivity(db, {
      kind: mode === 'delete' ? 'project.remove_and_delete' : 'project.unregister',
      level: mode === 'delete' ? 'L3' : 'L1',
      projectId: id,
      targetPath: row.dir_path,
    });
    ctx.sse.publish('project.updated', { projectId: id });
    return ok({ removed: true, mode });
  });

  // ---- 项目头像（可选功能，用户需求 2026-10-29）----
  // POST 上传：前端 canvas 裁成 256×256 PNG dataURL（复用个人头像的裁剪函数），
  // 仅接受 PNG、约 512KB 上限；写数据目录 avatars/<id>.png（L1 审计）。
  app.post('/api/projects/:id/avatar', async (req) => {
    const { id } = req.params as { id: string };
    if (isSafeProjectId(id) === false) return fail('BAD_REQUEST', '非法项目 id');
    const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as {
      dataUrl?: unknown;
    };
    if (typeof body.dataUrl !== 'string' || body.dataUrl.length === 0) {
      return fail('BAD_REQUEST', '缺少图片数据');
    }
    const db = ctx.db();
    if (getProjectRow(db, id) === undefined) return fail('NOT_FOUND', '项目不存在', 404);
    try {
      const mtime = await saveAvatar(ctx.layout.dataDir, id, body.dataUrl);
      logActivity(db, {
        kind: 'project.avatar.set',
        level: 'L1',
        projectId: id,
        targetPath: getProjectRow(db, id)?.dir_path ?? '',
      });
      return ok({ hasAvatar: true, avatarV: mtime });
    } catch (err) {
      return fail('BAD_REQUEST', err instanceof Error ? err.message : '头像保存失败');
    }
  });

  // DELETE 清除头像（幂等；L1 审计）
  app.delete('/api/projects/:id/avatar', async (req) => {
    const { id } = req.params as { id: string };
    if (isSafeProjectId(id) === false) return fail('BAD_REQUEST', '非法项目 id');
    const db = ctx.db();
    if (getProjectRow(db, id) === undefined) return fail('NOT_FOUND', '项目不存在', 404);
    await removeAvatar(ctx.layout.dataDir, id);
    logActivity(db, {
      kind: 'project.avatar.clear',
      level: 'L1',
      projectId: id,
      targetPath: getProjectRow(db, id)?.dir_path ?? '',
    });
    return ok({ hasAvatar: false });
  });

  app.post('/api/projects/:id/open', async (req) => {
    const { id } = req.params as { id: string };
    const db = ctx.db();
    markOpened(db, id);
    ctx.sse.publish('project.updated', { projectId: id });
    // 7 天静默重分析（FR-3.1 SHOULD，第 36 轮 A1 补齐 KNOWN-GAPS #3）：打开时
    // analyzed_at 超期则后台触发——fire-and-forget 不阻塞打开响应，与登记/
    // 重定位路径的异步分析同模式，任务系统自带排队与取消。
    const row = getProjectRow(db, id);
    if (row !== undefined && needsReanalyze(row)) void analyzeProjects(ctx, [id]);
    return ok({ opened: true });
  });

  app.post('/api/projects/:id/analyze', async (req) => {
    const { id } = req.params as { id: string };
    const row = getProjectRow(ctx.db(), id);
    if (row === undefined) return fail('NOT_FOUND', '项目不存在', 404);
    const taskId = await analyzeProjects(ctx, [id]);
    return ok({ taskId });
  });

  app.post('/api/projects/analyze', async (req) => {
    const b = (req.body ?? {}) as { projectIds?: string[] };
    let ids = b.projectIds;
    if (ids === undefined || ids.length === 0) {
      ids = listProjects(ctx.db(), { status: 'active' }).map((p) => p.id);
    }
    const taskId = await analyzeProjects(ctx, ids);
    return ok({ taskId });
  });

  app.post('/api/projects/:id/relocate', async (req) => {
    const { id } = req.params as { id: string };
    const parsed = relocateSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const db = ctx.db();
    const row = getProjectRow(db, id);
    if (row === undefined) return fail('NOT_FOUND', '项目不存在', 404);
    const p = cleanPastedPath(parsed.data.dirPath);
    if (p === '') return fail('BAD_REQUEST', '参数不合法');
    // 体检 P2：重定位此前只 statSafe 不做危险段/realpath 校验，会把项目指到 UNC 或
    // 保留名目录且 path_ok=1——「能登记、打不开」的不对称由此复活。与登记同规。
    let abs: string;
    try {
      abs = await validateRegistrableRoot(p);
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
    if (isDriveRoot(abs)) {
      return fail('BAD_REQUEST', '不能把项目重定位到盘符根目录（整盘登记请在「导入」中确认后操作）');
    }
    const key = pathKey(abs);
    const dup = getProjectByPathKey(db, key);
    if (dup !== undefined && dup.id !== id) return fail('DUPLICATE_PROJECT', '新目录已登记为其他项目', 409);
    // 新目录是某个「已移除登记」项目的旧址时，dir_path_key 的 UNIQUE 约束会直接炸成 500；
    // 给出可操作提示：在原处重新导入即可复活旧项目
    const removedAtTarget = getRemovedProjectByPathKey(db, key);
    if (removedAtTarget !== undefined && removedAtTarget.id !== id) {
      return fail(
        'DUPLICATE_PROJECT',
        `新目录曾是已移除登记的项目「${removedAtTarget.alias ?? removedAtTarget.disk_name}」，请直接用「导入」重新登记该目录`,
        409,
      );
    }
    patchProject(db, id, {
      dir_path: abs,
      dir_path_key: key,
      disk_name: diskNameOf(abs),
      path_ok: 1,
      path_checked_at: new Date().toISOString(),
    });
    // 体检 P1：目录变了，旧路径监听作废——重建到新路径
    ctx.changes.invalidateRoot(id);
    rewatchProject(db, ctx.watcher, id, abs);
    logActivity(db, {
      kind: 'project.relocate',
      level: 'L1',
      projectId: id,
      detail: { from: row.dir_path, to: abs },
    });
    ctx.sse.publish('project.updated', { projectId: id });
    void analyzeProjects(ctx, [id]);
    return ok({ relocated: true });
  });

  app.post('/api/projects/:id/rename-disk', async (req) => {
    const { id } = req.params as { id: string };
    const parsed = renameDiskSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const db = ctx.db();
    const row = getProjectRow(db, id);
    if (row === undefined) return fail('NOT_FOUND', '项目不存在', 404);
    if (parsed.data.confirmText !== row.disk_name) {
      return fail('CONFIRM_REQUIRED', `请输入当前目录名 "${row.disk_name}" 以确认（L3 破坏性操作）`);
    }
    let newName: string;
    try {
      newName = assertSafeName(parsed.data.newName);
    } catch (err) {
      return fail('INVALID_NAME', err instanceof Error ? err.message : '名字非法');
    }
    const parent = path.dirname(row.dir_path);
    const from = row.dir_path;
    const to = path.join(parent, newName);
    if (fsx.exists(to)) return fail('INVALID_NAME', '目标目录名已存在');
    // 改名后路径若撞上「已移除登记」项目的旧址，dir_path_key UNIQUE 会报 500
    const removedAtTarget = getRemovedProjectByPathKey(db, pathKey(to));
    if (removedAtTarget !== undefined && removedAtTarget.id !== id) {
      return fail('INVALID_NAME', '目标目录名与已移除登记的项目冲突，请换一个名字');
    }
    try {
      // 后台分析（git 子进程 cwd 在工作目录内）或外部程序短暂占用目录时稍候重试
      await withBusyRetry(() => fsx.renameSync(from, to));
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
    // 大小写-only 重命名在 Windows 上需两步；renameSync 同名不同大小写直接成功
    fsx.markSelfWrite(to);
    const abs = await fsxPromised(to);
    patchProject(db, id, {
      dir_path: abs,
      dir_path_key: pathKey(abs),
      disk_name: newName,
      path_ok: 1,
      path_checked_at: new Date().toISOString(),
    });
    // 体检 P1：目录名变了，按新路径重建监听
    ctx.changes.invalidateRoot(id);
    rewatchProject(db, ctx.watcher, id, abs);
    logActivity(db, {
      kind: 'project.rename_disk',
      level: 'L3',
      projectId: id,
      detail: { from, to: abs },
      targetPath: abs,
    });
    ctx.sse.publish('project.updated', { projectId: id });
    void analyzeProjects(ctx, [id]);
    return ok({ renamed: true, newPath: abs });
  });

  // ---- 目录枚举（父目录批量登记） ----
  app.get('/api/folders/children', async (req) => {
    const q = req.query as { path?: string };
    if (q.path === undefined || q.path.trim() === '') return fail('BAD_REQUEST', '缺少 path');
    const cleanedPath = cleanPastedPath(q.path);
    if (cleanedPath === '') return fail('BAD_REQUEST', '缺少 path');
    const abs = path.resolve(cleanedPath);
    const st = fsx.statSafe(abs);
    if (st === null || !st.isDir) return fail('NOT_FOUND', '目录不存在', 404);
    let entries: fsx.FsEntry[];
    try {
      entries = fsx.listEntries(abs);
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
    const db = ctx.db();
    const children = entries
      .filter((e) => e.isDir && e.name.indexOf('.') !== 0)
      .slice(0, 500)
      .map((e) => {
        const full = path.join(abs, e.name);
        const registered = getProjectByPathKey(db, pathKey(full));
        return {
          name: e.name,
          path: full,
          registered: registered !== undefined,
          registeredProjectId: registered?.id ?? null,
        };
      });
    return ok({ path: abs, children });
  });

  // ---- 最近打开 ----
  app.get('/api/recent', async (req) => {
    const q = req.query as { type?: string; limit?: string; projectId?: string };
    if (q.type === 'files') {
      const limit = Math.min(Math.max(Number(q.limit ?? '50'), 1), 200);
      return ok(listRecentFiles(ctx.db(), limit, q.projectId));
    }
    return ok(listProjects(ctx.db(), { status: 'all', sort: 'last_opened' }).slice(0, 20));
  });

  // 最近查看收藏（FR-13.8 / T-105）：settings 键 recent_pins 存 `projectId|path` 字符串数组
  app.get('/api/recent/pins', async () => {
    return ok({ pins: parsePins(getSetting(ctx.db(), 'recent_pins')) });
  });

  app.put('/api/recent/pins', async (req) => {
    const b = (req.body ?? {}) as { pins?: unknown };
    if (!Array.isArray(b.pins) || b.pins.some((x) => typeof x !== 'string')) {
      return fail('BAD_REQUEST', 'pins 必须是字符串数组');
    }
    const pins = [...new Set(b.pins as string[])].filter((s) => s !== '' && s.length <= 500).slice(0, 200);
    setSetting(ctx.db(), 'recent_pins', JSON.stringify(pins));
    return ok({ pins });
  });

  // ---- 集合 ----
  app.get('/api/collections', async () => ok(listCollections(ctx.db())));

  // ---- FR-15.1 父子集合写入校验：父存在、防环、深度 ≤3（纯函数在 projectsRepo，可测） ----
  const validateParentAssignment = (
    db: ReturnType<AppContext['db']>,
    id: string | null,
    parentId: string | null,
  ): string | null => collectionParentError(listCollections(db), id, parentId);

  app.post('/api/collections', async (req) => {
    const parsed = collectionCreateSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const db = ctx.db();
    const kind = parsed.data.kind === 'rule' ? 'rule' : 'manual';
    // FR-16.2：规则集合必须带规则，且不参与父子嵌套
    if (kind === 'rule') {
      if (parsed.data.rules === undefined || parsed.data.rules === null) {
        return fail('BAD_REQUEST', '规则集合必须提供筛选规则');
      }
      if (parsed.data.parentId !== undefined && parsed.data.parentId !== null) {
        return fail('BAD_REQUEST', '规则集合不参与父子嵌套');
      }
    }
    // FR-15.1 父子集合：父存在 + 深度 ≤3（新建节点无环可能）
    const parentErr = validateParentAssignment(db, null, parsed.data.parentId ?? null);
    if (parentErr !== null) return fail('BAD_REQUEST', parentErr);
    const id = ulid();
    const now = new Date().toISOString();
    const rulesJson = kind === 'rule' ? JSON.stringify(parsed.data.rules ?? { conditions: [] }) : null;
    insertCollection(db, {
      id,
      name: parsed.data.name,
      note: parsed.data.note ?? null,
      parentId: parsed.data.parentId ?? null,
      kind,
      rulesJson,
      now,
    });
    return ok(listCollections(db).find((c) => c.id === id) ?? null);
  });

  app.patch('/api/collections/:id', async (req) => {
    const { id } = req.params as { id: string };
    const parsed = collectionCreateSchema.partial().safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const db = ctx.db();
    const cols = listCollections(db);
    const cur = cols.find((c) => c.id === id);
    if (cur === undefined) return fail('NOT_FOUND', '集合不存在', 404);
    // FR-16.2：类型/规则变更校验——最终态为 rule 必须有规则，且规则集合不可有父
    const nextKind =
      parsed.data.kind === 'rule' ? 'rule' : parsed.data.kind === 'manual' ? 'manual' : cur.kind;
    const nextRules =
      parsed.data.rules !== undefined ? parsed.data.rules : nextKind === cur.kind ? cur.rules : null;
    if (nextKind === 'rule' && (nextRules === null || nextRules.conditions.length === 0)) {
      return fail('BAD_REQUEST', '规则集合必须提供筛选规则');
    }
    if (nextKind === 'rule' && parsed.data.parentId !== undefined && parsed.data.parentId !== null) {
      return fail('BAD_REQUEST', '规则集合不参与父子嵌套');
    }
    if (nextKind === 'rule' && cur.parentId !== null && parsed.data.parentId === undefined) {
      return fail('BAD_REQUEST', '规则集合不参与父子嵌套（当前存在父集合，请先提升顶层）');
    }
    // FR-15.1：显式传 parentId（含 null=提升顶层）时校验防环/存在/深度
    if (parsed.data.parentId !== undefined) {
      const parentErr = validateParentAssignment(db, id, parsed.data.parentId ?? null);
      if (parentErr !== null) return fail('BAD_REQUEST', parentErr);
    }
    const patch: CollectionPatch = {};
    if (parsed.data.name !== undefined) patch.name = parsed.data.name;
    if (parsed.data.note !== undefined) patch.note = parsed.data.note;
    if (parsed.data.parentId !== undefined) patch.parentId = parsed.data.parentId ?? null;
    if (parsed.data.kind !== undefined) patch.kind = nextKind;
    if (parsed.data.rules !== undefined || parsed.data.kind !== undefined) {
      patch.rulesJson = nextKind === 'rule' ? JSON.stringify(nextRules ?? { conditions: [] }) : null;
    }
    if (Object.keys(patch).length === 0) return ok(cur);
    patchCollection(db, id, patch, new Date().toISOString());
    return ok(listCollections(db).find((c) => c.id === id) ?? null);
  });

  app.delete('/api/collections/:id', async (req) => {
    const { id } = req.params as { id: string };
    deleteCollection(ctx.db(), id);
    return ok({ deleted: true });
  });

  // 集合手动排序（0.3.8 补 KNOWN-GAPS #9）：按传入 id 顺序全量重排 sort_order（单事务原子）
  app.post('/api/collections/reorder', async (req) => {
    const parsed = collectionReorderSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const db = ctx.db();
    const ids = parsed.data.ids;
    const known = new Set(listCollections(db).map((c) => c.id));
    if (ids.some((id) => !known.has(id))) return fail('NOT_FOUND', '包含不存在的集合', 404);
    reorderCollections(db, ids, new Date().toISOString());
    return ok(listCollections(db));
  });

  app.post('/api/collections/:id/members', async (req) => {
    const { id } = req.params as { id: string };
    const parsed = collectionMembersSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const db = ctx.db();
    const col = getCollectionKind(db, id);
    if (col === undefined) return fail('NOT_FOUND', '集合不存在', 404);
    // FR-16.2：规则集合成员由规则决定，不接受手动添加
    if (col.kind === 'rule') return fail('BAD_REQUEST', '规则集合的成员由规则决定，不能手动添加');
    // 成员必须是「登记中」的项目（2026-11-03）：此前零校验直插，对已移除登记的
    // 项目 id 会静默写孤儿成员行（界面不可见，复活时旧归属连带冒出来）
    const invalid = parsed.data.projectIds.filter((pid) => getProjectRow(db, pid) === undefined);
    if (invalid.length > 0) {
      return fail('BAD_REQUEST', `以下项目不存在或已移除登记：${invalid.join('、')}`);
    }
    setCollectionMembers(db, id, parsed.data.projectIds, parsed.data.replace === true);
    return ok(listCollections(db).find((c) => c.id === id) ?? null);
  });

  // 从集合移除单个项目：专用删除语义——此前前端用「全量替换成员列表」（replace:true +
  // 打开弹窗时的快照减自己）实现移除，两个窗口同时编辑同一集合时后保存者会覆盖先保存者的修改
  app.delete('/api/collections/:id/members/:projectId', async (req) => {
    const { id, projectId } = req.params as { id: string; projectId: string };
    removeCollectionMember(ctx.db(), id, projectId);
    return ok(listCollections(ctx.db()).find((c) => c.id === id) ?? null);
  });

  // 集合内拖拽排序（0.7.7）：按传入 id 顺序重写 sort_order。
  // 只接受"当前集合的成员"，避免越权改别的集合；缺省的成员保持原有相对顺序（落到末尾）。
  app.post('/api/collections/:id/members/reorder', async (req) => {
    const { id } = req.params as { id: string };
    const parsed = collectionMembersReorderSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const db = ctx.db();
    const col = getCollectionKind(db, id);
    if (col === undefined) return fail('NOT_FOUND', '集合不存在', 404);
    if (col.kind === 'rule') return fail('BAD_REQUEST', '规则集合的成员顺序由规则决定，不能手动排序');
    // 只取"当前确为成员"的 id，且保留未在请求里出现的成员（按原序追加在末尾）
    const current = listCollections(db).find((c) => c.id === id)?.projectIds ?? [];
    const wanted = parsed.data.ids.filter((pid) => current.includes(pid));
    const rest = current.filter((pid) => !wanted.includes(pid));
    setMemberOrder(db, id, [...wanted, ...rest]);
    return ok(listCollections(db).find((c) => c.id === id) ?? null);
  });

  // ---- 标签 ----
  app.get('/api/tags', async () => {
    const db = ctx.db();
    // 附带项目计数（第 36 轮 A2）：侧栏标签入口要显示「名称（n）」，与集合条目口径一致
    return ok(listTagsWithCount(db));
  });

  app.post('/api/projects/:id/tags', async (req) => {
    const { id } = req.params as { id: string };
    const b = (req.body ?? {}) as { name?: string };
    if (b.name === undefined || b.name.trim() === '') return fail('INVALID_NAME', '标签名不能为空');
    const db = ctx.db();
    const name = b.name.trim();
    const found = findTagByName(db, name);
    let tagId: string;
    let tag: { id: string; name: string; color: string | null };
    if (found === undefined) {
      const tid = ulid();
      createTag(db, tid, name);
      tagId = tid;
      tag = { id: tid, name, color: null };
    } else {
      tagId = found.id;
      tag = found;
    }
    attachTag(db, id, tagId);
    ctx.sse.publish('project.updated', { projectId: id });
    return ok(tag);
  });

  app.delete('/api/projects/:id/tags/:tagId', async (req) => {
    const { id, tagId } = req.params as { id: string; tagId: string };
    detachTag(ctx.db(), id, tagId);
    ctx.sse.publish('project.updated', { projectId: id });
    return ok({ deleted: true });
  });

  // ---- 批量操作台（FR-13.10 / T-107）：逐条复用单项目语义，逐条落审计 ----
  app.post('/api/projects/batch-action', async (req) => {
    const parsed = batchActionSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const { projectIds, action } = parsed.data;
    if (action === 'tag' && parsed.data.tagId === undefined)
      return fail('BAD_REQUEST', '批量打标签需要 tagId');
    if (action === 'collection' && parsed.data.collectionId === undefined)
      return fail('BAD_REQUEST', '批量加入集合需要 collectionId');
    const db = ctx.db();
    let done = 0;
    const failed: string[] = [];
    for (const pid of projectIds) {
      try {
        const row = getProjectRow(db, pid);
        if (row === undefined || row.deleted_at !== null) {
          failed.push(pid);
          continue;
        }
        if (action === 'archive' || action === 'unarchive') {
          patchProject(db, pid, { status: action === 'archive' ? 'archived' : 'active' });
        } else if (action === 'tag') {
          const tagId = parsed.data.tagId ?? '';
          if (findTagById(db, tagId) === undefined) {
            failed.push(pid);
            continue;
          }
          attachTag(db, pid, tagId);
        } else if (action === 'collection') {
          // 与 members 接口同口径（2026-11-03）：不把已移除登记的项目插进集合
          if (getProjectRow(db, pid) === undefined) {
            failed.push(pid);
            continue;
          }
          const colId = parsed.data.collectionId ?? '';
          if (getCollectionId(db, colId) === undefined) {
            failed.push(pid);
            continue;
          }
          addCollectionMember(db, colId, pid);
        } else {
          // unregister：与单项目同语义——软删 + 缩略图清理 + 摘监听 + 广播刷新，绝不删磁盘文件（FR-2.5）。
          // 此前批量移除既不停 watcher 也不发 project.updated，其它窗口/卡片不刷新
          ctx.watcher.unwatch(pid);
          softDeleteProject(db, pid);
          ctx.changes.invalidateRoot(pid);
          clearProjectThumbs(ctx.layout.thumbsDir, pid);
          ctx.sse.publish('project.updated', { projectId: pid });
        }
        logActivity(db, {
          kind: `project.batch.${action}`,
          level: 'L1',
          projectId: pid,
          detail:
            action === 'tag'
              ? { tagId: parsed.data.tagId }
              : action === 'collection'
                ? { collectionId: parsed.data.collectionId }
                : undefined,
          actor: currentActor().actor,
        });
        done++;
      } catch {
        failed.push(pid);
      }
    }
    return ok({ done, failed });
  });

  // ---- 标签中枢（FR-13.10 / T-107）----
  app.patch('/api/tags/:id', async (req) => {
    const { id } = req.params as { id: string };
    const parsed = tagPatchSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const db = ctx.db();
    if (parsed.data.name !== undefined) {
      const r = renameTag(db, id, parsed.data.name.trim());
      if (r === 'notfound') return fail('NOT_FOUND', '标签不存在', 404);
      if (r === 'conflict') return fail('INVALID_NAME', '已有同名标签');
    }
    if (parsed.data.color !== undefined) {
      if (!setTagColor(db, id, parsed.data.color)) return fail('NOT_FOUND', '标签不存在', 404);
    }
    const row = db
      .prepare<[string], { id: string; name: string; color: string | null }>(
        'SELECT id, name, color FROM tags WHERE id = ?',
      )
      .get(id);
    if (row === undefined) return fail('NOT_FOUND', '标签不存在', 404);
    logActivity(db, {
      kind: 'tag.update',
      level: 'L1',
      detail: { id, name: parsed.data.name, colorChanged: parsed.data.color !== undefined },
      actor: currentActor().actor,
    });
    return ok(row);
  });

  app.post('/api/tags/merge', async (req) => {
    const parsed = tagMergeSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const db = ctx.db();
    const r = mergeTag(db, parsed.data.sourceId, parsed.data.targetId);
    if (r.status !== 'ok') {
      return r.status === 'same'
        ? fail('INVALID_NAME', '不能合并到自身')
        : fail('NOT_FOUND', '源或目标标签不存在', 404);
    }
    logActivity(db, {
      kind: 'tag.merge',
      level: 'L1',
      detail: { sourceId: parsed.data.sourceId, targetId: parsed.data.targetId, moved: r.moved },
      actor: currentActor().actor,
    });
    return ok({ moved: r.moved });
  });

  app.delete('/api/tags/:id', async (req) => {
    const { id } = req.params as { id: string };
    const db = ctx.db();
    const affected = deleteTag(db, id);
    if (affected === null) return fail('NOT_FOUND', '标签不存在', 404);
    logActivity(db, {
      kind: 'tag.delete',
      level: 'L1',
      detail: { id, affectedProjects: affected },
      actor: currentActor().actor,
    });
    return ok({ deleted: true, affectedProjects: affected });
  });
};

function defaultArchDirName(db: import('better-sqlite3').Database): string {
  const row = db
    .prepare<[string], { value: string | null }>('SELECT value FROM settings WHERE key = ?')
    .get('default_arch_dir_name');
  return row?.value ?? '架构图';
}

/** 清理粘贴噪声：首尾空白、成对引号（清理后可能再露空白）、\\?\ 长路径前缀。 */
function cleanPastedPath(raw: string): string {
  let p = raw.trim().replace(/^"|"$/g, '').replace(/^'|'$/g, '').trim();
  if (p.slice(0, 4) === '\\\\?\\') p = p.slice(4).trim();
  return p;
}

/** 目录展示名：盘符根（D:\）的 basename 是空串，回落成去掉尾部分隔符的「D:」。 */
function diskNameOf(absReal: string): string {
  const base = path.basename(absReal);
  return base !== '' ? base : absReal.replace(/[\\/]+$/, '');
}

function driveRootConfirmMessage(absReal: string): string {
  return (
    `「${absReal}」是盘符根目录：登记后会对整盘做递归分析与索引（可能很慢），` +
    '且删除/改名/移动对该盘全部文件生效。确认无误请再次提交。'
  );
}

/** 目录被短暂占用（EBUSY/ETXTBSY，如后台分析中的 git 子进程）时等待后重试。 */
async function withBusyRetry<T>(fn: () => T, attempts = 5, delayMs = 160): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return fn();
    } catch (err) {
      lastErr = err;
      const code = (err as { code?: unknown }).code;
      if (code !== 'EBUSY' && code !== 'ETXTBSY') throw err;
      if (i < attempts - 1) await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastErr;
}

/** recent_pins 反序列化：坏值/类型不符一律回落空数组（存储被外部改坏时不炸 UI）。 */
function parsePins(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v.filter((x): x is string => typeof x === 'string');
  } catch {
    return [];
  }
}

function toApiErrorTuple(err: unknown): [import('@ttfolio/shared').ErrorCode, string, number] {
  const e = toApiError(err);
  return [e.code, e.message, e.status];
}

async function fsxPromised(p: string): Promise<string> {
  const { promises } = await import('node:fs');
  try {
    return await promises.realpath(p);
  } catch {
    return p;
  }
}

export { recordRecentFile };
