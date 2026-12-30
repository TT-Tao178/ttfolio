/**
 * Markdown 渲染（FR-6.4 / T-171 / T-172）：react-markdown + GFM + sanitize。
 *  - T-171：标题带稳定锚点 id（按源码行映射，同文档重名 -2/-3）；表格包横向滚动；只读代码块加复制按钮。
 *  - T-172：md 内图片按文档所在目录解析——项目内走 /raw（带内容票据）；挂载文档走 /api/docs/raw 转 blob；
 *    外链只给占位不自动加载；绝对路径 / `..` 越界 / 加载失败都显示可读占位，不出现裂图；点击图片放大。
 * 代码块高亮（FR-13.4）：与编辑器/Agent 动态视图共用 cmTheme/cmHighlight 与语言包。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSanitize from 'rehype-sanitize';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { fetchDocsRaw, rawUrl } from '@/lib/api';
import { useSettings } from '@/app/settings';
import { useSettingsDark } from '@/features/files/useDark';
import { cmTheme, cmHighlight } from '@/theme/codemirror';
import { langExtension } from '@/features/files/langExt';
import { useContentTicket } from '@/lib/contentTicket';
import {
  copyTextToClipboard,
  parseMdHeadings,
  resolveMdImage,
  slugifyHeading,
  type MdImageTarget,
} from './mdView';

/** 常见语言 id → 文件扩展名（langExtension 按扩展名分流）。 */
const LANG_EXT: Record<string, string> = {
  ts: 'ts',
  typescript: 'ts',
  tsx: 'tsx',
  js: 'js',
  jsx: 'jsx',
  javascript: 'js',
  py: 'py',
  python: 'py',
  json: 'json',
  html: 'html',
  xml: 'xml',
  svg: 'svg',
  css: 'css',
  scss: 'scss',
  less: 'less',
  sql: 'sql',
  java: 'java',
  md: 'md',
  vue: 'vue',
  sh: 'sh',
  bash: 'sh',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
};

interface Props {
  content: string;
  projectId: string;
  mountId: string | null;
  /** 当前 md 的路径：项目内为相对路径，挂载文档为绝对路径（图片按它所在目录解析） */
  basePath: string;
}

export default function MarkdownPreview({ content, projectId, mountId, basePath }: Props): React.JSX.Element {
  // T-148：Markdown 里的相对图片走 /raw，需要内容票据（票到货后重渲染换 URL）
  const ticket = useContentTicket(projectId);
  const ticketReady = ticket !== null;
  const [zoom, setZoom] = useState<{ src: string; alt: string } | null>(null);

  useEffect(() => {
    if (zoom === null) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setZoom(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoom]);

  /** 标题锚点：按源码行映射（hast 行号 1 基；parseMdHeadings 行号 0 基）。
   *  不用渲染期计数器——组件可能被 React 重复调用，行号映射结果稳定且与源码大纲一致。 */
  const headingIds = useMemo(() => {
    const map = new Map<number, string>();
    for (const h of parseMdHeadings(content)) map.set(h.line + 1, h.id);
    return map;
  }, [content]);

  const idOf = (node: { position?: { start: { line: number } } } | undefined, fallback: string): string => {
    const line = node?.position?.start.line;
    if (line !== undefined) {
      const hit = headingIds.get(line);
      if (hit !== undefined) return hit;
    }
    return slugifyHeading(fallback);
  };

  const img = (props: { src?: string | Blob; alt?: string }): React.JSX.Element => {
    const rawSrc = typeof props.src === 'string' ? props.src : '';
    const target = resolveMdImage(rawSrc, basePath, { mounted: mountId !== null });
    return (
      <MdImage
        target={target}
        rawSrc={rawSrc}
        alt={props.alt ?? ''}
        projectId={projectId}
        mountId={mountId}
        ticketReady={ticketReady}
        onZoom={(src, alt) => setZoom({ src, alt })}
      />
    );
  };

  return (
    <div className="tt-md" data-testid="markdown-preview">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize]}
        components={{
          img,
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
              return <MdCodeBlock langId={langId} code={code} />;
            }
            return <pre>{children}</pre>;
          },
        }}
      >
        {content}
      </ReactMarkdown>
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
    </div>
  );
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

function imageMime(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.ico')) return 'image/x-icon';
  return 'application/octet-stream';
}

const INVALID_REASON: Record<string, string> = {
  empty: '图片地址为空',
  absolute: '不支持绝对路径',
  escaped: '路径越出了目录范围',
  protocol: '不支持的图片地址',
};

