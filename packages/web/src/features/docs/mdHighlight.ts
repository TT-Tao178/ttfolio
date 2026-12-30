/**
 * Markdown 阅读态代码块高亮（性能优化）：不再为每个代码块挂 CodeMirror EditorView，
 * 用已装的 Lezer 语言包在离屏 EditorState 上取语法树，再用 highlightTree 生成带语义 class 的静态 HTML。
 * 颜色由 `.tt-md` 上的 CSS 变量注入（与编辑器 / Agent 动态视图共用 codemirror.ts 的配色表）。
 * 不依赖 DOM；可在 node 环境单测（EditorState + 语言包为纯 JS）。
 */
import { EditorState } from '@codemirror/state';
import { HighlightStyle, ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { highlightTree, tags } from '@lezer/highlight';
import { langExtension } from '@/features/files/langExt';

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

/** 语言 id 对应的扩展名；未知语言返回空串。 */
export function langExtOf(langId: string): string {
  return LANG_EXT[langId.trim().toLowerCase()] ?? '';
}

/** 语义 token class（CSS 在 base.css 里用 var(--md-tok-*) 着色）。 */
export const MD_TOKEN_CLASSES = [
  'tt-tok-keyword',
  'tt-tok-string',
  'tt-tok-number',
  'tt-tok-comment',
  'tt-tok-fn',
  'tt-tok-type',
  'tt-tok-variable',
  'tt-tok-tag',
  'tt-tok-heading',
  'tt-tok-link',
] as const;

/** 与 cmHighlight 同一套 token 映射，但输出静态 class 而非 CodeMirror 生成的样式名。 */
const MD_HIGHLIGHT_STYLE = HighlightStyle.define(
  [
    {
      tag: [tags.keyword, tags.moduleKeyword, tags.controlKeyword, tags.operatorKeyword],
      class: 'tt-tok-keyword',
    },
    { tag: [tags.string, tags.special(tags.string)], class: 'tt-tok-string' },
    { tag: [tags.number, tags.bool, tags.null], class: 'tt-tok-number' },
    { tag: [tags.comment, tags.lineComment, tags.blockComment], class: 'tt-tok-comment' },
    { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], class: 'tt-tok-fn' },
    { tag: [tags.typeName, tags.className], class: 'tt-tok-type' },
    { tag: [tags.variableName, tags.propertyName], class: 'tt-tok-variable' },
    { tag: [tags.tagName], class: 'tt-tok-tag' },
    { tag: tags.heading, class: 'tt-tok-heading' },
    { tag: tags.link, class: 'tt-tok-link' },
  ],
  {},
);

/** 超过这个长度的代码块不做高亮（避免同步解析长时间占用主线程）。 */
export const MAX_HIGHLIGHT_CHARS = 40_000;

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * 把代码文本高亮成静态 HTML；未知语言、超长代码或解析失败返回 null（调用方保留纯文本）。
 */
export function highlightCodeToHtml(code: string, langId: string): string | null {
  const ext = langExtOf(langId);
  if (ext === '' || code.length === 0 || code.length > MAX_HIGHLIGHT_CHARS) return null;
  try {
    const state = EditorState.create({ doc: code, extensions: [langExtension(`code.${ext}`)] });
    const tree = ensureSyntaxTree(state, code.length, 120) ?? syntaxTree(state);
    let out = '';
    let pos = 0;
    highlightTree(tree, MD_HIGHLIGHT_STYLE, (from, to, classes) => {
      if (classes === '') return;
      if (from > pos) out += escapeHtml(code.slice(pos, from));
      out += `<span class="${classes}">${escapeHtml(code.slice(from, to))}</span>`;
      pos = to;
    });
    if (pos < code.length) out += escapeHtml(code.slice(pos));
    return out;
  } catch {
    return null;
  }
}
