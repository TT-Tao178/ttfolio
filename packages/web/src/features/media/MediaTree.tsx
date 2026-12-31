/**
 * 媒体资源树（T-164）：只列媒体文件的左栏目录树。
 * - 目录 = 设范围（含子树，再点一次清除）；文件 = 开灯箱并定位（树内高亮并自动展开）。
 * - 顶部工具条：搜索文件名（命中自动展开）、折叠/展开全部、清除范围。
 * - 键盘：↑↓ 移动、← 折叠或回父级、→ 展开或进子级、Home/End、Enter 打开/切范围。
 * - 多选模式（T-170）：文件行带复选，点击行切换选中（Ctrl/⌘ 单个、Shift 范围）。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Tooltip } from 'antd';
import {
  CaretDownOutlined,
  CaretRightOutlined,
  CloseOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  NodeCollapseOutlined,
  NodeExpandOutlined,
  PictureOutlined,
  SearchOutlined,
  SoundOutlined,
  VideoCameraOutlined,
} from '@ant-design/icons';
import type { MediaItem } from '@ttfolio/shared';
import {
  buildMediaTree,
  collectAllDirPaths,
  collectExpandedDirs,
  filterMediaTree,
  type MediaDirNode,
  type MediaFileNode,
} from './mediaTreeModel';
import { isAnimatedImage } from './mediaHelpers';

interface FlatRow {
  key: string;
  type: 'dir' | 'file';
  depth: number;
  dir?: MediaDirNode;
  file?: MediaFileNode;
  parentDir: string | null;
}

export interface MediaTreeProps {
  projectId: string;
  /** 全量媒体清单（不做类型/主色/找相似筛选；树只按搜索过滤） */
  items: MediaItem[];
  scope: string | null;
  onScopeChange: (next: string | null) => void;
  search: string;
  onSearchChange: (next: string) => void;
  /** 灯箱当前文件（树中高亮并展开） */
  activePath: string | null;
  onOpenFile: (item: MediaItem) => void;
  /** 多选模式（T-170） */
  multiMode: boolean;
  selectedPaths: Set<string>;
  onToggleSelectFile: (path: string, mods: { ctrl: boolean; shift: boolean }) => void;
  /** 颜色 / 找相似筛选提示（不收缩树，只在树顶提示一行） */
  filterHint: string | null;
}

function flattenRows(root: MediaDirNode, expanded: Set<string>): FlatRow[] {
  const rows: FlatRow[] = [{ key: 'dir:', type: 'dir', depth: 0, dir: root, parentDir: null }];
  const walk = (node: MediaDirNode, depth: number): void => {
    for (const child of node.children) {
      if (child.type === 'dir') {
        rows.push({ key: `dir:${child.path}`, type: 'dir', depth, dir: child, parentDir: node.path });
        if (expanded.has(child.path)) walk(child, depth + 1);
      } else {
        rows.push({
          key: `file:${child.path}`,
          type: 'file',
          depth,
          file: child,
          parentDir: node.path,
        });
      }
    }
  };
  walk(root, 1);
  return rows;
}

function kindIcon(item: MediaItem): React.JSX.Element {
  const style = { fontSize: 13, opacity: 0.72, flexShrink: 0 };
  if (item.kind === 'video') return <VideoCameraOutlined style={style} />;
  if (item.kind === 'audio') return <SoundOutlined style={style} />;
  return <PictureOutlined style={style} />;
}

