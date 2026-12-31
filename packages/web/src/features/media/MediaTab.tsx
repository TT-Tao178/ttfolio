/**
 * 媒体页签（FR-13.5 / T-099 + T-164~T-170）：
 * - 左侧媒体资源树（只列媒体文件）设目录范围 / 搜索 / 开灯箱定位；多选模式同步勾选；
 * - 工具条三区化（T-169）：筛选 / 视图；已选条件 chips；颜色 Popover；
 * - 可见集合唯一口径 visibleMedia = 范围 ∩ 类型 ∩ 主色 ∩ 找相似 ∧ 搜索；
 * - 虚拟化网格 + MediaCard（双行文件名 / 悬停预览 / 长片规则 / 音频卡片）；
 * - 灯箱状态机（Lightbox + useMediaPlayer）；
 * - 多选 + 底部批量条（复制路径 / 移动到… / 删除进回收站 / 导出清单）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import { App, Button, Dropdown, Empty, Spin, Tag } from 'antd';
import type { MenuProps } from 'antd';
import { api, rawUrl } from '@/lib/api';
import { useAppStore } from '@/app/store';
import { useSettings } from '@/app/settings';
import type { MediaItem, ProjectDetail } from '@ttfolio/shared';
import {
  DEFAULT_MEDIA_VIEW,
  MEDIA_VIEW_KEY,
  groupByFolder,
  layoutGeometry,
  parseMediaView,
  type MediaViewPrefs,
} from './mediaHelpers';
import {
  buildFilterChips,
  buildMediaTree,
  computeVisibleMedia,
  describeColor,
  filterMediaTree,
  listTreeFiles,
  scopeExists,
  type MediaKindFilter,
  type SimilarFilter,
} from './mediaTreeModel';
import { useThumbQueue } from './useThumbQueue';
import { Lightbox } from './Lightbox';
import { MediaCard, stopAllCardPreviews, usePrefersReducedMotion } from './MediaCard';
import { MediaToolbar } from './MediaToolbar';
import { MediaTree } from './MediaTree';
import { PaneSplit } from '@/components/PaneSplit';
import { MoveCopyModal } from '@/features/files/MoveCopyModal';
import { COLOR_BUCKETS, COLOR_FILTER_THRESHOLD, computeDerivative, hammingDistance } from './mediaDerivative';
import { useContentTicket } from '@/lib/contentTicket';

interface Row {
  type: 'header' | 'cells';
  dir: string;
  count?: number;
  items?: MediaItem[];
}

/** 切页签保留范围/搜索/类型/主色；换项目（MediaTab remount，projectId 不同）重置。 */
interface MediaSessionState {
  projectId: string;
  scope: string | null;
  search: string;
  kind: MediaKindFilter;
  color: string | null;
}
let mediaSession: MediaSessionState | null = null;

function readViewPrefs(): MediaViewPrefs {
  try {
    return parseMediaView(localStorage.getItem(MEDIA_VIEW_KEY));
  } catch {
    return DEFAULT_MEDIA_VIEW;
  }
}

function csvCell(v: string | number | boolean | null): string {
  const s = v === null ? '' : String(v);
  return `"${s.replace(/"/g, '""')}"`;
}

