/** mdRender 静态渲染锚点：标题锚点、表格容器、代码块结构、图片占位槽、sanitize。 */
import { describe, expect, it } from 'vitest';
import { renderMarkdown } from './mdRender';

describe('renderMarkdown（静态 HTML 渲染）', () => {
  it('标题带与大纲同源的稳定锚点 id（重名 -2）', () => {
    const { html } = renderMarkdown('# 总览\n\n## 小节\n\n## 小节\n');
    expect(html).toContain('<h1 id="h-总览">总览</h1>');
    expect(html).toContain('<h2 id="h-小节">小节</h2>');
    expect(html).toContain('<h2 id="h-小节-2">小节</h2>');
  });

  it('表格包横向滚动容器，加粗/行内代码正常渲染', () => {
    const { html } = renderMarkdown('**加粗** `code`\n\n| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n');
    expect(html).toContain('<strong>加粗</strong>');
    expect(html).toContain('<code>code</code>');
    expect(html).toContain('<div class="tt-md-tablewrap"><table>');
  });

  it('代码块输出静态 pre/code + 语言标签 + 复制按钮，内容转义', () => {
    const { html } = renderMarkdown('```ts\nconst a = "<b>";\n```\n');
    expect(html).toContain('data-testid="md-codeblock"');
    expect(html).toContain('data-md-copy="1"');
    expect(html).toContain('data-md-lang="ts"');
    expect(html).toContain('class="language-ts"');
    expect(html).toContain('&lt;b&gt;');
    expect(html).not.toContain('<b>');
    // 不带语言的围栏也要识别
    const plain = renderMarkdown('```\nplain\n```\n').html;
    expect(plain).toContain('data-md-lang=""');
    expect(plain).toContain('<span>text</span>');
  });

  it('图片输出占位槽（主线程按文档路径解析），链接新窗口打开', () => {
    const { html } = renderMarkdown('![图](img/pic.png)\n\n[外链](https://example.com)\n');
    expect(html).toContain(
      '<span class="tt-md-imgslot" data-md-img="1" data-md-src="img/pic.png" data-md-alt="图"></span>',
    );
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('target="_blank"');
  });

  it('sanitize：原始 HTML 的 script / 事件属性被剥掉', () => {
    const { html } = renderMarkdown(
      '<script>alert(1)</script>\n\n<img src="https://x/a.png" onerror="alert(2)">\n\n[坏链](javascript:alert(3))\n',
    );
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('javascript:');
  });
});