export function MediaTree({
  projectId,
  items,
  scope,
  onScopeChange,
  search,
  onSearchChange,
  activePath,
  onOpenFile,
  multiMode,
  selectedPaths,
  onToggleSelectFile,
  filterHint,
}: MediaTreeProps): React.JSX.Element {
  const root = useMemo(() => buildMediaTree(items), [items]);
  const query = search.trim();
  const displayTree = useMemo(() => filterMediaTree(root, query), [root, query]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [activeKey, setActiveKey] = useState<string>(() => (scope === null ? 'dir:' : `dir:${scope}`));
  const listRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const seenDirsRef = useRef<Set<string>>(new Set());
  const seenProjectRef = useRef<string | null>(null);

  // 新建树：项目切换时全部展开；后续重分析新增目录自动展开（已折叠的保持折叠）
  useEffect(() => {
    const all = collectAllDirPaths(root);
    if (seenProjectRef.current !== projectId) {
      seenProjectRef.current = projectId;
      seenDirsRef.current = new Set(all);
      setExpanded(new Set(all));
      return;
    }
    const fresh: string[] = [];
    for (const d of all) {
      if (!seenDirsRef.current.has(d)) fresh.push(d);
    }
    if (fresh.length === 0) return;
    for (const d of fresh) seenDirsRef.current.add(d);
    setExpanded((prev) => new Set([...prev, ...fresh]));
  }, [root, projectId]);

  // 搜索命中自动展开
  useEffect(() => {
    if (query === '') return;
    const dirs = collectExpandedDirs(displayTree);
    if (dirs.size === 0) return;
    setExpanded((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const d of dirs) {
        if (!next.has(d)) {
          next.add(d);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [query, displayTree]);

  // 灯箱当前文件：树中高亮 + 自动展开祖先目录
  useEffect(() => {
    if (activePath === null) return;
    const parts = activePath.split('/');
    const ancestors: string[] = [];
    for (let i = 1; i < parts.length; i += 1) ancestors.push(parts.slice(0, i).join('/'));
    if (ancestors.length > 0) {
      setExpanded((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const d of ancestors) {
          if (!next.has(d)) {
            next.add(d);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
    setActiveKey(`file:${activePath}`);
  }, [activePath]);

  const rows = useMemo(() => flattenRows(displayTree, expanded), [displayTree, expanded]);
  const rowIndex = useMemo(() => {
    const m = new Map<string, number>();
    rows.forEach((r, i) => m.set(r.key, i));
    return m;
  }, [rows]);

  // 键盘活动行滚动可见
  useEffect(() => {
    const el = rowRefs.current.get(activeKey);
    if (el !== undefined) el.scrollIntoView({ block: 'nearest' });
  }, [activeKey, rows]);

  const allDirs = useMemo(() => collectAllDirPaths(displayTree), [displayTree]);
  const allExpanded = allDirs.size > 0 && [...allDirs].every((d) => expanded.has(d));

  const toggleAll = (): void => {
    if (allExpanded) setExpanded(new Set());
    else setExpanded(new Set(allDirs));
  };

  const moveActive = (delta: number): void => {
    const idx = rowIndex.get(activeKey) ?? -1;
    const next = rows[Math.min(rows.length - 1, Math.max(0, idx + delta))];
    if (next !== undefined) setActiveKey(next.key);
  };

  const activateRow = (row: FlatRow, toggleScope: boolean): void => {
    if (row.type === 'dir' && row.dir !== undefined) {
      const path = row.dir.path;
      if (toggleScope) {
        if (path === '') onScopeChange(null);
        else onScopeChange(scope === path ? null : path);
      }
      setExpanded((prev) => {
        if (path === '') return prev;
        const next = new Set(prev);
        if (next.has(path)) next.delete(path);
        else next.add(path);
        return next;
      });
    } else if (row.file !== undefined) {
      onOpenFile(row.file.item);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const row = rows.find((r) => r.key === activeKey);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      moveActive(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      moveActive(-1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      const first = rows[0];
      if (first !== undefined) setActiveKey(first.key);
    } else if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      const last = rows[rows.length - 1];
      if (last !== undefined) setActiveKey(last.key);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      if (row === undefined) return;
      if (row.type === 'dir' && row.dir !== undefined) {
        const path = row.dir.path;
        if (path !== '' && expanded.has(path)) {
          setExpanded((prev) => {
            const next = new Set(prev);
            next.delete(path);
            return next;
          });
        } else if (row.parentDir !== null) {
          setActiveKey(`dir:${row.parentDir}`);
        }
      } else if (row.parentDir !== null) {
        setActiveKey(`dir:${row.parentDir}`);
      }
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      if (row === undefined || row.type !== 'dir' || row.dir === undefined) return;
      const path = row.dir.path;
      if (path === '') return;
      if (!expanded.has(path)) {
        setExpanded((prev) => new Set([...prev, path]));
      } else {
        const idx = rowIndex.get(row.key) ?? -1;
        const next = rows[idx + 1];
        if (next !== undefined && next.depth > row.depth) setActiveKey(next.key);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (row !== undefined) activateRow(row, true);
    }
  };

  const onRowClick = (row: FlatRow, e: React.MouseEvent): void => {
    setActiveKey(row.key);
    if (row.type === 'dir' && row.dir !== undefined) {
      onScopeChange(row.dir.path === '' ? null : scope === row.dir.path ? null : row.dir.path);
      return;
    }
    if (row.file !== undefined) {
      if (multiMode) {
        onToggleSelectFile(row.file.path, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
      } else {
        onOpenFile(row.file.item);
      }
    }
  };

  const toggleExpand = (path: string, e: React.MouseEvent): void => {
    e.stopPropagation();
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  return (
    <div
      className="tt-mtree"
      data-testid="media-tree"
      style={{ height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 }}
    >
      <div className="tt-mtree-tools">
        <Input
          size="small"
          allowClear
          prefix={<SearchOutlined style={{ opacity: 0.5 }} />}
          placeholder="搜索文件名"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          data-testid="media-tree-search"
        />
        <Tooltip title={allExpanded ? '折叠全部' : '展开全部'}>
          <Button
            size="small"
            type="text"
            aria-label={allExpanded ? '折叠全部' : '展开全部'}
            icon={allExpanded ? <NodeCollapseOutlined /> : <NodeExpandOutlined />}
            onClick={toggleAll}
            data-testid="media-tree-expand-toggle"
          />
        </Tooltip>
        <Tooltip title="清除目录范围">
          <Button
            size="small"
            type="text"
            aria-label="清除目录范围"
            icon={<CloseOutlined />}
            disabled={scope === null}
            onClick={() => onScopeChange(null)}
            data-testid="media-tree-clear-scope"
          />
        </Tooltip>
      </div>
      {filterHint !== null && filterHint !== '' && (
        <div className="tt-mtree-hint" data-testid="media-tree-filter-hint">
          {filterHint}
        </div>
      )}
      <div
        ref={listRef}
        className="tt-mtree-list"
        role="tree"
        tabIndex={0}
        aria-label="媒体资源树"
        onKeyDown={onKeyDown}
        data-testid="media-tree-list"
      >
        {query !== '' && displayTree.count === 0 ? (
          <div className="tt-mtree-empty" data-testid="media-tree-empty">
            没有匹配的媒体文件
          </div>
        ) : (
          rows.map((row) => {
            if (row.type === 'dir' && row.dir !== undefined) {
              const dir = row.dir;
              const isRoot = dir.path === '';
              const isOpen = isRoot || expanded.has(dir.path);
              const isScoped = isRoot ? scope === null : scope === dir.path;
              return (
                <div
                  key={row.key}
                  ref={(el) => {
                    if (el !== null) rowRefs.current.set(row.key, el);
                    else rowRefs.current.delete(row.key);
                  }}
                  role="treeitem"
                  aria-expanded={isRoot ? true : isOpen}
                  aria-selected={isScoped}
                  tabIndex={-1}
                  className={`tt-mtree-row tt-mtree-dir${isScoped ? ' is-scope' : ''}${
                    activeKey === row.key ? ' is-active' : ''
                  }`}
                  style={{ paddingLeft: 6 + row.depth * 12 }}
                  onClick={(e) => onRowClick(row, e)}
                  data-testid="media-tree-dir"
                  data-path={dir.path}
                >
                  {isRoot ? (
                    <span className="tt-mtree-caret" />
                  ) : (
                    <span
                      className="tt-mtree-caret"
                      onClick={(e) => toggleExpand(dir.path, e)}
                      data-testid="media-tree-caret"
                    >
                      {isOpen ? <CaretDownOutlined /> : <CaretRightOutlined />}
                    </span>
                  )}
                  {isRoot || isOpen ? (
                    <FolderOpenOutlined className="tt-mtree-icon" />
                  ) : (
                    <FolderOutlined className="tt-mtree-icon" />
                  )}
                  <span className="tt-mtree-name tt-ellipsis" title={isRoot ? '全部媒体' : dir.path}>
                    {dir.name}
                  </span>
                  <span className="tt-mtree-count">{dir.count}</span>
                </div>
              );
            }
            const file = row.file;
            if (file === undefined) return null;
            const item = file.item;
            const isCurrent = activePath === item.path;
            return (
              <div
                key={row.key}
                ref={(el) => {
                  if (el !== null) rowRefs.current.set(row.key, el);
                  else rowRefs.current.delete(row.key);
                }}
                role="treeitem"
                aria-selected={isCurrent}
                tabIndex={-1}
                className={`tt-mtree-row tt-mtree-file${isCurrent ? ' is-lightbox' : ''}${
                  activeKey === row.key ? ' is-active' : ''
                }`}
                style={{ paddingLeft: 20 + row.depth * 12 }}
                onClick={(e) => onRowClick(row, e)}
                data-testid="media-tree-file"
                data-path={item.path}
              >
                {multiMode && (
                  <input
                    type="checkbox"
                    className="tt-mtree-check"
                    checked={selectedPaths.has(item.path)}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) =>
                      onToggleSelectFile(item.path, {
                        ctrl: false,
                        shift: (e.nativeEvent as MouseEvent).shiftKey === true,
                      })
                    }
                    aria-label={`选择 ${item.path}`}
                  />
                )}
                {kindIcon(item)}
                <span className="tt-mtree-name tt-ellipsis" title={item.path}>
                  {item.path.slice(item.path.lastIndexOf('/') + 1)}
                </span>
                {isAnimatedImage(item) && <span className="tt-mtree-gif">GIF</span>}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
