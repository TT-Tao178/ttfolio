/** 侧栏（3.2）：内容随域切换，动作走「打开标签/视图」。 */
import { App as AntdApp, Form, Input, Menu, Modal } from 'antd';
import type { MenuProps } from 'antd';
import {
  AppstoreOutlined,
  ArrowDownOutlined,
  ArrowUpOutlined,
  BarChartOutlined,
  BranchesOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  FolderTwoTone,
  FilterOutlined,
  StarFilled,
  StarOutlined,
  SwapOutlined,
  TagsOutlined,
} from '@ant-design/icons';
import React, { useEffect, useRef, useState } from 'react';
import { useAppStore, type TabLocation } from '@/app/store';
import { api, ApiClientError } from '@/lib/api';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CollectionInfo, CustomView, ProjectSummary } from '@ttfolio/shared';
import { useSettings } from '@/app/settings';
import { SETTINGS_SECTIONS } from '@/features/settings/sections';
import { groupHead, viewRowLabel, viewTitle } from '@/components/sidebar/SidebarHelpers';
import { CollectionPickerModal } from '@/features/workbench/CollectionPickerModal';
import { MoveToCollectionModal } from '@/features/workbench/MoveToCollectionModal';
import { CollectionEditModal, type CollectionEditTarget } from '@/features/workbench/CollectionEditModal';
import { CustomViewModal } from '@/features/workbench/CustomViewModal';
import { downloadProjectReport, useRemoveProject } from '@/features/workbench/projectMenu';
import { ProjectAvatarModal } from '@/features/workbench/ProjectAvatarModal';
import { ProjectBadge } from '@/components/ProjectBadge';
import { SEMANTIC } from '@/theme/tokens';
import { AccountBar } from '@/features/profile/AccountBar';
import { openAgo } from '@/lib/format';
import { MENU_BOX_STYLE, useMenuPlacement } from '@/lib/useClampedMenuPosition';
import { Tooltip } from 'antd';

type MenuKey = string;

/** 侧栏条目：集合为平面项（2026-11-03 拍板：点名直开卡片墙，不再折叠子菜单）；
 *  过滤框条目带 className（去菜单外观，样式见 base.css tt-proj-filter-item）。 */
type SidebarItem = {
  key: MenuKey;
  label: React.ReactNode;
  className?: string;
  /** 集合条目的可折叠子项（FR-15.1 父子集合：子集合条目 + 成员行，可递归嵌套） */
  children?: SidebarItem[];
  /** 子菜单标题点击（antd 不走 onClick）——开卡片墙并展开成员 */
  onTitleClick?: () => void;
};