export function MediaTab({ projectId }: { projectId: string }): React.JSX.Element {
  // T-148：内容端口票据（图片/缩略图/封面 URL 都靠它带上 ctoken）
  useContentTicket(projectId);
  const { message, modal } = App.useApp();
  const queryClient = useQueryClient();
  const { settings } = useSettings();
  const shortMaxSec = Number.isFinite(settings.mediaShortMaxSec) ? settings.mediaShortMaxSec : 10;
  const reducedMotion = usePrefersReducedMotion();

  const session = mediaSession !== null && mediaSession.projectId === projectId ? mediaSession : null;
  const [kindFilter, setKindFilter] = useState<MediaKindFilter>(session?.kind ?? 'all');
  const [view, setView] = useState<MediaViewPrefs>(readViewPrefs);
  const [isFull, setIsFull] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [lightboxExtra, setLightboxExtra] = useState<MediaItem | null>(null);
  const [colorFilter, setColorFilter] = useState<string | null>(session?.color ?? null);
  const [similar, setSimilar] = useState<SimilarFilter | null>(null);
  const [findingSimilar, setFindingSimilar] = useState(false);
  const [scope, setScope] = useState<string | null>(session?.scope ?? null);
  const [search, setSearch] = useState(session?.search ?? '');
  const [treeOpen, setTreeOpen] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 1100,
  );
  const [multiMode, setMultiMode] = useState(false);
  const [selectedList, setSelectedList] = useState<string[]>([]);
  const anchorRef = useRef<string | null>(null);
  const [mcTarget, setMcTarget] = useState<{ items: string[]; mode: 'move' } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);

  useEffect(() => {
    mediaSession = { projectId, scope, search, kind: kindFilter, color: colorFilter };
  }, [projectId, scope, search, kindFilter, colorFilter]);

  useEffect(() => {
    try {
      localStorage.setItem(MEDIA_VIEW_KEY, JSON.stringify(view));
    } catch {
      /* 存储不可用不影响浏览 */
    }
  }, [view]);

  // 窄于 1100px 默认收起左树（用户仍可用工具条最左按钮手动展开）
  useEffect(() => {
    const onResize = (): void => {
      if (window.innerWidth < 1100) setTreeOpen(false);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // F11 全屏（与文档级一致）
  const toggleFull = (): void => {
    if (document.fullscreenElement !== null) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => {});
  };
  useEffect(() => {
    const onFsChange = (): void => setIsFull(document.fullscreenElement !== null);
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'F11') {
        e.preventDefault();
        toggleFull();
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const mediaQuery = useQuery({
    queryKey: ['media', projectId],
    queryFn: () => api.get<MediaItem[]>(`/api/projects/${projectId}/media`),
  });
  const { data: detail } = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => api.get<ProjectDetail>(`/api/projects/${projectId}`),
  });
  const allItems = useMemo(() => mediaQuery.data ?? [], [mediaQuery.data]);

  // ---- FR-15.4 / T-145：派生数据渐进回填（全量清单上算） ----
  const [derivatives, setDerivatives] = useState<Map<string, MediaItem>>(new Map());
  // 回填完成后的再评估信号：不能用 new Map(prev) 顶替（会改 mergedAll 身份，引发整页无谓重算）
  const [backfillTick, setBackfillTick] = useState(0);
  const mergedAll = useMemo(() => allItems.map((m) => derivatives.get(m.path) ?? m), [allItems, derivatives]);
  const inflightRef = useRef<Set<string>>(new Set());
  const failedRef = useRef<Set<string>>(new Set());
  const dirPath = detail?.dirPath ?? '';
  useEffect(() => {
    if (!mediaQuery.isSuccess) return;
    const targets = mergedAll
      .filter(
        (m) =>
          m.phash === null &&
          m.kind !== 'audio' &&
          !inflightRef.current.has(m.path) &&
          !failedRef.current.has(m.path),
      )
      .slice(0, 2);
    for (const item of targets) {
      inflightRef.current.add(item.path);
      void computeDerivative(item, projectId, dirPath)
        .then(async (d) => {
          if (d === null) throw new Error('decode failed');
          await api.post(`/api/projects/${projectId}/media/derivative`, {
            path: item.path,
            phash: d.phash,
            colors: d.colors,
          });
          setDerivatives((prev) =>
            new Map(prev).set(item.path, { ...item, phash: d.phash, colors: d.colors }),
          );
        })
        .catch(() => {
          failedRef.current.add(item.path);
          setTimeout(() => failedRef.current.delete(item.path), 5 * 60_000);
        })
        .finally(() => {
          inflightRef.current.delete(item.path);
          // 触发回填 effect 再评估下一批（失败项走 failedRef 静默）
          setBackfillTick((t) => t + 1);
        });
    }
  }, [mergedAll, mediaQuery.isSuccess, projectId, dirPath, backfillTick]);

  // ---- 可见集合唯一口径（T-165） ----
  const visibleMedia = useMemo(
    () =>
      computeVisibleMedia({
        items: mergedAll,
        scope,
        kind: kindFilter,
        color: colorFilter,
        similar,
        search,
      }),
    [mergedAll, scope, kindFilter, colorFilter, similar, search],
  );
  const visibleKey = useMemo(() => visibleMedia.map((m) => m.path).join('|'), [visibleMedia]);

  // 颜色命中数（颜色 Popover 显示用）
  const colorCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const b of COLOR_BUCKETS) out[b.id] = 0;
    for (const m of mergedAll) {
      if (m.colors === null) continue;
      for (const b of COLOR_BUCKETS) {
        if ((m.colors[b.id] ?? 0) >= COLOR_FILTER_THRESHOLD) {
          out[b.id] = (out[b.id] ?? 0) + 1;
        }
      }
    }
    return out;
  }, [mergedAll]);

  // 目录范围失效回退（重新分析后目录消失 → 回根并 toast 一次）
  const treeRoot = useMemo(() => buildMediaTree(allItems), [allItems]);
  useEffect(() => {
    if (scope !== null && mediaQuery.isSuccess && !scopeExists(treeRoot, scope)) {
      setScope(null);
      setSelectedList([]);
      anchorRef.current = null;
      void message.info('目录已不存在');
    }
  }, [scope, treeRoot, mediaQuery.isSuccess, message]);

  // 树搜索命中节点（用于范围选的 Shift 顺序）
  const treeFileOrder = useMemo(() => listTreeFiles(filterMediaTree(treeRoot, search)), [treeRoot, search]);

  // 选中集合
  const selectedSet = useMemo(() => new Set(selectedList), [selectedList]);
  const clearSelection = useCallback((): void => {
    setSelectedList([]);
    anchorRef.current = null;
  }, []);

  // 可见集合变化时裁剪已选（不操作被筛掉的隐藏项）
  useEffect(() => {
    setSelectedList((prev) => {
      if (prev.length === 0) return prev;
      const vis = new Set(visibleMedia.map((m) => m.path));
      const next = prev.filter((p) => vis.has(p));
      return next.length === prev.length ? prev : next;
    });
    // 只在可见集合变化时裁剪
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleKey]);

  const toggleSelect = useCallback(
    (path: string, mods: { ctrl: boolean; shift: boolean }, order: string[]): void => {
      if (
        mods.shift &&
        anchorRef.current !== null &&
        order.includes(anchorRef.current) &&
        order.includes(path)
      ) {
        const a = order.indexOf(anchorRef.current);
        const b = order.indexOf(path);
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        setSelectedList(order.slice(lo, hi + 1));
        return;
      }
      setSelectedList((prev) => (prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]));
      anchorRef.current = path;
    },
    [],
  );

  const gridOrder = useMemo(() => visibleMedia.map((m) => m.path), [visibleMedia]);

  // ---- 打开灯箱：不在当前可见集合里的树点开文件临时并入起点 ----
  const openLightboxItem = useCallback(
    (item: MediaItem): void => {
      stopAllCardPreviews();
      const idx = visibleMedia.findIndex((m) => m.path === item.path);
      if (idx >= 0) {
        setLightboxExtra(null);
        setLightboxIndex(idx);
      } else {
        setLightboxExtra(item);
        setLightboxIndex(0);
      }
    },
    [visibleMedia],
  );
  const lightboxItems = useMemo(
    () =>
      lightboxExtra === null
        ? visibleMedia
        : [lightboxExtra, ...visibleMedia.filter((m) => m.path !== lightboxExtra.path)],
    [lightboxExtra, visibleMedia],
  );

  const closeLightbox = (): void => {
    setLightboxIndex(null);
    setLightboxExtra(null);
  };

  // 文件树联动：mediaFocus 信号 → 打开对应条目灯箱（同一 nonce 只处理一次）
  const mediaFocus = useAppStore((s) => s.mediaFocus);
  const handledFocusRef = useRef<number>(-1);
  useEffect(() => {
    if (mediaFocus === null || mediaFocus.projectId !== projectId) return;
    if (handledFocusRef.current === mediaFocus.nonce) return;
    const it = mergedAll.find((m) => m.path === mediaFocus.path);
    if (it === undefined) return;
    handledFocusRef.current = mediaFocus.nonce;
    openLightboxItem(it);
  }, [mediaFocus, projectId, mergedAll, openLightboxItem]);

  // ---- 筛选 / 范围 变更（统一停预览、清选中口径） ----
  const changeScope = useCallback(
    (next: string | null): void => {
      stopAllCardPreviews();
      setScope(next);
      clearSelection();
    },
    [clearSelection],
  );
  const changeKind = (next: MediaKindFilter): void => {
    stopAllCardPreviews();
    setKindFilter(next);
  };
  const changeColor = (next: string | null): void => {
    stopAllCardPreviews();
    setColorFilter(next);
  };
  const changeSimilar = (next: SimilarFilter | null): void => {
    stopAllCardPreviews();
    setSimilar(next);
  };
  const clearAllFilters = (): void => {
    stopAllCardPreviews();
    setScope(null);
    setKindFilter('all');
    setColorFilter(null);
    setSimilar(null);
    setSearch('');
    clearSelection();
  };
  const changeMultiMode = (next: boolean): void => {
    stopAllCardPreviews();
    setMultiMode(next);
    if (!next) clearSelection();
  };

  // ---- 最近操作后的媒体索引刷新（删除 / 移动后文件已变，媒体清单需重分析） ----
  const reindexAfterMutation = useCallback((): void => {
    void api.post(`/api/projects/${projectId}/analyze`).catch(() => {});
    window.setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['media', projectId] }), 900);
    window.setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['media', projectId] }), 2200);
  }, [projectId, queryClient]);

  // ---- 路径与剪贴板辅助（右键菜单 + 批量条共用） ----
  const absOf = (rel: string): string => {
    const root = detail?.dirPath ?? '';
    const sep = root.includes('\\') ? '\\' : '/';
    return `${root}${root.endsWith(sep) ? '' : sep}${rel.replace(/\//g, sep)}`;
  };

  const copyImage = async (it: MediaItem): Promise<void> => {
    const abs = absOf(it.path);
    const native = (window as { ttfolioNative?: { copyImageFile?: (p: string) => Promise<boolean> } })
      .ttfolioNative;
    if (native?.copyImageFile !== undefined) {
      const oke = await native.copyImageFile(abs);
      if (oke) {
        void message.success('图片已复制到剪贴板');
        return;
      }
      void message.warning('这张图无法写入剪贴板（可能格式不受支持），已改为复制路径');
      await navigator.clipboard.writeText(abs);
      return;
    }
    try {
      const resp = await fetch(rawUrl(projectId, it.path));
      if (!resp.ok) throw new Error(String(resp.status));
      const blob = await resp.blob();
      const type = blob.type.startsWith('image/') ? blob.type : 'image/png';
      await navigator.clipboard.write([new ClipboardItem({ [type]: blob })]);
      void message.success('图片已复制到剪贴板');
    } catch {
      await navigator.clipboard.writeText(abs);
      void message.warning('这张图无法写入剪贴板，已改为复制它的路径');
    }
  };

  const copyText = async (text: string, okMsg: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      void message.success(okMsg);
    } catch {
      void message.error('复制失败：剪贴板不可用');
    }
  };

  /** 灯箱 / 工具栏「找相似」：基准缺 phash 先补算，再全库比对汉明距离。 */
  const findSimilar = async (base: MediaItem): Promise<void> => {
    setFindingSimilar(true);
    try {
      let basePhash = base.phash;
      if (basePhash === null) {
        const d = await computeDerivative(base, projectId, dirPath);
        if (d === null) throw new Error('decode failed');
        basePhash = d.phash;
        await api.post(`/api/projects/${projectId}/media/derivative`, {
          path: base.path,
          phash: d.phash,
          colors: d.colors,
        });
        setDerivatives((prev) => new Map(prev).set(base.path, { ...base, phash: d.phash, colors: d.colors }));
      }
      const dist = new Map<string, number>();
      for (const m of mergedAll) {
        if (m.path === base.path || m.phash === null) continue;
        const d0 = hammingDistance(basePhash, m.phash);
        if (d0 <= 10) dist.set(m.path, d0);
      }
      if (dist.size === 0) {
        void message.info('未找到相似图（汉明距离 ≤10）——派生数据随浏览渐进回填，稍后再试');
        return;
      }
      stopAllCardPreviews();
      setColorFilter(null);
      setLightboxIndex(null);
      setLightboxExtra(null);
      const baseName = base.path.slice(base.path.lastIndexOf('/') + 1);
      setSimilar({ base: base.path, baseName, dist });
    } catch {
      void message.error('相似检索失败（解码失败）');
    } finally {
      setFindingSimilar(false);
    }
  };

  const mediaMenu = (it: MediaItem): MenuProps => {
    const fileName = it.path.slice(it.path.lastIndexOf('/') + 1);
    const isImage = it.kind === 'image';
    return {
      items: [
        { key: 'preview', label: it.kind === 'audio' ? '播放' : isImage ? '预览' : '打开' },
        { type: 'divider' },
        { key: 'reveal', label: '在资源管理器中显示' },
        { type: 'divider' },
        { key: 'copy-image', label: '复制图片', disabled: !isImage },
        { key: 'copy-path', label: '复制完整路径' },
        { key: 'copy-name', label: '复制文件名' },
        { key: 'copy-md', label: '复制为 Markdown 图片链接', disabled: !isImage },
        { type: 'divider' },
        { key: 'similar', label: '找相似图' },
      ],
      onClick: ({ key, domEvent }) => {
        domEvent.stopPropagation();
        switch (key) {
          case 'preview':
            openLightboxItem(it);
            break;
          case 'reveal':
            void api
              .post('/api/open', { target: 'explorer', projectId, path: it.path })
              .catch(() => void message.error('无法打开资源管理器'));
            break;
          case 'copy-image':
            void copyImage(it);
            break;
          case 'copy-path':
            void copyText(absOf(it.path), '路径已复制');
            break;
          case 'copy-name':
            void copyText(fileName, '文件名已复制');
            break;
          case 'copy-md':
            void copyText(`![](${it.path})`, 'Markdown 链接已复制');
            break;
          case 'similar':
            void findSimilar(it);
            break;
        }
      },
    };
  };

  // ---- 多选批量操作（T-170） ----
  const copySelectedPaths = (): void => {
    void copyText(selectedList.map(absOf).join('\n'), `已复制 ${selectedList.length} 条路径`);
  };

  const deleteSelected = (): void => {
    const paths = [...selectedList];
    if (paths.length === 0) return;
    modal.confirm({
      title: `删除这 ${paths.length} 项？`,
      content: '将移入回收站，可在回收站恢复。',
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        try {
          const r = await api.post<{
            trashIds: string[];
            affected: { files: number; bytes: number };
            results?: Array<{ path: string; ok: boolean; error?: string }>;
          }>('/api/fs/delete', { projectId, paths, confirm: true });
          const results = r.results ?? paths.map((p) => ({ path: p, ok: true, error: undefined }));
          const failed = results.filter((x) => !x.ok);
          const okCount = results.length - failed.length;
          setSelectedList(failed.map((x) => x.path));
          if (failed.length === 0) anchorRef.current = null;
          if (failed.length === 0) {
            void message.success(`已移入回收站：${okCount} 项`);
          } else {
            void message.warning(
              `删除完成：成功 ${okCount} 项，失败 ${failed.length} 项（${failed[0]?.error ?? '未知原因'}）`,
            );
          }
          reindexAfterMutation();
        } catch (e) {
          void message.error(`删除失败：${e instanceof Error ? e.message : String(e)}`);
        }
      },
    });
  };

  const exportSelectedList = (): void => {
    const paths = selectedList;
    if (paths.length === 0) return;
    const byPath = new Map(mergedAll.map((m) => [m.path, m]));
    const rows = paths.map((p) => byPath.get(p)).filter((m): m is MediaItem => m !== undefined);
    const header = ['路径', '类型', '大小(字节)', '时长(ms)', '宽', '高', '有音轨', '动图'].join(',');
    const lines = rows.map((m) =>
      [
        csvCell(m.path),
        csvCell(m.kind),
        csvCell(m.bytes),
        csvCell(m.durationMs),
        csvCell(m.w),
        csvCell(m.h),
        csvCell(m.hasAudio === null ? '' : m.hasAudio ? '是' : '否'),
        csvCell(m.animated === null ? '' : m.animated ? '是' : '否'),
      ].join(','),
    );
    const csv = `\uFEFF${header}\r\n${lines.join('\r\n')}\r\n`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `media-list-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    void message.success(`已导出 ${rows.length} 项媒体清单`);
  };

  // ---- 网格虚拟化 ----
  const geo = useMemo(
    () => layoutGeometry(view.layout, containerWidth, view.size),
    [view.layout, view.size, containerWidth],
  );
  const groups = useMemo(() => groupByFolder(visibleMedia), [visibleMedia]);
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    for (const g of groups) {
      out.push({ type: 'header', dir: g.dir, count: g.items.length });
      for (let i = 0; i < g.items.length; i += geo.columns) {
        out.push({ type: 'cells', dir: g.dir, items: g.items.slice(i, i + geo.columns) });
      }
    }
    return out;
  }, [groups, geo.columns]);

  useEffect(() => {
    const el = scrollEl;
    if (el === null) return undefined;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 0;
      setContainerWidth(w);
    });
    ro.observe(el);
    setContainerWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [scrollEl]);

  const rowHeight = geo.cellH + 46;
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => containerRef.current,
    estimateSize: (i) => (rows[i]?.type === 'header' ? 34 : rowHeight),
    overscan: 6,
  });

  const virtualRows = virtualizer.getVirtualItems();
  const visiblePaths = useMemo(() => {
    const set = new Set<string>();
    for (const vi of virtualRows) {
      const row = rows[vi.index];
      if (row?.type === 'cells') for (const it of row.items ?? []) set.add(it.path);
    }
    return set;
    // virtualRows 每次滚动都是新数组；用索引串作为稳定依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [virtualRows.map((v) => v.index).join(','), rows]);

  const thumbs = useThumbQueue(projectId, dirPath, allItems, mediaQuery.isSuccess, visiblePaths);

  // ---- 已选条件 chips ----
  const chips = buildFilterChips({
    scope,
    kind: kindFilter,
    color: colorFilter,
    colorName: colorFilter === null ? '' : describeColor(colorFilter, COLOR_BUCKETS),
    similar,
    search,
  });
  const clearChip = (key: string): void => {
    if (key === 'scope') changeScope(null);
    else if (key === 'kind') changeKind('all');
    else if (key === 'color') changeColor(null);
    else if (key === 'similar') changeSimilar(null);
    else setSearch('');
  };

  const singleSelected =
    selectedList.length === 1 ? (mergedAll.find((m) => m.path === selectedList[0]) ?? null) : null;
  const canFindSimilar = singleSelected !== null && singleSelected.kind !== 'audio';

  const showTree = allItems.length > 0;

  const grid = (
    <div
      ref={(el) => {
        containerRef.current = el;
        setScrollEl(el);
      }}
      style={{ height: '100%', minHeight: 0, overflow: 'auto', paddingRight: 4 }}
      data-testid="media-grid"
    >
      {mediaQuery.isLoading ? (
        <div style={{ padding: 32, textAlign: 'center' }}>
          <Spin />
        </div>
      ) : allItems.length === 0 ? (
        <div style={{ padding: 32 }} data-testid="media-empty-project">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="未发现媒体文件（图/音/视频）——刚放入的文件点「重新分析」后出现"
          >
            <Button
              size="small"
              onClick={() => {
                void api
                  .post(`/api/projects/${projectId}/analyze`)
                  .then(() => {
                    void message.info('已开始重新分析');
                    window.setTimeout(
                      () => void queryClient.invalidateQueries({ queryKey: ['media', projectId] }),
                      1500,
                    );
                  })
                  .catch(() => void message.error('重新分析失败'));
              }}
            >
              重新分析
            </Button>
          </Empty>
        </div>
      ) : visibleMedia.length === 0 ? (
        <div style={{ padding: 32 }} data-testid="media-empty-filter">
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有符合当前筛选的媒体">
            <Button size="small" onClick={clearAllFilters} data-testid="media-clear-filters">
              清除筛选
            </Button>
          </Empty>
        </div>
      ) : (
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {virtualizer.getVirtualItems().map((vi) => {
            const row = rows[vi.index];
            if (row === undefined) return null;
            if (row.type === 'header') {
              return (
                <div
                  key={vi.key}
                  ref={virtualizer.measureElement}
                  data-index={vi.index}
                  className="tt-media-group-head"
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${vi.start}px)`,
                    padding: '8px 2px 4px',
                  }}
                >
                  {row.dir === '' ? '（根目录）' : row.dir}
                  {row.count !== undefined ? ` · ${row.count}` : ''}
                </div>
              );
            }
            const fill = view.layout !== 'grid';
            return (
              <div
                key={vi.key}
                ref={virtualizer.measureElement}
                data-index={vi.index}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  transform: `translateY(${vi.start}px)`,
                  display: 'grid',
                  gridTemplateColumns: fill
                    ? `repeat(${geo.columns}, minmax(0, 1fr))`
                    : `repeat(${geo.columns}, ${geo.cellW}px)`,
                  gap: 8,
                }}
              >
                {(row.items ?? []).map((it) => (
                  <Dropdown
                    key={it.path}
                    trigger={['contextMenu']}
                    menu={mediaMenu(it)}
                    overlayStyle={{ fontSize: 12 }}
                  >
                    <div
                      style={{ minWidth: 0 }}
                      onKeyDown={(e) => {
                        // 键盘可达：Shift+F10 与菜单键都当「在此处右键」
                        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                          e.preventDefault();
                          const r = e.currentTarget.getBoundingClientRect();
                          e.currentTarget.dispatchEvent(
                            new MouseEvent('contextmenu', {
                              bubbles: true,
                              clientX: r.left + 24,
                              clientY: r.top + 24,
                            }),
                          );
                        }
                      }}
                    >
                      <MediaCard
                        projectId={projectId}
                        item={it}
                        thumb={thumbs.states.get(it.path)}
                        width={geo.cellW}
                        height={geo.cellH}
                        fit={view.fit}
                        layout={view.layout}
                        shortMaxSec={shortMaxSec}
                        reducedMotion={reducedMotion}
                        multiMode={multiMode}
                        selected={selectedSet.has(it.path)}
                        onOpen={() => openLightboxItem(it)}
                        onToggleSelect={(mods) => toggleSelect(it.path, mods, gridOrder)}
                      />
                    </div>
                  </Dropdown>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div
      style={{ height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 }}
      data-testid="media-tab"
    >
      <MediaToolbar
        showTreeToggle={showTree}
        treeOpen={treeOpen}
        onToggleTree={() => {
          stopAllCardPreviews();
          setTreeOpen((v) => !v);
        }}
        shownCount={visibleMedia.length}
        totalCount={allItems.length}
        kind={kindFilter}
        onKindChange={changeKind}
        color={colorFilter}
        onColorChange={changeColor}
        colorCounts={colorCounts}
        search={search}
        onSearchChange={setSearch}
        multiMode={multiMode}
        onMultiModeChange={changeMultiMode}
        view={view}
        onViewChange={(patch) => setView((prev) => ({ ...prev, ...patch }))}
        isFull={isFull}
        onToggleFull={toggleFull}
        scrollRef={containerRef}
        onFindSimilar={() => {
          if (singleSelected !== null && singleSelected.kind !== 'audio') void findSimilar(singleSelected);
        }}
        findSimilarDisabled={!canFindSimilar}
      />

      {chips.length > 0 && (
        <div className="tt-media-chips" data-testid="media-filter-chips">
          {chips.map((c) => (
            <Tag key={c.key} closable onClose={() => clearChip(c.key)} data-testid={`media-chip-${c.key}`}>
              {c.label}
            </Tag>
          ))}
          <Button size="small" type="link" onClick={clearAllFilters} data-testid="media-clear-all">
            全部清除
          </Button>
        </div>
      )}

      <div style={{ flex: 1, minHeight: 0 }} data-testid="media-body">
        {showTree && treeOpen ? (
          <PaneSplit
            sizeKey="mediaTreeWidth"
            defaultSize={268}
            min={220}
            max={480}
            left={
              <MediaTree
                projectId={projectId}
                items={allItems}
                scope={scope}
                onScopeChange={changeScope}
                search={search}
                onSearchChange={setSearch}
                activePath={
                  lightboxIndex !== null && lightboxItems[lightboxIndex] !== undefined
                    ? (lightboxItems[lightboxIndex]?.path ?? null)
                    : null
                }
                onOpenFile={openLightboxItem}
                multiMode={multiMode}
                selectedPaths={selectedSet}
                onToggleSelectFile={(path, mods) => toggleSelect(path, mods, treeFileOrder)}
                filterHint={
                  colorFilter !== null || similar !== null
                    ? colorFilter !== null && similar !== null
                      ? '主色与找相似筛选中，网格仅显示命中项'
                      : colorFilter !== null
                        ? '主色筛选中，网格仅显示命中项'
                        : '找相似筛选中，网格仅显示命中项'
                    : null
                }
              />
            }
            right={grid}
            testId="media-split"
          />
        ) : (
          grid
        )}
      </div>

      {/* 底部固定批量操作条（T-170） */}
      {multiMode && selectedList.length > 0 && (
        <div className="tt-media-batchbar" data-testid="media-batch-bar">
          <span className="tt-media-batch-count" data-testid="media-batch-count">
            已选 {selectedList.length} 项
          </span>
          <Button size="small" onClick={copySelectedPaths} data-testid="media-batch-copy">
            复制路径
          </Button>
          <Button
            size="small"
            onClick={() => setMcTarget({ items: [...selectedList], mode: 'move' })}
            data-testid="media-batch-move"
          >
            移动到…
          </Button>
          <Button size="small" danger onClick={deleteSelected} data-testid="media-batch-delete">
            删除
          </Button>
          <Button size="small" onClick={exportSelectedList} data-testid="media-batch-export">
            导出清单
          </Button>
          <Button size="small" type="text" onClick={clearSelection} data-testid="media-batch-clear">
            清空
          </Button>
        </div>
      )}

      {mcTarget !== null && (
        <MoveCopyModal
          projectId={projectId}
          items={mcTarget.items}
          mode={mcTarget.mode}
          onClose={() => setMcTarget(null)}
          onDone={() => {
            clearSelection();
            reindexAfterMutation();
          }}
        />
      )}

      {lightboxIndex !== null && lightboxItems.length > 0 && (
        <Lightbox
          projectId={projectId}
          items={lightboxItems}
          index={Math.min(lightboxIndex, Math.max(0, lightboxItems.length - 1))}
          onIndexChange={setLightboxIndex}
          onClose={closeLightbox}
          loop
          thumbs={thumbs.states}
          requestPreview={thumbs.requestPreview}
          onFindSimilar={(item) => void findSimilar(item)}
          findingSimilar={findingSimilar}
          filteredHint={lightboxExtra !== null}
        />
      )}
    </div>
  );
}
