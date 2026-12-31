/**
 * 媒体工具条三区化（T-169）：
 *   左 = 筛选（树开关、标题计数、类型分段、颜色▾、搜索框、多选开关）
 *   中 = flex 留白
 *   右 = 视图（裁切|适应、布局、尺寸滑块+数字、全屏、⋯）
 * 低频项（自动滚动、找相似）收进 ⋯；页面内不再重复放「重新分析」（只留空态与页头）。
 * ≥1200px 时单行不折行；更窄由 base.css 允许换行。
 */
import { useState } from 'react';
import { Button, Input, InputNumber, Popover, Segmented, Slider, Tooltip } from 'antd';
import {
  AppstoreOutlined,
  BlockOutlined,
  BorderOutlined,
  CheckSquareOutlined,
  EllipsisOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { AutoScrollControl } from './AutoScrollControl';
import { ColorFilterPopover } from './ColorFilterPopover';
import {
  MEDIA_SIZE_MAX,
  MEDIA_SIZE_MIN,
  type MediaFit,
  type MediaLayout,
  type MediaViewPrefs,
} from './mediaHelpers';
import type { MediaKindFilter } from './mediaTreeModel';

export interface MediaToolbarProps {
  showTreeToggle: boolean;
  treeOpen: boolean;
  onToggleTree: () => void;
  shownCount: number;
  totalCount: number;
  kind: MediaKindFilter;
  onKindChange: (next: MediaKindFilter) => void;
  color: string | null;
  onColorChange: (next: string | null) => void;
  colorCounts: Record<string, number>;
  search: string;
  onSearchChange: (next: string) => void;
  multiMode: boolean;
  onMultiModeChange: (next: boolean) => void;
  view: MediaViewPrefs;
  onViewChange: (patch: Partial<MediaViewPrefs>) => void;
  isFull: boolean;
  onToggleFull: () => void;
  /** 自动滚动目标容器（网格滚动区） */
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onFindSimilar: () => void;
  findSimilarDisabled: boolean;
}

const FIT_OPTIONS: Array<{ value: MediaFit; label: string; tip: string }> = [
  { value: 'cover', label: '裁切', tip: '裁切铺满（cover）：填满卡片，超出部分裁掉' },
  { value: 'contain', label: '适应', tip: '适应显示（contain）：完整显示，不足处留白' },
];

const LAYOUT_OPTIONS: Array<{ value: MediaLayout; icon: React.JSX.Element; tip: string }> = [
  { value: 'grid', icon: <AppstoreOutlined />, tip: '网格' },
  { value: 'two', icon: <BlockOutlined />, tip: '双列' },
  { value: 'one', icon: <BorderOutlined />, tip: '单列' },
];

export function MediaToolbar({
  showTreeToggle,
  treeOpen,
  onToggleTree,
  shownCount,
  totalCount,
  kind,
  onKindChange,
  color,
  onColorChange,
  colorCounts,
  search,
  onSearchChange,
  multiMode,
  onMultiModeChange,
  view,
  onViewChange,
  isFull,
  onToggleFull,
  scrollRef,
  onFindSimilar,
  findSimilarDisabled,
}: MediaToolbarProps): React.JSX.Element {
  const [moreOpen, setMoreOpen] = useState(false);
  const filtered = shownCount !== totalCount;
  const countText = filtered ? `媒体（${shownCount} / ${totalCount}）` : `媒体（${totalCount}）`;

  const setSize = (raw: number | null): void => {
    if (raw === null || !Number.isFinite(raw)) return;
    onViewChange({ size: Math.min(MEDIA_SIZE_MAX, Math.max(MEDIA_SIZE_MIN, Math.round(raw))) });
  };

  return (
    <div className="tt-media-toolbar" data-testid="media-toolbar">
      {/* 左：筛选 */}
      <div className="tt-media-toolbar-left">
        {showTreeToggle && (
          <Tooltip title={treeOpen ? '收起媒体资源树' : '展开媒体资源树'}>
            <Button
              size="small"
              type={treeOpen ? 'default' : 'text'}
              aria-label={treeOpen ? '收起媒体资源树' : '展开媒体资源树'}
              aria-pressed={treeOpen}
              icon={treeOpen ? <MenuFoldOutlined /> : <MenuUnfoldOutlined />}
              onClick={onToggleTree}
              data-testid="media-tree-toggle"
            />
          </Tooltip>
        )}
        <span className="tt-media-count" data-testid="media-count">
          {countText}
        </span>
        <Segmented
          size="small"
          value={kind}
          onChange={(v) => onKindChange(v as MediaKindFilter)}
          options={[
            { label: '全部', value: 'all' },
            { label: '图片', value: 'image' },
            { label: '视频', value: 'video' },
            { label: '音频', value: 'audio' },
          ]}
          data-testid="media-kind"
        />
        <ColorFilterPopover value={color} onChange={onColorChange} counts={colorCounts} />
        <Input
          size="small"
          allowClear
          prefix={<SearchOutlined style={{ opacity: 0.5 }} />}
          placeholder="搜索媒体…"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          data-testid="media-search"
          style={{ width: 150 }}
        />
        <Tooltip title={multiMode ? '退出多选（清空已选）' : '多选：在网格与左树勾选，底部出现批量操作条'}>
          <Button
            size="small"
            type={multiMode ? 'primary' : 'default'}
            icon={<CheckSquareOutlined />}
            aria-pressed={multiMode}
            onClick={() => onMultiModeChange(!multiMode)}
            data-testid="media-multi-toggle"
          >
            多选
          </Button>
        </Tooltip>
      </div>

      <span className="tt-media-toolbar-gap" />

      {/* 右：视图 */}
      <div className="tt-media-toolbar-right">
        <Segmented
          size="small"
          value={view.fit}
          onChange={(v) => onViewChange({ fit: v as MediaFit })}
          options={FIT_OPTIONS.map((o) => ({
            value: o.value,
            label: (
              <Tooltip title={o.tip}>
                <span>{o.label}</span>
              </Tooltip>
            ),
          }))}
          data-testid="media-fit"
        />
        <Segmented
          size="small"
          value={view.layout}
          onChange={(v) => onViewChange({ layout: v as MediaLayout })}
          options={LAYOUT_OPTIONS.map((o) => ({
            value: o.value,
            label: (
              <Tooltip title={o.tip}>
                <span>{o.icon}</span>
              </Tooltip>
            ),
          }))}
          data-testid="media-layout"
        />
        <Tooltip title={view.layout === 'grid' ? '缩略图大小（px）' : '缩略图大小（网格布局生效）'}>
          <span className="tt-media-size" data-testid="media-size-control">
            <AppstoreOutlined style={{ opacity: 0.6, fontSize: 12 }} />
            <Slider
              min={MEDIA_SIZE_MIN}
              max={MEDIA_SIZE_MAX}
              step={4}
              value={view.size}
              disabled={view.layout !== 'grid'}
              onChange={(v: number) => onViewChange({ size: v })}
              tooltip={{ formatter: (v) => `${v ?? ''}px` }}
              style={{ width: 110, margin: '0 4px' }}
              data-testid="media-size-slider"
            />
            <InputNumber
              size="small"
              min={MEDIA_SIZE_MIN}
              max={MEDIA_SIZE_MAX}
              step={4}
              controls={false}
              value={view.size}
              disabled={view.layout !== 'grid'}
              onChange={setSize}
              style={{ width: 56 }}
              data-testid="media-size-input"
              aria-label="缩略图大小（px）"
            />
            <span style={{ fontSize: 11, opacity: 0.6 }}>px</span>
          </span>
        </Tooltip>
        <Tooltip title={isFull ? '退出全屏（F11）' : '全屏（F11）'}>
          <Button
            size="small"
            aria-label={isFull ? '退出全屏' : '全屏'}
            icon={isFull ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
            onClick={onToggleFull}
            data-testid="media-fullscreen"
          />
        </Tooltip>
        <Popover
          open={moreOpen}
          onOpenChange={setMoreOpen}
          trigger="click"
          placement="bottomRight"
          content={
            <div className="tt-media-more-panel" data-testid="media-more-panel">
              <div className="tt-media-more-label">自动滚动</div>
              <AutoScrollControl targetRef={scrollRef} />
              <div className="tt-media-more-sep" />
              <Button
                size="small"
                block
                disabled={findSimilarDisabled}
                onClick={() => {
                  onFindSimilar();
                  setMoreOpen(false);
                }}
                data-testid="media-more-find-similar"
              >
                找相似（对选中的一张图）
              </Button>
              {findSimilarDisabled && (
                <div className="tt-media-more-hint">
                  先选中一张图片（多选模式勾选），或右键卡片「找相似图」
                </div>
              )}
            </div>
          }
        >
          <Tooltip title="更多（自动滚动 / 找相似）">
            <Button size="small" aria-label="更多" icon={<EllipsisOutlined />} data-testid="media-more-btn" />
          </Tooltip>
        </Popover>
      </div>
    </div>
  );
}
