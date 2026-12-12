/**
 * 项目卡片（卡片墙 / 工作台总览共用）。
 * 从 Workbench.tsx 原地抽出：总览（Dashboard）也要放项目卡片，而 Workbench 已引用 Dashboard，
 * 若 Dashboard 反向 import Workbench 会形成循环依赖。
 */
import { App, Card, Checkbox, Dropdown, Menu, Tag } from 'antd';
import { LoadingOutlined, MoreOutlined, StarFilled, WarningOutlined } from '@ant-design/icons';
import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { CollectionInfo, ProjectSummary } from '@ttfolio/shared';
import { useAppStore } from '@/app/store';
import { LanguageBar } from '@/components/LanguageBar';
import { relTime } from '@/lib/format';
import { typeLabel } from '@/components/DetailPanel';
import { RelocateModal } from '@/features/workbench/RelocateModal';
import { CollectionPickerModal } from '@/features/workbench/CollectionPickerModal';
import {
  buildProjectMenu,
  useArchiveProject,
  useRemoveProject,
  downloadProjectReport,
} from '@/features/workbench/projectMenu';
import { ProjectAvatarModal } from '@/features/workbench/ProjectAvatarModal';
import { ProjectBadge } from '@/components/ProjectBadge';
import { SEMANTIC } from '@/theme/tokens';
import { MENU_BOX_STYLE, useMenuPlacement } from '@/lib/useClampedMenuPosition';

