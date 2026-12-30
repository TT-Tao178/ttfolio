/**
 * Markdown 渲染客户端（性能优化 P1）：小文档主线程同步渲染（不闪烁），
 * 大文档交给 Web Worker 解析（主线程不冻结）；结果按内容做 LRU 缓存，查看↔编辑切换不重复解析。
 */
import { useEffect, useState } from 'react';
import { renderMarkdown, type MdRenderResult } from './mdRender';

/** 小于该字符数的文档直接同步渲染（几十毫秒内，避免 Worker 往返导致占位闪烁）。 */
const SYNC_RENDER_MAX = 12_000;
const CACHE_MAX = 10;

interface CacheEntry {
  content: string;
  result: MdRenderResult;
}

const cache = new Map<string, CacheEntry>();

function contentKey(content: string): string {
  let h = 5381;
  for (let i = 0; i < content.length; i += 1) h = ((h << 5) + h + content.charCodeAt(i)) | 0;
  return `${content.length}:${h >>> 0}`;
}

export function cachedRender(content: string): MdRenderResult | undefined {
  const key = contentKey(content);
  const hit = cache.get(key);
  if (hit === undefined || hit.content !== content) return undefined;
  // LRU 触达：移到队尾
  cache.delete(key);
  cache.set(key, hit);
  return hit.result;
}

function storeRender(content: string, result: MdRenderResult): void {
  const key = contentKey(content);
  cache.delete(key);
  cache.set(key, { content, result });
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

interface PendingReq {
  resolve: (r: MdRenderResult) => void;
  reject: (e: Error) => void;
}

let worker: Worker | null = null;
let workerBroken = false;
let seq = 0;
const pending = new Map<number, PendingReq>();

function breakWorker(error: Error): void {
  workerBroken = true;
  worker?.terminate();
  worker = null;
  const waiters = Array.from(pending.values());
  pending.clear();
  for (const p of waiters) p.reject(error);
}

function getWorker(): Worker | null {
  if (workerBroken || typeof Worker === 'undefined') return null;
  if (worker !== null) return worker;
  try {
    const w = new Worker(new URL('./mdRender.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (
      e: MessageEvent<{ id: number; ok: boolean; result?: MdRenderResult; error?: string }>,
    ): void => {
      const req = pending.get(e.data.id);
      if (req === undefined) return;
      pending.delete(e.data.id);
      if (e.data.ok && e.data.result !== undefined) req.resolve(e.data.result);
      else req.reject(new Error(e.data.error ?? 'markdown render failed'));
    };
    w.onerror = (): void => {
      breakWorker(new Error('markdown worker error'));
    };
    worker = w;
    return w;
  } catch {
    workerBroken = true;
    return null;
  }
}

function renderInWorker(content: string): Promise<MdRenderResult> {
  return new Promise<MdRenderResult>((resolve, reject) => {
    const w = getWorker();
    if (w === null) {
      reject(new Error('worker unavailable'));
      return;
    }
    const id = (seq += 1);
    pending.set(id, { resolve, reject });
    w.postMessage({ id, content });
  });
}

/** 同步渲染并写入缓存（小文档 / Worker 不可用时的降级路径）。 */
export function renderNow(content: string): MdRenderResult {
  const hit = cachedRender(content);
  if (hit !== undefined) return hit;
  const result = renderMarkdown(content);
  storeRender(content, result);
  return result;
}

/**
 * 渲染 Hook：返回当前内容的渲染结果（尚未就绪时为 null）。
 *  - 小文档：同步出结果，首帧即有内容；
 *  - 大文档：首帧返回 null（占位），Worker 解析完成后更新；再次打开命中缓存立即出结果。
 */
export function useMdRender(content: string): { result: MdRenderResult | null; pending: boolean } {
  const [asyncState, setAsyncState] = useState<{ content: string; result: MdRenderResult } | null>(null);
  const sync = content.length <= SYNC_RENDER_MAX;
  const fromAsync = asyncState !== null && asyncState.content === content ? asyncState.result : undefined;
  const result = sync
    ? (cachedRender(content) ?? renderNow(content))
    : (cachedRender(content) ?? fromAsync ?? null);
  const pending = result === null;

  useEffect(() => {
    if (result !== null) return undefined;
    let cancelled = false;
    void renderInWorker(content)
      .then((res) => {
        if (cancelled) return;
        storeRender(content, res);
        setAsyncState({ content, result: res });
      })
      .catch(() => {
        if (cancelled) return;
        const res = renderNow(content);
        setAsyncState({ content, result: res });
      });
    return () => {
      cancelled = true;
    };
  }, [content, result]);

  return { result, pending };
}
