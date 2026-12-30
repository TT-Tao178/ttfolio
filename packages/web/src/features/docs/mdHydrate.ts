/**
 * Markdown 渲染后的 DOM 水合（性能优化）：MarkdownPreview 只注入静态 HTML 字符串，
 * 这里负责把占位槽变成真图片 / 占位提示，并按需高亮代码块：
 *  - 图片：按文档路径解析（项目 /raw、挂载 /api/docs/raw 转 blob、外链 / 坏路径 / 越界占位），
 *    IntersectionObserver 懒加载（视口外 700px 内才发请求），不再打开即拉全量 45MB 大图；
 *  - 代码块：视口外 600px 内才用 Lezer 做静态高亮（替换纯文本为带 class 的 span），超长跳过。
 */
import { fetchDocsRaw, rawUrl } from '@/lib/api';
import { resolveMdImage } from './mdView';
import { highlightCodeToHtml } from './mdHighlight';

export interface MdHydrateOptions {
  projectId: string;
  mountId: string | null;
  /** 当前 md 的路径：项目内相对路径 / 挂载文档绝对路径 */
  basePath: string;
  /** 内容票据是否就绪（项目内图片需带票请求 /raw） */
  ticketReady: boolean;
}

const INVALID_REASON: Record<string, string> = {
  empty: '图片地址为空',
  absolute: '不支持绝对路径',
  escaped: '路径越出了目录范围',
  protocol: '不支持的图片地址',
};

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

function note(testId: string, text: string, title?: string): HTMLElement {
  const span = document.createElement('span');
  span.className = 'tt-md-img-note';
  span.setAttribute('data-testid', testId);
  if (title !== undefined) span.title = title;
  span.textContent = text;
  return span;
}

function missingNote(alt: string, rawSrc: string): HTMLElement {
  return note('md-image-missing', `图片无法显示：${alt === '' ? rawSrc : alt}`, rawSrc);
}

/**
 * 水合 host 内的图片占位槽与代码块；返回清理函数（断开观察器、吊销 blob、丢弃在途结果）。
 */
export function hydrateMarkdownBody(host: HTMLElement, opts: MdHydrateOptions): () => void {
  let alive = true;
  const root = host.closest('.tt-md-view');
  const blobs: string[] = [];
  const pendingImgs = new Map<Element, { img: HTMLImageElement; src: string }>();
  let imgIO: IntersectionObserver | null = null;
  let codeIO: IntersectionObserver | null = null;

  const attachImg = (slot: HTMLElement, src: string, alt: string, rawSrc: string): void => {
    const img = document.createElement('img');
    img.className = 'tt-md-img';
    img.alt = alt;
    img.decoding = 'async';
    img.setAttribute('data-testid', 'md-image');
    img.title = alt === '' ? rawSrc : alt;
    img.addEventListener(
      'error',
      () => {
        if (!slot.isConnected) return;
        slot.replaceChildren(missingNote(alt, rawSrc));
      },
      { once: true },
    );
    slot.replaceChildren(img);
    if (imgIO === null) {
      // 无 IntersectionObserver 环境（极旧浏览器 / 测试）：直接加载
      img.src = src;
      return;
    }
    pendingImgs.set(slot, { img, src });
    imgIO.observe(slot);
  };

  imgIO =
    typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver(
          (entries) => {
            for (const en of entries) {
              if (!en.isIntersecting) continue;
              const slot = en.target;
              imgIO?.unobserve(slot);
              const pending = pendingImgs.get(slot);
              if (pending === undefined) continue;
              pendingImgs.delete(slot);
              pending.img.src = pending.src;
            }
          },
          { root, rootMargin: '700px 0px' },
        );

  const slots = host.querySelectorAll<HTMLElement>('[data-md-img]');
  for (const slot of slots) {
    const rawSrc = slot.getAttribute('data-md-src') ?? '';
    const alt = slot.getAttribute('data-md-alt') ?? '';
    const target = resolveMdImage(rawSrc, opts.basePath, { mounted: opts.mountId !== null });

    if (target.kind === 'external') {
      const wrap = note('md-image-external', '');
      wrap.textContent = '外链图片未自动加载：';
      const a = document.createElement('a');
      a.href = target.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = target.url;
      wrap.appendChild(a);
      slot.replaceChildren(wrap);
      continue;
    }
    if (target.kind === 'invalid') {
      slot.replaceChildren(
        note(
          'md-image-invalid',
          `图片无法显示（${INVALID_REASON[target.reason] ?? target.reason}）：${rawSrc === '' ? '（空）' : rawSrc}`,
          rawSrc,
        ),
      );
      continue;
    }
    if (target.kind === 'project') {
      if (!opts.ticketReady) {
        slot.replaceChildren(note('md-image-loading', '图片加载中…'));
        continue;
      }
      attachImg(slot, rawUrl(opts.projectId, target.rel), alt, rawSrc);
      continue;
    }
    if (target.kind === 'data') {
      attachImg(slot, target.url, alt, rawSrc);
      continue;
    }
    // 挂载文档：/raw 只服务项目内文件，经 /api/docs/raw 取字节后转 blob URL
    if (opts.mountId === null) {
      slot.replaceChildren(missingNote(alt, rawSrc));
      continue;
    }
    slot.replaceChildren(note('md-image-loading', '图片加载中…'));
    const mountId = opts.mountId;
    const mountPath = target.path;
    void fetchDocsRaw(opts.projectId, mountPath, mountId)
      .then((buf) => {
        if (!alive || !slot.isConnected) return;
        const url = URL.createObjectURL(new Blob([buf], { type: imageMime(mountPath) }));
        blobs.push(url);
        attachImg(slot, url, alt, rawSrc);
      })
      .catch(() => {
        if (alive && slot.isConnected) slot.replaceChildren(missingNote(alt, rawSrc));
      });
  }

  // 代码块：只高亮视口附近（+600px）的块，超长 / 未知语言保留纯文本
  const codes = Array.from(host.querySelectorAll<HTMLElement>('code[data-md-lang]'));
  if (codes.length > 0) {
    if (typeof IntersectionObserver === 'undefined') {
      for (const code of codes) highlightCodeEl(code);
    } else {
      const io = new IntersectionObserver(
        (entries) => {
          for (const en of entries) {
            if (!en.isIntersecting) continue;
            const code = en.target as HTMLElement;
            io.unobserve(code);
            highlightCodeEl(code);
          }
        },
        { root, rootMargin: '600px 0px' },
      );
      codeIO = io;
      for (const code of codes) io.observe(code);
    }
  }

  return () => {
    alive = false;
    imgIO?.disconnect();
    codeIO?.disconnect();
    pendingImgs.clear();
    for (const url of blobs) URL.revokeObjectURL(url);
    blobs.length = 0;
  };
}

function highlightCodeEl(code: HTMLElement): void {
  if (code.dataset.mdHl === '1') return;
  const lang = code.dataset.mdLang ?? '';
  const text = code.textContent ?? '';
  const html = highlightCodeToHtml(text, lang);
  if (html === null) return;
  code.innerHTML = html;
  code.dataset.mdHl = '1';
}
