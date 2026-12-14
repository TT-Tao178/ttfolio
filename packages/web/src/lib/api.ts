/** API 客户端：统一 {ok,data}/{ok,error} 信封（API-2），错误码驱动提示。 */
import type { ApiError, ApiResponse } from '@ttfolio/shared';

declare global {
  interface Window {
    __TTFOLIO_TOKEN__?: string;
    __TTFOLIO_PORT__?: string;
    __TTFOLIO_API_BASE__?: string;
    __TTFOLIO_CONTENT_BASE__?: string;
    /** Electron preload 桥（桌面版才有）：主题上报 + T-113 缩略图原生解码快速路径。 */
    ttfolioNative?: {
      setTheme?: (mode: string, overlay?: { color: string; symbolColor: string }) => void;
      /** 主进程 nativeImage 解码并按最长边缩放，返回 dataURL；失败返回 null。 */
      thumbDecode?: (absPath: string, maxPx: number) => Promise<string | null>;
      /** 拖拽登记（T-118）：DataTransfer 的 File → 绝对路径；仅桌面版存在。 */
      getPathForFile?: (file: File) => string;
    };
  }
}

export class ApiClientError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly detail?: unknown,
    public readonly status: number = 500,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

/**
 * 鉴权失效（T-146）：服务重启会轮换 token，老页面所有请求都 401。
 * 这里不自己弹 UI（api 层不该依赖 React），只把"失效了"这件事广播出去，
 * 由 App 层决定怎么提示——避免 api → store → api 的循环依赖。
 */
type AuthLostHandler = () => void;
let authLostHandler: AuthLostHandler | null = null;
let lastAuthLostAt = 0;

export function setAuthLostHandler(fn: AuthLostHandler | null): void {
  authLostHandler = fn;
}

function notifyAuthLost(): void {
  const now = Date.now();
  if (now - lastAuthLostAt < 5000) return;
  lastAuthLostAt = now;
  authLostHandler?.();
}

export function isAuthFailure(status: number, code: string | undefined): boolean {
  return status === 401 || code === 'PERMISSION_DENIED';
}

function token(): string {
  const t = window.__TTFOLIO_TOKEN__;
  if (t !== undefined && t !== '') return t;
  try {
    const v = new URLSearchParams(window.location.search).get('token');
    if (v !== null) return v;
  } catch {
    /* ignore */
  }
  return '';
}

function base(): string {
  // 显式基址优先（'' = 同源）：生产与 dev 均为同源——dev 由 vite 代理 /api，
  // 避免"页面在 5173、API 直连 7717"造成的跨源被 CORS/Host 校验拦截。
  const explicit = window.__TTFOLIO_API_BASE__;
  if (explicit !== undefined) return explicit;
  const p = window.__TTFOLIO_PORT__;
  if (p !== undefined && p !== '' && window.location.port !== p) {
    return `${window.location.protocol}//${window.location.hostname}:${p}`;
  }
  return '';
}

/**
 * 文档二进制预览取回（第 40 轮）：Word/PDF/Excel 前端渲染需要字节保真，
 * 且 query token 仅对 SSE 放行 —— 与导出下载同款做法：带鉴权头手动 fetch。
 * 仅限 /api/docs/raw 白名单格式（docx/pdf/xlsx/xls/csv），50MB 上限由服务端把关。
 */
export async function fetchDocsRaw(
  projectId: string,
  path: string,
  mountId: string | null,
): Promise<ArrayBuffer> {
  const url = new URL(base() + '/api/docs/raw', window.location.origin);
  url.searchParams.set('projectId', projectId);
  url.searchParams.set('path', path);
  if (mountId !== null) url.searchParams.set('mountId', mountId);
  return fetchArrayBuffer(url);
}

/** 文档根内 Office 字节取回（FR-13.12 / T-110 文档库预览用）。 */
export async function fetchDocRootRaw(rootId: string, rel: string): Promise<ArrayBuffer> {
  const url = new URL(base() + `/api/doc-roots/${rootId}/raw`, window.location.origin);
  url.searchParams.set('rel', rel);
  return fetchArrayBuffer(url);
}