interface MdImageProps {
  target: MdImageTarget;
  rawSrc: string;
  alt: string;
  projectId: string;
  mountId: string | null;
  /** 内容票据是否就绪：项目内图片等票到齐再发请求，避免首发无票 401 把 failed 粘住 */
  ticketReady: boolean;
  onZoom: (src: string, alt: string) => void;
}

/** md 图片：按解析结果分流（项目 /raw、挂载 blob、外链占位、坏路径占位）+ 点击放大。 */
function MdImage({
  target,
  rawSrc,
  alt,
  projectId,
  mountId,
  ticketReady,
  onZoom,
}: MdImageProps): React.JSX.Element {
  const mountPath = target.kind === 'mount' ? target.path : null;
  const [failed, setFailed] = useState(false);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const src =
    target.kind === 'project'
      ? ticketReady
        ? rawUrl(projectId, target.rel)
        : null
      : target.kind === 'data'
        ? target.url
        : target.kind === 'mount'
          ? blobUrl
          : null;

  // src 变化（票据到货 / 挂载 blob 就绪）时清掉上一次的失败态，避免 401/换 URL 后仍停在占位
  useEffect(() => {
    setFailed(false);
  }, [src]);

  // 挂载文档：/raw 只服务项目内文件，图片经 /api/docs/raw 取回后转 blob URL
  useEffect(() => {
    if (mountPath === null || mountId === null) return undefined;
    let cancelled = false;
    let url: string | null = null;
    void fetchDocsRaw(projectId, mountPath, mountId)
      .then((buf) => {
        url = URL.createObjectURL(new Blob([buf], { type: imageMime(mountPath) }));
        if (cancelled) {
          URL.revokeObjectURL(url);
          url = null;
          return;
        }
        setBlobUrl(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (url !== null) URL.revokeObjectURL(url);
      setBlobUrl(null);
    };
  }, [mountPath, mountId, projectId]);

  if (target.kind === 'external') {
    return (
      <span className="tt-md-img-note" data-testid="md-image-external">
        外链图片未自动加载：
        <a href={target.url} target="_blank" rel="noopener noreferrer">
          {target.url}
        </a>
      </span>
    );
  }
  if (target.kind === 'invalid') {
    return (
      <span className="tt-md-img-note" data-testid="md-image-invalid" title={rawSrc}>
        {`图片无法显示（${INVALID_REASON[target.reason] ?? target.reason}）：${rawSrc === '' ? '（空）' : rawSrc}`}
      </span>
    );
  }
  if (src === null) {
    return (
      <span className="tt-md-img-note" data-testid="md-image-loading">
        {failed ? `图片无法显示：${rawSrc}` : '图片加载中…'}
      </span>
    );
  }
  if (failed) {
    return (
      <span className="tt-md-img-note" data-testid="md-image-missing" title={rawSrc}>
        {`图片无法显示：${alt === '' ? rawSrc : alt}`}
      </span>
    );
  }
  return (
    <img
      className="tt-md-img"
      src={src}
      alt={alt}
      loading="lazy"
      data-testid="md-image"
      title={alt === '' ? rawSrc : alt}
      onError={() => setFailed(true)}
      onClick={() => onZoom(src, alt)}
    />
  );
}

/** 文档代码块：只读 CodeMirror 渲染（与编辑器同一套主题/配色/语言包）+ 语言标签 + 复制按钮。 */
function MdCodeBlock({ langId, code }: { langId: string; code: string }): React.JSX.Element {
  const dark = useSettingsDark();
  const { settings } = useSettings();
  const scheme = settings.syntaxScheme;
  const ext = LANG_EXT[langId] ?? '';
  const hostRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (hostRef.current === null) return undefined;
    const view = new EditorView({
      doc: code,
      extensions: [
        ext !== '' ? langExtension(`x.${ext}`) : [],
        cmTheme(dark),
        cmHighlight(dark, scheme),
        EditorView.lineWrapping,
        EditorView.editable.of(false),
        EditorState.readOnly.of(true),
      ],
      parent: hostRef.current,
    });
    return () => view.destroy();
  }, [code, dark, scheme, ext]);

  const onCopy = (): void => {
    void copyTextToClipboard(code).then((ok) => {
      if (!ok) return;
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    });
  };

  return (
    <div className="tt-md-codeblock" data-testid="md-codeblock">
      <div className="tt-md-codehead">
        <span>{langId === '' ? 'text' : langId}</span>
        <button type="button" className="tt-md-copy" onClick={onCopy} data-testid="md-copy-code">
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <div ref={hostRef} className="tt-mono tt-md-pre" style={{ fontSize: 12 }} />
    </div>
  );
}
