import { afterEach, describe, expect, it } from 'vitest';
import {
  DIR_TTL_MS,
  clearProject,
  readDir,
  readExpanded,
  resetTreeCache,
  writeDir,
  writeExpanded,
} from './treeCache';
import type { TreeNode } from '@ttfolio/shared';

const node = (path: string): TreeNode => ({ name: path, path, kind: 'file' }) as TreeNode;

afterEach(() => resetTreeCache());

describe('treeCache：会话级文件树缓存', () => {
  it('30 秒内命中同一目录', () => {
    writeDir('p1', 'docs', false, [node('docs/a.md')], 1_000);
    expect(readDir('p1', 'docs', false, 1_000 + DIR_TTL_MS - 1)).toEqual([node('docs/a.md')]);
  });

  it('超过 TTL 视为过期并清掉', () => {
    writeDir('p1', 'docs', false, [node('docs/a.md')], 1_000);
    expect(readDir('p1', 'docs', false, 1_000 + DIR_TTL_MS + 1)).toBeNull();
    // 过期后再次读取仍是 null（而不是复活）
    expect(readDir('p1', 'docs', false, 1_000 + DIR_TTL_MS + 5_000)).toBeNull();
  });

  it('项目、目录、是否显示忽略项三者互不串味', () => {
    const T = 1_000_000;
    writeDir('p1', '', false, [node('a')], T);
    writeDir('p1', '', true, [node('a'), node('node_modules')], T);
    writeDir('p2', '', false, [node('b')], T);
    expect(readDir('p1', '', false, T)).toHaveLength(1);
    expect(readDir('p1', '', true, T)).toHaveLength(2);
    expect(readDir('p2', '', false, T)).toEqual([node('b')]);
  });

  it('clearProject 只清该项目（展开状态保留）', () => {
    const T = 1_000_000;
    writeDir('p1', 'docs', false, [node('docs/a.md')], T);
    writeDir('p2', 'docs', false, [node('docs/b.md')], T);
    writeExpanded('p1', ['docs']);
    clearProject('p1');
    expect(readDir('p1', 'docs', false, T)).toBeNull();
    expect(readDir('p2', 'docs', false, T)).not.toBeNull();
    expect(readExpanded('p1')).toEqual(['docs']);
  });

  it('展开状态跨挂载保留，且按项目隔离', () => {
    writeExpanded('p1', ['docs', 'docs/sub']);
    expect(readExpanded('p1')).toEqual(['docs', 'docs/sub']);
    expect(readExpanded('p2')).toEqual([]);
  });
});
