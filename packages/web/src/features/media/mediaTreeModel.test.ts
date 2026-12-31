import { describe, expect, it } from 'vitest';
import type { MediaItem } from '@ttfolio/shared';
import {
  buildFilterChips,
  buildMediaTree,
  collectAllDirPaths,
  collectExpandedDirs,
  computeVisibleMedia,
  filterByScope,
  filterMediaTree,
  listTreeFiles,
  scopeExists,
} from './mediaTreeModel';

function item(path: string, extra: Partial<MediaItem> = {}): MediaItem {
  const kind = path.endsWith('.mp4') ? 'video' : path.endsWith('.mp3') ? 'audio' : 'image';
  return {
    path,
    kind,
    bytes: 10,
    mtime: null,
    w: null,
    h: null,
    durationMs: null,
    hasAudio: null,
    animated: null,
    poster: null,
    phash: null,
    colors: null,
    ...extra,
  };
}

const ITEMS: MediaItem[] = [
  item('root.jpg', { colors: { '0': 0.5 } }),
  item('a/1.png', { colors: { '0': 0.1 } }),
  item('a/clip.mp4', { colors: { '0': 0.4 } }),
  item('a/b/2.mp4'),
  item('ab/other.png', { colors: { '0': 0.9 } }),
  item('a/sound.mp3'),
];

describe('buildMediaTree（聚合 / 剪枝 / 计数 / 排序）', () => {
  it('递归计数、目录在前文件在后、名称数字序', () => {
    const root = buildMediaTree(ITEMS);
    expect(root.path).toBe('');
    expect(root.name).toBe('全部媒体');
    expect(root.count).toBe(6);
    const topDirs = root.children.filter((c) => c.type === 'dir');
    expect(topDirs.map((d) => d.path)).toEqual(['a', 'ab']);
    const a = topDirs[0];
    if (a?.type !== 'dir') throw new Error('expected dir');
    expect(a.count).toBe(4);
    expect(a.children.map((c) => (c.type === 'dir' ? `dir:${c.path}` : `file:${c.path}`))).toEqual([
      'dir:a/b',
      'file:a/1.png',
      'file:a/clip.mp4',
      'file:a/sound.mp3',
    ]);
    const b = a.children[0];
    if (b?.type !== 'dir') throw new Error('expected dir');
    expect(b.count).toBe(1);
    // 根文件排在目录之后
    const last = root.children[root.children.length - 1];
    expect(last?.type).toBe('file');
    expect(last?.path).toBe('root.jpg');
  });

  it('空清单只返回空根', () => {
    const root = buildMediaTree([]);
    expect(root.count).toBe(0);
    expect(root.children).toEqual([]);
  });

  it('273 项建树 + 首次过滤 < 100ms（T-164 验收）', () => {
    const many: MediaItem[] = [];
    for (let i = 0; i < 273; i += 1) {
      many.push(item(`dir${i % 9}/sub${i % 3}/file_${String(i).padStart(3, '0')}.png`));
    }
    const t0 = performance.now();
    const root = buildMediaTree(many);
    const filtered = filterMediaTree(root, 'file_1');
    const dt = performance.now() - t0;
    expect(root.count).toBe(273);
    expect(filtered.count).toBeGreaterThan(0);
    expect(dt).toBeLessThan(100);
  });
});

describe('filterMediaTree（树搜索）', () => {
  it('按路径不区分大小写匹配，保留祖先并重算计数，命中目录可自动展开', () => {
    const root = buildMediaTree(ITEMS);
    const hit = filterMediaTree(root, 'CLIP');
    expect(hit.count).toBe(1);
    const a = hit.children.find((c) => c.type === 'dir');
    if (a?.type !== 'dir') throw new Error('expected dir');
    expect(a.path).toBe('a');
    expect(a.count).toBe(1);
    expect(a.children.map((c) => c.path)).toEqual(['a/clip.mp4']);
    // 搜索 'a' 命中整棵 a 子树（路径含 a）与 ab 与根文件 root.jpg? root.jpg 不含 a
    const hitA = filterMediaTree(root, 'a');
    expect(hitA.count).toBe(5);
    const expanded = collectExpandedDirs(hitA);
    expect(expanded.has('a')).toBe(true);
    expect(expanded.has('a/b')).toBe(true);
    // 0 结果
    expect(filterMediaTree(root, 'zzz').count).toBe(0);
    // 空白 = 原树
    expect(filterMediaTree(root, '  ').count).toBe(6);
  });

  it('collectAllDirPaths / listTreeFiles 覆盖全树且顺序稳定', () => {
    const root = buildMediaTree(ITEMS);
    expect([...collectAllDirPaths(root)].sort()).toEqual(['a', 'a/b', 'ab']);
    expect(listTreeFiles(root)).toEqual([
      'a/b/2.mp4',
      'a/1.png',
      'a/clip.mp4',
      'a/sound.mp3',
      'ab/other.png',
      'root.jpg',
    ]);
  });
});

