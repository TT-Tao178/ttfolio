import { describe, expect, it } from 'vitest';
import { buildRenameDeepLink, parseRenameDeepLink } from './renameDeepLink';

describe('renameDeepLink 深链（FR-17.1）', () => {
  it('build → parse 往返，中文目录与已选项都能还原', () => {
    const link = buildRenameDeepLink('dir', '文档/设计', ['稿 1.md', '稿,2.md']);
    expect(link).toContain('kind=folder');
    const back = parseRenameDeepLink(link);
    expect(back).toEqual({ kind: 'dir', dir: '文档/设计', select: ['稿 1.md', '稿,2.md'] });
  });

  it('没有 select 时为空数组；非法 kind 落到 file', () => {
    expect(parseRenameDeepLink('?kind=file&dir=docs')).toEqual({ kind: 'file', dir: 'docs', select: [] });
    expect(parseRenameDeepLink('kind=weird&dir=x')).toEqual({ kind: 'file', dir: 'x', select: [] });
  });

  it('不是深链形式返回 null（调用方按旧约定把 raw 当目录）', () => {
    expect(parseRenameDeepLink('docs/子目录')).toBeNull();
    expect(parseRenameDeepLink('')).toBeNull();
    expect(parseRenameDeepLink(null)).toBeNull();
  });
});
