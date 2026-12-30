/**
 * Markdown 阅读态（T-171 / T-172 + 性能优化）：
 *  - 解析：小文档主线程同步渲染，大文档交给 Web Worker（mdRender.worker）→ 得到已 sanitize 的静态 HTML；
 *  - 挂载：整篇用 innerHTML 一次注入（不再建立几千个 React 节点，也不再为每个代码块挂 CodeMirror EditorView）；
 *  - 水合：mdHydrate 在图片 / 代码块进入视口附近时才加载 / 高亮（图片按文档路径解析、坏图占位、点击放大）；
 *  - 交互：点击委托处理图片放大、代码块复制；组件本身不随 zoom / 票据变化重建整篇内容。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSettings } from '@/app/settings';
import { useSettingsDark } from '@/features/files/useDark';
import { syntaxColors } from '@/theme/codemirror';
import { useContentTicket } from '@/lib/contentTicket';
import { copyTextToClipboard } from './mdView';
import { hydrateMarkdownBody } from './mdHydrate';
import { useMdRender } from './mdRenderClient';

interface Props {
  content: string;
  projectId: string;
  mountId: string | null;
  /** 当前 md 的路径：项目内为相对路径，挂载文档为绝对路径（图片按它所在目录解析） */
  basePath: string;
}

const LOADING_HTML = '<div class="tt-md-loading" data-testid="md-loading">正在渲染…</div>';

export default function MarkdownPreview({ content, projectId, mountId, basePath }: Props): React.JSX.Element {
  // T-148：Markdown 里的相对图片走 /raw，需要内容票据（票到货后触发水合重跑）
  const ticket = useContentTicket(projectId);
  const ticketReady = ticket !== null;
  const dark = useSettingsDark();
  const { settings } = useSettings();
  const { result } = useMdRender(content);
  const [zoom, setZoom] = useState<{ src: string; alt: string } | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);

  /** 代码块 token 配色：与编辑器同一套 cmHighlight 配色表，以 CSS 变量注入（切换主题/配色只改变量，不重新高亮）。 */
  const tokenVars = useMemo(() => {
    const c = syntaxColors(dark, settings.syntaxScheme);
    return {
      '--md-tok-keyword': c.keyword,
      '--md-tok-string': c.string,
      '--md-tok-number': c.number,
      '--md-tok-comment': c.comment,
      '--md-tok-fn': c.fn,
      '--md-tok-type': c.type,
      '--md-tok-variable': c.variable,
      '--md-tok-tag': c.tag,
    } as React.CSSProperties;
  }, [dark, settings.syntaxScheme]);

  useEffect(() => {
    if (zoom === null) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setZoom(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoom]);

  // 静态 HTML 注入后水合：图片解析 / 懒加载 / 占位，代码块懒高亮（结果未就绪时不跑）
  useEffect(() => {
    const host = hostRef.current;
    if (host === null || result === null) return undefined;
    return hydrateMarkdownBody(host, { projectId, mountId, basePath, ticketReady });
  }, [result, projectId, mountId, basePath, ticketReady]);

  const onClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    const target = e.target as HTMLElement | null;
    if (target === null) return;
    const img = target.closest('img.tt-md-img');
    if (img instanceof HTMLImageElement) {
      setZoom({ src: img.currentSrc || img.src, alt: img.alt });
      return;
    }
    const btn = target.closest<HTMLButtonElement>('[data-md-copy]');
    if (btn !== null) {
      const code = btn.closest('.tt-md-codeblock')?.querySelector('code');
      if (code === null || code === undefined) return;
      void copyTextToClipboard(code.textContent ?? '').then((ok) => {
        if (!ok) return;
        btn.textContent = '已复制';
        window.setTimeout(() => {
          if (btn.isConnected) btn.textContent = '复制';
        }, 1200);
      });
    }
  };

  return (
    <>
      <div
        ref={hostRef}
        className="tt-md"
        data-testid="markdown-preview"
        style={tokenVars}
        onClick={onClick}
        dangerouslySetInnerHTML={{ __html: result !== null ? result.html : LOADING_HTML }}
      />
      {zoom !== null && (
        <div
          className="tt-md-zoom"
          role="dialog"
          aria-modal="true"
          aria-label="图片预览"
          data-testid="md-image-zoom"
          onClick={() => setZoom(null)}
        >
          <img
            src={zoom.src}
            alt={zoom.alt}
            onClick={(e) => {
              e.stopPropagation();
            }}
          />
          <button
            type="button"
            className="tt-md-zoom-close"
            onClick={() => setZoom(null)}
            data-testid="md-image-zoom-close"
          >
            关闭 (Esc)
          </button>
        </div>
      )}
    </>
  );
}
