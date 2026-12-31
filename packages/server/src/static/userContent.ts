/** 用户内容静态代理（C-13 / 9.3）：独立端口、只读、防穿越、正确 Content-Type。
 * 媒体伺服（FR-13.5 / T-099）：/raw 支持 HTTP Range（音视频拖进度），补音视频
 * MIME；/thumbs 供媒体页签读数据目录缩略图（文件名白名单 sha1.png）。 */
import Fastify from 'fastify';
import path from 'node:path';
import { verifyContentTicket } from '../core/contentToken.js';
import { promises as fsp } from 'node:fs';
import type { AppContext } from '../context.js';
import { getProjectRow } from '../db/repo/projectsRepo.js';
import { getArchive } from '../db/repo/docsRepo.js';
import { guardPath } from '../core/pathGuard.js';
import { AppError } from '../core/errors.js';
import { parseRange } from './range.js';
import { THUMB_NAME_RE } from '../core/thumbs.js';

/**
 * 按文件头判 MIME（无扩展名时用）。
 *
 * 为什么必须有：/raw 带 `X-Content-Type-Options: nosniff`，而 MIME 只按扩展名查表——
 * 文件名没有扩展名（ComfyUI 常见 `xxx_00017_png` 这种）就落到 octet-stream，
 * 浏览器于是**拒绝**把它当图片显示，用户看到「无法加载」。
 */
export function sniffMime(head: Buffer): string | null {
  const at = (i: number, ...bytes: number[]): boolean => bytes.every((b, k) => head[i + k] === b);
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  if (at(0, 0x42, 0x4d)) return 'image/bmp';
  if (at(0, 0x25, 0x50, 0x44, 0x46)) return 'application/pdf';
  if (at(4, 0x66, 0x74, 0x79, 0x70)) return 'video/mp4';
  if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return 'video/webm';
  if (at(0, 0x4f, 0x67, 0x67, 0x53)) return 'video/ogg';
  return null;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.pdf': 'application/pdf',
  '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  // 音视频（媒体页签/内嵌播放，Range 生效的前提是 MIME 正确）
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
};

/** 缩略图文件名白名单（两级 @g/@p.webp + 旧版 .png）：与 core/thumbs 同源。 */
const THUMB_NAME = THUMB_NAME_RE;

