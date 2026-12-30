/**
 * Markdown 文档公共纯函数（T-171 / T-172）：
 *  - 标题 slug / 大纲解析（查看态按 DOM id 跳转，编辑态按源码行跳转）
 *  - md 内图片相对路径解析（项目内走 /raw，挂载文档走 /api/docs/raw，外链不自动加载）
 *  - 复制文本（代码块复制按钮用）
 * 不依赖 React / DOM，便于在 node 环境单测。
 */

export interface MdHeading {
  level: number;
  /** 展示用纯文本（去掉行内标记） */
  text: string;
  /** 0 基源码行号（编辑态大纲跳转用） */
  line: number;
  /** 与查看态标题 DOM id 同规则的锚点 */
  id: string;
}

/** 标题文本 → 锚点 id：保留字母/数字/中文，空白与标点折叠为连字符。 */
export function slugifyHeading(text: string): string {
  const normalized = String(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]+/gu, ' ')
    .replace(/[\s_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `h-${normalized === '' ? 'section' : normalized}`;
}

/** 同文档内重名标题去重：h-x、h-x-2、h-x-3……（查看态组件与源码解析同规则）。 */
export function createHeadingSlugger(): (text: string) => string {
  const used = new Map<string, number>();
  return (text: string): string => {
    const base = slugifyHeading(text);
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    return n === 0 ? base : `${base}-${n + 1}`;
  };
}

/** 去掉标题里的行内 Markdown 标记（加粗/斜体/行内代码/图片/链接）。 */
export function plainHeadingText(raw: string): string {
  return String(raw)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(\*|_)(.+?)\1/g, '$2')
    .replace(/~~(.+?)~~/g, '$1')
    .trim();
}

/**
 * 从源码提取 h1~h4 大纲（跳过围栏代码块里的 # 注释行）。
 * 编辑态用：拿到行号与锚点，点击大纲时定位到源码行。
 */
export function parseMdHeadings(md: string): MdHeading[] {
  const lines = md.split('\n');
  const slug = createHeadingSlugger();
  const out: MdHeading[] = [];
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const open = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? null;
    if (fence === null && open !== null) {
      fence = open;
      continue;
    }
    if (fence !== null) {
      // 关闭围栏：同种字符且长度不短于开启围栏
      if (open !== null && open.charAt(0) === fence.charAt(0) && open.length >= fence.length) {
        fence = null;
      }
      continue;
    }
    const m = /^\s{0,3}(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m === null) continue;
    const text = plainHeadingText(m[2] ?? '');
    out.push({ level: (m[1] ?? '').length, text, line: i, id: slug(text) });
  }
  return out;
}

/**
 * 源码第 line 行（0 基）首字符的字符偏移（CodeMirror 定位用）。
 * 先归一化换行符：CodeMirror 文档把 CRLF/CR 都按单个换行（1 字符）计数，
 * 直接用原始 CRLF 文本累加 
 会让偏移偏大、跳转落到后面几行（实测 CRLF 文档偏移 4 行）。
 */
export function mdLineOffset(md: string, line: number): number {
  const normalized = md.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  let offset = 0;
  for (let i = 0; i < Math.min(line, lines.length); i += 1) offset += (lines[i]?.length ?? 0) + 1;
  return Math.min(offset, normalized.length);
}

export type MdImageTarget =
  | { kind: 'project'; rel: string }
  | { kind: 'mount'; path: string }
  | { kind: 'data'; url: string }
  | { kind: 'external'; url: string }
  | { kind: 'invalid'; reason: 'empty' | 'absolute' | 'escaped' | 'protocol' };

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** 项目内相对路径规范化（posix 语义）；越出项目根返回 null。 */
function normalizeProjectPath(input: string): string | null {
  const out: string[] = [];
  for (const seg of input.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return null;
      out.pop();
      continue;
    }
    out.push(seg);
  }
  return out.length === 0 ? null : out.join('/');
}

/** 挂载文档（绝对路径）按 md 所在目录解析相对图片；不判断挂载根，越出盘符/共享根返回 null。 */
function resolveMountedPath(docAbs: string, rel: string): string | null {
  const p = docAbs.replace(/\\/g, '/');
  if (p === '') return null;
  let prefix = '';
  if (/^[a-zA-Z]:/.test(p)) prefix = p.slice(0, 2);
  else if (p.startsWith('//')) prefix = '//';
  else if (p.startsWith('/')) prefix = '/';
  const parts = p
    .slice(prefix.length)
    .split('/')
    .filter((s) => s !== '');
  parts.pop(); // 去掉 md 文件名，得到所在目录
  for (const seg of rel.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return null;
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  if (prefix === '' || prefix === '/' || prefix === '//') return prefix + parts.join('/');
  return `${prefix}/${parts.join('/')}`;
}

/**
 * 解析 md 里 `![](...)` 的 src：
 *  - 相对路径 → 项目内（相对项目根）或挂载（绝对路径，交给 /api/docs/raw）
 *  - http(s) → 外链（渲染层只给占位，不自动加载）
 *  - data:image → 内联图（直接显示）
 *  - file: / 绝对路径 / 盘符路径 → invalid（不让文档引用本机任意文件）
 *  - `..` 越出根 → invalid escaped
 */
export function resolveMdImage(rawSrc: string, docPath: string, opts: { mounted: boolean }): MdImageTarget {
  const src = String(rawSrc ?? '').trim();
  if (src === '') return { kind: 'invalid', reason: 'empty' };
  if (/^data:image\//i.test(src)) return { kind: 'data', url: src };
  if (/^https?:\/\//i.test(src)) return { kind: 'external', url: src };
  if (src.startsWith('//')) return { kind: 'external', url: `https:${src}` };
  if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return { kind: 'invalid', reason: 'protocol' };
  if (src.startsWith('/') || src.startsWith('\\')) return { kind: 'invalid', reason: 'absolute' };
  const cut = src.split('#')[0]?.split('?')[0] ?? '';
  const rel = safeDecode(cut).replace(/\\/g, '/');
  if (rel === '') return { kind: 'invalid', reason: 'empty' };
  if (opts.mounted) {
    const abs = resolveMountedPath(docPath, rel);
    return abs === null ? { kind: 'invalid', reason: 'escaped' } : { kind: 'mount', path: abs };
  }
  const base = docPath.replace(/\\/g, '/');
  const slash = base.lastIndexOf('/');
  const dir = slash === -1 ? '' : base.slice(0, slash);
  const joined = normalizeProjectPath(dir === '' ? rel : `${dir}/${rel}`);
  return joined === null ? { kind: 'invalid', reason: 'escaped' } : { kind: 'project', rel: joined };
}

/** 复制文本到剪贴板：优先 Clipboard API，失败（file:// / 无权限）回退 execCommand。 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard !== undefined) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 回退到 execCommand */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
