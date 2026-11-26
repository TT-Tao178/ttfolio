/** 应用壳（3.1）：顶栏(标签) + 路径条 + 域条/侧栏/内容/详情 + 状态栏；SSE、快捷键、会话恢复。 */
import { Button, Tooltip, Alert, App as AntdApp } from 'antd';
import {
  CodeOutlined,
  ExperimentOutlined,
  PlusOutlined,
  SearchOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import React, { useCallback, useEffect, useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/lib/qc';
import { SettingsProvider, useSettings } from '@/app/settings';
import { useAppStore, serializeSession } from '@/app/store';
import { useSse, subscribeSseEvents, type SseState } from '@/app/sse';
import { takePendingAnalysis } from '@/features/workbench/pendingAnalyze';
import { OnboardingTour } from '@/features/onboarding/OnboardingTour';
import { TabBar } from '@/components/TabBar';
import { PathBar } from '@/components/PathBar';
import { StatusBar } from '@/components/StatusBar';
import { DomainRail } from '@/components/DomainRail';
import { PaneSplit } from '@/components/PaneSplit';
import { Sidebar } from '@/components/Sidebar';
import { DetailPanel } from '@/components/DetailPanel';
import { StateView } from '@/components/StateView';
import { Workbench } from '@/features/workbench/Workbench';
import { ProjectPage } from '@/features/project/ProjectPage';
import { RenamePage } from '@/features/rename/RenamePage';
import { TrashPage } from '@/features/trash/TrashPage';
import { ActivityPage } from '@/features/activity/ActivityPage';
import { CompareView } from '@/features/compare/CompareView';
import { DocLibraryPage } from '@/features/docs/DocLibraryPage';
import { PluginsPage } from '@/features/plugins/PluginsPage';
import { TerminalPanel } from '@/features/terminal/TerminalPanel';
import { EmbedPanel } from '@/features/embed/EmbedPanel';
import { toCommandDefs, type PluginContribution } from '@/features/plugins/pluginCommands';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { CommandPalette } from '@/features/search/CommandPalette';
import {
  BUILTIN_COMMANDS,
  chordMatches,
  effectiveChord,
  helpText,
  parseChord,
  pluginCommandContributions,
} from '@/features/command/registry';
import { useCommandContext } from '@/features/command/useCommandContext';
import { useThumbBackfill } from '@/features/media/useThumbBackfill';
import { GitOverview, GitTab } from '@/features/git/GitTab';
import { CommitView } from '@/features/git/CommitView';
import { api, setAuthLostHandler } from '@/lib/api';
import { SEMANTIC } from '@/theme/tokens';
import type { HealthInfo, SessionData } from '@ttfolio/shared';
import { AddProjectModal } from '@/features/workbench/AddProjectModal';

/** 「添加项目」弹窗宿主（2026-11-03 提升到 App 层）：常驻挂载，监听 requestAddProject
 *  的 nonce 信号开弹窗。原先弹窗只在工作台分支渲染且 nonce 只由 Workbench 消费——
 *  非工作台标签触发导入要么强切标签要么延迟到切回才弹；现在任意屏即时可用。
 *  nonce 单调递增且本组件永不卸载，初始 0 不会误开；打开瞬间的集合上下文快照
 *  存入本地 state（后到的 nonce 变更不覆盖已打开弹窗的上下文）。 */
function AddProjectHost(): React.JSX.Element {
  const addProjectNonce = useAppStore((s) => s.addProjectNonce);
  const [open, setOpen] = useState(false);
  const [collectionId, setCollectionId] = useState<string | null>(null);
  useEffect(() => {
    if (addProjectNonce > 0) {
      setCollectionId(useAppStore.getState().addProjectCollectionId ?? null);
      setOpen(true);
    }
  }, [addProjectNonce]);
  return <AddProjectModal open={open} onClose={() => setOpen(false)} collectionId={collectionId} />;
}

/** 内容区错误边界：某个视图渲染崩溃时只降级本面板并给出提示，绝不卸载整棵应用树。 */
class PaneErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }
  override render(): React.ReactNode {
    if (this.state.error !== null) {
      return (
        <Alert
          type="error"
          style={{ margin: 16 }}
          message="这个视图渲染出错"
          description={this.state.error.message}
          action={
            <Button size="small" onClick={() => this.setState({ error: null })}>
              重试
            </Button>
          }
        />
      );
    }
    return this.props.children;
  }
}

