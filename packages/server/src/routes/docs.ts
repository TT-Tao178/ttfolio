/** 文档路由：文档根 CRUD + 自动匹配（8.8 打分）+ 挂载 + 项目文档列表 + 文档读写。 */
import type { FastifyPluginAsync } from 'fastify';
import path from 'node:path';
import type { AppContext } from '../context.js';
import { ok, fail, toApiError } from './helpers.js';
import * as fsx from '../core/fsx.js';
import { AppError } from '../core/errors.js';
import { isInsideOrEqual } from '../core/pathGuard.js';
import {
  docRootCreateSchema,
  docsContentPutSchema,
  mountCreateSchema,
  mountRelocateSchema,
} from '@ttfolio/shared';
import {
  listDocRoots,
  createDocRoot,
  deleteDocRoot,
  listMounts,
  createMount,
  deleteMount,
  getMount,
  setMountExists,
  relocateMount,
  pathKey,
  listAllMounts,
} from '../db/repo/docsRepo.js';
import { getProjectRow, listProjects } from '../db/repo/projectsRepo.js';
import { logActivity, getSetting, setSetting, recordRecentFile } from '../db/repo/metaRepo.js';
import { resolveInProject } from '../roots.js';
import { buildMatcher } from '../core/search.js';
import type { CompiledIgnore } from '../core/ignore.js';
import { currentActor } from '../core/actor.js';
import { SETTING_KEYS } from '@ttfolio/shared';

// 预览文档扩展白名单（第 40 轮）：走 /api/docs/raw 二进制通道的格式
export const PREVIEWABLE_EXTS = ['.docx', '.pdf', '.xlsx', '.xls', '.csv'];
// T-172：挂载文档里 md 内嵌图片也要能取字节（/api/docs/raw），仅放行图片扩展名，不改变文档列表口径
const DOC_RAW_IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.avif', '.ico'];
const RAW_MAX_BYTES = 50 * 1024 * 1024;
/** 项目内文档递归扫描上限：最多 8 层、500 条（与文档库浏览同量级，防大仓库拖垮列表） */
export const DOC_SCAN_MAX_DEPTH = 8;
export const DOC_SCAN_MAX_FILES = 500;

export interface ScannedDocFile {
  rel: string;
  abs: string;
}

/**
 * 递归收集目录下的文档文件（Markdown / README* / 可预览 Office 格式）。
 * - 所有子目录都下钻：此前只认根级 docs/类目录且只下一层，教材/README.md 这类
 *   嵌套文档完全不会出现在「项目内文档」；
 * - 每层都走忽略规则（matcher.isHidden），node_modules/.git 等内置隐藏规则自动跳过；
 * - 符号链接目录不下钻（防 junction 成环），点开头的隐藏目录也跳过；
 * - includeTxt：外部挂载目录沿用旧口径，把 .txt 也算文档。
 */
