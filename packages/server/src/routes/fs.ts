/** 文件路由：树/读/写(冲突三选一)/新建/重命名/移动复制/删除(回收站)/raw/文件名搜索/草稿。 */
import type { FastifyPluginAsync } from 'fastify';
import path from 'node:path';
import type { AppContext } from '../context.js';
import { ok, fail, toApiError } from './helpers.js';
import { AppError } from '../core/errors.js';
import * as fsx from '../core/fsx.js';
import { runMoveCopyPlan, type MoveStep } from '../core/fstask.js';
import { assertSafeName, isInsideOrEqual } from '../core/pathGuard.js';
import { promises as fsp } from 'node:fs';
import { sniffMime } from '../static/userContent.js';
import { resolveInProject } from '../roots.js';
import { buildMatcher } from '../core/search.js';
import {
  draftPutSchema,
  fsEntryCreateSchema,
  fsFileSaveSchema,
  fsMoveSchema,
  fsRenameBatchSchema,
  fsRenameBatchUndoSchema,
  fsRenameSchema,
} from '@ttfolio/shared';
import { MAX_TEXT_EDIT_BYTES, MAX_PREVIEW_BYTES } from '@ttfolio/shared';
import { getDraft, putDraft, deleteDraft } from '../db/repo/filesRepo.js';
import { recordRecentFile } from '../db/repo/metaRepo.js';
import { gitStatusMarks } from '../core/gitfs.js';
import { logActivity } from '../db/repo/metaRepo.js';
import { currentActor } from '../core/actor.js';
import { buildSteps, preflight, type RenameItem } from '../core/renameBatch.js';
import { applyRenameSideEffects } from '../core/renameSideEffects.js';
import { randomUUID } from 'node:crypto';

/**
 * 会话内撤销表（T-156）：用户确认"撤销只在本次会话有效"，所以刻意只放内存——
 * 进程退出即消失，不落库、不做持久化。上限 50 批，超出丢最旧的。
 */
const undoBatches = new Map<
  string,
  { projectId: string; dir: string; dirRel: string; items: RenameItem[] }
>();
const UNDO_LIMIT = 50;

const BINARY_EXTS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'ico',
  'pdf',
  'zip',
  'gz',
  'tar',
  'rar',
  '7z',
  'exe',
  'dll',
  'so',
  'dylib',
  'mp4',
  'mov',
  'mp3',
  'wav',
  'woff',
  'woff2',
  'ttf',
  'otf',
  'eot',
  'psd',
  'ai',
]);

/**
 * 有界递归统计（T-163）：给"改文件夹名会影响多少文件"用。
 * 大目录可能几万文件，必须带时间预算——超时就如实返回 truncated，
 * 而不是让安装请求挂在那里。
 */
function countTreeBounded(
  root: string,
  budgetMs: number,
): { files: number; bytes: number; truncated: boolean } {
  const started = Date.now();
  let files = 0;
  let bytes = 0;
  let visited = 0;
  const stack = [root];
  while (stack.length > 0) {
    if (visited % 200 === 0 && Date.now() - started > budgetMs) {
      return { files, bytes, truncated: true };
    }
    const cur = stack.pop();
    if (cur === undefined) break;
    let entries;
    try {
      entries = fsx.listEntries(cur);
    } catch {
      continue;
    }
    for (const e of entries) {
      visited += 1;
      const abs = path.join(cur, e.name);
      if (e.isDir) {
        stack.push(abs);
      } else if (e.isFile) {
        files += 1;
        bytes += fsx.statSafe(abs)?.size ?? 0;
      }
    }
  }
  return { files, bytes, truncated: false };
}