async function fetchArrayBuffer(url: URL | string): Promise<ArrayBuffer> {
  const res = await fetch(url.toString(), { headers: { 'x-ttfolio-token': token() } });
  if (!res.ok) {
    const payload = (await res.json().catch(() => null)) as ApiResponse<never> | null;
    const err = payload !== null && payload.ok === false ? payload.error : undefined;
    throw new ApiClientError(
      err?.code ?? `HTTP_${res.status}`,
      err?.message ?? `HTTP ${res.status}`,
      undefined,
      res.status,
    );
  }
  return res.arrayBuffer();
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  query?: Record<string, string>,
): Promise<T> {
  const url = new URL(base() + path, window.location.origin);
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== '') url.searchParams.set(k, v);
  }
  const headers: Record<string, string> = { 'x-ttfolio-token': token() };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(url.toString(), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let payload: ApiResponse<T> | null = null;
  try {
    payload = (await res.json()) as ApiResponse<T>;
  } catch {
    payload = null;
  }
  if (payload !== null && payload.ok === true) return payload.data;
  const err: ApiError | undefined = payload !== null && payload.ok === false ? payload.error : undefined;
  const code = err?.code ?? `HTTP_${res.status}`;
  if (isAuthFailure(res.status, err?.code)) notifyAuthLost();
  throw new ApiClientError(code, err?.message ?? `请求失败（HTTP ${res.status}）`, err?.detail, res.status);
}

export const api = {
  get: <T>(path: string, query?: Record<string, string>) => request<T>('GET', path, undefined, query),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  del: <T>(path: string, query?: Record<string, string>) => request<T>('DELETE', path, undefined, query),
  /** 原始字节体 POST（FR-13.5 / T-113 缩略图 webp 直传；仅 image/webp 服务端认） */
  postBinary: async <T>(path: string, body: Blob, contentType: string): Promise<T> => {
    const res = await fetch(new URL(base() + path, window.location.origin).toString(), {
      method: 'POST',
      headers: { 'x-ttfolio-token': token(), 'content-type': contentType },
      body,
    });
    const payload = (await res.json().catch(() => null)) as ApiResponse<T> | null;
    if (payload !== null && payload.ok === true) return payload.data;
    const err = payload !== null && payload.ok === false ? payload.error : undefined;
    if (isAuthFailure(res.status, err?.code)) notifyAuthLost();
    throw new ApiClientError(
      err?.code ?? `HTTP_${res.status}`,
      err?.message ?? `请求失败（HTTP ${res.status}）`,
      err?.detail,
      res.status,
    );
  },
};

/** 用户内容端口（架构图/原始文件），与应用同 host 不同端口（C-13 跨源隔离）。 */
export function userContentBase(): string {
  const explicit = window.__TTFOLIO_CONTENT_BASE__;
  if (explicit !== undefined && explicit !== '') return explicit;
  const appPort = window.__TTFOLIO_PORT__ ?? window.location.port;
  const portNum = Number.parseInt(appPort ?? '7717', 10);
  const contentPort = Number.isFinite(portNum) ? portNum + 100 : 7817;
  return `${window.location.protocol}//${window.location.hostname}:${contentPort}`;
}

/**
 * 内容端口票据缓存（T-148）。
 * 为什么"同步读缓存 + 异步补票"：rawUrl/thumbUrl 在 JSX 里是同步调用的，
 * 改成 async 会牵动十几个调用点；命中即返回，未命中先返回无票 URL（401 一次）
 * 并在后台取票，票到了由 useContentTicket 触发重渲染。
 */
interface TicketEntry {
  token: string;
  expiresAt: number;
}
const ticketCache = new Map<string, TicketEntry>();
const ticketInflight = new Map<string, Promise<void>>();
let ticketVersion = 0;
const ticketListeners = new Set<() => void>();

export function subscribeTicket(fn: () => void): () => void {
  ticketListeners.add(fn);
  return () => {
    ticketListeners.delete(fn);
  };
}
export function ticketVersionValue(): number {
  return ticketVersion;
}

export function cachedTicket(projectId: string): string | null {
  const e = ticketCache.get(projectId);
  if (e === undefined) return null;
  if (e.expiresAt - Date.now() < 60_000) return null;
  return e.token;
}

export async function ensureTicket(projectId: string): Promise<void> {
  if (projectId === '' || cachedTicket(projectId) !== null) return;
  const running = ticketInflight.get(projectId);
  if (running !== undefined) return running;
  const p = (async () => {
    try {
      const data = await request<{ token: string; expiresAt: number }>(
        'GET',
        '/api/content-token',
        undefined,
        {
          projectId,
        },
      );
      ticketCache.set(projectId, { token: data.token, expiresAt: data.expiresAt });
      ticketVersion += 1;
      for (const fn of ticketListeners) fn();
    } catch {
      /* 取不到票就让图片 401，不弹提示（避免大量图片同时失败刷屏） */
    } finally {
      ticketInflight.delete(projectId);
    }
  })();
  ticketInflight.set(projectId, p);
  return p;
}