export function collectDocFiles(
  rootDir: string,
  matcher: Pick<CompiledIgnore, 'isHidden'>,
  opts: { includeTxt?: boolean } = {},
): ScannedDocFile[] {
  const out: ScannedDocFile[] = [];
  const includeTxt = opts.includeTxt === true;
  const walk = (absDir: string, relDir: string, depth: number): void => {
    if (depth > DOC_SCAN_MAX_DEPTH || out.length >= DOC_SCAN_MAX_FILES) return;
    let entries: fsx.FsEntry[];
    try {
      entries = fsx.listEntries(absDir);
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
    const subdirs: Array<{ abs: string; rel: string }> = [];
    for (const e of entries) {
      if (out.length >= DOC_SCAN_MAX_FILES) return;
      const abs = path.join(absDir, e.name);
      const rel = relDir === '' ? e.name : `${relDir}/${e.name}`;
      if (matcher.isHidden(rel)) continue;
      if (e.isDir) {
        if (e.isSymlink || e.name.charAt(0) === '.') continue;
        subdirs.push({ abs, rel });
        continue;
      }
      if (!e.isFile) continue;
      const lower = e.name.toLowerCase();
      const isDoc =
        lower.endsWith('.md') ||
        lower.endsWith('.markdown') ||
        lower.indexOf('readme') === 0 ||
        (includeTxt && lower.endsWith('.txt')) ||
        PREVIEWABLE_EXTS.some((ext) => lower.endsWith(ext));
      if (isDoc) out.push({ rel, abs });
    }
    for (const d of subdirs) walk(d.abs, d.rel, depth + 1);
  };
  walk(rootDir, '', 0);
  return out;
}

// ---------- 归一化与打分（8.8） ----------
export function normalizeName(raw: string): string {
  let s = raw.trim();
  s = s.replace(/\s+/g, '');
  // 全角转半角
  s = s.replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  s = s.toLowerCase();
  s = s.replace(/(设计文档|文档|docs|资料|笔记)+$/g, '');
  return s;
}

function tokenize(s: string): Set<string> {
  const parts = s.split(/[-_/.\s]+|(?<=[a-z0-9])(?=[A-Z])/).filter((p) => p !== '');
  return new Set(parts);
}

export function matchScore(target: string, name: string): number {
  if (target === '' || name === '') return 0;
  if (target === name) return 100;
  const lenDiff = Math.abs(target.length - name.length);
  if ((name.includes(target) || target.includes(name)) && lenDiff <= 6) return 70;
  const t = tokenize(target);
  const n = tokenize(name);
  let inter = 0;
  for (const tok of t) {
    if (n.has(tok)) inter++;
  }
  const union = new Set([...t, ...n]).size;
  if (union > 0 && inter / union >= 0.6) return 40;
  return 0;
}

export const docsRoutes: FastifyPluginAsync = async (app) => {
  const ctx = app.ttfolio as AppContext;

  // ---- 文档库浏览（FR-13.12 / T-110）：文档根下白名单文件清单与只读读取 ----
  const DOC_LIB_OFFICE_EXTS = /\.(docx|pdf|xlsx|xls)$/i;

  app.get('/api/doc-roots/:id/files', async (req) => {
    const { id } = req.params as { id: string };
    const db = ctx.db();
    const root = listDocRoots(db).find((r) => r.id === id);
    if (root === undefined) return fail('NOT_FOUND', '文档根不存在', 404);
    const out: Array<{
      rel: string;
      name: string;
      size: number;
      mtime: string;
      kind: 'text' | 'office';
    }> = [];
    const walk = (abs: string, rel: string, depth: number): void => {
      if (out.length >= 500 || depth > 3) return;
      let entries;
      try {
        entries = fsx.listEntries(abs);
      } catch {
        return;
      }
      for (const e of entries) {
        if (out.length >= 500) return;
        const childAbs = path.join(abs, e.name);
        const childRel = rel === '' ? e.name : `${rel}/${e.name}`;
        if (e.isDir) {
          if (!e.isSymlink) walk(childAbs, childRel, depth + 1);
          continue;
        }
        if (!/\.(md|markdown|txt|docx|pdf|xlsx|xls)$/i.test(e.name)) continue;
        const st = fsx.statSafe(childAbs);
        if (st === null) continue;
        out.push({
          rel: childRel,
          name: e.name,
          size: st.size,
          mtime: st.mtimeIso,
          kind: DOC_LIB_OFFICE_EXTS.test(e.name) ? 'office' : 'text',
        });
      }
    };
    walk(root.path, '', 0);
    out.sort((a, b) => b.mtime.localeCompare(a.mtime));
    return ok(out);
  });

  // 文档根内文本类只读读取（页内预览；防穿越 + 2MB 上限，绝不写盘）
  app.get('/api/doc-roots/:id/file', async (req) => {
    const { id } = req.params as { id: string };
    const q = req.query as { rel?: string };
    if (q.rel === undefined || q.rel === '') return fail('BAD_REQUEST', '缺少 rel');
    const db = ctx.db();
    const root = listDocRoots(db).find((r) => r.id === id);
    if (root === undefined) return fail('NOT_FOUND', '文档根不存在', 404);
    if (!/\.(md|markdown|txt|json)$/i.test(q.rel)) {
      return fail('BAD_REQUEST', '仅支持文本类页内预览');
    }
    const rootAbs = path.resolve(root.path);
    const abs = path.resolve(rootAbs, q.rel);
    if (abs === rootAbs || !isInsideOrEqual(rootAbs, abs)) {
      return fail('PATH_OUT_OF_SCOPE', '路径越界');
    }
    const st = fsx.statSafe(abs);
    if (st === null || st.isDir) return fail('NOT_FOUND', '文件不存在', 404);
    if (st.size > 2 * 1024 * 1024) return fail('BAD_REQUEST', '文本超过 2MB，不支持页内预览');
    const content = fsx.readTextFile(abs, 2 * 1024 * 1024);
    return ok({ content: content.content, encoding: content.encoding, mtime: st.mtimeIso });
  });

  // 文档根内 Office 字节只读读取（文档库 loader 用；白名单 + 50MB，绝不写盘）
  app.get('/api/doc-roots/:id/raw', async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as { rel?: string };
    if (q.rel === undefined || q.rel === '') return fail('BAD_REQUEST', '缺少 rel');
    const db = ctx.db();
    const root = listDocRoots(db).find((r) => r.id === id);
    if (root === undefined) return fail('NOT_FOUND', '文档根不存在', 404);
    if (!DOC_LIB_OFFICE_EXTS.test(q.rel)) return fail('BAD_REQUEST', '仅支持 Office 白名单格式');
    const rootAbs = path.resolve(root.path);
    const abs = path.resolve(rootAbs, q.rel);
    if (abs === rootAbs || !isInsideOrEqual(rootAbs, abs)) {
      return fail('PATH_OUT_OF_SCOPE', '路径越界');
    }
    const st = fsx.statSafe(abs);
    if (st === null || st.isDir) return fail('NOT_FOUND', '文件不存在', 404);
    if (st.size > 50 * 1024 * 1024) return fail('BAD_REQUEST', '文件超过 50MB 上限');
    reply.header('content-type', 'application/octet-stream');
    return reply.send(fsx.readFileSync(abs));
  });

  // ---- 文档根 ----
  app.get('/api/doc-roots', async () => ok(listDocRoots(ctx.db())));

  app.post('/api/doc-roots', async (req) => {
    const parsed = docRootCreateSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const abs = path.resolve(parsed.data.path.trim().replace(/^"|"$/g, ''));
    const st = fsx.statSafe(abs);
    if (st === null || !st.isDir) return fail('NOT_FOUND', '文档根目录不存在', 404);
    const root = createDocRoot(ctx.db(), abs, parsed.data.label ?? null);
    logActivity(ctx.db(), {
      kind: 'doc_root.add',
      level: 'L1',
      targetPath: abs,
      actor: currentActor().actor,
    });
    return ok(root);
  });

  app.delete('/api/doc-roots/:id', async (req) => {
    const { id } = req.params as { id: string };
    const found = deleteDocRoot(ctx.db(), id);
    if (!found) return fail('NOT_FOUND', '文档根不存在', 404);
    return ok({ deleted: true });
  });

  // ---- 自动匹配（一层子目录名） ----
  app.get('/api/doc-roots/:id/matches', async (req) => {
    const { id } = req.params as { id: string };
    const db = ctx.db();
    const roots = listDocRoots(db);
    const root = roots.find((r) => r.id === id);
    if (root === undefined) return fail('NOT_FOUND', '文档根不存在', 404);
    let blacklist: string[] = [];
    try {
      const raw = getSetting(db, SETTING_KEYS.docRootBlacklist);
      if (raw !== null && raw !== '') blacklist = JSON.parse(raw) as string[];
    } catch {
      blacklist = [];
    }
    let subDirs: Array<{ name: string; path: string }> = [];
    try {
      const entries = fsx.listEntries(root.path);
      subDirs = entries
        .filter((e) => e.isDir)
        .map((e) => ({ name: e.name, path: path.join(root.path, e.name) }));
    } catch {
      subDirs = [];
    }
    const projects = listProjects(db, { status: 'all' });
    const matches = [];
    for (const dir of subDirs) {
      const key = pathKey(dir.path);
      if (blacklist.includes(key)) {
        matches.push({
          dirName: dir.name,
          path: dir.path,
          score: 0,
          projectId: null,
          projectName: '',
          status: 'blacklisted',
        });
        continue;
      }
      const name = normalizeName(dir.name);
      const scored = projects
        .map((p) => ({ p, score: matchScore(normalizeName(p.alias ?? p.diskName), name) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score);
      const top = scored[0];
      const topScore = top?.score ?? 0;
      const tied = scored.filter((x) => x.score === topScore && topScore >= 100);
      let status: string;
      let projectId: string | null = null;
      if (topScore >= 100 && tied.length === 1) {
        status = 'matched';
        projectId = top?.p.id ?? null;
      } else if (topScore >= 100 && tied.length > 1) {
        status = 'ambiguous';
      } else if (topScore >= 70) {
        status = 'pending';
        projectId = top?.p.id ?? null;
      } else {
        status = 'unmatched';
      }
      matches.push({
        dirName: dir.name,
        path: dir.path,
        score: topScore,
        projectId,
        projectName: top?.p.alias ?? top?.p.diskName ?? '',
        status,
      });
    }
    // 已绑定信息
    const existing = listAllMounts(db).filter((m) => m.source === 'auto_root');
    return ok({ matches, existing });
  });

  app.post('/api/doc-roots/:id/bind', async (req) => {
    const b = (req.body ?? {}) as { path?: string; projectId?: string };
    if (b.path === undefined || b.projectId === undefined) return fail('BAD_REQUEST', '缺少参数');
    // 体检 P2：绑定目录必须落在对应文档根之内（原先任意路径可直接绑为挂载）
    const root = listDocRoots(ctx.db()).find((r) => r.id === (req.params as { id: string }).id);
    if (root === undefined) return fail('NOT_FOUND', '文档根不存在', 404);
    const st = fsx.statSafe(b.path);
    if (st === null) return fail('NOT_FOUND', '目录不存在', 404);
    if (!isInsideOrEqual(root.path, path.resolve(b.path))) {
      return fail('PATH_OUT_OF_SCOPE', '绑定目录必须在文档根之内');
    }
    const mount = createMount(ctx.db(), {
      projectId: b.projectId,
      kind: 'dir',
      path: b.path,
      label: path.basename(b.path),
      source: 'auto_root',
      rootId: (req.params as { id: string }).id,
    });
    ctx.sse.publish('project.updated', { projectId: b.projectId });
    return ok(mount);
  });

  app.post('/api/doc-roots/:id/blacklist', async (req) => {
    const b = (req.body ?? {}) as { path?: string };
    if (b.path === undefined) return fail('BAD_REQUEST', '缺少 path');
    const db = ctx.db();
    let list: string[] = [];
    try {
      const raw = getSetting(db, SETTING_KEYS.docRootBlacklist);
      if (raw !== null && raw !== '') list = JSON.parse(raw) as string[];
    } catch {
      list = [];
    }
    const key = pathKey(b.path);
    if (!list.includes(key)) list.push(key);
    setSetting(db, SETTING_KEYS.docRootBlacklist, JSON.stringify(list));
    return ok({ blacklisted: true });
  });

  // ---- 挂载 ----
  app.get('/api/projects/:id/mounts', async (req) => {
    const { id } = req.params as { id: string };
    const mounts = listMounts(ctx.db(), id);
    for (const m of mounts) {
      const okExist = fsx.exists(m.path);
      if (!okExist !== !m.existsOk) setMountExists(ctx.db(), m.id, okExist);
      m.existsOk = okExist;
    }
    return ok(mounts);
  });

  app.post('/api/projects/:id/mounts', async (req) => {
    const { id } = req.params as { id: string };
    const parsed = mountCreateSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const abs = path.resolve(parsed.data.path.trim().replace(/^"|"$/g, ''));
    const st = fsx.statSafe(abs);
    if (st === null) return fail('NOT_FOUND', '路径不存在', 404);
    const mount = createMount(ctx.db(), {
      projectId: id,
      kind: parsed.data.kind ?? (st.isDir ? 'dir' : 'file'),
      path: abs,
      label: parsed.data.label ?? path.basename(abs),
      source: 'manual',
      rootId: null,
    });
    logActivity(ctx.db(), {
      kind: 'doc.mount',
      level: 'L1',
      projectId: id,
      targetPath: abs,
      actor: currentActor().actor,
    });
    ctx.sse.publish('project.updated', { projectId: id });
    return ok(mount);
  });

  app.delete('/api/mounts/:id', async (req) => {
    const { id } = req.params as { id: string };
    const m = getMount(ctx.db(), id);
    const found = deleteMount(ctx.db(), id);
    if (!found) return fail('NOT_FOUND', '挂载不存在', 404);
    if (m !== null) {
      if (m.source === 'auto_root') {
        // 解绑自动匹配 → 进黑名单（FR-6.2）
        const db = ctx.db();
        let list: string[] = [];
        try {
          const raw = getSetting(db, SETTING_KEYS.docRootBlacklist);
          if (raw !== null && raw !== '') list = JSON.parse(raw) as string[];
        } catch {
          list = [];
        }
        const key = pathKey(m.path);
        if (!list.includes(key)) list.push(key);
        setSetting(db, SETTING_KEYS.docRootBlacklist, JSON.stringify(list));
      }
      ctx.sse.publish('project.updated', { projectId: m.projectId });
    }
    return ok({ deleted: true });
  });

  app.post('/api/mounts/:id/relocate', async (req) => {
    const { id } = req.params as { id: string };
    const parsed = mountRelocateSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const abs = path.resolve(parsed.data.path.trim());
    const st = fsx.statSafe(abs);
    if (st === null) return fail('NOT_FOUND', '新路径不存在', 404);
    const db = ctx.db();
    relocateMount(db, id, abs, pathKey(abs));
    return ok({ relocated: true });
  });

  // ---- 项目文档列表（FR-6.1/6.3/6.7） ----
  app.get('/api/projects/:id/docs', async (req) => {
    const { id } = req.params as { id: string };
    const db = ctx.db();
    const row = getProjectRow(db, id);
    if (row === undefined) return fail('NOT_FOUND', '项目不存在', 404);
    const matcher = buildMatcher(db, id);
    const results: Array<{
      path: string;
      mountId: string | null;
      source: 'project' | 'mount';
      label: string;
      existsOk: boolean;
      refs: number;
    }> = [];
    // 项目内：递归扫描全部子目录（README* / docs/** / 任意嵌套目录下的 md、可预览文档）；
    // 忽略规则在每层生效，symlink 目录不跟随。此前只认根级 docs 类目录一层，
    // 教材/README.md 这类嵌套文档完全不会进入「项目内文档」。
    const seenAbs = new Set<string>();
    for (const f of collectDocFiles(row.dir_path, matcher)) {
      seenAbs.add(pathKey(f.abs));
      results.push({ path: f.rel, mountId: null, source: 'project', label: f.rel, existsOk: true, refs: 1 });
    }
    // 引用计数（同一文档目录被多个项目挂载 → 标注"被 N 个项目引用"）
    const allMounts = listAllMounts(db);
    // 挂载文档
    for (const m of listMounts(db, id)) {
      const refs = allMounts.filter((x) => pathKey(x.path) === pathKey(m.path)).length;
      const exists = fsx.exists(m.path);
      if (!exists) {
        results.push({
          path: m.path,
          mountId: m.id,
          source: 'mount',
          label: m.label ?? m.path,
          existsOk: false,
          refs,
        });
        continue;
      }
      const st = fsx.statSafe(m.path);
      if (st === null) continue;
      if (!st.isDir) {
        // 挂载的单个文件若就在项目内，已由项目文档递归列出，不重复展示
        if (seenAbs.has(pathKey(m.path))) continue;
        seenAbs.add(pathKey(m.path));
        results.push({
          path: m.path,
          mountId: m.id,
          source: 'mount',
          label: m.label ?? path.basename(m.path),
          existsOk: true,
          refs,
        });
        continue;
      }
      // 目录挂载：递归扫描（保留旧口径把 .txt 也算文档）；与项目内文档同一套忽略规则，
      // 同一物理文件已作为项目内文档出现时不重复列出
      const mountLabel = m.label ?? path.basename(m.path);
      const mountFiles = collectDocFiles(m.path, matcher, { includeTxt: true });
      for (const f of mountFiles) {
        const key = pathKey(f.abs);
        if (seenAbs.has(key)) continue;
        seenAbs.add(key);
        results.push({
          path: f.abs,
          mountId: m.id,
          source: 'mount',
          label: `${mountLabel}/${f.rel}`,
          existsOk: true,
          refs,
        });
      }
      if (mountFiles.length === 0) {
        let emptyDir = false;
        try {
          emptyDir = fsx.listEntries(m.path).length === 0;
        } catch {
          emptyDir = false;
        }
        if (emptyDir) {
          results.push({
            path: m.path,
            mountId: m.id,
            source: 'mount',
            label: mountLabel,
            existsOk: true,
            refs,
          });
        }
      }
    }
    return ok({ docs: results });
  });

  // ---- 文档内容读写（与文件同一套冲突规则，FR-6.5） ----

  app.get('/api/docs/content', async (req) => {
    const q = req.query as { projectId?: string; path?: string; mountId?: string };
    if (q.projectId === undefined || q.path === undefined) return fail('BAD_REQUEST', '缺少参数');
    try {
      const abs =
        q.mountId !== undefined
          ? resolveMountPath(ctx, q.mountId, q.path)
          : (await resolveInProject(ctx.db(), q.projectId, q.path, { mustExist: true })).real;
      const st = fsx.statSafe(abs);
      if (st === null) return fail('NOT_FOUND', '文档不存在', 404);
      const content = fsx.readTextFile(abs, 20 * 1024 * 1024);
      // 最近查看（FR-13.8 / T-105）：项目内文档打开计入 recent_files；
      // 挂载文档路径不在项目根内，点了也打不开文件页签，不记
      if (q.mountId === undefined) recordRecentFile(ctx.db(), q.projectId, q.path);
      return ok({
        path: q.path,
        mountId: q.mountId ?? null,
        content: content.content,
        encoding: content.encoding,
        eol: content.eol,
        mtime: new Date(content.mtimeMs).toISOString(),
        size: content.size,
        hash: content.hash,
      });
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
  });

  // 预览文档二进制通道（第 40 轮）：Word/PDF/Excel 前端渲染需要字节保真，
  // 文本接口的编码检测会破坏 zip 容器。白名单 + 50MB 上限 + 与 content 同款守卫。
  app.get('/api/docs/raw', async (req, reply) => {
    const q = req.query as { projectId?: string; path?: string; mountId?: string };
    if (q.projectId === undefined || q.path === undefined) return fail('BAD_REQUEST', '缺少参数');
    const lower = q.path.toLowerCase();
    const rawAllowed =
      PREVIEWABLE_EXTS.some((ext) => lower.endsWith(ext)) ||
      DOC_RAW_IMAGE_EXTS.some((ext) => lower.endsWith(ext));
    if (!rawAllowed) {
      return fail('BAD_REQUEST', '该格式不支持预览');
    }
    try {
      const abs =
        q.mountId !== undefined
          ? resolveMountPath(ctx, q.mountId, q.path)
          : (await resolveInProject(ctx.db(), q.projectId, q.path, { mustExist: true })).real;
      const st = fsx.statSafe(abs);
      if (st === null) return fail('NOT_FOUND', '文档不存在', 404);
      if (st.isDir) return fail('BAD_REQUEST', '目标是目录');
      if (st.size > RAW_MAX_BYTES) {
        return fail('TOO_LARGE', `文件超过预览大小上限（${Math.round(RAW_MAX_BYTES / 1048576)}MB）`, 413);
      }
      const buf = fsx.readFileSync(abs);
      reply.header('content-type', 'application/octet-stream');
      reply.header(
        'content-disposition',
        `inline; filename*=UTF-8''${encodeURIComponent(path.basename(abs))}`,
      );
      return reply.send(buf);
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
  });

  app.put('/api/docs/content', async (req) => {
    const parsed = docsContentPutSchema.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', '参数不合法');
    const b = parsed.data;
    try {
      const abs =
        b.mountId !== undefined
          ? resolveMountPath(ctx, b.mountId, b.path)
          : (await resolveInProject(ctx.db(), b.projectId, b.path, { mustExist: true })).real;
      fsx.accessSyncForWrite(abs);
      const st = fsx.statSafe(abs);
      if (st === null) return fail('NOT_FOUND', '文档不存在', 404);
      if (!b.force) {
        const disk = fsx.readTextFile(abs, 20 * 1024 * 1024);
        if (
          disk.hash !== b.baseHash ||
          st.size !== (b.baseSize ?? -1) ||
          new Date(st.mtimeMs).toISOString() !== b.baseMtime
        ) {
          return fail('MTIME_CONFLICT', '文档已在磁盘上被修改', 409, {
            current: {
              mtime: new Date(st.mtimeMs).toISOString(),
              size: st.size,
              hash: disk.hash,
              content: disk.content,
            },
          });
        }
      }
      fsx.atomicWriteText(
        abs,
        b.content,
        (b.encoding as fsx.DetectedEncoding) ?? 'utf8',
        b.eol === 'CRLF' ? 'CRLF' : 'LF',
      );
      logActivity(ctx.db(), {
        kind: 'fs.save',
        level: 'L2',
        projectId: b.projectId,
        targetPath: abs,
        actor: currentActor().actor,
      });
      // 保存也要进变更流水：否则「动态」页只记得改名/删除，编辑保存反而查不到，
      // 而页面文案承诺"在 ttFolio 里改动都会记录"。source 不写死，交给 actor 推断
      // （agent 带 x-ttfolio-actor 调用时，这里就标 agent）。
      if (b.mountId === undefined) {
        const rel = path
          .relative((await resolveInProject(ctx.db(), b.projectId, '', { mustExist: true })).real, abs)
          .split(path.sep)
          .join('/');
        if (rel !== '' && !rel.split('/').includes('..')) {
          ctx.changes.publish({ projectId: b.projectId, relPaths: [rel], kind: 'update' });
        }
      }
      return ok({ saved: true });
    } catch (err) {
      return fail(...toApiErrorTuple(err));
    }
  });
};

function resolveMountPath(ctx: AppContext, mountId: string, pathArg: string): string {
  const m = getMount(ctx.db(), mountId);
  if (m === null) throw new AppError('NOT_FOUND', '挂载不存在', undefined, 404);
  if (m.kind === 'file') return m.path;
  const abs = path.resolve(m.path, pathArg);
  if (path.relative(m.path, abs).split(path.sep).includes('..')) {
    throw new AppError('PATH_OUT_OF_SCOPE', '路径越界');
  }
  return abs;
}

function toApiErrorTuple(err: unknown): [import('@ttfolio/shared').ErrorCode, string, number, unknown?] {
  const e = toApiError(err);
  return [e.code, e.message, e.status, e.detail];
}
