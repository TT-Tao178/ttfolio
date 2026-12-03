/**
 * 标签路由表（P0-2，2026-12-03）。
 *
 * 背景：原来 App.tsx 里是一条 10 个分支的三元链，加一个标签类型要同时改
 * store 的联合类型、PathBar 的标题、App 的分支三处，漏一处就是白屏
 * （历史上 git 提交标签就白过一次）。
 *
 * 这里把"哪个标签由哪个渲染器负责"抽成**有序**的纯数据，顺序即优先级，
 * 与旧三元链逐条等价。纯函数、不 import 任何组件，所以能被单测直接锁住顺序。
 */
import type { TabKind } from './store';

export interface TabLike {
  kind: TabKind;
  projectId: string | null;
  targetPath: string | null;
  subTab: string | null;
}

export type TabRouteId =
  | 'overview'
  | 'project'
  | 'rename'
  | 'trash'
  | 'activity'
  | 'compare'
  | 'doclib'
  | 'plugins'
  | 'settings'
  | 'git'
  | 'git-overview'
  | 'fallback';

export interface TabRoute {
  id: TabRouteId;
  match: (tab: TabLike) => boolean;
}

/**
 * 顺序敏感，改顺序等于改行为。两条历史怪癖必须保留：
 *  - project 只带 kind 不够，projectId 为 null 时要继续往下落到兜底；
 *  - `subTab === 'git-overview'` 与 kind 无关（早先是挂在任意标签上的开关）。
 */
export const TAB_ROUTES: readonly TabRoute[] = [
  { id: 'overview', match: (t) => t.kind === 'overview' },
  { id: 'project', match: (t) => t.kind === 'project' && t.projectId !== null },
  { id: 'rename', match: (t) => t.kind === 'rename' },
  { id: 'trash', match: (t) => t.kind === 'trash' },
  { id: 'activity', match: (t) => t.kind === 'activity' },
  { id: 'compare', match: (t) => t.kind === 'compare' },
  { id: 'doclib', match: (t) => t.kind === 'doclib' },
  { id: 'plugins', match: (t) => t.kind === 'plugins' },
  { id: 'settings', match: (t) => t.kind === 'settings' },
  { id: 'git', match: (t) => t.kind === 'git' && t.projectId !== null },
  { id: 'git-overview', match: (t) => t.subTab === 'git-overview' },
  { id: 'fallback', match: () => true },
];

/** 返回第一个命中的路由；`fallback` 保证永远有结果 */
export function firstMatch(tab: TabLike): TabRoute {
  const hit = TAB_ROUTES.find((r) => r.match(tab));
  // TAB_ROUTES 末位是 match: () => true，理论上不会落空；这里兜底只为类型收敛
  return hit ?? { id: 'fallback', match: () => true };
}