/** 拼内容端口 URL：有票带票，没票先空着（并由调用方触发 ensureTicket）。 */
function withTicket(projectId: string, pathAndQuery: string): string {
  const t = cachedTicket(projectId);
  const sep = pathAndQuery.includes('?') ? '&' : '?';
  return `${userContentBase()}${pathAndQuery}${t === null ? '' : `${sep}ctoken=${encodeURIComponent(t)}`}`;
}

export function archUrl(projectId: string, archiveId: string, rel: string): string {
  return withTicket(projectId, `/arch/${projectId}/${archiveId}/${rel}`);
}

export function rawUrl(projectId: string, rel: string): string {
  return withTicket(projectId, `/raw/${projectId}/${rel.split('\\').join('/')}`);
}

/** 个人头像（FR-13.7）：数据目录 avatar.png，经用户内容端口伺服（query token）。 */
/**
 * 个人头像 URL（0.8.4）：带 `v`=文件 mtime。
 * 服务端虽是 no-store，但 <img> 的 src 不变时浏览器不会重新请求，覆盖上传后仍是旧图。
 */
export function avatarUrl(v?: number | null): string {
  const base = `${userContentBase()}/avatar?token=${encodeURIComponent(token())}`;
  return v === undefined || v === null || v <= 0 ? base : `${base}&v=${Math.round(v)}`;
}

/** 项目头像（可选功能 2026-10-29）：avatars/<id>.png 经用户内容端口伺服；
 *  v = 文件 mtime，上传/清除后变化以穿透浏览器缓存。 */
export function projectAvatarUrl(projectId: string, v: number): string {
  return `${userContentBase()}/pavatar/${projectId}?token=${encodeURIComponent(token())}&v=${v}`;
}

/** 数据目录缩略图（FR-13.5）：sha1(相对路径).png，由渲染层生成后经服务端落盘。 */
/** 缩略图 URL（FR-13.5 / T-113）：带源文件 mtime 作版本参数，配合服务端 immutable 缓存。 */
export function thumbUrl(projectId: string, thumbName: string, version?: string | null): string {
  const v =
    version === undefined || version === null || version === '' ? '' : `v=${encodeURIComponent(version)}`;
  return withTicket(projectId, `/thumbs/${projectId}/${thumbName}${v === '' ? '' : `?${v}`}`);
}

/** 用系统浏览器打开原文件（T-148）：先确保票已就绪，否则新窗口会 401。 */
export async function openRawUrl(projectId: string, rel: string): Promise<void> {
  await ensureTicket(projectId);
  window.open(rawUrl(projectId, rel), '_blank');
}

export function sseUrl(): string {
  return `${base()}/api/events?token=${encodeURIComponent(token())}`;
}

/**
 * 带鉴权的下载（导出清单等）。
 *
 * 为什么不能用 `window.open('/api/export/...')`：浏览器原生跳转（window.open / <a download> / <img>）
 * **无法携带 x-ttfolio-token 请求头**，而服务端的 query token 只对 SSE 放行 —— 实测直接打开
 * 返回 401，表现为"设置页里点导出没反应/报错"。
 * 这里改为：带 token 取回内容 → 生成 blob → 触发本地保存。
 * 刻意不改服务端鉴权闸门（为两个按钮放宽鉴权会扩大安全面）。
 */
/** 带 token 取回文本（交接单等 Markdown 端点；非 ok 抛 ApiClientError）。 */
export async function fetchTextWithToken(path: string): Promise<string> {
  const url = new URL(base() + path, window.location.origin);
  const res = await fetch(url.toString(), { headers: { 'x-ttfolio-token': token() } });
  if (!res.ok) {
    throw new ApiClientError(`HTTP_${res.status}`, `获取失败（HTTP ${res.status}）`, undefined, res.status);
  }
  return await res.text();
}

export async function downloadWithToken(path: string, fallbackName: string): Promise<void> {
  const url = new URL(base() + path, window.location.origin);
  const res = await fetch(url.toString(), { headers: { 'x-ttfolio-token': token() } });
  if (!res.ok) {
    let message = `导出失败（HTTP ${res.status}）`;
    try {
      const payload = (await res.json()) as ApiResponse<unknown>;
      if (payload.ok === false) message = payload.error.message;
    } catch {
      /* 错误体不是 JSON：保留 HTTP 状态提示 */
    }
    throw new ApiClientError(`HTTP_${res.status}`, message, undefined, res.status);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') ?? '';
  const matched = /filename="?([^";]+)"?/.exec(disposition);
  const name = matched?.[1] ?? fallbackName;
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
}
