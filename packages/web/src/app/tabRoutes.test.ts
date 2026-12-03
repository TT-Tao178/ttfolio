import { describe, expect, it } from 'vitest';
import { firstMatch, type TabLike } from './tabRoutes';

/** 造一个标签位置；默认给 overview，按需覆盖 */
const tab = (patch: Partial<TabLike>): TabLike => ({
  kind: 'overview',
  projectId: null,
  targetPath: null,
  subTab: null,
  ...patch,
});

describe('firstMatch：标签路由优先级', () => {
  it('概览与项目（带 id）', () => {
    expect(firstMatch(tab({ kind: 'overview' })).id).toBe('overview');
    expect(firstMatch(tab({ kind: 'project', projectId: 'P1' })).id).toBe('project');
  });

  it('project 缺 projectId 时不命中，落到兜底', () => {
    // 旧三元链的行为：kind 是 project 但没 id 会一路落空 → 兜底页
    expect(firstMatch(tab({ kind: 'project', projectId: null })).id).toBe('fallback');
  });

  it('独立的简单页面各归各', () => {
    for (const kind of ['rename', 'trash', 'activity', 'compare', 'doclib', 'plugins', 'settings'] as const) {
      expect(firstMatch(tab({ kind })).id).toBe(kind);
    }
  });

  it('git 标签需要 projectId', () => {
    expect(firstMatch(tab({ kind: 'git', projectId: 'P1' })).id).toBe('git');
    expect(firstMatch(tab({ kind: 'git', projectId: null })).id).toBe('fallback');
  });

  it('git + subTab=commit 仍归 git 路由（由渲染器再分叉）', () => {
    const hit = firstMatch(tab({ kind: 'git', projectId: 'P1', subTab: 'commit', targetPath: 'abc123' }));
    expect(hit.id).toBe('git');
  });

  it('git-overview 与 kind 无关（历史行为，必须保留）', () => {
    expect(firstMatch(tab({ kind: 'search', subTab: 'git-overview' })).id).toBe('git-overview');
    expect(firstMatch(tab({ kind: 'image', subTab: 'git-overview' })).id).toBe('git-overview');
  });

  it('显式页面优先于 git-overview', () => {
    // settings 在路由表里排在 git-overview 之前，所以带 git-overview 的 settings 仍走设置页
    expect(firstMatch(tab({ kind: 'settings', subTab: 'git-overview' })).id).toBe('settings');
    expect(firstMatch(tab({ kind: 'project', projectId: 'P1', subTab: 'git-overview' })).id).toBe('project');
  });

  it('旧会话残留的未知 kind 落到兜底', () => {
    for (const kind of ['file', 'image', 'doc', 'archive', 'search'] as const) {
      expect(firstMatch(tab({ kind })).id).toBe('fallback');
    }
  });
});
