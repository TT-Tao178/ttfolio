/**
 * MarkdownDoc（T-171 / T-172）：Markdown 文档的统一查看/编辑入口。
 *  - 文件页签（文件页右栏 .md / .markdown）与文档页签（项目内文档 + 外部挂载）共用本组件；
 *  - 默认「查看」= 渲染态（MarkdownPreview：标题锚点、表格、代码块复制、md 内图片）；
 *    「编辑」= 源码编辑器（CodeMirror），显式保存（Ctrl+S）、未保存圆点、Ctrl+E 切换；
 *  - 保存/草稿/冲突三选一复用 EditorPane：source='file' 走 /api/fs/file + 草稿；
 *    source='doc' 走 /api/docs/content（支持 mountId，不参与草稿）。
 */
import React from 'react';
import { EditorPane } from '@/features/files/EditorPane';

export interface MarkdownDocProps {
  projectId: string;
  /** 项目内文档为相对路径；挂载文档为绝对路径 */
  path: string;
  /** 外部挂载文档 id；项目内文件 / 文档传 null 或缺省 */
  mountId?: string | null;
  /** 文件页签传 'file'（缺省）；文档页签传 'doc' */
  source?: 'file' | 'doc';
  /** 文档页签：显示大纲（查看态按标题锚点、编辑态按源码行跳转） */
  outline?: boolean;
  /** 顶部显示标题（文档页签传文档 label）；缺省用 path */
  label?: string;
  /** 未保存状态变化（文档页签切文档前确认用） */
  onDirtyChange?: (dirty: boolean) => void;
}

export function MarkdownDoc({
  projectId,
  path,
  mountId = null,
  source = 'file',
  outline = false,
  label,
  onDirtyChange,
}: MarkdownDocProps): React.JSX.Element {
  return (
    <EditorPane
      projectId={projectId}
      path={path}
      source={source}
      mountId={mountId}
      outline={outline}
      label={label}
      onDirtyChange={onDirtyChange}
    />
  );
}

export default MarkdownDoc;
