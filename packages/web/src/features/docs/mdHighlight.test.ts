/** mdHighlight 静态代码高亮锚点：语义 class、转义、未知语言/超长降级。 */
import { describe, expect, it } from 'vitest';
import { MAX_HIGHLIGHT_CHARS, highlightCodeToHtml, langExtOf } from './mdHighlight';

describe('highlightCodeToHtml', () => {
  it('已知语言输出带 tt-tok-* class 的 span，且文本内容完整保留', () => {
    const code = 'const n = 1;\nfunction f() { return "hi"; }';
    const html = highlightCodeToHtml(code, 'ts');
    expect(html).not.toBeNull();
    expect(html).toContain('tt-tok-keyword');
    expect(html).toContain('tt-tok-string');
    // 去掉标签后与原文一致（复制/文本完整性）
    const text = (html ?? '')
      .replace(/<[^>]+>/g, '')
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
    expect(text).toBe(code);
  });

  it('代码中的 HTML 被转义', () => {
    const html = highlightCodeToHtml('<script>alert(1)</script>', 'html') ?? '';
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;');
  });

  it('未知语言 / 空代码 / 超长代码返回 null（调用方保留纯文本）', () => {
    expect(highlightCodeToHtml('const a = 1;', 'unknown-lang')).toBeNull();
    expect(highlightCodeToHtml('', 'ts')).toBeNull();
    expect(highlightCodeToHtml('a'.repeat(MAX_HIGHLIGHT_CHARS + 1), 'ts')).toBeNull();
  });

  it('langExtOf 归一化语言名', () => {
    expect(langExtOf('TS')).toBe('ts');
    expect(langExtOf('json')).toBe('json');
    expect(langExtOf('nope')).toBe('');
  });
});