describe('范围 / 可见集合（T-165 唯一口径）', () => {
  it('filterByScope 含子树且不误伤同前缀目录', () => {
    expect(filterByScope(ITEMS, 'a').map((m) => m.path)).toEqual([
      'a/1.png',
      'a/clip.mp4',
      'a/b/2.mp4',
      'a/sound.mp3',
    ]);
    expect(filterByScope(ITEMS, null)).toHaveLength(6);
    expect(filterByScope(ITEMS, '')).toHaveLength(6);
    expect(filterByScope(ITEMS, 'ab').map((m) => m.path)).toEqual(['ab/other.png']);
  });

  it('scopeExists 判断重分析后目录是否还在', () => {
    const root = buildMediaTree(ITEMS);
    expect(scopeExists(root, 'a')).toBe(true);
    expect(scopeExists(root, 'a/b')).toBe(true);
    expect(scopeExists(root, 'gone')).toBe(false);
    expect(scopeExists(root, '')).toBe(true);
  });

  it('范围 ∩ 类型 ∩ 主色 ∩ 搜索 逐层叠加，找相似按距离排序', () => {
    const scopeKindColor = computeVisibleMedia({
      items: ITEMS,
      scope: 'a',
      kind: 'image',
      color: '0',
      similar: null,
      search: '',
    }).map((m) => m.path);
    // a 下图片：1.png(色 0.1 不达 25%)、clip.mp4(视频)；只有…没有图片命中
    expect(scopeKindColor).toEqual([]);
    const colorHits = computeVisibleMedia({
      items: ITEMS,
      scope: null,
      kind: 'all',
      color: '0',
      similar: null,
      search: '',
    }).map((m) => m.path);
    expect(colorHits).toEqual(['root.jpg', 'a/clip.mp4', 'ab/other.png']);
    const withScope = computeVisibleMedia({
      items: ITEMS,
      scope: 'a',
      kind: 'all',
      color: '0',
      similar: null,
      search: '',
    }).map((m) => m.path);
    expect(withScope).toEqual(['a/clip.mp4']);
    const withSearch = computeVisibleMedia({
      items: ITEMS,
      scope: null,
      kind: 'all',
      color: '0',
      similar: null,
      search: 'mp',
    }).map((m) => m.path);
    expect(withSearch).toEqual(['a/clip.mp4']);
    const similar = {
      base: 'root.jpg',
      baseName: 'root.jpg',
      dist: new Map([
        ['ab/other.png', 8],
        ['a/clip.mp4', 2],
      ]),
    };
    const sorted = computeVisibleMedia({
      items: ITEMS,
      scope: null,
      kind: 'all',
      color: null,
      similar,
      search: '',
    }).map((m) => m.path);
    expect(sorted).toEqual(['a/clip.mp4', 'ab/other.png']);
  });

  it('buildFilterChips 逐项生成可关条件，无筛选为空', () => {
    expect(
      buildFilterChips({ scope: null, kind: 'all', color: null, colorName: '', similar: null, search: '' }),
    ).toEqual([]);
    const chips = buildFilterChips({
      scope: 'a/b',
      kind: 'video',
      color: '0',
      colorName: '红',
      similar: null,
      search: 'clip',
    });
    expect(chips.map((c) => `${c.key}:${c.label}`)).toEqual([
      'scope:目录：a/b',
      'kind:类型：视频',
      'color:主色：红',
      'search:搜索：clip',
    ]);
  });
});