export function Sidebar(): React.JSX.Element {
  // 按字段订阅（体检 P2：全量订阅会被编辑器键入等无关变化连带重渲染大菜单树）
  const domain = useAppStore((s) => s.domain);
  const openTab = useAppStore((s) => s.openTab);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const queryClient = useQueryClient();
  const { message, modal } = AntdApp.useApp();
  const { settings, setSetting } = useSettings();

  const { data: projects } = useQuery({
    queryKey: ['projects', 'sidebar'],
    queryFn: () => api.get<ProjectSummary[]>('/api/projects', { status: 'active' }),
  });
  const { data: collections } = useQuery({
    queryKey: ['collections'],
    queryFn: () => api.get<CollectionInfo[]>('/api/collections'),
  });
  // 标签入口（第 36 轮 A2 补齐 KNOWN-GAPS #8）：带项目计数，点击开对应标签的卡片墙
  const { data: tags } = useQuery({
    queryKey: ['tags'],
    queryFn: () =>
      api.get<Array<{ id: string; name: string; color: string | null; projectCount: number }>>('/api/tags'),
  });

  const openWorkbench = (filter?: Record<string, string>): void => {
    void queryClient.invalidateQueries({ queryKey: ['projects'] });
    openTab(
      {
        kind: 'overview',
        projectId: null,
        targetPath: null,
        subTab: filter === undefined ? null : JSON.stringify(filter),
        scroll: 0,
      },
      '工作台',
    );
  };

  const openProject = (p: ProjectSummary, subTab: string): void => {
    if (subTab === 'files') useAppStore.getState().requestAutoOpenProject(p.id);
    const loc: TabLocation = { kind: 'project', projectId: p.id, targetPath: null, subTab, scroll: 0 };
    openTab(loc, p.alias ?? p.diskName);
    // 打开计数/最近打开（评审：卡片与命令面板都上报，侧栏漏报——导致「继续上次」
    // 与总览「今天动过」漏掉从侧栏打开的项目）
    void api.post(`/api/projects/${p.id}/open`);
  };

  const openView = (key: string): void => {
    // 自定义视图（FR-4.11）：标题取视图名；查不到（已删除）回落内置映射
    const custom = key.startsWith('custom:')
      ? settings.customViews.find((v) => v.id === key.slice(7))
      : undefined;
    openTab(
      { kind: 'overview', projectId: null, targetPath: null, subTab: `view:${key}`, scroll: 0 },
      custom?.name ?? viewTitle(key),
    );
  };

  // 项目右键菜单（第 29 轮）：document 级原生 contextmenu 监听 + 受控固定定位菜单——
  // 文件树 0.2.3 / 项目卡片 0.2.8 同款定稿模式（React 合成事件与渲染时序竞争的历史教训，
  // 见 PROGRESS 右键菜单两次返工记录）。用户点名「左侧项目那一列」要有右键菜单。
  // 第 31 轮扩展为双类型：集合条目（data-collection-id）右键可 编辑/删除/打开视图。
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    kind: 'project' | 'collection' | 'view';
    id: string;
  } | null>(null);
  // 归属集合弹窗：条件渲染 + key=项目 id，每次打开全新挂载（勾选态取打开瞬间快照）
  const aliasMutation = useMutation({
    // PATCH /api/projects/:id 带乐观锁：rev 必填（API-5），缺了直接 400「参数不合法」
    mutationFn: (v: { id: string; rev: number; alias: string }): Promise<unknown> =>
      api.patch(`/api/projects/${v.id}`, { rev: v.rev, alias: v.alias.trim() }),
    onSuccess: () => {
      void message.success('别名已更新');
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['project'] });
      setAliasTarget(null);
    },
    onError: (e) => {
      // 409 REV_CONFLICT：别处改过该项目，刷新后让用户重试（不自动重放，避免覆盖别人的改动）
      if (e instanceof ApiClientError && e.code === 'REV_CONFLICT') {
        void queryClient.invalidateQueries({ queryKey: ['projects'] });
        void message.warning('该项目刚被其它窗口修改，已刷新，请重新保存');
        return;
      }
      void message.error(e instanceof ApiClientError ? e.message : '保存失败');
    },
  });
  const [pickerProject, setPickerProject] = useState<ProjectSummary | null>(null);
  // 改别名（右键入口）：值在打开瞬间取快照，Modal 每次重建（同 ProjectPage 的 destroyOnClose 理由）
  const [aliasTarget, setAliasTarget] = useState<ProjectSummary | null>(null);
  const [moveTarget, setMoveTarget] = useState<ProjectSummary | null>(null);
  const [aliasDraft, setAliasDraft] = useState('');
  // 集合编辑弹窗（重命名/备注）
  const [editingCol, setEditingCol] = useState<CollectionEditTarget | null>(null);
  // 新建集合弹窗（2026-11-03 手测反馈：「集合」标题 + 号入口，首个集合也要能建）
  const [createColOpen, setCreateColOpen] = useState(false);
  // 集合成员展开受控键（点名开卡片墙 + 展开；箭头只切换展开）。
  // FR-15.1：展开态 localStorage 持久化（嵌套子菜单展开状态跨重启保留）
  const [colOpenKeys, setColOpenKeys] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('tt-col-open-keys');
      const parsed: unknown = raw === null ? [] : JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const setColKeysPersist = (next: string[]): void => {
    setColOpenKeys(next);
    try {
      localStorage.setItem('tt-col-open-keys', JSON.stringify(next));
    } catch {
      // localStorage 不可用（隐私模式等）降级为仅内存态
    }
  };
  /** 展开指定集合/未分配行（开卡片墙时联动展开，持久化走 setColKeysPersist） */
  const expandCol = (key: string): void => {
    setColOpenKeys((prev) => {
      const next = prev.includes(key) ? prev : [...prev, key];
      try {
        localStorage.setItem('tt-col-open-keys', JSON.stringify(next));
      } catch {
        // 同上，降级仅内存态
      }
      return next;
    });
  };
  // 拖拽归类（FR-15.2 / T-143）：拖悬停在哪个集合行上（高亮用）
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);
  // 自定义视图编辑弹窗（FR-4.11）：initial=null 为新建
  const [viewEditor, setViewEditor] = useState<{ initial: CustomView | null } | null>(null);
  const pin = useMutation({
    mutationFn: (p: ProjectSummary) =>
      api.patch(`/api/projects/${p.id}`, { rev: p.rev, isPinned: !p.isPinned }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (e) => void message.error(e instanceof ApiClientError ? e.message : '操作失败'),
  });
  // T-129：右键直出「移除登记 / 删除文件」——确认链路与卡片菜单同源（共享 hook，
  // 移除=L1 仅索引库软删；删除=L3 整目录进回收站，审计在服务端）
  const removeProject = useRemoveProject();
  // 项目头像（可选功能）：右键设/清
  const clearAvatarM = useMutation({
    mutationFn: (id: string) => api.del(`/api/projects/${id}/avatar`),
    onSuccess: () => {
      void message.success('已恢复默认首字母');
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (e) => void message.error(e instanceof ApiClientError ? e.message : '操作失败'),
  });
  const [avatarProject, setAvatarProject] = useState<ProjectSummary | null>(null);

  // 项目项右侧的「最后打开」相对时间会随时间流逝变档（1分钟内 → N分钟前 → …），
  // 打开项目后由 SSE 失效 projects 查询即时刷新；这里再 30s 心跳覆盖"挂着不动"的场景，
  // 粒度到分钟级分桶，30s 足够且开销可忽略。
  const [, setTimeTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTimeTick((x) => x + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const onCtx = (e: MouseEvent): void => {
      const t = e.target as HTMLElement;
      if (t.closest?.('[data-testid="sidebar-ctx-menu"]') !== null) return;
      // 项目行任意位置（含行内空白）：优先带标记的 label，回退到所在 Menu 行内查找
      const projEl =
        t.closest('[data-project-id]') ??
        t.closest('.ant-menu-item')?.querySelector('[data-project-id]') ??
        null;
      // 集合子菜单标题：label 带 data-collection-id，行内空白回退 submenu 标题内查找
      const colEl =
        projEl === null
          ? (t.closest('[data-collection-id]') ??
            t.closest('.ant-menu-submenu-title')?.querySelector('[data-collection-id]') ??
            null)
          : null;
      // 自定义视图条目（FR-4.11）：label 带 data-view-id
      const viewEl =
        projEl === null && colEl === null
          ? (t.closest('[data-view-id]') ??
            t.closest('.ant-menu-item')?.querySelector('[data-view-id]') ??
            null)
          : null;
      if (projEl === null && colEl === null && viewEl === null) return;
      e.preventDefault();
      const kind = projEl !== null ? 'project' : colEl !== null ? 'collection' : 'view';
      const el = projEl ?? colEl ?? viewEl;
      const attr =
        kind === 'project'
          ? 'data-project-id'
          : kind === 'collection'
            ? 'data-collection-id'
            : 'data-view-id';
      const id = el?.getAttribute(attr) ?? '';
      // 13 行菜单（10 项 + 3 分隔，T-129 增移除/删除两项）：贴右边留菜单宽度、贴底下留菜单高度，小窗口保底 8px
      setCtxMenu({
        // 初值只做粗钳（不写死菜单宽高），精确贴边由 useClampedMenuPosition 按实测尺寸修正
        x: e.clientX,
        y: e.clientY,
        kind,
        id,
      });
    };
    document.addEventListener('contextmenu', onCtx);
    return () => document.removeEventListener('contextmenu', onCtx);
  }, []);

  // 右键菜单打开时，点击任意其它位置/滚动/Esc 关闭（菜单容器 onMouseDown 已阻止冒泡，菜单内点击不受影响）
  useEffect(() => {
    if (ctxMenu === null) return;
    const close = (): void => setCtxMenu(null);
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('scroll', close, true);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('scroll', close, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [ctxMenu]);

  const ctxMenuRef = useRef<HTMLDivElement>(null);
  const ctxPlacement = useMenuPlacement(ctxMenuRef, ctxMenu);

  const ctxProject =
    ctxMenu?.kind === 'project' ? (projects ?? []).find((x) => x.id === ctxMenu.id) : undefined;
  const ctxCollection =
    ctxMenu?.kind === 'collection' ? (collections ?? []).find((c) => c.id === ctxMenu.id) : undefined;
  const ctxView =
    ctxMenu?.kind === 'view' ? settings.customViews.find((v) => v.id === ctxMenu.id) : undefined;
  const ctxItems: MenuProps['items'] =
    ctxProject !== undefined
      ? [
          { key: 'open', label: '打开项目', icon: <FolderOpenOutlined /> },
          { key: 'files', label: '打开文件页', icon: <FileTextOutlined /> },
          { key: 'git', label: '查看 Git', icon: <BranchesOutlined />, disabled: !ctxProject.gitIsRepo },
          { type: 'divider' as const },
          { key: 'alias', label: '改别名…', icon: <EditOutlined /> },
          { key: 'collections', label: '归属集合…', icon: <AppstoreOutlined /> },
          { key: 'move-to', label: '移动到集合…', icon: <SwapOutlined /> },
          {
            key: 'pin',
            label: ctxProject.isPinned ? '取消固定' : '固定',
            icon: ctxProject.isPinned ? <StarFilled /> : <StarOutlined />,
          },
          { type: 'divider' as const },
          { key: 'copy', label: '复制路径', icon: <CopyOutlined /> },
          { key: 'explorer', label: '在资源管理器中显示', disabled: ctxProject.pathOk === false },
          { key: 'analyze', label: '重新分析', disabled: ctxProject.pathOk === false },
          { key: 'report', label: '导出 Markdown 报告', icon: <DownloadOutlined /> },
          { type: 'divider' as const },
          // 项目头像（可选功能 2026-10-29）
          ...(ctxProject.hasAvatar === true ? [{ key: 'avatar-clear', label: '清除头像' }] : []),
          { key: 'avatar', label: '设置头像…' },
          { type: 'divider' as const },
          // T-129：与卡片菜单同款两项直出（danger 配色，位置收敛在末尾不与既有项冲突）
          { key: 'unregister', label: '仅从 ttFolio 移除登记' },
          {
            key: 'delete',
            label: '移除并删除文件（进回收站）',
            danger: true,
            disabled: ctxProject.pathOk === false,
          },
        ]
      : ctxCollection !== undefined
        ? [
            // 左键即开集合视图（2026-11-03 拍板），右键不再重复「打开集合视图」项
            {
              key: 'moveup',
              label: '上移',
              icon: <ArrowUpOutlined />,
              disabled:
                (collections ?? []).filter(
                  (c) => (c.parentId ?? null) === (ctxCollection?.parentId ?? null),
                )[0]?.id === ctxCollection?.id,
            },
            {
              key: 'movedown',
              label: '下移',
              icon: <ArrowDownOutlined />,
              disabled:
                (collections ?? [])
                  .filter((c) => (c.parentId ?? null) === (ctxCollection?.parentId ?? null))
                  .slice(-1)[0]?.id === ctxCollection?.id,
            },
            { type: 'divider' as const },
            { key: 'editcol', label: '编辑名称 / 备注…', icon: <EditOutlined /> },
            { key: 'delcol', label: '删除集合…', icon: <DeleteOutlined />, danger: true },
          ]
        : ctxView !== undefined
          ? [
              { key: 'openview', label: '打开视图', icon: <FolderOpenOutlined /> },
              { key: 'editview', label: '编辑视图…', icon: <EditOutlined /> },
              { key: 'delview', label: '删除视图…', icon: <DeleteOutlined />, danger: true },
            ]
          : [];
  const openUnassignedView = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['projects'] });
    openTab(
      { kind: 'overview', projectId: null, targetPath: null, subTab: 'col:unassigned', scroll: 0 },
      '未分配',
    );
  };
  // 拖拽归类（FR-15.2 / T-143）：卡片（单张或选择模式整组）拖入集合行 → 批量加入该集合。
  // 走既有 members 追加幂等接口，零新通道；移除语义刻意不做拖拽（显式菜单通道保留）
  const dropIntoCollection = async (cid: string, dt: DataTransfer): Promise<void> => {
    let ids: string[] = [];
    try {
      const parsed: unknown = JSON.parse(dt.getData('application/x-ttfolio-projects'));
      if (Array.isArray(parsed)) ids = parsed.filter((x): x is string => typeof x === 'string');
    } catch {
      // 非本应用的数据拖入（外部文件等）：走下方空列表提示
    }
    if (ids.length === 0) {
      void message.info('没有可识别的拖入内容');
      return;
    }
    const col = (collections ?? []).find((c) => c.id === cid);
    if (col?.kind === 'rule') {
      void message.info('规则集合的成员由规则决定，不能手动添加');
      return;
    }
    try {
      await api.post(`/api/collections/${cid}/members`, { projectIds: ids });
      void message.success(`已把 ${ids.length} 个项目加入「${col?.name ?? '集合'}」`);
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['collections'] });
    } catch (e) {
      void message.error(e instanceof ApiClientError ? e.message : '加入集合失败');
    }
  };
  /** 集合树拖拽换父级：把 childId 挪到 parentId 之下（服务端校验防环与深度 ≤3） */
  const moveCollectionUnder = async (childId: string, parentId: string): Promise<void> => {
    if (childId === parentId) return;
    const child = (collections ?? []).find((c) => c.id === childId);
    const parent = (collections ?? []).find((c) => c.id === parentId);
    try {
      await api.patch(`/api/collections/${childId}`, { parentId });
      void message.success(`「${child?.name ?? '集合'}」已移到「${parent?.name ?? '集合'}」下`);
      void queryClient.invalidateQueries({ queryKey: ['collections'] });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    } catch (e) {
      // 400 的常见原因：规则集合不可有父、深度超 3、父子成环——都用服务端的原话
      void message.error(e instanceof ApiClientError ? e.message : '移动集合失败');
    }
  };

  const openCollectionView = (cid: string): void => {
    // 「未分配」是虚拟分组（无真实集合 id），点击落到 unassigned 卡片墙
    if (cid === 'unassigned') {
      openUnassignedView();
      return;
    }
    const col = (collections ?? []).find((c) => c.id === cid);
    void queryClient.invalidateQueries({ queryKey: ['projects'] });
    openTab(
      { kind: 'overview', projectId: null, targetPath: null, subTab: `col:${cid}`, scroll: 0 },
      col?.name ?? '集合',
    );
  };
  const confirmDeleteCollection = (cid: string): void => {
    const col = (collections ?? []).find((c) => c.id === cid);
    if (col === undefined) return;
    modal.confirm({
      title: `删除集合「${col.name}」？`,
      content: `集合下 ${col.memberCount} 个项目的归属关系将一并移除；项目本身与磁盘文件不受影响。${
        (collections ?? []).filter((c) => c.parentId === col.id).length > 0
          ? `其下 ${(collections ?? []).filter((c) => c.parentId === col.id).length} 个子集合将提升为顶层集合。`
          : ''
      }`,
      okText: '删除集合',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => {
        void api
          .del(`/api/collections/${cid}`)
          .then(async () => {
            void message.success('已删除集合');
            await queryClient.invalidateQueries({ queryKey: ['collections'] });
            await queryClient.invalidateQueries({ queryKey: ['projects'] });
          })
          .catch((e: unknown) => void message.error(e instanceof ApiClientError ? e.message : '删除失败'));
      },
    });
  };
  const confirmDeleteView = (v: CustomView): void => {
    modal.confirm({
      title: `删除视图「${v.name}」？`,
      content: '仅移除这个保存的筛选入口，项目数据不受影响；指向它的已打开标签会回落到工作台。',
      okText: '删除视图',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => {
        setSetting(
          'customViews',
          settings.customViews.filter((x) => x.id !== v.id),
        );
        void message.success('已删除视图');
      },
    });
  };
  const handleCtxAction = (key: string): void => {
    const p = ctxProject;
    const col = ctxCollection;
    const view = ctxView;
    setCtxMenu(null);
    if (view !== undefined) {
      switch (key) {
        case 'openview':
          openView(`custom:${view.id}`);
          break;
        case 'editview':
          setViewEditor({ initial: view });
          break;
        case 'delview':
          confirmDeleteView(view);
          break;
      }
      return;
    }
    if (p !== undefined) {
      switch (key) {
        case 'open':
        case 'files':
          openProject(p, 'files');
          break;
        case 'git':
          openProject(p, 'git');
          break;
        case 'alias':
          setAliasDraft(p.alias ?? '');
          setAliasTarget(p);
          break;
        case 'collections':
          setPickerProject(p);
          break;
        case 'move-to':
          setMoveTarget(p);
          break;
        case 'pin':
          pin.mutate(p);
          break;
        case 'copy':
          void navigator.clipboard.writeText(p.dirPath);
          void message.success('已复制路径');
          break;
        case 'explorer':
          void api.post('/api/open', { target: 'explorer', projectId: p.id });
          break;
        case 'analyze':
          void api.post('/api/projects/analyze', { projectIds: [p.id] });
          void message.success('已开始重新分析');
          break;
        case 'report':
          void downloadProjectReport(p)
            .then((msg) => message.success(msg))
            .catch(() => message.error('导出报告失败'));
          break;
        case 'avatar':
          setAvatarProject(p);
          break;
        case 'avatar-clear':
          clearAvatarM.mutate(p.id);
          break;
        case 'unregister':
          removeProject(p, 'unregister');
          break;
        case 'delete':
          removeProject(p, 'delete');
          break;
      }
      return;
    }
    if (col !== undefined) {
      switch (key) {
        case 'moveup':
        case 'movedown': {
          // 集合手动排序（0.3.8 补 KNOWN-GAPS #9）；FR-15.1 父子集合：在同层兄弟间交换
          // （顶层集合与各父集合的子集合各自成序），全量平表 sort_order 重排不变
          const parentId = col.parentId ?? null;
          const siblings = (collections ?? []).filter((c) => (c.parentId ?? null) === parentId);
          const si = siblings.findIndex((c) => c.id === col.id);
          const sj = key === 'moveup' ? si - 1 : si + 1;
          if (si < 0 || sj < 0 || sj >= siblings.length) break;
          const a = siblings[si];
          const b = siblings[sj];
          if (a === undefined || b === undefined) break;
          const list = (collections ?? []).map((x) => (x.id === a.id ? b : x.id === b.id ? a : x));
          void api
            .post('/api/collections/reorder', { ids: list.map((c) => c.id) })
            .then(() => queryClient.invalidateQueries({ queryKey: ['collections'] }))
            .catch(() => void message.error('排序失败'));
          break;
        }
        case 'editcol':
          setEditingCol({
            id: col.id,
            name: col.name,
            note: col.note,
            parentId: col.parentId,
            kind: col.kind,
            rules: col.rules,
          });
          break;
        case 'delcol':
          confirmDeleteCollection(col.id);
          break;
      }
    }
  };

  const items: SidebarItem[] = [];
  // 选中态（评审：原实现对 proj:/col: 键恒为空，点项目/集合后侧栏无任何高亮；
  // 还有 subTab.replace('view:','view:') 无操作死代码——一并重写）
  const activeTab =
    activeTabId !== null ? useAppStore.getState().tabs.find((t) => t.id === activeTabId) : undefined;
  let selected = '';
  if (domain === 'projects') {
    // 用户要求移除「已固定/有未提交改动/缺文档/缺架构图/未分析/30 天没打开/已归档」侧栏项。
    // 这些"我的视图"本身仍保留：工作台总览的「需要处理」卡片会直接跳到对应卡片墙（viewTitle 映射保留）。
    items.push({ key: 'view:all', label: '工作台总览' });
    items.push({ key: 'view:recent', label: '最近打开' });
    // 「我的视图」分组（FR-4.11）：内置快捷视图在前（2026-11-03 拍板恢复 2 个——
    // 第 85 轮曾按当时要求移除全部内置项，恢复后总览「需要关注」跳转侧栏有高亮落点），
    // 自定义视图在后；行首眼睛图标对齐期望图。自定义视图右键可编辑/删除。
    // 「新建视图…」不再占列表行（拍板）：入口收进分组标题右侧 + 号（Menu label 渲染处）。
    items.push({ key: 'sep-views', label: '我的视图' });
    items.push({ key: 'view:my-dirty', label: viewRowLabel('有未提交改动') });
    items.push({ key: 'view:my-nodocs', label: viewRowLabel('缺文档') });
    // 项目统计（FR-15.3 / T-144）：视图组末位（柱图图标区分于眼睛过滤视图）
    items.push({
      key: 'view:stats',
      label: (
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <BarChartOutlined style={{ fontSize: 12, opacity: 0.6, flexShrink: 0 }} />
          <span className="tt-ellipsis" style={{ maxWidth: 160 }}>
            项目统计
          </span>
        </span>
      ),
    });
    for (const v of settings.customViews) {
      items.push({
        key: `view:custom:${v.id}`,
        label: viewRowLabel(v.name, v.id),
      });
    }
    // 集合（2026-11-03 手测二次迭代）：分组标题常驻（+ 号新建集合——首个集合也要能建）；
    // 可折叠成员列表（点名开卡片墙 + 就地展开成员）；亮色文件夹图标；展开态受控持久化。
    // FR-15.1 父子集合：按 parentId 递归组树（服务端平表），子集合在前、成员行在后，
    // 缩进由 antd 子菜单天然表达；点集合名=开卡片墙并展开（含子集合口径，工具栏可切仅本集合）；
    // 拖拽归类目标兼容子集合行（拖到子集合=只入子集合）。
    const projBadgeRow = (p: ProjectSummary): React.JSX.Element => (
      <span data-project-id={p.id} style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
        <ProjectBadge p={p} size={16} />
        <span className="tt-ellipsis">{p.alias ?? p.diskName}</span>
      </span>
    );
    const buildCollectionItems = (parentId: string | null): SidebarItem[] =>
      (collections ?? [])
        .filter((c) => (c.parentId ?? null) === parentId)
        .map((c) => {
          const members = (c.projectIds ?? [])
            .map((pid) => (projects ?? []).find((p) => p.id === pid))
            .filter((p): p is ProjectSummary => p !== undefined);
          return {
            key: `col:${c.id}`,
            // data-collection-id 供 document 级右键委托定位集合（第 31 轮）；
            // 拖拽归类（FR-15.2 / T-143）：集合行接收卡片拖入（application/x-ttfolio-projects 通道）
            label: (
              <span
                data-collection-id={c.id}
                draggable
                onDragStart={(e) => {
                  // 集合树拖动换父级（0.7.7）：与"卡片拖入集合"共用同一条视觉通道，但数据类型不同
                  e.dataTransfer.setData('application/x-ttfolio-collection', c.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  const types = e.dataTransfer.types;
                  const isProject = types.includes('application/x-ttfolio-projects');
                  const isCollection = types.includes('application/x-ttfolio-collection');
                  if (!isProject && !isCollection) return;
                  if (c.kind === 'rule') return; // 规则集合不是拖拽目标（FR-16.2）
                  e.preventDefault();
                  e.stopPropagation();
                  setDragOverCol(c.id);
                }}
                onDragLeave={() => {
                  if (dragOverCol === c.id) setDragOverCol(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setDragOverCol(null);
                  const childId = e.dataTransfer.getData('application/x-ttfolio-collection');
                  if (childId !== '') {
                    void moveCollectionUnder(childId, c.id);
                    return;
                  }
                  void dropIntoCollection(c.id, e.dataTransfer);
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  minWidth: 0,
                  borderRadius: 6,
                  padding: '1px 4px',
                  outline: dragOverCol === c.id ? `1px dashed ${SEMANTIC.primary}` : undefined,
                  background: dragOverCol === c.id ? SEMANTIC.primaryBg : undefined,
                  transition: 'background-color 0.15s ease',
                }}
              >
                {c.kind === 'rule' ? (
                  <Tooltip title="规则集合（成员按条件自动归集）">
                    <FilterOutlined style={{ fontSize: 12, color: SEMANTIC.primary, flexShrink: 0 }} />
                  </Tooltip>
                ) : (
                  <FolderTwoTone twoToneColor="#f7ba1e" style={{ fontSize: 13, flexShrink: 0 }} />
                )}
                <span className="tt-ellipsis">{`${c.name} (${c.memberCount})`}</span>
              </span>
            ),
            children: [
              ...buildCollectionItems(c.id),
              ...members.map((p) => ({
                key: `colproj:${c.id}:${p.id}`,
                label: projBadgeRow(p),
              })),
            ],
            onTitleClick: () => {
              openCollectionView(c.id);
              expandCol(`col:${c.id}`);
            },
          };
        });
    items.push({ key: 'sep-collections', label: '集合' });
    items.push(...buildCollectionItems(null));
    // 「未分配」虚拟分组（2026-11-03 用户需求）：不属于任何集合的项目归拢到集合区
    // 末位；点名=开未分配卡片墙（col:unassigned → unassigned=1 过滤），成员同样
    // 就地展开。是视图不是集合：无右键编辑/删除，也不参与集合排序。
    const colIds = new Set((collections ?? []).flatMap((c) => c.projectIds));
    const unassignedProjects = (projects ?? []).filter((p) => !colIds.has(p.id));
    if (unassignedProjects.length > 0) {
      items.push({
        key: 'col:unassigned',
        label: (
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <FolderOpenOutlined style={{ fontSize: 13, opacity: 0.55, flexShrink: 0 }} />
            <span className="tt-ellipsis">{`未分配 (${unassignedProjects.length})`}</span>
          </span>
        ),
        children: unassignedProjects.map((p) => ({
          key: `colproj:unassigned:${p.id}`,
          label: projBadgeRow(p),
        })),
        onTitleClick: () => {
          openUnassignedView();
          expandCol('col:unassigned');
        },
      });
    }
    // 标签 = 平面条目（第 36 轮 A2）：点击开该标签的卡片墙（subTab=tag:<id>），
    // 计数与集合条目同口径；行首标签图标随标签色（未设色淡显）；项目数 0 的标签
    // 仍显示，便于发现空标签。分组标题仅在有标签时出现（2026-11-03 对齐期望图）。
    if ((tags ?? []).length > 0) {
      items.push({ key: 'sep-tags', label: '标签' });
      for (const t of tags ?? []) {
        items.push({
          key: `tag:${t.id}`,
          label: (
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
              <TagsOutlined
                style={{
                  fontSize: 12,
                  color: t.color ?? undefined,
                  opacity: t.color !== null ? 0.9 : 0.5,
                  flexShrink: 0,
                }}
              />
              <span className="tt-ellipsis">{`${t.name} (${t.projectCount})`}</span>
            </span>
          ),
        });
      }
    }
    if (activeTab !== undefined) {
      if (activeTab.kind === 'overview') {
        // 总览屏（subTab=null）→ 工作台总览；卡片墙视图 → view:*/col:*/tag:* → 高亮对应条目
        if (activeTab.subTab === null) selected = 'view:all';
        else if (
          activeTab.subTab.startsWith('view:') ||
          activeTab.subTab.startsWith('col:') ||
          activeTab.subTab.startsWith('tag:')
        )
          selected = activeTab.subTab;
      } else if (activeTab.kind === 'project' && activeTab.projectId !== null) {
        selected = `proj:${activeTab.projectId}:files`;
      } else if (activeTab.kind === 'settings' && activeTab.subTab !== null) {
        selected = `set:${activeTab.subTab}`;
      }
    }
  } else if (domain === 'git') {
    items.push({ key: 'git-overview', label: '跨项目 Git 总览' });
    if (activeTab?.kind === 'project' && activeTab.projectId !== null)
      selected = `proj:${activeTab.projectId}:git`;
    else if (activeTab?.kind === 'search' && activeTab.subTab === 'git-overview') selected = 'git-overview';
  } else if (domain === 'search') {
    items.push({ key: 'search-all', label: '全局搜索（Ctrl+K）' });
    items.push({ key: 'search-current', label: '在当前项目内搜索' });
    selected = '';
  } else if (domain === 'activity') {
    // 活动中心（FR-13.8 / T-105）：单页三页签，侧栏只一个入口
    items.push({ key: 'activity-hub', label: '活动中心' });
    if (activeTab?.kind === 'activity') selected = 'activity-hub';
  } else if (domain === 'settings') {
    // 设置域原先没有任何分支 → items 恒为空菜单（用户报障："左侧设置里面是空的，啥都没有"）。
    // 这里按 sections.ts 的单一来源列分组，点击后打开设置标签并滚动到对应分组。
    for (const s of SETTINGS_SECTIONS) items.push({ key: `set:${s.key}`, label: s.label });
    const cur =
      activeTabId !== null ? useAppStore.getState().tabs.find((t) => t.id === activeTabId) : undefined;
    selected = cur !== undefined && cur.kind === 'settings' && cur.subTab !== null ? `set:${cur.subTab}` : '';
  }

  // ---- 项目区（UI 重设，用户反馈"项目多了特别乱"）----
  // 单行条目：名称（别名）+ 别名时的原名灰显 + 悬停显形的相对时间（信息降噪，悬停/选中才现）；
  // 过滤框：输入即筛名称/别名/路径，非空时忽略 30 项折叠直接列全部匹配；
  // 折叠：超 30 项默认保留前 30 + 「还有 X 个项目 ▾」就地展开/收起（T-121 交互修订）。
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [projFilter, setProjFilter] = useState('');
  const filterKw = projFilter.trim().toLowerCase();
  const matchedProjects = (projects ?? []).filter(
    (p) =>
      filterKw === '' ||
      p.diskName.toLowerCase().includes(filterKw) ||
      (p.alias ?? '').toLowerCase().includes(filterKw) ||
      p.dirPath.toLowerCase().includes(filterKw),
  );
  const filtering = filterKw !== '';
  const visibleProjects = filtering ? matchedProjects : matchedProjects.slice(0, 30);
  const overflowCount = filtering ? 0 : matchedProjects.length - visibleProjects.length;
  const overflowItems = filtering ? [] : matchedProjects.slice(30);
  const projectItems = visibleProjects.map((p) => ({
    key: `proj:${p.id}:files`,
    // data-project-id 供 document 级右键委托定位项目（第 29 轮）
    label: (
      <span
        data-project-id={p.id}
        className="tt-proj-row"
        title={`${p.alias ?? p.diskName}${p.alias !== null ? `\n原名：${p.diskName}` : ''}\n${p.dirPath}`}
      >
        {/* 行首项目徽标（2026-11-03 拍板）：首字母/自定义头像 + 按项目稳定着色，与卡片同组件 */}
        <ProjectBadge p={p} size={18} />
        <span className="tt-ellipsis tt-proj-name">{p.alias ?? p.diskName}</span>
        {p.alias !== null && <span className="tt-ellipsis tt-mono tt-proj-disk">{p.diskName}</span>}
        <span
          className="tt-proj-ago"
          title={
            p.lastOpenedAt === null
              ? '从未打开'
              : `最后打开：${new Date(p.lastOpenedAt).toLocaleString('zh-CN')}`
          }
        >
          {openAgo(p.lastOpenedAt)}
        </span>
      </span>
    ),
  }));
  const expandedRows: SidebarItem[] =
    overflowOpen === true
      ? overflowItems
          .map((p) => projectItems.find((it) => it.key === `proj:${p.id}:files`))
          .filter((it) => it !== undefined)
      : [];
  const overflowRows: SidebarItem[] =
    overflowCount > 0
      ? [
          {
            key: 'tt-overflow-toggle',
            label: `${overflowOpen ? '收起' : '还有'} ${overflowCount} 个项目 ${overflowOpen ? '▴' : '▾'}`,
          },
          ...expandedRows,
        ]
      : [];
  // 过滤框条目（容器非动作：className 去掉菜单 hover/选中外观，onClick 有守卫）
  const filterRow: SidebarItem = {
    key: 'tt-proj-filter',
    className: 'tt-proj-filter-item',
    label: (
      <Input
        size="small"
        allowClear
        placeholder="筛选项目…"
        value={projFilter}
        onChange={(e) => setProjFilter(e.target.value)}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        data-testid="sidebar-project-filter"
      />
    ),
  };
  if (domain === 'projects') {
    items.push({ key: 'sep-projects', label: '项目' });
    items.push(filterRow);
    items.push(...projectItems);
    items.push(...overflowRows);
  } else if (domain === 'git') {
    items.push({ key: 'sep-projects', label: '项目 Git' });
    items.push(filterRow);
    items.push(...projectItems.map((it) => ({ ...it, key: it.key.replace(':files', ':git') })));
    items.push(...overflowRows.map((it) => ({ ...it, key: it.key.replace(':files', ':git') })));
  } else if (domain === 'archives') {
    items.push({ key: 'sep-projects', label: '项目架构图' });
    items.push(filterRow);
    items.push(...projectItems.map((it) => ({ ...it, key: it.key.replace(':files', ':archives') })));
    items.push(...overflowRows.map((it) => ({ ...it, key: it.key.replace(':files', ':archives') })));
    if (activeTab?.kind === 'project' && activeTab.projectId !== null)
      selected = `proj:${activeTab.projectId}:archives`;
  } else if (domain === 'docs') {
    items.push({ key: 'doclib', label: '文档库（跨项目浏览）' });
    items.push({ key: 'sep-projects', label: '项目文档' });
    items.push(filterRow);
    items.push(...projectItems.map((it) => ({ ...it, key: it.key.replace(':files', ':docs') })));
    items.push(...overflowRows.map((it) => ({ ...it, key: it.key.replace(':files', ':docs') })));
    if (activeTab?.kind === 'project' && activeTab.projectId !== null)
      selected = `proj:${activeTab.projectId}:docs`;
    else if (activeTab?.kind === 'doclib') selected = 'doclib';
  }

  // 选中键：卡片墙/总览由 subTab 直接映射；项目页签高亮主列表对应行；
  // 活动项目所属集合的成员行同样点亮（从集合展开列表打开项目后，归属处有标识）
  const selectedKeys: string[] = selected !== '' ? [selected] : [];
  if (domain === 'projects' && activeTab?.kind === 'project' && activeTab.projectId !== null) {
    const pid = activeTab.projectId;
    const inSomeCol = (collections ?? []).some((c) => c.projectIds.includes(pid));
    if (inSomeCol) {
      for (const c of collections ?? []) {
        if (c.projectIds.includes(pid)) selectedKeys.push(`colproj:${c.id}:${pid}`);
      }
    } else if (selected === '') {
      // 未归属任何集合：点亮「未分配」虚拟分组的成员行
      selectedKeys.push(`colproj:unassigned:${pid}`);
    }
  }

  const onClick = (e: { key: string }): void => {
    const key = e.key;
    if (key === 'tt-overflow-toggle') {
      // 折叠行：就地展开/收起剩余项目（T-121 交互修订，不再跳卡片墙）
      setOverflowOpen(!overflowOpen);
      return;
    }
    if (key === 'tt-proj-filter') {
      // 过滤框条目是容器不是动作（输入框自身已 stopPropagation，双保险）
      return;
    }
    if (key.startsWith('set:')) {
      // 设置分组：kind=settings 的标签 key 不含 subTab，所以会复用同一个设置标签并同步定位
      openTab(
        { kind: 'settings', projectId: null, targetPath: null, subTab: key.slice(4), scroll: 0 },
        '设置',
      );
      return;
    }
    if (key.startsWith('view:')) {
      // 工作台总览（Dashboard）与卡片墙是两个屏：只有 view:all 落到总览，
      // 最近打开/已固定以及"我的视图"都落到各自的卡片墙标签（各自独立，可并存）。
      if (key === 'view:all') openWorkbench();
      else openView(key.slice(5));
      return;
    }
    if (key === 'git-overview') {
      openTab(
        { kind: 'search', projectId: null, targetPath: null, subTab: 'git-overview', scroll: 0 },
        'Git 总览',
      );
      return;
    }
    if (key === 'activity-hub') {
      openTab({ kind: 'activity', projectId: null, targetPath: null, subTab: null, scroll: 0 }, '活动中心');
      return;
    }
    if (key === 'doclib') {
      openTab({ kind: 'doclib', projectId: null, targetPath: null, subTab: null, scroll: 0 }, '文档库');
      return;
    }
    if (key === 'search-all') {
      useAppStore.getState().setPalette(true);
      return;
    }
    if (key === 'search-current') {
      const tab = useAppStore.getState().tabs.find((t) => t.id === activeTabId);
      if (tab?.projectId == null) {
        void message.info('请先打开一个项目');
        return;
      }
      // 体检 P2：把项目作用域传给命令面板（原先只开面板，scope 仍是全局）
      useAppStore.getState().setPalette(true, { scope: 'project' });
      return;
    }
    if (key.startsWith('tag:')) {
      // 标签条目点击 = 打开该标签的卡片墙视图，标签名作标签页标题
      const t = (tags ?? []).find((x) => x.id === key.slice(4));
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      openTab(
        { kind: 'overview', projectId: null, targetPath: null, subTab: key, scroll: 0 },
        t?.name ?? '标签',
      );
      return;
    }
    if (key.startsWith('col:')) {
      // 集合标题点击通常走 onTitleClick（开卡片墙+展开）；此处兜底同动作
      openCollectionView(key.slice(4));
      return;
    }
    if (key.startsWith('colproj:')) {
      // 集合成员项目直接点开（files 页签），与主列表点项目一致
      const pid = key.split(':')[2];
      const p = (projects ?? []).find((x) => x.id === pid);
      if (p !== undefined) openProject(p, 'files');
      return;
    }
    if (key.startsWith('proj:')) {
      const [, pid, sub] = key.split(':');
      const p = (projects ?? []).find((x) => x.id === pid);
      if (p !== undefined && sub !== undefined) openProject(p, sub);
    }
  };

  return (
    <div
      data-testid="sidebar"
      style={{ height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 }}
    >
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        <Menu
          mode="inline"
          inlineCollapsed={false}
          selectedKeys={selectedKeys}
          items={items.map((it) =>
            it.key.startsWith('sep-')
              ? {
                  key: it.key,
                  type: 'group' as const,
                  // 分组标题行 + 号新建入口（2026-11-03：「新建视图…」/新建集合都不再占
                  // 列表行）；stopPropagation 防止冒泡进菜单交互
                  label:
                    it.key === 'sep-views' ? (
                      groupHead('我的视图', '新建视图', 'sidebar-view-add', () =>
                        setViewEditor({ initial: null }),
                      )
                    ) : it.key === 'sep-collections' ? (
                      groupHead('集合', '新建集合', 'sidebar-collection-add', () => setCreateColOpen(true))
                    ) : (
                      <span className="tt-side-label">{it.label}</span>
                    ),
                }
              : it,
          )}
          onClick={onClick}
          onOpenChange={(keys) => setColKeysPersist(keys)}
          openKeys={colOpenKeys}
          style={{ borderInlineEnd: 'none' }}
        />
      </div>
      {/* 侧栏底部账户条（FR-13.7）：常驻、不随菜单滚动 */}
      <AccountBar />
      {/* 受控右键菜单（第 29 轮项目 / 第 31 轮集合，文件树/项目卡片同款）：固定定位 + document mousedown 关闭，
          容器 onMouseDown 阻止冒泡保证菜单内点击先于关闭执行 */}
      {ctxMenu !== null &&
        (ctxProject !== undefined || ctxCollection !== undefined || ctxView !== undefined) && (
          <div
            ref={ctxMenuRef}
            data-testid="sidebar-ctx-menu"
            style={{
              position: 'fixed',
              // 锚点固定在指针，坐标由 useMenuPlacement 按实测尺寸算出（翻转优先）
              left: ctxPlacement?.left ?? ctxMenu.x,
              top: ctxPlacement?.top ?? ctxMenu.y,
              zIndex: 1050,
              ...MENU_BOX_STYLE,
              borderRadius: 8,
              background: SEMANTIC.layoutBg,
              boxShadow: '0 6px 16px rgba(0, 0, 0, 0.16)',
              padding: 4,
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <Menu
              selectable={false}
              style={{ border: 'none', background: 'transparent' }}
              items={ctxItems}
              onClick={({ key }) => handleCtxAction(key)}
            />
          </div>
        )}
      {moveTarget !== null && (
        <MoveToCollectionModal key={moveTarget.id} project={moveTarget} onClose={() => setMoveTarget(null)} />
      )}
      {/* 改别名：只写索引库，不动磁盘；空值 = 清除别名（服务端把 '' 归一为 null） */}
      <Modal
        title="改别名（仅写索引库，不动磁盘，L1）"
        open={aliasTarget !== null}
        destroyOnClose
        onCancel={() => setAliasTarget(null)}
        onOk={() => {
          if (aliasTarget === null) return;
          aliasMutation.mutate({ id: aliasTarget.id, rev: aliasTarget.rev, alias: aliasDraft });
        }}
        confirmLoading={aliasMutation.isPending}
        okText="保存"
        cancelText="取消"
      >
        <Form layout="vertical">
          <Form.Item label={`当前磁盘目录名：${aliasTarget?.diskName ?? ''}（保持不变）`}>
            <Input
              value={aliasDraft}
              onChange={(e) => setAliasDraft(e.target.value)}
              placeholder="输入新别名，留空清除"
              maxLength={100}
            />
          </Form.Item>
        </Form>
      </Modal>

      {pickerProject !== null && (
        <CollectionPickerModal
          key={pickerProject.id}
          project={pickerProject}
          onClose={() => setPickerProject(null)}
        />
      )}
      {avatarProject !== null && (
        <ProjectAvatarModal
          key={avatarProject.id}
          project={avatarProject}
          onClose={() => setAvatarProject(null)}
        />
      )}
      <CollectionEditModal
        collection={editingCol}
        collections={collections ?? []}
        onClose={() => setEditingCol(null)}
      />
      {createColOpen && (
        <CollectionEditModal
          key="create-col"
          collection={null}
          create
          onClose={() => setCreateColOpen(false)}
        />
      )}
      {viewEditor !== null && (
        <CustomViewModal
          key={viewEditor.initial?.id ?? 'new'}
          initial={viewEditor.initial}
          onClose={() => setViewEditor(null)}
        />
      )}
    </div>
  );
}
