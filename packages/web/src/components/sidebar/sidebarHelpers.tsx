/**
 * 侧栏的纯展示辅助（P1-② 第一步：先把不依赖状态的部分搬出 1092 行的 Sidebar）。
 *
 * 这三个函数都是「输入 → 元素/字符串」，不碰 state、不碰网络，所以可以单独测。
 * 留在 Sidebar 里时，viewTitle 的映射曾经漏过 'recent'/'pinned'，导致标签标题
 * 直接显示 `recent` 字面量——现在有单测钉住。
 */
import React from 'react';
import { EyeOutlined, PlusOutlined } from '@ant-design/icons';
import { Tooltip } from 'antd';

/** 视图行标签：行首眼睛图标；viewId 仅自定义视图携带，供右键委托定位 */
export function viewRowLabel(name: string, viewId?: string): React.JSX.Element {
  return (
    <span
      data-view-id={viewId}
      style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}
      title={name}
    >
      <EyeOutlined style={{ fontSize: 12, opacity: 0.6, flexShrink: 0 }} />
      <span className="tt-ellipsis" style={{ maxWidth: 160 }}>
        {name}
      </span>
    </span>
  );
}

/** 分组标题行：右侧 + 号新建入口（我的视图/集合共用） */
export function groupHead(
  label: string,
  addTip: string,
  testId: string,
  onAdd: () => void,
): React.JSX.Element {
  return (
    <span className="tt-side-group-head">
      <span className="tt-side-label">{label}</span>
      <Tooltip title={addTip}>
        <PlusOutlined
          className="tt-side-group-add"
          data-testid={testId}
          onClick={(e) => {
            e.stopPropagation();
            onAdd();
          }}
        />
      </Tooltip>
    </span>
  );
}

/** 侧栏视图 key → 标签标题。未列出的 key 原样返回（卡片墙按名字显示）。 */
export function viewTitle(key: string): string {
  switch (key) {
    case 'all':
      return '工作台总览';
    case 'recent':
      return '最近打开';
    case 'pinned':
      return '已固定';
    case 'my-dirty':
      return '有未提交改动';
    case 'my-nodocs':
      return '缺文档';
    case 'my-noarch':
      return '缺架构图';
    case 'my-unanalyzed':
      return '未分析';
    case 'my-stale':
      return '30 天没打开';
    case 'my-archived':
      return '已归档';
    case 'stats':
      return '项目统计';
    default:
      return key;
  }
}
