/**
 * 媒体树与筛选叠加（T-164 / T-165）：纯函数，供 MediaTab / MediaTree / 单测共用。
 *
 * 可见集合唯一定义（T-165）：
 *   可见 = 目录范围（含子树） ∩ 类型 ∩ 主色 ∩ 找相似 ∧ 树搜索
 * 网格、计数、灯箱导航全部读同一份 computeVisibleMedia 结果，不允许各处再算一遍。
 * 颜色 / 找相似不收缩左树（树只按搜索过滤）。
 */
import type { MediaItem } from '@ttfolio/shared';
import { COLOR_FILTER_THRESHOLD } from './mediaDerivative';

export interface MediaDirNode {
  type: 'dir';
  /** 项目内相对目录（根为 ''） */
  path: string;
  /** 显示名（根为「全部媒体」） */
  name: string;
  /** 递归媒体文件数 */
  count: number;
  children: MediaTreeNode[];
}

export interface MediaFileNode {
  type: 'file';
  path: string;
  item: MediaItem;
}

export type MediaTreeNode = MediaDirNode | MediaFileNode;

export type MediaKindFilter = 'all' | 'image' | 'video' | 'audio';

export interface SimilarFilter {
  base: string;
  baseName: string;
  dist: Map<string, number>;
}

export interface VisibleFilterInput {
  items: MediaItem[];
  /** 目录范围：null / '' = 全部 */
  scope: string | null;
  kind: MediaKindFilter;
  color: string | null;
  similar: SimilarFilter | null;
  search: string;
}

export function basenameOfPath(rel: string): string {
  return rel.slice(rel.lastIndexOf('/') + 1);
}

export function dirnameOfPath(rel: string): string {
  const slash = rel.lastIndexOf('/');
  return slash < 0 ? '' : rel.slice(0, slash);
}

function compareName(a: string, b: string): number {
  return a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' });
}

interface MutableDir {
  path: string;
  name: string;
  count: number;
  dirs: Map<string, MutableDir>;
  files: MediaFileNode[];
}

/**
 * 由媒体清单聚合目录树：只保留至少含 1 个媒体文件的目录（剪枝），
 * 目录节点带递归计数，根节点显示「全部媒体（N）」。
 */
export function buildMediaTree(items: MediaItem[]): MediaDirNode {
  const root: MutableDir = { path: '', name: '全部媒体', count: 0, dirs: new Map(), files: [] };
  for (const item of items) {
    const segments = item.path.split('/');
    let cur = root;
    cur.count += 1;
    for (let i = 0; i < segments.length - 1; i += 1) {
      const seg = segments[i] ?? '';
      const childPath = cur.path === '' ? seg : `${cur.path}/${seg}`;
      let next = cur.dirs.get(seg);
      if (next === undefined) {
        next = { path: childPath, name: seg, count: 0, dirs: new Map(), files: [] };
        cur.dirs.set(seg, next);
      }
      next.count += 1;
      cur = next;
    }
    cur.files.push({ type: 'file', path: item.path, item });
  }
  return finalizeDir(root);
}

function finalizeDir(dir: MutableDir): MediaDirNode {
  const dirs = [...dir.dirs.values()].sort((a, b) => compareName(a.name, b.name)).map(finalizeDir);
  const files = dir.files.slice().sort((a, b) => compareName(basenameOfPath(a.path), basenameOfPath(b.path)));
  return { type: 'dir', path: dir.path, name: dir.name, count: dir.count, children: [...dirs, ...files] };
}

function matchesSearch(item: MediaItem, q: string): boolean {
  if (q === '') return true;
  const lower = q.toLowerCase();
  return item.path.toLowerCase().includes(lower);
}

/** 树搜索：对文件名与相对路径做不区分大小写的包含匹配，剪掉无命中的分支。 */
export function filterMediaTree(root: MediaDirNode, query: string): MediaDirNode {
  const q = query.trim();
  if (q === '') return root;
  const walk = (node: MediaDirNode): MediaDirNode => {
    const children: MediaTreeNode[] = [];
    let count = 0;
    for (const child of node.children) {
      if (child.type === 'file') {
        if (matchesSearch(child.item, q)) {
          children.push(child);
          count += 1;
        }
      } else {
        const filtered = walk(child);
        if (filtered.count > 0) {
          children.push(filtered);
          count += filtered.count;
        }
      }
    }
    return { ...node, count, children };
  };
  return walk(root);
}