/** 读前 16 字节判类型（无扩展名文件用）；失败返回 null */
async function sniffMimeOf(abs: string): Promise<string | null> {
  try {
    const fh = await fsp.open(abs, 'r');
    try {
      const head = Buffer.allocUnsafe(16);
      const { bytesRead } = await fh.read(head, 0, 16, 0);
      return sniffMime(head.subarray(0, bytesRead));
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

export const fsRoutes: FastifyPluginAsync = async (app) => {
  const ctx = app.ttfolio as AppContext;

  // ---- 文件树（懒加载一层） ----
  app.get('/api/fs/tree', async (req) => {
    const q = req.query as { projectId?: string; path?: string; showIgnored?: string };
    if (q.projectId === undefined) return fail('BAD_REQUEST', '缺少 projectId');
    const showIgnored = q.showIgnored === '1' || q.showIgnored === 'true';
    let guarded;
    try {
      guarded = await resolveInProject(ctx.db(), q.projectId, q.path ?? '', { mustExist: true });
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
    const matcher = buildMatcher(ctx.db(), q.projectId);
    const marks = await gitStatusMarks(ctx.db(), q.projectId);
    let entries: fsx.FsEntry[] = [];
    try {
      entries = fsx.listEntries(guarded.real);
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
    // 大目录跳过逐条 stat：2000 个条目 = 2000 次磁盘元数据查询，而文件树展示
    // 只用 name/kind/gitState（size/mtime 目前没有任何消费方，排序按名字）。
    // 需要时按需查 /api/fs/stat，避免"展开一个输出目录卡两秒"。
    const LAZY_STAT_THRESHOLD = 200;
    const lazyStat = entries.length > LAZY_STAT_THRESHOLD;
    const nodes = [];
    let hiddenCount = 0;
    for (const e of entries.slice(0, 2000)) {
      const rel = guarded.relToRoot === '' ? e.name : `${guarded.relToRoot}/${e.name}`;
      const hidden = matcher.isHidden(rel);
      if (hidden && !showIgnored) {
        hiddenCount += 1;
        continue;
      }
      const abs = path.join(guarded.real, e.name);
      const st = e.isFile && !lazyStat ? fsx.statSafe(abs) : null;
      // 链接：判定目标是否在项目目录内。在外的链接仍然显示，但标记 linkOutside，
      // 让前端灰显 + 说明原因，而不是等用户点开才报错。
      let linkOutside: boolean | undefined;
      if (e.isSymlink) {
        try {
          const targetReal = await fsp.realpath(abs);
          linkOutside = !isInsideOrEqual(guarded.root, targetReal);
        } catch {
          linkOutside = true; // 断裂链接按"不可用"处理
        }
      }
      nodes.push({
        name: e.name,
        path: rel,
        kind: e.isDir ? 'dir' : 'file',
        size: st?.size,
        mtime: st?.mtimeIso,
        statDeferred: lazyStat && e.isFile ? true : undefined,
        gitState: marks.get(rel.toLowerCase()),
        ignored: hidden,
        symlink: e.isSymlink ? true : undefined,
        linkTarget: e.isSymlink ? (e.linkTarget ?? 'unknown') : undefined,
        linkOutside,
      });
    }
    nodes.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
    // hiddenCount 让前端区分"目录为空"与"全被忽略规则隐藏"（两者都返回 nodes: []）
    return ok({ path: guarded.relToRoot, nodes, hiddenCount });
  });

  // ---- 读文件 ----
  app.get('/api/fs/file', async (req) => {
    const q = req.query as { projectId?: string; path?: string };
    if (q.projectId === undefined || q.path === undefined) return fail('BAD_REQUEST', '缺少参数');
    try {
      const guarded = await resolveInProject(ctx.db(), q.projectId, q.path, { mustExist: true });
      const st = fsx.statSafe(guarded.real);
      if (st === null) return fail('NOT_FOUND', '文件不存在', 404);
      // 目录不能当文件读：原先直接往下走 readFileSync，抛出的 EISDIR 被统一兜底成
      // "文件系统错误：EISDIR" 抛给用户（前端把目录当文件打开时必然触发）。
      if (st.isDir) return fail('IS_DIRECTORY', '这是一个目录，不是文件', 400);
      const ext = path.extname(guarded.real).replace(/^\./, '').toLowerCase();
      const buf = fsx.readFileSync(guarded.real);
      const isBinaryExt = BINARY_EXTS.has(ext);
      const tooLarge = st.size > MAX_PREVIEW_BYTES;
      const binary = isBinaryExt || (!tooLarge && fsx.looksBinary(buf.subarray(0, 8192)));
      if (binary || tooLarge) {
        return ok({
          projectId: q.projectId,
          path: guarded.relToRoot,
          absPath: guarded.real,
          content: '',
          encoding: 'utf8',
          eol: 'LF',
          mtime: st.mtimeIso,
          size: st.size,
          hash: '',
          truncated: false,
          isBinary: binary,
          tooLarge,
        });
      }
      // 文本：>5MB 只读预览（截断到 5MB）
      const truncated = st.size > MAX_TEXT_EDIT_BYTES;
      const content = fsx.readTextFile(guarded.real, truncated ? MAX_TEXT_EDIT_BYTES : st.size);
      recordRecentFile(ctx.db(), q.projectId, guarded.relToRoot);
      return ok({
        projectId: q.projectId,
        path: guarded.relToRoot,
        absPath: guarded.real,
        content: content.content,
        encoding: content.encoding,
        eol: content.eol,
        mtime: st.mtimeIso,
        size: st.size,
        hash: content.hash,
        truncated,
        isBinary: false,
        tooLarge: false,
      });
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
  });

  // ---- 保存（三元组校验 + 原子写，C-05/C-06） ----
  app.put('/api/fs/file', async (req) => {
    const parsed = fsFileSaveSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const b = parsed.data;
    try {
      const guarded = await resolveInProject(ctx.db(), b.projectId, b.path, { mustExist: true });
      const st = fsx.statSafe(guarded.real);
      if (st === null) return fail('NOT_FOUND', '文件不存在', 404);
      // 目录不能当文件写（同 GET 的守卫），否则会漏出 EISDIR/EACCES 之类的原始系统错误
      if (st.isDir) return fail('IS_DIRECTORY', '这是一个目录，不能作为文件保存', 400);
      // 只读文件明确报错，不改权限（C-08）
      checkWritable(guarded.real);
      if (!b.force) {
        const disk = fsx.readTextFile(
          guarded.real,
          st.size > MAX_TEXT_EDIT_BYTES ? MAX_TEXT_EDIT_BYTES : st.size,
        );
        const baseKnown = b.baseHash !== null && b.baseHash !== undefined && b.baseHash !== '';
        if (
          !baseKnown ||
          disk.hash !== b.baseHash ||
          st.size !== (b.baseSize ?? -1) ||
          st.mtimeIso !== b.baseMtime
        ) {
          return fail('MTIME_CONFLICT', '文件已在磁盘上被修改', 409, {
            current: {
              mtime: st.mtimeIso,
              size: st.size,
              hash: disk.hash,
              content: disk.content,
              encoding: disk.encoding,
              eol: disk.eol,
            },
          });
        }
      }
      const eol = b.eol === 'CRLF' ? 'CRLF' : b.eol === 'MIXED' ? 'MIXED' : 'LF';
      fsx.atomicWriteText(guarded.real, b.content, (b.encoding as fsx.DetectedEncoding) ?? 'utf8', eol);
      const after = fsx.readTextFile(guarded.real, MAX_TEXT_EDIT_BYTES + 1);
      logActivity(ctx.db(), {
        kind: 'fs.save',
        level: 'L2',
        projectId: b.projectId,
        targetPath: guarded.real,
        actor: currentActor().actor,
      });
      return ok({
        mtime: after.mtimeMs ? new Date(after.mtimeMs).toISOString() : '',
        size: after.size,
        hash: after.hash,
      });
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
  });

  // ---- 新建文件/文件夹 ----
  app.post('/api/fs/entry', async (req) => {
    const parsed = fsEntryCreateSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const b = parsed.data;
    try {
      const name = assertSafeName(b.name);
      const guarded = await resolveInProject(ctx.db(), b.projectId, path.join(b.parentPath, name), {
        mustExist: false,
      });
      if (fsx.exists(guarded.real)) return fail('INVALID_NAME', '同名文件或目录已存在');
      if (b.kind === 'dir') {
        fsx.ensureDir(guarded.real);
      } else {
        fsx.ensureDir(path.dirname(guarded.real));
        fsx.writeFileSync(guarded.real, '', 'utf8');
      }
      fsx.markSelfWrite(guarded.real);
      logActivity(ctx.db(), {
        kind: 'fs.create',
        level: 'L2',
        projectId: b.projectId,
        targetPath: guarded.real,
        actor: currentActor().actor,
      });
      ctx.changes.publish({
        projectId: b.projectId,
        relPaths: [relToRootOf(guarded.projectRoot, guarded.real)],
        kind: 'create',
      });
      return ok({ path: relToRootOf(guarded.projectRoot, guarded.real) });
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
  });

  // ---- 重命名（文件 L2 / 目录 L3 需 confirm） ----
  app.post('/api/fs/rename', async (req) => {
    const parsed = fsRenameSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const b = parsed.data;
    try {
      const name = assertSafeName(b.newName);
      const guarded = await resolveInProject(ctx.db(), b.projectId, b.path, { mustExist: true });
      const isDir = fsx.statSafe(guarded.real)?.isDir ?? false;
      if (isDir && b.confirm !== true) {
        return fail('CONFIRM_REQUIRED', '目录重命名是 L3 破坏性操作，会影响内部所有路径，需要 confirm');
      }
      const target = path.join(path.dirname(guarded.real), name);
      if (fsx.exists(target) && target.toLowerCase() !== guarded.real.toLowerCase()) {
        return fail('INVALID_NAME', '同名目标已存在');
      }
      const before = fsx.measureTree(guarded.real);
      fsx.renameSync(guarded.real, target);
      fsx.markSelfWrite(target);
      logActivity(ctx.db(), {
        kind: 'fs.rename',
        level: isDir ? 'L3' : 'L2',
        projectId: b.projectId,
        targetPath: target,
        detail: { from: guarded.real, to: target, affectedFiles: before.files },
        actor: currentActor().actor,
      });
      // 重命名 = 旧路径（删除语义）+ 新路径（创建语义）双条目；kind 取 update（FR-13.2 v2）
      const relFrom = path.relative(guarded.projectRoot, guarded.real).split(path.sep).join('/');
      const relTo = path.relative(guarded.projectRoot, target).split(path.sep).join('/');
      ctx.changes.publish({
        projectId: b.projectId,
        relPaths: [relFrom, relTo],
        kind: 'update',
      });
      return ok({ path: relTo });
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
  });

  // ---- 文件元信息（预览前判断大小，避免把 GB 级文件塞进 <img>/<video>） ----
  app.get('/api/fs/stat', async (req) => {
    const q = req.query as { projectId?: string; path?: string };
    if (q.projectId === undefined || q.path === undefined) return fail('BAD_REQUEST', '缺少参数');
    try {
      const guarded = await resolveInProject(ctx.db(), q.projectId, q.path, { mustExist: true });
      const st = fsx.statSafe(guarded.real);
      if (st === null) return fail('NOT_FOUND', '文件不存在', 404);
      const ext = path.extname(guarded.real).toLowerCase().replace(/^\./, '');
      return ok({
        size: st.size,
        isDir: st.isDir,
        mtime: new Date(st.mtimeMs).toISOString(),
        ext,
        // 无扩展名时按文件头嗅探：前端据此判定"能不能当图片预览"
        mime: ext === '' ? ((await sniffMimeOf(guarded.real)) ?? '') : '',
      });
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
  });

  // ---- 轻量列目录（批量重命名专用）：只要名字与类型，不做 stat，能扛万级 ----
  // 文件树的 /api/fs/tree 会逐条 stat 并截断到 2000 条（给树用够了），
  // 但改名页需要"这个目录到底有多少条"，否则 2 万条降级永远触发不了。
  // 过滤与排序元数据都在这里处理（FR-17.2 / T-157）：
  //   showHidden=1 显示点开头的隐藏项；showIgnored=1 显示被忽略规则命中项；
  //   stat=1 附带 size/mtime 供"按时间/大小排序"用（超过预算的大目录放弃，避免列出即卡）。
  // names 返回目录里的全部名字（含被过滤掉的），前端拿它做与服务端同源的冲突预检。
  app.get('/api/fs/entries', async (req) => {
    const q = req.query as {
      projectId?: string;
      path?: string;
      showHidden?: string;
      showIgnored?: string;
      stat?: string;
    };
    if (q.projectId === undefined) return fail('BAD_REQUEST', '缺少 projectId');
    const showHidden = q.showHidden === '1' || q.showHidden === 'true';
    const showIgnored = q.showIgnored === '1' || q.showIgnored === 'true';
    const withStat = q.stat === '1' || q.stat === 'true';
    try {
      const guarded = await resolveInProject(ctx.db(), q.projectId, q.path ?? '', { mustExist: true });
      const all = fsx.listEntries(guarded.real);
      const LIMIT = 50000;
      const matcher = buildMatcher(ctx.db(), q.projectId);
      // 逐条 stat 的预算：万级目录只读名字就够快，排序元数据按需放弃并如实标注
      const STAT_BUDGET = 3000;
      const statOmitted = withStat && all.length > STAT_BUDGET;
      let hiddenCount = 0;
      let ignoredCount = 0;
      const nodes: Array<{
        name: string;
        kind: 'dir' | 'file';
        symlink?: true;
        size?: number;
        mtime?: string;
      }> = [];
      for (const e of all.slice(0, LIMIT)) {
        if (!showHidden && e.name.charAt(0) === '.') {
          hiddenCount += 1;
          continue;
        }
        const rel = guarded.relToRoot === '' ? e.name : `${guarded.relToRoot}/${e.name}`;
        if (!showIgnored && matcher.isHidden(rel)) {
          ignoredCount += 1;
          continue;
        }
        const node: (typeof nodes)[number] = {
          name: e.name,
          kind: e.isDir ? 'dir' : 'file',
          symlink: e.isSymlink ? true : undefined,
        };
        if (withStat && !statOmitted) {
          const st = fsx.statSafe(path.join(guarded.real, e.name));
          if (st !== null) {
            node.size = st.size;
            node.mtime = st.mtimeIso;
          }
        }
        nodes.push(node);
      }
      return ok({
        nodes,
        total: all.length,
        names: all.slice(0, LIMIT).map((e) => e.name),
        hiddenCount,
        ignoredCount,
        statOmitted,
        truncated: all.length > LIMIT,
      });
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
  });

  // ---- 目录影响统计（T-163）：改文件夹名前问一句"会影响多少文件" ----
  app.post('/api/fs/count-tree', async (req) => {
    const body = req.body as { projectId?: string; dir?: string; names?: string[] } | undefined;
    if (body?.projectId === undefined || !Array.isArray(body.names)) {
      return fail('BAD_REQUEST', '参数不合法');
    }
    try {
      const dirGuarded = await resolveInProject(ctx.db(), body.projectId, body.dir ?? '', {
        mustExist: true,
      });
      const result: Record<string, { files: number; bytes: number; truncated: boolean }> = {};
      for (const name of body.names.slice(0, 200)) {
        if (name.includes('/') || name.includes('\\') || name === '..') continue;
        const abs = path.join(dirGuarded.real, name);
        const st = fsx.statSafe(abs);
        if (st?.isDir !== true) continue;
        result[name] = countTreeBounded(abs, 1500);
      }
      return ok({ counts: result });
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
  });

  // ---- 批量重命名（FR-17 / T-156）：预检 → 两阶段执行 → 会话内撤销 ----
  app.post('/api/fs/rename-batch', async (req) => {
    const parsed = fsRenameBatchSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const b = parsed.data;
    try {
      const dirGuarded = await resolveInProject(ctx.db(), b.projectId, b.dir, { mustExist: true });
      if (fsx.statSafe(dirGuarded.real)?.isDir !== true) {
        return fail('BAD_REQUEST', '目标不是目录');
      }

      // from/to 只能是单段名字，防止借改名做跨目录移动
      for (const it of b.items) {
        if (it.from.includes('/') || it.from.includes('\\') || it.to.includes('/') || it.to.includes('\\')) {
          return fail('BAD_REQUEST', '批量改名只接受同目录内的名字，不支持路径分隔符');
        }
        assertSafeName(it.from);
      }

      const entries = await fsp.readdir(dirGuarded.real);
      const rows = preflight(b.items, {
        existing: entries,
        dirPath: dirGuarded.real,
        autoSuffix: b.options?.autoSuffix === true,
      });

      const blocked = rows.filter((r) => r.status !== 'ok' && r.status !== 'nochange');
      if (blocked.length > 0) {
        return ok({ blocked: true, rows });
      }

      const todo: RenameItem[] = rows
        .filter((r) => r.status === 'ok')
        .map((r) => ({ from: r.from, to: r.resolvedTo ?? r.to }));

      if (todo.length === 0) return ok({ blocked: false, batchId: null, ok: 0, failed: [], rows });

      // 仅大小写改名在 NTFS 上直接 rename 不生效，统一走临时名
      const caseOnly = new Set(rows.filter((r) => r.caseOnly).map((r) => r.from));
      const steps = buildSteps(todo);

      const failed: Array<{ from: string; to: string; reason: string }> = [];
      const failedKeys = new Set<number>();
      const done: RenameItem[] = [];
      for (const s of steps) {
        const absFrom = path.join(dirGuarded.real, s.from);
        const absTo = path.join(dirGuarded.real, s.to);
        try {
          if (caseOnly.has(s.from)) {
            const tmp = `${absFrom}.case-${randomUUID().slice(0, 8)}`;
            fsx.renameSync(absFrom, tmp);
            fsx.renameSync(tmp, absTo);
          } else {
            fsx.renameSync(absFrom, absTo);
          }
          fsx.markSelfWrite(absTo);
          done.push(s);
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          failed.push({ from: s.from, to: s.to, reason });
          failedKeys.add(s.key);
        }
      }

      // 只把"语义改名"记进撤销表：buildSteps 里的临时名中转（xxx.ttmp-N）是实现细节，
      // 记进去会导致撤销时去改一个早就不存在的临时文件（实测会把文件留在 .ttmp 状态）。
      // 按步骤 key 判定：一项成功 = 它参与的步骤没有失败，且最终目标确实落在目录里。
      // 这样互换（原名仍在，只是换了内容）和循环（借过临时名）都能被正确纳入撤销表。
      const afterNames = new Set(await fsp.readdir(dirGuarded.real));
      const applied: RenameItem[] = todo.filter((t, key) => !failedKeys.has(key) && afterNames.has(t.to));

      const dirRel = dirGuarded.relToRoot.split(path.sep).join('/');

      // 联动失效（T-162）：缩略图改名 / 媒体索引 / 最近打开 / 搜索索引。
      // 必须在"改名已落盘"之后跑，且只处理真正成功的项。
      if (applied.length > 0) {
        try {
          applyRenameSideEffects(ctx.db(), {
            thumbsDir: ctx.layout.thumbsDir,
            projectId: b.projectId,
            dirRel,
            items: applied,
          });
        } catch {
          /* 联动失败不回滚改名（文件已经在磁盘上改好了），下次分析会重建索引 */
        }
      }

      const batchId = randomUUID();
      undoBatches.set(batchId, { projectId: b.projectId, dir: dirGuarded.real, dirRel, items: applied });
      while (undoBatches.size > UNDO_LIMIT) {
        const oldest = undoBatches.keys().next().value;
        if (oldest === undefined) break;
        undoBatches.delete(oldest);
      }

      if (applied.length > 0) {
        logActivity(ctx.db(), {
          kind: 'fs.rename',
          level: 'L2',
          projectId: b.projectId,
          targetPath: dirGuarded.real,
          detail: { batchId, count: applied.length, items: applied },
          actor: currentActor().actor,
        });
        const rels: string[] = [];
        for (const d of applied) {
          for (const name of [d.from, d.to]) {
            rels.push(
              path
                .relative(dirGuarded.projectRoot, path.join(dirGuarded.real, name))
                .split(path.sep)
                .join('/'),
            );
          }
        }
        ctx.changes.publish({ projectId: b.projectId, relPaths: rels, kind: 'update' });
      }

      return ok({
        blocked: false,
        batchId: applied.length > 0 ? batchId : null,
        ok: applied.length,
        failed,
        rows,
      });
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
  });

  app.post('/api/fs/rename-batch/undo', async (req) => {
    const parsed = fsRenameBatchUndoSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const b = parsed.data;
    const batch = undoBatches.get(b.batchId);
    if (!batch || batch.projectId !== b.projectId) {
      return fail('NOT_FOUND', '这批改名已不可撤销（会话已结束或已撤销过）');
    }
    try {
      const reverse: RenameItem[] = batch.items.map((i) => ({ from: i.to, to: i.from }));
      const steps = buildSteps(reverse);
      const failed: Array<{ from: string; to: string; reason: string }> = [];
      const done: RenameItem[] = [];
      for (const s of steps) {
        try {
          fsx.renameSync(path.join(batch.dir, s.from), path.join(batch.dir, s.to));
          fsx.markSelfWrite(path.join(batch.dir, s.to));
          done.push(s);
        } catch (err) {
          failed.push({ from: s.from, to: s.to, reason: err instanceof Error ? err.message : String(err) });
        }
      }
      // 撤销同样要回滚联动索引（反向映射）
      if (done.length > 0) {
        try {
          applyRenameSideEffects(ctx.db(), {
            thumbsDir: ctx.layout.thumbsDir,
            projectId: b.projectId,
            dirRel: batch.dirRel,
            items: done.map((d) => ({ from: d.to, to: d.from })),
          });
        } catch {
          /* 同上：索引可在下次分析重建 */
        }
      }
      if (failed.length === 0) undoBatches.delete(b.batchId);
      logActivity(ctx.db(), {
        kind: 'fs.rename',
        level: 'L2',
        projectId: b.projectId,
        targetPath: batch.dir,
        detail: { batchId: b.batchId, undo: true, count: done.length, items: done },
        actor: currentActor().actor,
      });
      return ok({ ok: done.length, failed });
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
  });

  // ---- 移动 / 复制（异步任务 + 进度 + 可取消，FR-4.7 / KNOWN-GAPS #1） ----
  // 同步预检把守卫、冲突三选（ask/skip/overwrite）与自子目录拒绝全部前置于任务，
  // 预检失败仍是原同步 400 语义；执行体在 core/fstask（进度/取消/部分成功/删源不变量）。
  app.post('/api/fs/move', async (req) => {
    const parsed = fsMoveSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const b = parsed.data;
    try {
      const targetDir = await resolveInProject(ctx.db(), b.projectId, b.targetDir, { mustExist: true });
      const items = [];
      for (const p of b.items) {
        const g = await resolveInProject(ctx.db(), b.projectId, p, { mustExist: true });
        items.push(g);
      }
      const steps: MoveStep[] = [];
      for (const item of items) {
        const name = path.basename(item.real);
        const dest = path.join(targetDir.real, name);
        if (dest.toLowerCase() === item.real.toLowerCase()) continue;
        const destSt = fsx.statSafe(dest);
        if (destSt !== null) {
          if (b.onConflict === 'skip') continue;
          if (b.onConflict === 'ask') {
            return fail('INVALID_NAME', `目标已存在：${name}（可选择 覆盖 或 跳过）`);
          }
          // overwrite：目标旧内容先删（弹窗已按覆盖语义二次确认；无法在失败时"还原"，
          // 该不可逆性由确认弹窗文案如实告知）
          fsx.rmSync(dest, { recursive: true, force: true });
        }
        const isDirItem = fsx.statSafe(item.real)?.isDir ?? false;
        if (b.mode === 'move' && isDirItem && isInsideOrEqual(item.real, dest)) {
          // 目录移动到自身子目录：拒绝（体检 P2：用 isInsideOrEqual 的 path.relative
          // 语义而非裸前缀比较——D:\w\a 移入 D:\w\ab 不得误拦；相等情形已在上面 continue）
          return fail('INVALID_NAME', '不能把目录移动到它自己的子目录内');
        }
        steps.push({
          src: item.real,
          dest,
          bytes: fsx.measureTree(item.real).bytes,
          destPreExisted: destSt !== null,
          srcRel: relToRootOf(item.projectRoot, item.real),
          destRel: relToRootOf(targetDir.projectRoot, dest),
        });
      }
      if (steps.length === 0) return ok({ taskId: null });
      const total = Math.max(
        steps.reduce((s, x) => s + x.bytes, 0),
        1,
      );
      const projectId = b.projectId;
      const title = `${b.mode === 'move' ? '移动' : '复制'} ${steps.length} 项到 ${path.basename(targetDir.real)}`;
      const taskId = ctx.tasks.start(
        'move-copy',
        title,
        total,
        async (taskCtx) => {
          await runMoveCopyPlan(steps, { mode: b.mode }, taskCtx, (step) => {
            // 变更流水：move = 源+目标双条目（同 rename 口径）；copy = 仅目标
            ctx.changes.publish({
              projectId,
              relPaths: b.mode === 'move' ? [step.srcRel, step.destRel] : [step.destRel],
              kind: 'update',
            });
          });
        },
        { projectId },
      );
      logActivity(ctx.db(), {
        kind: b.mode === 'move' ? 'fs.move' : 'fs.copy',
        level: 'L2',
        projectId: b.projectId,
        detail: { items: b.items, target: targetDir.real, taskId },
        actor: currentActor().actor,
      });
      return ok({ taskId });
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
  });

  // ---- 删除（进回收站，L3） ----
  // 多条删除逐项处理：单条失败不中止整批，结果里带每项原因（T-170 媒体批量条复用）。
  app.post('/api/fs/delete', async (req) => {
    const b = (req.body ?? {}) as { projectId?: string; paths?: string[]; confirm?: boolean };
    if (b.projectId === undefined || b.paths === undefined) return fail('BAD_REQUEST', '缺少参数');
    if (b.confirm !== true) {
      return fail(
        'CONFIRM_REQUIRED',
        '删除是 L3 操作：文件将移入回收站（可在回收站恢复），需要 confirm=true',
      );
    }
    const db = ctx.db();
    const ids: string[] = [];
    const affected = { files: 0, bytes: 0 };
    const results: Array<{ path: string; ok: boolean; error?: string }> = [];
    const donePaths: string[] = [];
    let firstError: ReturnType<typeof toApiErrorTuple> | null = null;
    for (const p of b.paths) {
      try {
        const g = await resolveInProject(db, b.projectId, p, { mustExist: true });
        const before = fsx.measureTree(g.real);
        const moved = ctx.trash.moveToTrash(db, [g.real], b.projectId, g.projectRoot);
        ids.push(...moved);
        affected.files += before.files;
        affected.bytes += before.bytes;
        donePaths.push(String(p).replace(/\\/g, '/'));
        results.push({ path: String(p), ok: true });
        logActivity(db, {
          kind: 'fs.delete',
          level: 'L3',
          projectId: b.projectId,
          targetPath: g.real,
          detail: { files: before.files, bytes: before.bytes },
          actor: currentActor().actor,
        });
      } catch (err) {
        const tuple = toApiErrorTuple(err);
        if (firstError === null) firstError = tuple;
        results.push({ path: String(p), ok: false, error: tuple[1] });
      }
    }
    // 全部失败：保持原先的失败语义（单条删除也是这条路径）
    if (ids.length === 0 && firstError !== null) return fail(...firstError);
    if (ids.length > 0) {
      ctx.changes.publish({ projectId: b.projectId, relPaths: donePaths, kind: 'delete' });
      ctx.sse.publish('trash.changed', {});
    }
    return ok({ trashIds: ids, affected, results });
  });

  // ---- 文件名搜索（FR-4.10） ----
  app.get('/api/fs/search', async (req) => {
    const q = req.query as { projectId?: string; q?: string; caseSensitive?: string; wholeWord?: string };
    if (q.projectId === undefined || q.q === undefined || q.q === '') return fail('BAD_REQUEST', '缺少参数');
    let guarded;
    try {
      guarded = await resolveInProject(ctx.db(), q.projectId, '', { mustExist: true });
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
    const matcher = buildMatcher(ctx.db(), q.projectId);
    const needle = q.caseSensitive === '1' ? q.q : q.q.toLowerCase();
    const results: Array<{ name: string; path: string; kind: 'dir' | 'file' }> = [];
    const stack: string[] = [guarded.real];
    while (stack.length > 0 && results.length < 500) {
      const dir = stack.pop();
      if (dir === undefined) break;
      let entries: fsx.FsEntry[] = [];
      try {
        entries = fsx.listEntries(dir);
      } catch {
        continue;
      }
      for (const e of entries) {
        const abs = path.join(dir, e.name);
        const rel = path.relative(guarded.real, abs).split(path.sep).join('/');
        if (matcher.isHidden(rel)) continue;
        const hay = q.caseSensitive === '1' ? e.name : e.name.toLowerCase();
        const hit = q.wholeWord === '1' ? hay === needle : hay.includes(needle);
        if (hit) results.push({ name: e.name, path: rel, kind: e.isDir ? 'dir' : 'file' });
        // 目录符号链接不入栈（体检 P1：junction 成环时搜索永不终止）
        if (e.isDir && !e.isSymlink) stack.push(abs);
      }
    }
    return ok({ results });
  });

  // ---- 草稿 ----
  app.get('/api/drafts', async (req) => {
    const q = req.query as { scope?: string; pathKey?: string };
    if (q.pathKey === undefined) return fail('BAD_REQUEST', '缺少 pathKey');
    const row = getDraft(ctx.db(), q.scope ?? 'project_file', q.pathKey);
    if (row === undefined) return ok(null);
    return ok({
      pathKey: row.path_key,
      content: row.content,
      baseMtime: row.base_mtime,
      baseSize: row.base_size,
      baseHash: row.base_hash,
      encoding: row.encoding,
      eol: row.eol,
      updatedAt: row.updated_at,
      projectId: row.project_id,
    });
  });

  app.put('/api/drafts', async (req) => {
    const parsed = draftPutSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const b = parsed.data;
    putDraft(ctx.db(), {
      scope: b.scope,
      projectId: b.projectId ?? null,
      mountId: b.mountId ?? null,
      pathKey: b.pathKey,
      content: b.content,
      baseMtime: b.baseMtime ?? null,
      baseSize: b.baseSize ?? null,
      baseHash: b.baseHash ?? null,
      encoding: b.encoding ?? null,
      eol: b.eol ?? null,
    });
    return ok({ saved: true });
  });

  app.delete('/api/drafts', async (req) => {
    const q = req.query as { scope?: string; pathKey?: string };
    if (q.pathKey === undefined) return fail('BAD_REQUEST', '缺少 pathKey');
    deleteDraft(ctx.db(), q.scope ?? 'project_file', q.pathKey);
    return ok({ deleted: true });
  });
};

function checkWritable(absPath: string): void {
  try {
    fsx.accessSyncForWrite(absPath);
  } catch {
    throw new AppError('PERMISSION_DENIED', '文件只读或权限不足，保存失败（不会修改文件权限）');
  }
}

/** 项目根相对路径（正斜杠）——变更流水与文件树共用口径；guardPath 的 relToRoot
 *  对「尚不存在的目标」是相对最近存在的祖先，不能直接用于流水。 */
function relToRootOf(projectRoot: string, abs: string): string {
  return path.relative(projectRoot, abs).split(path.sep).join('/');
}

function toApiErrorTuple(err: unknown): [import('@ttfolio/shared').ErrorCode, string, number, unknown?] {
  const e = toApiError(err);
  return [e.code, e.message, e.status, e.detail];
}