export function startUserContentServer(ctx: AppContext): Promise<number> {
  const server = Fastify({ logger: false, disableRequestLogging: true });

  // token + Host 校验（与主服务一致）
  server.addHook('onRequest', async (req, reply) => {
    const host = req.headers.host ?? '';
    const hostOk =
      host.indexOf('127.0.0.1:') === 0 || host === '127.0.0.1' || host.indexOf('localhost:') === 0;
    if (!hostOk) {
      void reply.code(403).send({ ok: false, error: { code: 'PERMISSION_DENIED', message: '非法 Host' } });
      return;
    }
    // 主 token 或能力票（T-148）：这里只判"有没有凭证"，"能读哪个项目"在路由里判。
    const ticket = ticketOf(req);
    if (mainTokenOf(req) !== ctx.token && (ticket === null || ticket === '')) {
      void reply.code(401).send({ ok: false, error: { code: 'PERMISSION_DENIED', message: 'token 无效' } });
    }
  });

  /** 读 Cookie（`/arch` 页面里的相对资源带不了 query，只能靠 Cookie）。 */
  function cookieOf(req: { headers: Record<string, unknown> }, name: string): string | null {
    const raw = req.headers['cookie'];
    if (typeof raw !== 'string' || raw === '') return null;
    for (const part of raw.split(';')) {
      const i = part.indexOf('=');
      if (i < 0) continue;
      if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
    }
    return null;
  }

  /**
   * onRequest 阶段 `req.query` 还没被解析（Fastify 在 preValidation 才填），
   * 所以这里直接解析 `req.url`，同时兼容已经填好的 query。
   */
  function queryOf(req: { url?: string; query?: unknown }): Record<string, string> {
    const q = (req.query ?? {}) as Record<string, string>;
    const out: Record<string, string> = { ...q };
    const url = typeof req.url === 'string' ? req.url : '';
    const i = url.indexOf('?');
    if (i >= 0) {
      for (const [k, v] of new URLSearchParams(url.slice(i + 1))) {
        if (out[k] === undefined) out[k] = v;
      }
    }
    return out;
  }

  function mainTokenOf(req: {
    headers: Record<string, unknown>;
    url?: string;
    query?: unknown;
  }): string | null {
    return (req.headers['x-ttfolio-token'] as string | undefined) ?? queryOf(req)['token'] ?? null;
  }

  function ticketOf(req: { headers: Record<string, unknown>; url?: string; query?: unknown }): string | null {
    return (
      (req.headers['x-ttfolio-ctoken'] as string | undefined) ??
      queryOf(req)['ctoken'] ??
      cookieOf(req, 'ttf_ct') ??
      null
    );
  }

  /** 项目级只读授权：必须是该项目的有效票；主 token 不给项目文件面子（T-148）。 */
  function canReadProject(
    req: { headers: Record<string, unknown>; url?: string; query?: unknown },
    projectId: string,
  ): boolean {
    return verifyContentTicket(ctx.token, ticketOf(req), projectId) !== null;
  }

  // 只读：非 GET 一律 405（C-13）
  server.addHook('onRequest', async (req, reply) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      void reply
        .code(405)
        .send({ ok: false, error: { code: 'PERMISSION_DENIED', message: '用户内容服务只读' } });
    }
  });

  // GET /arch/:projectId/:archiveId/*
  server.get('/arch/:projectId/:archiveId/*', async (req, reply) => {
    const { projectId, archiveId } = req.params as { projectId: string; archiveId: string };
    if (!canReadProject(req, projectId)) {
      void reply
        .code(401)
        .send({ ok: false, error: { code: 'PERMISSION_DENIED', message: '内容票据无效或已过期' } });
      return reply;
    }
    const relPath = (req.params as { '*': string })['*'] ?? '';
    const db = ctx.db();
    const archive = getArchive(db, archiveId);
    if (archive === undefined || archive.project_id !== projectId) {
      void reply.code(404).send('not found');
      return reply;
    }
    const project = getProjectRow(db, projectId);
    if (project === undefined) {
      void reply.code(404).send('not found');
      return reply;
    }
    try {
      const requested = relPath === '' ? (archive.entry_rel ?? '') : relPath;
      if (requested === '') {
        void reply.code(404).send('no entry');
        return reply;
      }
      const guarded = await guardPath(
        { userPath: path.join(archive.dir_path, requested), allowedRoots: [archive.dir_path] },
        { mustExist: true },
      );
      const buf = await fsp.readFile(guarded.real);
      const ext = path.extname(guarded.real).toLowerCase();
      reply.header('Content-Type', MIME[ext] ?? 'application/octet-stream');
      reply.header('Cache-Control', 'no-store');
      reply.header('X-Content-Type-Options', 'nosniff');
      // 架构图页的 CSP（2026-11-15 体检 P3）：这些 HTML 常由 AI 生成或外部获取，而它与
      // /raw/ 同源同 token——页面脚本本可以读走任意已登记项目的文件再外发。这里允许它读
      // 自己的相对资源（'self'），但**禁止任何远程连接**（connect/img/form 都收死），
      // 也不许被嵌框。读得到、但送不出去。
      if (MIME[ext] === 'text/html; charset=utf-8') {
        // 页面里的相对资源（./assets/x.js）由浏览器自动请求，带不上 query——
        // 把票写进 Cookie，Path 限定到该项目的 /arch 目录，HttpOnly 让页面脚本读不到（T-148）。
        const q = req.query as Record<string, string> | undefined;
        const fromQuery = q?.['ctoken'];
        if (typeof fromQuery === 'string' && fromQuery !== '') {
          reply.header(
            'Set-Cookie',
            `ttf_ct=${encodeURIComponent(fromQuery)}; Path=/arch/${projectId}/; HttpOnly; SameSite=Strict; Max-Age=300`,
          );
        }
        reply.header(
          'Content-Security-Policy',
          [
            "default-src 'self' data: blob:",
            "script-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:",
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob:",
            "media-src 'self' data: blob:",
            "font-src 'self' data:",
            "connect-src 'self'",
            "frame-src 'none'",
            "object-src 'none'",
            "base-uri 'none'",
            "form-action 'none'",
            "frame-ancestors 'none'",
          ].join('; '),
        );
      }
      void reply.send(buf);
    } catch (err) {
      const status = err instanceof AppError && err.code === 'PATH_OUT_OF_SCOPE' ? 403 : 404;
      void reply.code(status).send('not found');
    }
    return reply;
  });

  // GET /raw/:projectId/*（图片/PDF/音视频原始内容；音视频走 206 Range）
  server.get('/raw/:projectId/*', async (req, reply) => {
    if (!canReadProject(req, (req.params as { projectId: string }).projectId)) {
      void reply
        .code(401)
        .send({ ok: false, error: { code: 'PERMISSION_DENIED', message: '内容票据无效或已过期' } });
      return reply;
    }
    const { projectId } = req.params as { projectId: string };
    const relPath = (req.params as { '*': string })['*'] ?? '';
    const db = ctx.db();
    const project = getProjectRow(db, projectId);
    if (project === undefined) {
      void reply.code(404).send('not found');
      return reply;
    }
    try {
      const guarded = await guardPath(
        { userPath: path.join(project.dir_path, relPath), allowedRoots: [project.dir_path] },
        { mustExist: true },
      );
      const st = await fsp.stat(guarded.real);
      if (st.isDirectory()) {
        void reply.code(404).send('not a file');
        return reply;
      }
      const ext = path.extname(guarded.real).toLowerCase();
      let contentType = MIME[ext];
      if (contentType === undefined) {
        // 只读前 16 字节判类型；失败就退回 octet-stream（不因嗅探失败影响下载）
        try {
          const fh = await fsp.open(guarded.real, 'r');
          try {
            const head = Buffer.allocUnsafe(16);
            const { bytesRead } = await fh.read(head, 0, 16, 0);
            contentType = sniffMime(head.subarray(0, bytesRead)) ?? undefined;
          } finally {
            await fh.close();
          }
        } catch {
          contentType = undefined;
        }
      }
      const baseHeaders: Record<string, string> = {
        'Content-Type': contentType ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Accept-Ranges': 'bytes',
      };
      const rangeHeader = req.headers.range;
      if (typeof rangeHeader !== 'string' || rangeHeader === '') {
        reply.headers(baseHeaders);
        void reply.send(await fsp.readFile(guarded.real));
        return reply;
      }
      const range = parseRange(rangeHeader, st.size);
      if (range === 'invalid') {
        void reply.code(416).header('Content-Range', `bytes */${st.size}`).send('range not satisfiable');
        return reply;
      }
      if (range === null) {
        reply.headers(baseHeaders);
        void reply.send(await fsp.readFile(guarded.real));
        return reply;
      }
      // 206 部分内容：打开句柄按区间读（音视频拖进度走这里）
      const handle = await fsp.open(guarded.real, 'r');
      try {
        const length = range.end - range.start + 1;
        const buf = Buffer.allocUnsafe(length);
        await handle.read(buf, 0, length, range.start);
        reply.code(206).headers({
          ...baseHeaders,
          'Content-Range': `bytes ${range.start}-${range.end}/${st.size}`,
          'Content-Length': String(length),
        });
        void reply.send(buf);
      } finally {
        await handle.close();
      }
    } catch (err) {
      const status = err instanceof AppError && err.code === 'PATH_OUT_OF_SCOPE' ? 403 : 404;
      void reply.code(status).send('not found');
    }
    return reply;
  });

  // GET /avatar（个人头像，FR-13.7）：数据目录 avatar.png，只读、no-store
  server.get('/avatar', async (_req, reply) => {
    const full = path.join(ctx.layout.dataDir, 'avatar.png');
    try {
      const buf = await fsp.readFile(full);
      reply.header('Content-Type', 'image/png');
      reply.header('Cache-Control', 'no-store');
      reply.header('X-Content-Type-Options', 'nosniff');
      void reply.send(buf);
    } catch {
      void reply.code(404).send('not found');
    }
    return reply;
  });

  // GET /pavatar/:projectId（项目头像，可选功能 2026-10-29）：数据目录 avatars/<id>.png，
  // 只读；id 白名单字符集防路径注入；短缓存（前端带 ?v=mtime 穿透）
  server.get('/pavatar/:projectId', async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    if (/^[A-Za-z0-9_-]{1,64}$/.test(projectId) === false) {
      void reply.code(404).send('not found');
      return reply;
    }
    try {
      const buf = await fsp.readFile(path.join(ctx.layout.dataDir, 'avatars', `${projectId}.png`));
      reply.header('Content-Type', 'image/png');
      reply.header('Cache-Control', 'private, max-age=300');
      reply.header('X-Content-Type-Options', 'nosniff');
      void reply.send(buf);
    } catch {
      void reply.code(404).send('not found');
    }
    return reply;
  });

  // GET /thumbs/:projectId/:name（数据目录缩略图；文件名白名单，防穿越）
  server.get('/thumbs/:projectId/:name', async (req, reply) => {
    if (!canReadProject(req, (req.params as { projectId: string }).projectId)) {
      void reply
        .code(401)
        .send({ ok: false, error: { code: 'PERMISSION_DENIED', message: '内容票据无效或已过期' } });
      return reply;
    }
    const { projectId, name } = req.params as { projectId: string; name: string };
    // projectId 是 ULID（Crockford base32，含大写字母）；只允许安全字符集，防路径注入
    if (THUMB_NAME.test(name) === false || /^[A-Za-z0-9_-]{1,64}$/.test(projectId) === false) {
      void reply.code(404).send('not found');
      return reply;
    }
    const full = path.join(ctx.layout.thumbsDir, projectId, name);
    try {
      const st = await fsp.stat(full);
      // ETag 含 mtime：文件被重新生成时失效；前端 URL 另带 ?v=<源文件 mtime>，
      // 因此文件名不变也不会把旧图长期钉在缓存里（immutable 仅对同一 URL 有效）。
      const etag = `"${name}-${Math.round(st.mtimeMs)}-${st.size}"`;
      if (req.headers['if-none-match'] === etag) {
        void reply.code(304).header('ETag', etag).send();
        return reply;
      }
      const buf = await fsp.readFile(full);
      // 后缀 → MIME：webp 两档缩略图 / T-168 首帧封面 jpg / 旧版 png
      reply.header(
        'Content-Type',
        name.endsWith('.webp') ? 'image/webp' : name.endsWith('.jpg') ? 'image/jpeg' : 'image/png',
      );
      reply.header('Cache-Control', 'private, max-age=31536000, immutable');
      reply.header('ETag', etag);
      reply.header('X-Content-Type-Options', 'nosniff');
      void reply.send(buf);
    } catch {
      void reply.code(404).send('not found');
    }
    return reply;
  });

  return new Promise((resolve, reject) => {
    server
      .listen({ port: ctx.userContentPort, host: '127.0.0.1' })
      .then(() => resolve(ctx.userContentPort))
      .catch((err: Error) => reject(err));
  });
}
