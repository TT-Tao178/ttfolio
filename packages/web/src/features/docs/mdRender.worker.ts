/**
 * Markdown 解析 Worker：在后台线程跑 react-markdown + GFM + sanitize，
 * 只把最终 HTML 字符串回传主线程，避免大文档同步解析冻结界面（性能优化 P1）。
 */
import { renderMarkdown } from './mdRender';

interface RenderRequest {
  id: number;
  content: string;
}

interface WorkerScope {
  onmessage: ((e: MessageEvent<RenderRequest>) => void) | null;
  postMessage: (msg: unknown) => void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (e: MessageEvent<RenderRequest>): void => {
  const { id, content } = e.data;
  try {
    scope.postMessage({ id, ok: true, result: renderMarkdown(content) });
  } catch (err) {
    scope.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
