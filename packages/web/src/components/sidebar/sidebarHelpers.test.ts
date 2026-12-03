import { describe, expect, it } from 'vitest';
import { viewTitle } from './sidebarHelpers';

describe('viewTitle：侧栏 key → 标签标题', () => {
  it('内置视图都有中文名（缺映射会显示成 recent 字面量）', () => {
    expect(viewTitle('all')).toBe('工作台总览');
    expect(viewTitle('recent')).toBe('最近打开');
    expect(viewTitle('pinned')).toBe('已固定');
    expect(viewTitle('stats')).toBe('项目统计');
  });

  it('智能视图（my-*）都有中文名', () => {
    for (const key of ['my-dirty', 'my-nodocs', 'my-noarch', 'my-unanalyzed', 'my-stale', 'my-archived']) {
      expect(viewTitle(key)).not.toBe(key);
    }
  });

  it('未知 key 原样返回（自定义视图按名字显示）', () => {
    expect(viewTitle('custom:01ABC')).toBe('custom:01ABC');
    expect(viewTitle('')).toBe('');
  });
});