function Shell(): React.JSX.Element {
  // 按字段订阅（体检 P2：全量订阅使编辑器键入等无关状态变化重渲染整个外壳树）
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const openTab = useAppStore((s) => s.openTab);
  const paletteOpen = useAppStore((s) => s.paletteOpen);
  const setPalette = useAppStore((s) => s.setPalette);
  const updateActiveLocation = useAppStore((s) => s.updateActiveLocation);
  const domain = useAppStore((s) => s.domain);
  const { dark, settings } = useSettings();
  const { message, notification } = AntdApp.useApp();
  /**
   * 托盘开关（T-152）：服务端 settings 是权威值，主进程只持有缓存。
   * 这里在设置变化/首屏加载后推一次；Web 模式下没有 ttfolioNative，自然 no-op。
   */
  useEffect(() => {
    (
      window as unknown as { ttfolioNative?: { setCloseToTray?: (v: boolean) => void } }
    ).ttfolioNative?.setCloseToTray?.(settings.closeToTray);
  }, [settings.closeToTray]);
  const [sseState, setSseState] = useState<SseState>('connecting');
  /**
   * 鉴权失效兜底（T-146）：服务重启会换 token，老标签页所有请求 401。
   * 之前只有 FilesTab 一处局部提示，用户只会看到"请求失败"却不知道要刷新。
   * 这里挂一条常驻提示 + 一键刷新；不自动 reload，避免打断正在编辑的内容。
   */
  useEffect(() => {
    setAuthLostHandler(() => {
      notification.error({
        key: 'auth-lost',
        message: '服务已重启，页面需要刷新',
        description: '令牌在重启时轮换了，当前页面里的操作会失败。刷新后自动恢复。',
        duration: 0,
        btn: (
          <Button size="small" type="primary" onClick={() => window.location.reload()}>
            刷新页面
          </Button>
        ),
      });
    });
    return () => setAuthLostHandler(null);
  }, [notification]);
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;
  // 侧栏域跟随活动标签（体检 P2：顶栏齿轮开设置标签时侧栏不切设置域，分区导航不可见）。
  // file/image 双来源（文件树/架构图）不映射，保留用户手选域
  useEffect(() => {
    const map: Partial<Record<string, typeof domain>> = {
      overview: 'projects',
      project: 'projects',
      file: 'projects',
      trash: 'projects',
      git: 'git',
      archive: 'archives',
      doc: 'docs',
      search: 'search',
      activity: 'activity',
      doclib: 'docs',
      plugins: 'settings',
      settings: 'settings',
    };
    const target = activeTab !== null ? map[activeTab.kind] : undefined;
    if (target !== undefined && target !== domain) useAppStore.getState().setDomain(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab?.kind]);
  // Ctrl+W 与标签 × 同一套关闭逻辑（评审：此前 Ctrl+W 对脏标签静默拦截无反馈）
  const commandCtx = useCommandContext();
  // 缩略图后台补建（FR-13.5 / T-113）：分析完成后静默补齐缺失的网格缩略图
  useThumbBackfill();
  // 插件命令贡献（FR-14.1 / T-101）：启用的插件命令并入命令注册表；插件启停即时刷新
  const [, forcePluginCmds] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = (): void => {
      void api
        .get<PluginContribution[]>('/api/plugins/contributions')
        .then((list) => {
          pluginCommandContributions.length = 0;
          pluginCommandContributions.push(...toCommandDefs(list));
          if (alive) forcePluginCmds((x) => x + 1);
        })
        .catch(() => {
          /* 插件清单拉取失败不影响内置命令 */
        });
    };
    load();
    const off = subscribeSseEvents((e) => {
      if (e.event === 'plugin.changed') load();
    });
    return () => {
      alive = false;
      off();
    };
  }, []);
  // 右栏开关必须是响应式选择器：原先在渲染里读 useAppStore.getState().detailVisible，
  // 切换后不会触发重渲染（开关"没反应"）。
  const detailVisible = useAppStore((s) => s.detailVisible);
  const terminalOpen = useAppStore((s) => s.terminalOpen);
  const embedOpen = useAppStore((s) => s.embedOpen);
  const setDetail = useAppStore((s) => s.setDetail);

  const onSseState = useCallback((s: SseState) => setSseState(s), []);
  useSse(onSseState, (e) => {
    if (e.event === 'notice') {
      const lvl = (e.data['level'] as string) ?? 'info';
      const msg = String(e.data['message'] ?? '');
      if (lvl === 'error') void message.error(msg);
      else if (lvl === 'warning') void message.warning(msg);
      else void message.info(msg);
    }
  });

  // 拖拽登记（T-118）：桌面版把任意位置拖入的文件夹收集为登记预填并打开添加弹窗；
  // 全局 preventDefault 防止 Electron 窗口被拖入文件导航走。Web 模式不接管。
  useEffect(() => {
    const native = window.ttfolioNative;
    const getPath = native?.getPathForFile;
    if (typeof getPath !== 'function') return undefined;
    const stop = (e: DragEvent): void => {
      e.preventDefault();
    };
    const onDrop = (e: DragEvent): void => {
      e.preventDefault();
      const paths = Array.from(e.dataTransfer?.files ?? [])
        .map((f) => getPath(f))
        .filter((p) => p !== '');
      if (paths.length === 0) return;
      const st = useAppStore.getState();
      st.setAddProjectPrefill(paths.join('\n'));
      st.requestAddProject();
    };
    document.addEventListener('dragover', stop);
    document.addEventListener('drop', onDrop);
    return () => {
      document.removeEventListener('dragover', stop);
      document.removeEventListener('drop', onDrop);
    };
  }, []);

  // 提权重启回来时主进程会喊一声（管理员窗口接管场景，T-131 补充）：自动打开嵌入面板，
  // 用户接着接管即可，不用自己再去找顶栏按钮。Web 模式没有这个桥，静默跳过。
  useEffect(() => {
    const host = (
      window as unknown as {
        ttfolioNative?: { embed?: { host?: { onRetryRequest?: (cb: () => void) => () => void } } };
      }
    ).ttfolioNative?.embed?.host;
    const off = host?.onRetryRequest?.(() => {
      useAppStore.getState().setEmbedOpen(true);
      useAppStore.getState().requestEmbedRetry();
    });
    return () => {
      if (typeof off === 'function') off();
    };
  }, []);

  // 「分析中」完成反馈（T-119）：本轮新登记项目分析完成时一次性 toast（module 级暂存）
  useEffect(
    () =>
      subscribeSseEvents((e) => {
        if (e.event !== 'project.analyzed') return;
        const pid = e.data['projectId'];
        if (typeof pid === 'string' && takePendingAnalysis(pid)) void message.success('新登记项目分析完成');
      }),
    [message],
  );

  // 渲染层未捕获异常落盘（第 33 轮 M9）：window.onerror + unhandledrejection
  // → POST /api/log/client-error（pino 日志），白屏可诊断。节流：同消息 10 秒
  // 一次，防错误风暴；上报自身任何失败静默吞掉（不产生新错误、不打扰用户）。
  useEffect(() => {
    const lastByMsg = new Map<string, number>();
    const report = (source: 'error' | 'unhandledrejection', message: string, stack?: string): void => {
      const key = `${source}|${message}`;
      const now = Date.now();
      const last = lastByMsg.get(key) ?? 0;
      if (now - last < 10000) return;
      lastByMsg.set(key, now);
      void api
        .post('/api/log/client-error', {
          message: message.slice(0, 2000),
          stack: stack?.slice(0, 8000),
          source,
        })
        .catch(() => {});
    };
    const onError = (e: ErrorEvent): void => {
      report('error', e.message ?? String(e.error ?? 'unknown'), e.error?.stack);
    };
    const onRejection = (e: PromiseRejectionEvent): void => {
      const r = e.reason;
      report(
        'unhandledrejection',
        r instanceof Error ? r.message : String(r ?? 'unknown rejection'),
        r instanceof Error ? r.stack : undefined,
      );
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);

  // 会话恢复（FR-1.4）：启动时 GET /api/session；变更 1s 防抖 PUT
  useEffect(() => {
    void api
      .get<SessionData>('/api/session')
      .then((s) => {
        if (s.tabs.length > 0) {
          useAppStore.getState().syncFromServer(s.tabs as never, s.activeTabId);
        } else {
          openTab({ kind: 'overview', projectId: null, targetPath: null, subTab: null, scroll: 0 }, '工作台');
        }
      })
      .catch(() =>
        openTab({ kind: 'overview', projectId: null, targetPath: null, subTab: null, scroll: 0 }, '工作台'),
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // 体检 P2：空会话也要持久化——原 early return 使用户关掉全部标签后
    // 刷新/重启时已关标签全部"复活"
    const t = setTimeout(() => {
      void api.put('/api/session', serializeSession(tabs, activeTabId)).catch(() => {});
    }, 1000);
    return () => clearTimeout(t);
  }, [tabs, activeTabId]);

  // 全局快捷键（3.6 / FR-11.4 / FR-13.6）：注册表驱动，可改绑（keybindings_json）
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const inInput =
        (e.target as HTMLElement | null)?.tagName?.match(/INPUT|TEXTAREA/) !== null ||
        (e.target as HTMLElement | null)?.isContentEditable === true;
      if (e.key === '?' && !inInput) {
        void message.info(`${helpText(settings.keybindings)} · 1-8 切项目页签 · F2 重命名 · Delete 删除`);
        return;
      }
      if (!inInput && /^[1-8]$/.test(e.key) && activeTab?.kind === 'project') {
        const map = ['overview', 'files', 'git', 'archives', 'docs', 'live', 'repo', 'media'];
        const sub = map[Number(e.key) - 1];
        if (sub !== undefined) updateActiveLocation({ subTab: sub }, true);
        return;
      }
      // editor.save 由 EditorPane 执行（需编辑器内部状态）；其余可改绑命令在此统一匹配
      for (const c of [...BUILTIN_COMMANDS, ...pluginCommandContributions]) {
        if (c.keyEditable !== true || c.id === 'editor.save') continue;
        const chordStr = effectiveChord(c, settings.keybindings);
        if (chordStr === null) continue;
        const chord = parseChord(chordStr);
        if (chord === null || !chordMatches(chord, e)) continue;
        // 面板开关（Ctrl+K / Ctrl+Shift+P）在面板输入框聚焦时也要生效；
        // 其余全局快捷键在输入框内不劫持（Esc 由面板自理）
        const isPaletteToggle = c.id === 'palette.search' || c.id === 'palette.commands';
        if (paletteOpen && inInput && !isPaletteToggle) continue;
        e.preventDefault();
        if (c.id === 'palette.search') {
          // Ctrl+K 语义是「开关面板」，不是「打开」（再按一次收起）
          setPalette(!paletteOpen, { mode: 'search' });
        } else if (c.id === 'palette.commands') {
          setPalette(!paletteOpen || useAppStore.getState().paletteMode !== 'command', {
            mode: 'command',
          });
        } else {
          void Promise.resolve(c.run(commandCtx, {})).catch(() => {});
        }
        return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paletteOpen, setPalette, activeTab, updateActiveLocation, message, settings.keybindings, commandCtx]);

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* 顶栏（第 89 轮重设）：隐藏系统标题栏后本行升格为窗口标题栏——根容器 app-region
          drag（空白处可拖动/双击最大化），原生 ─□× 由 titleBarOverlay 画在右端，
          paddingRight 140 预留窗控区；height 44 与 electron/main.cjs 的 overlay.height
          必须同步改。头部块 = 本行 + PathBar 同底色，仅 PathBar 底部一条边界。
          原「对齐《界面原型-AntD.html》#top = 56px」基线偏离：用户 2026-10-31 点名
          （参照 PS/Apipost 头部一体化），偏离记录见 PROGRESS 第 89 轮（C-49）。
          交互元素（品牌钮/标签/右端控件）显式 no-drag，否则 drag 区吞掉鼠标事件。 */}
      <div
        className="tt-glass-surface"
        style={
          {
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            height: 44,
            padding: '0 140px 0 12px',
            WebkitAppRegion: 'drag',
          } as React.CSSProperties
        }
      >
        <Tooltip title="工作台总览">
          <Button
            type="primary"
            data-testid="brand-mark"
            onClick={() =>
              openTab(
                { kind: 'overview', projectId: null, targetPath: null, subTab: null, scroll: 0 },
                '工作台',
              )
            }
            style={
              {
                width: 24,
                height: 24,
                minWidth: 24,
                padding: 0,
                fontSize: 10,
                fontWeight: 700,
                lineHeight: 1,
                borderRadius: 6,
                flexShrink: 0,
                WebkitAppRegion: 'no-drag',
              } as React.CSSProperties
            }
          >
            TT
          </Button>
        </Tooltip>
        <div style={{ flex: 1, minWidth: 0 }}>
          <TabBar />
        </div>
        <div
          style={
            {
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              WebkitAppRegion: 'no-drag',
            } as React.CSSProperties
          }
        >
          {/* 搜索 pill（对齐原型 3.1）：点击等价 Ctrl+K；窄窗时收缩到 180 保标签区可用 */}
          <Button
            onClick={() => setPalette(true)}
            data-testid="palette-btn"
            icon={<SearchOutlined />}
            style={{
              width: 300,
              minWidth: 180,
              justifyContent: 'flex-start',
              overflow: 'hidden',
              color: SEMANTIC.textTertiary,
              background: SEMANTIC.layoutBg,
              borderColor: SEMANTIC.split,
            }}
          >
            <span style={{ flex: 1, textAlign: 'left', fontSize: 13 }}>搜索项目 / 文件名 / 文件内容</span>
            <span style={{ fontSize: 12, opacity: 0.7 }}>Ctrl K</span>
          </Button>
          <Tooltip title="添加项目（粘贴路径 / 系统对话框 / 父目录批量登记）">
            <Button
              icon={<PlusOutlined />}
              data-testid="top-add-btn"
              style={{ flexShrink: 0 }}
              onClick={() => useAppStore.getState().requestAddProject()}
            >
              导入
            </Button>
          </Tooltip>
          <Tooltip title="集成终端 (Ctrl+`)">
            <Button
              type={terminalOpen ? 'primary' : 'text'}
              icon={<CodeOutlined />}
              style={{ flexShrink: 0 }}
              onClick={() => useAppStore.getState().setTerminalOpen(!useAppStore.getState().terminalOpen)}
              data-testid="terminal-toggle"
            />
          </Tooltip>
          <Tooltip title="窗口嵌入（实验性，只读监控）">
            <Button
              type={embedOpen ? 'primary' : 'text'}
              icon={<ExperimentOutlined />}
              style={{ flexShrink: 0 }}
              onClick={() => useAppStore.getState().setEmbedOpen(!useAppStore.getState().embedOpen)}
              data-testid="embed-toggle"
            />
          </Tooltip>
          <Tooltip title="设置 (Ctrl+,)">
            <Button
              type="text"
              icon={<SettingOutlined />}
              style={{ flexShrink: 0 }}
              onClick={() =>
                openTab(
                  { kind: 'settings', projectId: null, targetPath: null, subTab: null, scroll: 0 },
                  '设置',
                )
              }
            />
          </Tooltip>
        </div>
      </div>

      <PathBar />

      {/* 主体四栏：域条(固定) | 侧栏(可拖) | 内容 | 详情(可拖，可折叠) */}
      <div style={{ flex: 1, display: 'flex', minHeight: 0, minWidth: 0 }}>
        <DomainRail />
        <div style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
          <PaneSplit
            sizeKey="sidebarWidth"
            defaultSize={232}
            min={160}
            max={420}
            testId="split-sidebar"
            left={
              <div style={{ height: '100%', overflow: 'hidden' }}>
                <Sidebar />
              </div>
            }
            right={
              <PaneSplit
                sizeKey="detailWidth"
                defaultSize={320}
                min={220}
                max={560}
                measure="last"
                collapsed={!detailVisible || activeTab === null || activeTab.projectId === null}
                onExpand={() => setDetail(true)}
                collapsible={false}
                testId="split-detail"
                left={
                  <div
                    style={{ height: '100%', minWidth: 0, background: SEMANTIC.layoutBg, overflow: 'hidden' }}
                  >
                    <PaneErrorBoundary>
                      {activeTab === null ? (
                        <div />
                      ) : activeTab.kind === 'overview' ? (
                        <Workbench subTab={activeTab.subTab} />
                      ) : activeTab.kind === 'project' && activeTab.projectId !== null ? (
                        <ProjectPage projectId={activeTab.projectId} subTab={activeTab.subTab} />
                      ) : activeTab.kind === 'rename' ? (
                        <RenamePage
                          projectId={activeTab.projectId ?? ''}
                          initialPath={activeTab.targetPath ?? ''}
                        />
                      ) : activeTab.kind === 'trash' ? (
                        <TrashPage />
                      ) : activeTab.kind === 'activity' ? (
                        <ActivityPage />
                      ) : activeTab.kind === 'compare' ? (
                        <CompareView specJson={activeTab.targetPath ?? ''} />
                      ) : activeTab.kind === 'doclib' ? (
                        <DocLibraryPage />
                      ) : activeTab.kind === 'plugins' ? (
                        <PluginsPage />
                      ) : activeTab.kind === 'settings' ? (
                        <SettingsPage anchor={activeTab.subTab} />
                      ) : activeTab.kind === 'git' && activeTab.projectId !== null ? (
                        // 提交历史点开的独立 git 标签：原先没有渲染分支 → 整页空白（用户报障）
                        activeTab.subTab === 'commit' && activeTab.targetPath !== null ? (
                          <CommitView projectId={activeTab.projectId} hash={activeTab.targetPath} />
                        ) : (
                          <GitTab projectId={activeTab.projectId} />
                        )
                      ) : activeTab.subTab === 'git-overview' ? (
                        <GitOverview />
                      ) : (
                        // 兜底（T-115）：未知/遗留 kind（旧会话残留的 search/file/image 等）
                        // 不再渲染白屏，给出可行动的提示
                        <StateView
                          loading={false}
                          empty
                          emptyText="此标签无内容或已失效，请关闭此标签"
                          emptyAction={{
                            label: '回到工作台',
                            onClick: () =>
                              useAppStore.getState().openTab(
                                {
                                  kind: 'overview',
                                  projectId: null,
                                  targetPath: null,
                                  subTab: null,
                                  scroll: 0,
                                },
                                '工作台',
                              ),
                          }}
                        >
                          {null}
                        </StateView>
                      )}
                    </PaneErrorBoundary>
                  </div>
                }
                right={
                  <div style={{ height: '100%', overflow: 'auto' }}>
                    {activeTab !== null && activeTab.projectId !== null && (
                      <DetailPanel projectId={activeTab.projectId} />
                    )}
                  </div>
                }
              />
            }
          />
        </div>
        {embedOpen && <EmbedPanel />}
      </div>

      {terminalOpen && <TerminalPanel />}
      <StatusBar sseState={sseState} />
      <CommandPalette />
      <OnboardingTour />
      <AddProjectHost />
      <span
        data-testid="app-theme"
        data-dark={dark ? '1' : '0'}
        data-default-tab={settings.defaultProjectTab}
        hidden
      />
    </div>
  );
}

export function App(): React.JSX.Element {
  return (
    <QueryClientProvider client={queryClient}>
      <SettingsProvider>
        <Shell />
      </SettingsProvider>
    </QueryClientProvider>
  );
}

export { api };
export type { HealthInfo };