/** 搜索命中时需要自动展开的目录集合（命中目录及其祖先；根不在集合里，恒展开）。 */
export function collectExpandedDirs(node: MediaDirNode, acc = new Set<string>()): Set<string> {
  for (const child of node.children) {
    if (child.type === 'dir') {
      if (child.path !== '') acc.add(child.path);
      collectExpandedDirs(child, acc);
    }
  }
  return acc;
}

/** 树中全部目录路径（用于折叠全部 / 清除搜索展开）。 */
export function collectAllDirPaths(node: MediaDirNode, acc = new Set<string>()): Set<string> {
  for (const child of node.children) {
    if (child.type === 'dir') {
      acc.add(child.path);
      collectAllDirPaths(child, acc);
    }
  }
  return acc;
}

/** 扁平化树里的文件（深度优先，目录内文件排在子目录之后，与树渲染顺序一致）；范围选用。 */
export function listTreeFiles(node: MediaDirNode, out: string[] = []): string[] {
  for (const child of node.children) {
    if (child.type === 'file') out.push(child.path);
    else listTreeFiles(child, out);
  }
  return out;
}

/** 目录节点是否仍在当前清单中（重新分析后目录消失 → 回退根）。 */
export function scopeExists(root: MediaDirNode, scope: string): boolean {
  if (scope === '') return true;
  for (const child of root.children) {
    if (child.type !== 'dir') continue;
    if (child.path === scope) return true;
    if (scope.startsWith(`${child.path}/`) && scopeExists(child, scope)) return true;
  }
  return false;
}

/** 目录范围：含子树。 */
export function filterByScope(items: MediaItem[], scope: string | null): MediaItem[] {
  if (scope === null || scope === '') return items;
  const prefix = `${scope}/`;
  return items.filter((m) => m.path.startsWith(prefix));
}

/**
 * 可见集合唯一实现（T-165）：范围 ∩ 类型 ∩ 主色 ∩ 找相似 ∧ 搜索。
 * 找相似命中时按汉明距离升序。
 */
export function computeVisibleMedia(input: VisibleFilterInput): MediaItem[] {
  let arr = filterByScope(input.items, input.scope);
  const q = input.search.trim();
  if (q !== '') arr = arr.filter((m) => matchesSearch(m, q));
  if (input.kind !== 'all') arr = arr.filter((m) => m.kind === input.kind);
  if (input.color !== null) {
    arr = arr.filter((m) => (m.colors?.[input.color ?? ''] ?? 0) >= COLOR_FILTER_THRESHOLD);
  }
  if (input.similar !== null) {
    const dist = input.similar.dist;
    arr = arr
      .filter((m) => dist.has(m.path))
      .sort((x, y) => (dist.get(x.path) ?? 99) - (dist.get(y.path) ?? 99));
  }
  return arr;
}

/** 已选条件 chip 描述（工具条下方条件行用）。 */
export interface FilterChip {
  key: 'scope' | 'kind' | 'color' | 'similar' | 'search';
  label: string;
}

const KIND_TEXT: Record<MediaKindFilter, string> = {
  all: '全部',
  image: '图片',
  video: '视频',
  audio: '音频',
};

export function describeColor(color: string, names: Array<{ id: string; name: string }>): string {
  return names.find((n) => n.id === color)?.name ?? color;
}

export function buildFilterChips(input: {
  scope: string | null;
  kind: MediaKindFilter;
  color: string | null;
  colorName: string;
  similar: SimilarFilter | null;
  search: string;
}): FilterChip[] {
  const chips: FilterChip[] = [];
  if (input.scope !== null && input.scope !== '') {
    chips.push({ key: 'scope', label: `目录：${input.scope}` });
  }
  if (input.kind !== 'all') chips.push({ key: 'kind', label: `类型：${KIND_TEXT[input.kind]}` });
  if (input.color !== null) chips.push({ key: 'color', label: `主色：${input.colorName}` });
  if (input.similar !== null) {
    chips.push({
      key: 'similar',
      label: `找相似：${input.similar.baseName}（${input.similar.dist.size} 张）`,
    });
  }
  if (input.search.trim() !== '') chips.push({ key: 'search', label: `搜索：${input.search.trim()}` });
  return chips;
}
