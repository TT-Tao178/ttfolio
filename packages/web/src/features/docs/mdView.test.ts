/** mdView 纯函数锚点（T-171 标题/大纲、T-172 图片路径解析）。 */
import { describe, expect, it } from 'vitest';
import {
  createHeadingSlugger,
  mdLineOffset,
  parseMdHeadings,
  plainHeadingText,
  resolveMdImage,
  slugifyHeading,
} from './mdView';

describe('标题 slug 与大纲解析（T-171）', () => {
  it('slugifyHeading：保留中英文数字，标点折叠为连字符', () => {
    expect(slugifyHeading('1. 文档页签：默认查看，编辑可选')).toBe('h-1-文档页签-默认查看-编辑可选');
    expect(slugifyHeading('Hello World')).toBe('h-hello-world');
    expect(slugifyHeading('  ')).toBe('h-section');
  });

  it('createHeadingSlugger：重名标题依次加 -2 / -3', () => {
    const slug = createHeadingSlugger();
    expect(slug('小节')).toBe('h-小节');
    expect(slug('小节')).toBe('h-小节-2');
    expect(slug('小节')).toBe('h-小节-3');
    expect(slug('别的小节')).toBe('h-别的小节');
  });

  it('plainHeadingText：去掉加粗/行内代码/链接/图片', () => {
    expect(plainHeadingText('**重点** 与 `code`')).toBe('重点 与 code');
    expect(plainHeadingText('[链接](a.md) 后')).toBe('链接 后');
    expect(plainHeadingText('![图](a.png) 标题')).toBe('图 标题');
  });

  it('parseMdHeadings：h1~h4、行号、去重，跳过围栏代码块里的 #', () => {
    const md = [
      '# 标题一',
      '',
      '```md',
      '## 代码块里的井号不算',
      '```',
      '',
      '## 第二节',
      '### 第三节',
      '#### 第四节',
      '##### 五级不算',
      '## 第二节',
      '~~~',
      '## 另一个围栏里的',
      '~~~',
    ].join('\n');
    const hs = parseMdHeadings(md);
    expect(hs.map((h) => [h.level, h.text, h.line, h.id])).toEqual([
      [1, '标题一', 0, 'h-标题一'],
      [2, '第二节', 6, 'h-第二节'],
      [3, '第三节', 7, 'h-第三节'],
      [4, '第四节', 8, 'h-第四节'],
      [2, '第二节', 10, 'h-第二节-2'],
    ]);
  });

  it('mdLineOffset：返回目标行首字符偏移', () => {
    const md = 'aaa\nbbb\nccc';
    expect(mdLineOffset(md, 0)).toBe(0);
    expect(mdLineOffset(md, 1)).toBe(4);
    expect(mdLineOffset(md, 2)).toBe(8);
    expect(mdLineOffset(md, 99)).toBe(md.length);
  });
});

describe('md 图片路径解析（T-172）', () => {
  const project = (src: string, docPath: string): ReturnType<typeof resolveMdImage> =>
    resolveMdImage(src, docPath, { mounted: false });

  it('项目内：同目录 / 上级目录 / ./ / 根目录', () => {
    expect(project('img/a.png', 'docs/readme.md')).toEqual({ kind: 'project', rel: 'docs/img/a.png' });
    expect(project('../assets/b.png', 'docs/sub/readme.md')).toEqual({
      kind: 'project',
      rel: 'docs/assets/b.png',
    });
    expect(project('./a.png', 'docs/readme.md')).toEqual({ kind: 'project', rel: 'docs/a.png' });
    expect(project('pic.png', 'README.md')).toEqual({ kind: 'project', rel: 'pic.png' });
    expect(project('img\\a.png', 'docs/readme.md')).toEqual({ kind: 'project', rel: 'docs/img/a.png' });
  });

  it('中文与 URL 编码（%20 等）先解码再拼路径', () => {
    expect(project('%E5%9B%BE%E7%89%87/%E6%B5%8B%E8%AF%95%201.png', 'docs/readme.md')).toEqual({
      kind: 'project',
      rel: 'docs/图片/测试 1.png',
    });
    expect(project('图 1.png', 'docs/readme.md')).toEqual({ kind: 'project', rel: 'docs/图 1.png' });
  });

  it('越出项目根：invalid escaped', () => {
    expect(project('../../../etc/x.png', 'docs/sub/readme.md')).toEqual({
      kind: 'invalid',
      reason: 'escaped',
    });
    expect(project('..', 'docs/readme.md')).toEqual({ kind: 'invalid', reason: 'escaped' });
  });

  it('绝对路径 / 盘符 / 危险协议 / 空：invalid', () => {
    expect(project('/etc/passwd', 'docs/readme.md')).toEqual({ kind: 'invalid', reason: 'absolute' });
    expect(project('C:\\secret\\x.png', 'docs/readme.md')).toEqual({
      kind: 'invalid',
      reason: 'protocol',
    });
    expect(project('file:///C:/x.png', 'docs/readme.md')).toEqual({
      kind: 'invalid',
      reason: 'protocol',
    });
    expect(project('', 'docs/readme.md')).toEqual({ kind: 'invalid', reason: 'empty' });
    expect(project('#frag', 'docs/readme.md')).toEqual({ kind: 'invalid', reason: 'empty' });
  });

  it('外链与 data:image 单独分类（外链不自动加载）', () => {
    expect(project('https://example.com/a.png', 'docs/readme.md')).toEqual({
      kind: 'external',
      url: 'https://example.com/a.png',
    });
    expect(project('//cdn.example.com/a.png', 'docs/readme.md')).toEqual({
      kind: 'external',
      url: 'https://cdn.example.com/a.png',
    });
    expect(project('data:image/png;base64,AAAA', 'docs/readme.md')).toEqual({
      kind: 'data',
      url: 'data:image/png;base64,AAAA',
    });
  });

  it('挂载文档：按 md 所在目录解析为绝对路径，越出盘符根拒绝', () => {
    const mounted = (src: string, docPath: string): ReturnType<typeof resolveMdImage> =>
      resolveMdImage(src, docPath, { mounted: true });
    expect(mounted('img/a.png', 'C:\\docs\\readme.md')).toEqual({
      kind: 'mount',
      path: 'C:/docs/img/a.png',
    });
    expect(mounted('../a.png', 'C:\\docs\\sub\\readme.md')).toEqual({
      kind: 'mount',
      path: 'C:/docs/a.png',
    });
    expect(mounted('../../../../x.png', 'C:\\docs\\readme.md')).toEqual({
      kind: 'invalid',
      reason: 'escaped',
    });
    expect(mounted('https://example.com/a.png', 'C:\\docs\\readme.md')).toEqual({
      kind: 'external',
      url: 'https://example.com/a.png',
    });
  });

  it('mdLineOffset：CRLF / CR 换行与 LF 计算结果一致（CodeMirror 文档内换行按 1 字符计）', () => {
    const lf = ['a', 'bb', 'ccc'].join('\n');
    expect(mdLineOffset(lf, 1)).toBe(2);
    expect(mdLineOffset(lf, 2)).toBe(5);
    expect(mdLineOffset('a\r\nbb\r\nccc', 2)).toBe(5);
    expect(mdLineOffset('a\rbb\rccc', 2)).toBe(5);
    expect(mdLineOffset(lf, 99)).toBe(lf.length);
  });
});
