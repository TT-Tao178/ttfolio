/**
 * 标签内容渲染（P0-2）。
 *
 * 这里是**唯一**需要 import 具体页面的地方：新增标签类型时，
 * 改 `tabRoutes.ts` 的匹配规则 + 本文件的映射即可，App.tsx 不用再动。
 */
import React from 'react';
import { StateView } from '@/components/StateView';
import { Workbench } from '@/features/workbench/Workbench';
import { ProjectPage } from '@/features/project/ProjectPage';
import { RenamePage } from '@/features/rename/RenamePage';
import { TrashPage } from '@/features/trash/TrashPage';
import { ActivityPage } from '@/features/activity/ActivityPage';
import { CompareView } from '@/features/compare/CompareView';
import { DocLibraryPage } from '@/features/docs/DocLibraryPage';
import { PluginsPage } from '@/features/plugins/PluginsPage';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { GitOverview, GitTab } from '@/features/git/GitTab';
import { CommitView } from '@/features/git/CommitView';
import { useAppStore } from '@/app/store';
import { firstMatch, type TabLike } from './tabRoutes';

function backToWorkbench(): void {
  useAppStore
    .getState()
    .openTab({ kind: 'overview', projectId: null, targetPath: null, subTab: null, scroll: 0 }, '工作台');
}

export function TabContent({ tab }: { tab: TabLike }) {
  const route = firstMatch(tab);
  const projectId = tab.projectId;

  switch (route.id) {
    case 'overview':
      return <Workbench subTab={tab.subTab} />;

    case 'project':
      // 路由已保证 projectId 非空；这里再判一次只为类型收敛（禁止 ! 断言）
      return projectId === null ? null : <ProjectPage projectId={projectId} subTab={tab.subTab} />;

    case 'rename':
      return <RenamePage projectId={projectId ?? ''} initialPath={tab.targetPath ?? ''} />;

    case 'trash':
      return <TrashPage />;

    case 'activity':
      return <ActivityPage />;

    case 'compare':
      return <CompareView specJson={tab.targetPath ?? ''} />;

    case 'doclib':
      return <DocLibraryPage />;

    case 'plugins':
      return <PluginsPage />;

    case 'settings':
      return <SettingsPage anchor={tab.subTab} />;

    case 'git':
      // 提交历史点开的独立 git 标签：旧版没有这个分支，整页空白（用户报障过一次）
      if (projectId === null) return null;
      return tab.subTab === 'commit' && tab.targetPath !== null ? (
        <CommitView projectId={projectId} hash={tab.targetPath} />
      ) : (
        <GitTab projectId={projectId} />
      );

    case 'git-overview':
      return <GitOverview />;

    case 'fallback':
    default:
      // 未知/遗留 kind（旧会话残留的 search/file/image 等）不再白屏，给可行动提示
      return (
        <StateView
          loading={false}
          empty
          emptyText="此标签无内容或已失效，请关闭此标签"
          emptyAction={{ label: '回到工作台', onClick: backToWorkbench }}
        >
          {null}
        </StateView>
      );
  }
}
