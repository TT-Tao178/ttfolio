/**
 * Markdown 静态渲染（性能优化）：react-markdown + GFM + sanitize，但只产出 HTML 字符串，不建立 React 树。
 * 在 Web Worker 中运行（mdRender.worker.ts），主线程只把字符串注入 DOM 并按需水合图片 / 代码块。
 *  - 标题：带稳定锚点 id（按源码行映射，与 parseMdHeadings 同源）
 *  - 表格：包 .tt-md-tablewrap 横向滚动容器
 *  - 代码块：静态 <pre><code>（带语言标签 + 复制按钮，主线程按需高亮）
 *  - 图片：输出占位槽 span[data-md-img]（主线程按文档路径解析、懒加载、坏图占位）
 * 不依赖 DOM，可在 node 环境单测。
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSanitize from 'rehype-sanitize';
import { parseMdHeadings, slugifyHeading } from './mdView';

export interface MdRenderResult {
  /** 渲染后的安全 HTML（已过 rehype-sanitize） */
  html: string;
}

interface HeadingNode {
  position?: { start: { line: number } };
}

/** 递归提取 React 子节点里的纯文本（标题锚点 fallback 用）。 */
function nodeText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join('');
  if (React.isValidElement(node)) {
    return nodeText((node.props as { children?: React.ReactNode }).children);
  }
  return '';
}

function MdCodeHtml({ langId, code }: { langId: string; code: string }): React.JSX.Element {
  return (
    <div className="tt-md-codeblock" data-testid="md-codeblock">
      <div className="tt-md-codehead">
        <span>{langId === '' ? 'text' : langId}</span>
        <button type="button" className="tt-md-copy" data-md-copy="1" data-testid="md-copy-code">
          复制
        </button>
      </div>
      <pre className="tt-md-pre">
        <code className={langId === '' ? undefined : `language-${langId}`} data-md-lang={langId}>
          {code}
        </code>
      </pre>
    </div>
  );
}

/**
 * 把 md 源码渲染为安全 HTML 字符串。
 * 注意：标题 id、代码块 lang 提取逻辑与旧 MarkdownPreview 保持一致（e2e 与大纲跳转依赖）。
 */
export function renderMarkdown(content: string): MdRenderResult {
  const headings = parseMdHeadings(content);
  const idsByLine = new Map<number, string>();
  for (const h of headings) idsByLine.set(h.line + 1, h.id);

  const idOf = (node: HeadingNode | undefined, fallback: string): string => {
    const line = node?.position?.start.line;
    if (line !== undefined) {
      const hit = idsByLine.get(line);
      if (hit !== undefined) return hit;
    }
    return slugifyHeading(fallback);
  };

  const components: Components = {
    img: ({ src, alt }) => {
      const rawSrc = typeof src === 'string' ? src : '';
      return <span className="tt-md-imgslot" data-md-img="1" data-md-src={rawSrc} data-md-alt={alt ?? ''} />;
    },
    a: ({ href, children }) => (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ),
    h1: ({ children, node }) => <h1 id={idOf(node, nodeText(children))}>{children}</h1>,
    h2: ({ children, node }) => <h2 id={idOf(node, nodeText(children))}>{children}</h2>,
    h3: ({ children, node }) => <h3 id={idOf(node, nodeText(children))}>{children}</h3>,
    h4: ({ children, node }) => <h4 id={idOf(node, nodeText(children))}>{children}</h4>,
    table: ({ children }) => (
      <div className="tt-md-tablewrap">
        <table>{children}</table>
      </div>
    ),
    pre: ({ children }) => {
      const child = React.Children.toArray(children)[0];
      if (React.isValidElement(child)) {
        const props = child.props as { className?: string; children?: React.ReactNode };
        const cls = typeof props.className === 'string' ? props.className : '';
        const langId = cls.startsWith('language-')
          ? (cls.slice('language-'.length).split(/\s+/)[0] ?? '')
          : '';
        const code = String(props.children ?? '').replace(/\n$/, '');
        return <MdCodeHtml langId={langId} code={code} />;
      }
      return <pre>{children}</pre>;
    },
  };

  const html = renderToStaticMarkup(
    <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]} components={components}>
      {content}
    </ReactMarkdown>,
  );
  return { html };
}