export function ProjectCard({
  p,
  onOpen,
  onPin,
  onAnalyze,
  selected,
  selectMode,
  onToggleSelect,
  dragIds,
}: {
  p: ProjectSummary;
  onOpen: () => void;
  onPin: () => void;
  onAnalyze: () => void;
  /**
   * 批量多选（FR-13.10 / T-107；第 90 轮收敛）：selectMode 为真才启用勾选角标与点选
   * （显式选择模式，用户 2026-10-31 点名——非模式零选择入口）；shift 透传给上层做范围选
   */
  selected?: boolean;
  selectMode?: boolean;
  onToggleSelect?: (opts?: { shift?: boolean }) => void;
  /** 拖拽归类（FR-15.2 / T-143）：本次拖动携带的项目 id（选择模式整组=选中集）；
   *  缺省拖单卡。数据写 dataTransfer 的 application/x-ttfolio-projects 通道，侧栏集合行接收 */
  dragIds?: string[];
}): React.JSX.Element {
  const { message } = App.useApp();
  const queryClient2 = useQueryClient();
  const [relocateOpen, setRelocateOpen] = useState(false);
  // 项目头像弹窗（可选功能 2026-10-29）
  const [avatarOpen, setAvatarOpen] = useState(false);
  // 归属集合徽标（评审：归属结果不可见——加完集合必须去侧栏/集合视图才能确认）。
  // p.collections 只有 id，集合名走共享的 ['collections'] 缓存映射；最多展示 2 个 + 溢出计数。
  const { data: collections } = useQuery({
    queryKey: ['collections'],
    queryFn: () => api.get<CollectionInfo[]>('/api/collections'),
  });
  const collectionNames = (collections ?? []).filter((c) => p.collections.includes(c.id)).map((c) => c.name);
  // 右键菜单（第 28 轮）：受控固定定位菜单——「…」图标的 Dropdown 只覆盖图标本身，
  // 卡片主体右键此前弹的是浏览器默认菜单。菜单 items 与「…」Dropdown 共用一份。
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const ctxMenuRef = useRef<HTMLDivElement>(null);
  const ctxPlacement = useMenuPlacement(ctxMenuRef, ctxMenu);
  // 归属集合弹窗：条件渲染 + key=项目 id，每次打开全新挂载（勾选态取打开瞬间快照）
  const [pickerOpen, setPickerOpen] = useState(false);
  // 移除登记/移除并删除（T-129 收敛到共享 hook，与侧栏右键/表格同源；弹窗在 hook 内）
  const removeProject = useRemoveProject();
  const clearAvatar = useMutation({
    mutationFn: () => api.del(`/api/projects/${p.id}/avatar`),
    onSuccess: () => {
      void message.success('已恢复默认首字母');
      void queryClient2?.invalidateQueries({ queryKey: ['projects'] });
    },
  });

  // 「打开文件页」强制 files；「打开项目」跟随默认页签设置（onOpen）
  const openFiles = (): void => {
    useAppStore.getState().requestAutoOpenProject(p.id);
    useAppStore
      .getState()
      .openTab(
        { kind: 'project', projectId: p.id, targetPath: null, subTab: 'files', scroll: 0 },
        p.alias ?? p.diskName,
      );
    void api.post(`/api/projects/${p.id}/open`);
  };
  // 菜单定义与分发收敛到共享模块（与表格视图共用一份，评审 P2）：确认类动作注入
  const archiveProject = useArchiveProject();
  const menu = buildProjectMenu(p, {
    onOpen,
    onOpenFiles: openFiles,
    onPin,
    onAnalyze,
    onCollections: () => setPickerOpen(true),
    onArchive: () => archiveProject(p),
    onRelocate: () => setRelocateOpen(true),
    onUnregister: () => removeProject(p, 'unregister'),
    onDelete: () => removeProject(p, 'delete'),
    onSetAvatar: () => setAvatarOpen(true),
    onClearAvatar: () => clearAvatar.mutate(),
    onReport: () => {
      void downloadProjectReport(p)
        .then((m) => void message.success(m))
        .catch(() => void message.error('报告导出失败'));
    },
    message,
  });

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

  return (
    <Card
      hoverable
      size="small"
      data-card-project-id={p.id}
      draggable={dragIds !== undefined}
      onDragStart={(e) => {
        if (dragIds === undefined || dragIds.length === 0) return;
        e.dataTransfer.setData('application/x-ttfolio-projects', JSON.stringify(dragIds));
        e.dataTransfer.effectAllowed = 'copyMove';
      }}
      style={{
        position: 'relative',
        borderColor: selected === true ? SEMANTIC.primary : p.pathOk ? undefined : SEMANTIC.error,
        boxShadow: selected === true ? `0 0 0 1px ${SEMANTIC.primary}` : undefined,
      }}
      onClick={(e) => {
        // 三类点击要忽略（都沿 React 树冒泡到卡片，会造成「点弹窗按钮却打开项目/切页」）：
        // 1) Dropdown 菜单项：弹层 DOM 挂在触发器父节点（卡片内），closest 可识别
        if ((e.target as HTMLElement).closest('.ant-dropdown') !== null) return;
        // 2) 受控右键菜单：菜单项 click 冒泡到卡片会误开项目
        if ((e.target as HTMLElement).closest('[data-testid="project-ctx-menu"]') !== null) return;
        // 3) Modal 弹窗内按钮：portal 到 body，DOM 上不在卡片内——用 contains 识别
        if (!e.currentTarget.contains(e.target as Node)) return;
        // 选择模式（第 90 轮收敛）：点击（含 Ctrl/⌘/Shift）一律切换选中、不打开项目，
        // Shift 交给上层做范围选；非模式点卡片就是打开项目（无任何选择分支）
        if (selectMode === true && onToggleSelect !== undefined) {
          onToggleSelect({ shift: e.shiftKey });
          return;
        }
        onOpen();
      }}
      onContextMenu={(e) => {
        // 弹层/Modal 内的右键不接管（弹层挂卡片外或 body，contains 可识别）
        if (!e.currentTarget.contains(e.target as Node)) return;
        e.preventDefault();
        // 边界收口：贴右边留菜单宽度、贴底下留菜单高度（14 项约 520px），小窗口下保底 8px
        setCtxMenu({
          // 粗钳交给实测 hook：菜单宽度随项数变化，写死 232 会溢出窗口
          x: e.clientX,
          y: e.clientY,
        });
      }}
      data-testid="project-card"
      title={
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, maxWidth: '100%' }}>
          {selectMode === true && onToggleSelect !== undefined && (
            <Checkbox
              className={`tt-card-check${selected === true ? ' tt-card-check-on' : ''} tt-card-check-mode`}
              checked={selected === true}
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelect();
              }}
            />
          )}
          <ProjectBadge p={p} size={24} />
          <span className="tt-ellipsis">{p.alias ?? p.diskName}</span>
          {/* v2 降噪：已固定从标签改为标题栏星标；「别名」标签删除（下方有原名行） */}
          {p.isPinned && <StarFilled style={{ color: SEMANTIC.warning, flexShrink: 0, fontSize: 12 }} />}
          {p.pathOk === false ? (
            <Tag style={{ flexShrink: 0 }} color="error" icon={<WarningOutlined />}>
              目录失效
            </Tag>
          ) : p.status === 'archived' ? (
            <Tag style={{ flexShrink: 0 }}>已归档</Tag>
          ) : p.analyzedAt === null ? (
            // 「分析中」（T-119）：已登记尚未完成首次分析——完成经 project.analyzed SSE 刷新消失
            <Tag style={{ flexShrink: 0 }} color="processing" icon={<LoadingOutlined spin />}>
              分析中
            </Tag>
          ) : (
            <Tag style={{ flexShrink: 0 }} color="blue">
              {typeLabel(p.type)}
            </Tag>
          )}
        </span>
      }
      extra={
        // 卡片主体右键已由受控菜单接管，这里收窄为纯点击触发，避免两种右键菜单并存
        <Dropdown menu={{ items: menu.items, onClick: ({ key }) => menu.onAction(key) }} trigger={['click']}>
          <MoreOutlined onClick={(e) => e.stopPropagation()} />
        </Dropdown>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {/* v2 降噪重排（用户反馈"项目多了显得乱"）：彩色标签堆 → 轻量信息行。
            标题栏只留一个类型/状态标签；固定=星标；原名=灰显小字；git/语言/打开时间/
            文档/架构图全部走低饱和信息行，集合保留最小 chips。 */}
        {p.alias !== null && (
          <div
            className="tt-ellipsis tt-mono"
            style={{ fontSize: 11, opacity: 0.6, marginTop: -2 }}
            title={`原名：${p.diskName}`}
          >
            {p.diskName}
          </div>
        )}
        <LanguageBar languages={p.languages} />
        {p.techStack.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {p.techStack.slice(0, 3).map((t) => (
              <Tag key={t} style={{ marginInlineEnd: 0 }}>
                {t}
              </Tag>
            ))}
            {p.techStack.length > 3 && <Tag style={{ marginInlineEnd: 0 }}>+{p.techStack.length - 3}</Tag>}
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, opacity: 0.8 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span
              className="tt-ellipsis"
              style={{ flex: '0 1 auto', minWidth: 0 }}
              title={p.gitIsRepo ? `分支：${p.gitBranch ?? '（无分支）'}` : '该目录不是 git 仓库'}
            >
              {p.gitIsRepo ? `${p.gitBranch ?? '（无分支）'}${p.gitDirty ? ' · 有改动' : ''}` : '非 git 仓库'}
            </span>
            <span style={{ opacity: 0.7, flexShrink: 0 }}>{relTime(p.gitLastCommitAt)}</span>
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span>
              {p.primaryLanguage ?? (p.analyzedAt === null ? '未分析' : '无代码文件')}
              {p.languages.length > 0 && p.languages[0] !== undefined ? ` · ${p.languages[0].percent}%` : ''}
            </span>
            <span
              style={{
                color: p.hasDocs ? SEMANTIC.success : undefined,
                opacity: p.hasDocs ? undefined : 0.5,
              }}
            >
              文档{p.hasDocs ? ' ✓' : ' ✗'}
            </span>
            <span
              style={{
                color: p.hasArch ? SEMANTIC.success : undefined,
                opacity: p.hasArch ? undefined : 0.5,
              }}
            >
              架构图{p.hasArch ? ' ✓' : ' ✗'}
            </span>
          </span>
          <span style={{ opacity: 0.7 }}>
            {relTime(p.lastOpenedAt)} · 打开 {p.openCount} 次
          </span>
        </div>
        {collectionNames.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {collectionNames.slice(0, 2).map((n) => (
              <Tag key={n} color="purple" style={{ marginInlineEnd: 0 }}>
                📁{n}
              </Tag>
            ))}
            {collectionNames.length > 2 && (
              <Tag style={{ marginInlineEnd: 0 }}>+{collectionNames.length - 2} 集合</Tag>
            )}
          </div>
        )}
        {p.pathOk === false && (
          <Tag
            color="error"
            icon={<WarningOutlined />}
            style={{ marginInlineEnd: 0, alignSelf: 'flex-start' }}
          >
            路径失效
          </Tag>
        )}
      </div>
      {avatarOpen && <ProjectAvatarModal key={p.id} project={p} onClose={() => setAvatarOpen(false)} />}
      <RelocateModal
        projectId={p.id}
        name={p.alias ?? p.diskName}
        dirPath={p.dirPath}
        open={relocateOpen}
        onClose={() => setRelocateOpen(false)}
      />
      {pickerOpen && <CollectionPickerModal key={p.id} project={p} onClose={() => setPickerOpen(false)} />}
      {/* 受控右键菜单（第 28 轮，文件树 0.2.3 同款模式）：固定定位 + document mousedown 关闭，
          容器 onMouseDown 阻止冒泡保证菜单内点击先于关闭执行；卡片 onClick 已排除本容器 */}
      {ctxMenu !== null && (
        <div
          ref={ctxMenuRef}
          data-testid="project-ctx-menu"
          style={{
            position: 'fixed',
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
            items={menu.items}
            onClick={({ key }) => {
              setCtxMenu(null);
              menu.onAction(key);
            }}
          />
        </div>
      )}
    </Card>
  );
}
