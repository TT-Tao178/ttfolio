/** 编辑器（FR-4.3/4.4/4.8）：CodeMirror 6 + 未保存圆点 + Ctrl+S + 冲突三选一 + 草稿 1s 防抖 + 外部修改提示。
 *  T-171：统一承担文件页签与文档页签的 Markdown 查看/编辑——
 *  查看态渲染 MarkdownPreview（默认），编辑态才出 CodeMirror 源码；Ctrl+E 切换查看/编辑；
 *  source='doc' 走 /api/docs/content（支持外部挂载 mountId），不参与草稿；显式保存，去掉 onBlur 自动保存。 */
import CodeMirror from '@uiw/react-codemirror';
import { EditorView } from '@codemirror/view';
import { Alert, Button, Modal, Segmented, Space, Tag, App } from 'antd';
import { EditOutlined } from '@ant-design/icons';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiClientError, openRawUrl } from '@/lib/api';
import type { DiskVersionInfo, FileContent } from '@ttfolio/shared';
import { DRAFT_DEBOUNCE_MS } from '@ttfolio/shared';
import { useAppStore } from '@/app/store';
import { useSettings } from '@/app/settings';
import { langExtension } from './langExt';
import { isMarkdownPath } from './viewerDispatch';
import MarkdownPreview from '@/features/docs/MarkdownPreview';
import { mdLineOffset, parseMdHeadings } from '@/features/docs/mdView';
import { cmTheme, cmHighlight } from '@/theme/codemirror';
import { chordMatches, effectiveChord, parseChord } from '@/features/command/registry';
import { SEMANTIC } from '@/theme/tokens';
import { useSettingsDark } from './useDark';
import { useLayoutFlag } from '@/hooks/usePaneSize';

/** 文件面板拿到的内容：文件接口与文档接口的公共字段（文档接口没有二进制/过大标记）。 */
type PaneFile = Pick<FileContent, 'content' | 'encoding' | 'eol' | 'mtime' | 'size' | 'hash'> &
  Partial<Pick<FileContent, 'isBinary' | 'tooLarge' | 'truncated' | 'readonlyFs'>>;

interface Props {
  projectId: string;
  path: string;
  /** T-171：'file' 文件页签（/api/fs/file + 草稿）；'doc' 文档页签（/api/docs/content，支持挂载） */
  source?: 'file' | 'doc';
  /** 文档页签的外部挂载 id；项目内文件/文档传 null */
  mountId?: string | null;
  /** 文档页签：显示大纲（查看态按标题锚点跳转，编辑态按源码行跳转） */
  outline?: boolean;
  /** 顶部显示的标题（挂载文档显示 label）；缺省用 path */
  label?: string;
  /** 未保存状态变化（宿主用于切换文档前确认） */
  onDirtyChange?: (dirty: boolean) => void;
}

interface ConflictState {
  disk: DiskVersionInfo;
}

export function EditorPane({
  projectId,
  path,
  source = 'file',
  mountId = null,
  outline = false,
  label,
  onDirtyChange,
}: Props): React.JSX.Element {
  const dark = useSettingsDark();
  const { settings } = useSettings();
  const { message, modal } = App.useApp();
  const queryClient = useQueryClient();
  const isFileSource = source === 'file';
  /** Markdown 渲染态：文档页签的所有文档沿用原口径走渲染；文件页签只对 .md / .markdown */
  const rendered = source === 'doc' || isMarkdownPath(path);
  const draftKey = `${projectId}|${path}`;
  const pathKey = `${projectId}:${path}`.toLowerCase();
  // 编辑模式（用户需求：防误改）——默认只读，点「编辑」进入可改，
  // 修改后必须点保存 / Ctrl+S 落盘；切文件自动退出编辑态
  const [editMode, setEditMode] = useState(false);

  const [value, setValue] = useState<string>('');
  const [base, setBase] = useState<{
    mtime: string;
    size: number;
    hash: string;
    encoding: FileContent['encoding'];
    eol: FileContent['eol'];
  } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [externalChanged, setExternalChanged] = useState(false);
  const [saving, setSaving] = useState(false);
  /** 用户明确要求"载入磁盘版本"：绕过"有未保存改动就不覆盖"的守卫 */
  const [forceReload, setForceReload] = useState(false);
  const valueRef = useRef(value);
  valueRef.current = value;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 渲染态滚动容器 / 编辑态 CodeMirror 视图（T-171 大纲跳转用） */
  const previewRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<EditorView | null>(null);
  const [outlineItems, setOutlineItems] = useState<
    Array<{ level: number; text: string; id?: string; line?: number }>
  >([]);
  /** 左侧大纲展开状态（uiLayout 持久化，默认展开；与分栏尺寸共用合并写入） */
  const [outlineOpen, setOutlineOpen] = useLayoutFlag('mdOutlineOpen', false);
  /** 查看态滚动时当前所在标题（左侧大纲高亮项） */
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);

  // 切文件自动退出编辑态：新文件必须重新点「编辑」才能改（防误改）
  useEffect(() => {
    setEditMode(false);
  }, [path]);

  /** 退出编辑：有未保存修改时确认——修改已由草稿防抖保留（24h），再进编辑会提示恢复。 */
  const exitEdit = (): void => {
    if (dirtyRef.current) {
      modal.confirm({
        title: '退出编辑？',
        content:
          '有未保存的修改。退出后编辑器回到磁盘版本，你的修改保留在草稿中（24 小时），下次进入编辑会提示恢复。',
        okText: '退出编辑',
        cancelText: '继续编辑',
        onOk: () => {
          if (file !== undefined) {
            setValue(file.content);
            setDirty(false);
            setBase({
              mtime: file.mtime,
              size: file.size,
              hash: file.hash,
              encoding: file.encoding,
              eol: file.eol,
            });
          }
          setEditMode(false);
        },
      });
    } else {
      setEditMode(false);
    }
  };
  /**
   * 已载入的版本标识 + 是否已考虑过草稿。
   * 为什么必须记：路径条「刷新」、保存后的失效、SSE 的文件变更都会重新取同一个文件，
   * react-query 每次都返回**新对象**，原实现只按对象身份跑载入 effect，于是任何一次重取
   * 都会 setValue(磁盘内容) 并把 dirty 置回 false —— 未保存的编辑被静默丢弃。
   */
  const loadedRef = useRef<{ version: string; draftApplied: boolean } | null>(null);

  /** 文档页签：未保存时切文档前确认（由宿主用 onDirtyChange 接住）；文件页签由草稿保护兜底 */
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  /** T-171：Ctrl/Cmd+E 切换 查看 ↔ 编辑（Markdown 渲染态才有；切回查看保留当前缓冲区与未保存状态） */
  useEffect(() => {
    if (!rendered) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() !== 'e') return;
      e.preventDefault();
      setEditMode((prev) => !prev);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rendered]);

  const fileQueryKey =
    source === 'doc'
      ? (['doc-content', projectId, path, mountId] as const)
      : (['file', projectId, path] as const);
  const { data: file, error } = useQuery({
    queryKey: fileQueryKey,
    queryFn: () =>
      source === 'doc'
        ? api.get<PaneFile>('/api/docs/content', { projectId, path, mountId: mountId ?? '' })
        : api.get<PaneFile>('/api/fs/file', { projectId, path }),
  });

  const { data: draft, isFetchedAfterMount: draftFetchedAfterMount } = useQuery({
    queryKey: ['draft', pathKey],
    queryFn: () =>
      api.get<{ content: string; updatedAt: string } | null>('/api/drafts', {
        scope: 'project_file',
        pathKey,
      }),
    // 文档页签（含挂载文档）不走草稿：草稿 API 只覆盖项目内文件
    enabled: isFileSource && file !== undefined,
    // 必须每次挂载都重取：全局 staleTime=15s 会让"刚打开过、当时没有草稿"的 null 结果被缓存住，
    // 于是后退/前进或切标签回来时（组件重新挂载）拿到陈旧的 null → 有草稿却不恢复。
    staleTime: 0,
    refetchOnMount: 'always',
  });

  // 载入/重载：只在"换了文件"或"磁盘版本真的变了"时重置缓冲区
  useEffect(() => {
    if (file === undefined) return;
    const version = `${path}|${file.mtime}|${file.size}|${file.hash}`;
    // draftReady 必须是"本次挂载后真的取过草稿"，不能只看 draft !== undefined：
    // 重新挂载时 draft 会先是**缓存的旧值**（常见是 null），那时若判为就绪，
    // 第一轮就会把 draftApplied 标 true，真正取回草稿的那一轮被 early-return 跳过 →
    // 编辑器停在磁盘内容、未保存圆点熄灭（实测：后退→前进后草稿内容消失）。
    const draftReady = !isFileSource || (draft !== undefined && draftFetchedAfterMount);
    const applied = loadedRef.current;
    const sameVersion = applied !== null && applied.version === version;
    // 同一版本、草稿还没到位 → 等草稿那一轮再决定
    if (sameVersion && !draftReady) return;
    // 同一版本、草稿已处理过 → 完全不动缓冲区（刷新/失效/SSE 重取都走这里）
    if (sameVersion && applied.draftApplied) return;
    const sameFile = applied !== null && applied.version.slice(0, applied.version.indexOf('|')) === path;
    // 同一文件、磁盘版本变了、且本地有未保存改动 → 只提示，绝不覆盖
    if (sameFile && dirtyRef.current && !forceReload) {
      setExternalChanged(true);
      return;
    }
    const hasDraft =
      isFileSource &&
      !forceReload &&
      draft !== null &&
      draft !== undefined &&
      draft.content !== '' &&
      // 与编辑器当前内容比对（而非磁盘内容）：草稿缓存可能陈旧，与磁盘不同≠用户还有未保存草稿
      draft.content !== valueRef.current;
    if (sameVersion) {
      // 磁盘内容已经在编辑器里了，这一轮只为"草稿是否要填进去"服务，不动其它状态
      if (hasDraft && draft !== null && draft !== undefined) {
        setValue(draft.content);
        setDirty(true);
        setBase({
          mtime: file.mtime,
          size: file.size,
          hash: file.hash,
          encoding: file.encoding,
          eol: file.eol,
        });
        void message.info('已恢复未保存的草稿');
      }
      // draftApplied 如实反映"这一次是否处理过草稿结果"：文件查询通常先于草稿查询返回，
      // 若第一轮就标 true，草稿到达时会被 early-return 跳过 → "有草稿却不恢复"（违反红线 4）。
      loadedRef.current = { version, draftApplied: draftReady };
      return;
    }
    // 版本变化（换文件 / 磁盘变更且无本地改动）：整块重置
    setValue(hasDraft && draft !== null && draft !== undefined ? draft.content : file.content);
    setBase({ mtime: file.mtime, size: file.size, hash: file.hash, encoding: file.encoding, eol: file.eol });
    // 草稿恢复后必须保持"未保存"：原实现无条件 setDirty(false)，把草稿的未保存状态盖掉，
    // 用户会以为已保存（也就不会再按 Ctrl+S）。
    setDirty(hasDraft);
    setConflict(null);
    setExternalChanged(false);
    setForceReload(false);
    if (hasDraft) void message.info('已恢复未保存的草稿');
    loadedRef.current = { version, draftApplied: draftReady };
  }, [file, draft, draftFetchedAfterMount, path, message, forceReload, isFileSource]);

  // 「外部修改」警告只在本地有未保存改动时出现（上面载入 effect 的 sameFile && dirty 分支）：
  // 干净状态下磁盘变了会由载入 effect 静默整块重载（无内容可丢），不再弹警告——
  // 用户反馈"打开文件就提示被外部修改"造成困扰；保存冲突仍由后端 409 → 三选一弹窗兜底。

  const save = useCallback(
    async (force: boolean): Promise<void> => {
      if (base === null || saving) return;
      setSaving(true);
      try {
        const r = await api.put<{ mtime: string; size: number; hash: string }>(
          source === 'doc' ? '/api/docs/content' : '/api/fs/file',
          source === 'doc'
            ? {
                projectId,
                path,
                mountId: mountId ?? undefined,
                content: valueRef.current,
                baseMtime: base.mtime,
                baseSize: base.size,
                baseHash: base.hash,
                encoding: base.encoding,
                eol: base.eol,
                force,
              }
            : {
                projectId,
                path,
                content: valueRef.current,
                baseMtime: base.mtime,
                baseSize: base.size,
                baseHash: base.hash,
                encoding: base.encoding,
                eol: base.eol,
                force,
              },
        );
        setBase({ ...base, mtime: r.mtime, size: r.size, hash: r.hash });
        setDirty(false);
        setConflict(null);
        void message.success('已保存');
        if (isFileSource) {
          // 保存成功先撤掉尚未触发的草稿防抖：否则保存后 ~1s 内定时器仍会把「保存前内容」再写成草稿，
          // 下次打开被 hasDraft 恢复，覆盖新磁盘内容（探针复现：Ctrl+S 后 1s 重开看到旧草稿）。
          if (draftTimer.current !== null) {
            clearTimeout(draftTimer.current);
            draftTimer.current = null;
          }
          void api.del('/api/drafts', { scope: 'project_file', pathKey }).catch(() => {});
          useAppStore.getState().clearDirty(draftKey);
          await queryClient.invalidateQueries({ queryKey: ['file', projectId, path] });
          // 体检 P0：保存成功必须同步清 ['draft'] 缓存（服务端草稿已删）——否则重取文件后
          // 载入 effect 拿陈旧草稿与磁盘比对判 hasDraft=true，把编辑器打回保存前版本
          queryClient.setQueryData(['draft', pathKey], null);
        } else {
          // 文档页签：文档内容与文档列表都可能有依赖方（祖先/大纲）
          await queryClient.invalidateQueries({ queryKey: ['doc-content', projectId] });
          void queryClient.invalidateQueries({ queryKey: ['docs', projectId] });
        }
      } catch (e) {
        if (e instanceof ApiClientError && e.code === 'MTIME_CONFLICT') {
          const detail = e.detail as { current: DiskVersionInfo } | undefined;
          if (detail !== undefined) setConflict({ disk: detail.current });
        } else {
          void message.error(e instanceof ApiClientError ? e.message : '保存失败');
        }
      } finally {
        setSaving(false);
      }
    },
    [base, projectId, path, pathKey, draftKey, message, queryClient, saving, source, mountId, isFileSource],
  );

  // 保存快捷键（FR-11.4 / FR-13.6）：按设置里的绑定匹配（可改绑）；命令面板「保存」广播事件同一条路。
  // 仅在编辑态且有改动时执行，避免只读浏览时误写盘。
  useEffect(() => {
    const chordStr = effectiveChord(
      { id: 'editor.save', title: '', category: '文件', keys: 'Ctrl+S', run: () => {} },
      settings.keybindings,
    );
    const chord = chordStr !== null ? parseChord(chordStr) : null;
    const onKey = (e: KeyboardEvent): void => {
      if (chord !== null && chordMatches(chord, e) && editMode && dirty) {
        e.preventDefault();
        void save(false);
      }
    };
    const onCommandSave = (): void => {
      if (editMode && dirty) void save(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('ttfolio:save', onCommandSave);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('ttfolio:save', onCommandSave);
    };
  }, [save, settings.keybindings, editMode, dirty]);

  // 草稿 1s 防抖（C-07）：只针对文件页签的项目内文件；文档页签不走草稿（显式保存 + 切文档确认）
  const onChange = (v: string): void => {
    setValue(v);
    if (!dirty) setDirty(true);
    if (!isFileSource) return;
    useAppStore.getState().markDirty(draftKey);
    if (draftTimer.current !== null) clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => {
      draftTimer.current = null;
      void api
        .put('/api/drafts', {
          scope: 'project_file',
          projectId,
          pathKey,
          path,
          content: valueRef.current,
          baseMtime: base?.mtime ?? null,
          baseSize: base?.size ?? null,
          baseHash: base?.hash ?? null,
          encoding: base?.encoding ?? 'utf8',
          eol: base?.eol ?? 'LF',
        })
        .catch(() => {});
    }, DRAFT_DEBOUNCE_MS);
  };

  const discardLocal = (): void => {
    if (conflict !== null) {
      setValue(conflict.disk.content ?? value);
      setDirty(false);
      // 标记"本版本已处理过草稿"，否则草稿查询一到齐就会把刚放弃的内容again 恢复回来
      if (file !== undefined) {
        loadedRef.current = {
          version: `${path}|${file.mtime}|${file.size}|${file.hash}`,
          draftApplied: true,
        };
      }
      setConflict(null);
      void message.info('已放弃本地改动，载入磁盘版本（草稿保留 24h）');
    }
  };

  // 自动保存（FR-11.2，默认关）：开关打开时，停止输入 2s 后自动落盘。
  // 原先这个开关在设置页里是个死键（没有任何代码读它），用户反馈"设置了没反应"。
  useEffect(() => {
    if (!settings.autoSave || !dirty || saving || conflict !== null || base === null) return;
    const t = setTimeout(() => {
      void save(false);
    }, 2000);
    return () => clearTimeout(t);
  }, [settings.autoSave, dirty, value, saving, conflict, base, save]);

  // T-171：Markdown 大纲——查看态与编辑态都从源码解析（parseMdHeadings 与渲染态标题 id 同源）。
  // 查看态用锚点 id（点击滚到标题），编辑态用源码行（CodeMirror 定位）。
  // 不再从渲染后的 DOM 读：渲染已改为 Worker/静态 HTML 注入，父组件 effect 运行时子 DOM 可能尚未挂好。
  useEffect(() => {
    if (!rendered || !outline) {
      setOutlineItems((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const heads = parseMdHeadings(value);
    setOutlineItems(
      editMode
        ? heads.map((h) => ({ level: h.level, text: h.text, line: h.line }))
        : heads.map((h) => ({ level: h.level, text: h.text, id: h.id })),
    );
  }, [rendered, outline, editMode, value]);

  // 查看态滚动联动：高亮左侧大纲中当前所在的标题（rAF 节流；异步渲染完 DOM 后延迟补算一次）
  useEffect(() => {
    if (!rendered || !outline || !outlineOpen || editMode) {
      setActiveHeadingId(null);
      return undefined;
    }
    const host = previewRef.current;
    if (host === null) return undefined;
    let raf = 0;
    const compute = (): void => {
      raf = 0;
      const nodes = Array.from(host.querySelectorAll<HTMLElement>('h1[id], h2[id], h3[id], h4[id]'));
      if (nodes.length === 0) return;
      const hostTop = host.getBoundingClientRect().top;
      let current = nodes[0]?.id ?? null;
      for (const el of nodes) {
        if (el.getBoundingClientRect().top - hostTop <= 72) current = el.id;
        else break;
      }
      setActiveHeadingId((prev) => (prev === current ? prev : current));
    };
    const onScroll = (): void => {
      if (raf === 0) raf = requestAnimationFrame(compute);
    };
    host.addEventListener('scroll', onScroll, { passive: true });
    const timer = window.setTimeout(compute, 150);
    return () => {
      host.removeEventListener('scroll', onScroll);
      if (raf !== 0) cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [rendered, outline, outlineOpen, editMode, value]);

  const jumpOutline = (item: { id?: string; line?: number }): void => {
    if (item.line !== undefined) {
      const view = editorRef.current;
      if (view === null) return;
      const pos = Math.min(view.state.doc.length, mdLineOffset(valueRef.current, item.line));
      view.dispatch({
        selection: { anchor: pos },
        effects: EditorView.scrollIntoView(pos, { y: 'start' }),
      });
      view.focus();
      return;
    }
    if (item.id !== undefined) {
      const host = previewRef.current;
      if (host === null) return;
      setActiveHeadingId(item.id);
      const hit = Array.from(host.querySelectorAll('h1, h2, h3, h4')).find((el) => el.id === item.id);
      hit?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  if (error !== undefined && error !== null) {
    // 目录被误当文件打开时给出可读提示（后端已把 EISDIR 映射为业务错误码 IS_DIRECTORY）
    if (error instanceof ApiClientError && error.code === 'IS_DIRECTORY') {
      return (
        <Alert
          type="info"
          message="这是一个目录"
          description="目录不能作为文件打开；在左侧点击文件夹前的箭头即可展开。"
        />
      );
    }
    return <Alert type="error" message={error instanceof Error ? error.message : '打开失败'} />;
  }
  if (file === undefined) return <div style={{ padding: 16, opacity: 0.6 }}>加载中…</div>;
  if (file.isBinary) {
    return (
      <Alert
        type="info"
        message="二进制文件"
        description="该文件是二进制格式，不提供编辑器预览。"
        action={<Button onClick={() => void openRawUrl(projectId, path)}>用外部程序打开</Button>}
      />
    );
  }
  if (file.tooLarge || file.truncated) {
    return (
      <Alert
        type="warning"
        message="文件过大（>5MB）"
        description="仅支持只读预览前 5MB，建议用外部编辑器打开。"
      />
    );
  }

  return (
    <div
      style={{ height: '100%', display: 'flex', flexDirection: 'column' }}
      data-testid="editor-pane"
      data-path={path}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0' }}>
        <span className="tt-mono tt-ellipsis" style={{ fontSize: 12 }} title={path}>
          {label ?? path}
        </span>
        {dirty && (
          <span
            title="未保存"
            data-testid="dirty-dot"
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              background: SEMANTIC.warning,
              display: 'inline-block',
              // flex 子项会被长路径挤压到 0 宽（e2e 解冻轮实测：未保存圆点完全不可见）
              flexShrink: 0,
            }}
          />
        )}
        <Tag>{file.encoding}</Tag>
        <Tag>{file.eol}</Tag>
        <div style={{ flex: 1 }} />
        {rendered ? (
          <Space size={6}>
            {outline && outlineItems.length > 0 && (
              <Button
                size="small"
                className={`tt-outline-toggle${outlineOpen ? ' is-on' : ''}`}
                icon={<OutlineSidebarIcon />}
                onClick={() => setOutlineOpen(!outlineOpen)}
                aria-pressed={outlineOpen}
                aria-label={outlineOpen ? '收起大纲' : '展开大纲'}
                title={outlineOpen ? '收起大纲' : '展开大纲'}
                data-testid="md-outline-toggle"
              />
            )}
            <Segmented
              size="small"
              value={editMode ? 'edit' : 'view'}
              onChange={(v) => {
                setEditMode(v === 'edit');
              }}
              options={[
                { value: 'view', label: <span data-testid="md-view-tab">查看</span> },
                { value: 'edit', label: <span data-testid="edit-btn">编辑</span> },
              ]}
            />
            {editMode && (
              <Button
                size="small"
                type="primary"
                disabled={!dirty || saving}
                onClick={() => void save(false)}
                data-testid="save-btn"
              >
                保存 (Ctrl+S)
              </Button>
            )}
          </Space>
        ) : (
          <Space>
            {editMode ? (
              <>
                <Tag color="orange" style={{ marginRight: 0 }} data-testid="edit-mode-tag">
                  编辑中
                </Tag>
                <Button
                  size="small"
                  type="primary"
                  disabled={!dirty || saving}
                  onClick={() => void save(false)}
                  data-testid="save-btn"
                >
                  保存 (Ctrl+S)
                </Button>
                <Button size="small" onClick={exitEdit} data-testid="exit-edit-btn">
                  取消编辑
                </Button>
              </>
            ) : (
              <Button
                size="small"
                type="primary"
                icon={<EditOutlined />}
                onClick={() => setEditMode(true)}
                data-testid="edit-btn"
              >
                编辑
              </Button>
            )}
          </Space>
        )}
      </div>
      {externalChanged && (
        <Alert
          type="warning"
          showIcon
          message="文件已在磁盘上被外部修改"
          style={{ marginBottom: 4 }}
          action={
            <Space>
              <Button
                size="small"
                onClick={() => {
                  setExternalChanged(false);
                  setForceReload(true);
                  void queryClient.invalidateQueries({ queryKey: fileQueryKey });
                }}
              >
                重新加载
              </Button>
              <Button size="small" onClick={() => setExternalChanged(false)}>
                忽略
              </Button>
            </Space>
          }
        />
      )}
      <div className="tt-md-body">
        {rendered && outline && outlineOpen && outlineItems.length > 0 && (
          <nav className="tt-md-outline" data-testid="md-outline" aria-label="文档大纲">
            <div className="tt-md-outline-head">
              <span>目录</span>
              <span className="tt-md-outline-head-right">
                <span>{outlineItems.length}</span>
                <button
                  type="button"
                  className="tt-md-outline-collapse"
                  onClick={() => setOutlineOpen(false)}
                  aria-label="收起大纲"
                  title="收起大纲"
                  data-testid="md-outline-close"
                >
                  <OutlineSidebarIcon />
                </button>
              </span>
            </div>
            <div className="tt-md-outline-list">
              {outlineItems.map((item, i) => {
                const active = !editMode && item.id !== undefined && item.id === activeHeadingId;
                return (
                  <button
                    key={`${item.line ?? item.id ?? ''}-${i}`}
                    type="button"
                    className={`tt-md-outline-item${active ? ' is-active' : ''}`}
                    style={{ paddingLeft: 8 + (item.level - 1) * 10 }}
                    title={item.text}
                    onClick={() => jumpOutline(item)}
                    data-testid="md-outline-item"
                    data-active={active ? '1' : undefined}
                  >
                    {item.text}
                  </button>
                );
              })}
            </div>
          </nav>
        )}
        {rendered && !editMode ? (
          <div
            ref={previewRef}
            className="tt-md-view"
            data-testid="markdown-view"
            style={{ flex: 1, minWidth: 0, overflow: 'auto' }}
          >
            <MarkdownPreview
              content={value}
              projectId={projectId}
              mountId={source === 'doc' ? mountId : null}
              basePath={path}
            />
          </div>
        ) : (
          <div
            style={{
              flex: 1,
              minWidth: 0,
              overflow: 'auto',
              border: `1px solid ${SEMANTIC.split}`,
              borderRadius: 6,
            }}
          >
            <CodeMirror
              value={value}
              height="100%"
              theme={dark ? 'dark' : 'light'}
              editable={editMode}
              extensions={[
                langExtension(path),
                cmTheme(dark),
                cmHighlight(dark, settings.syntaxScheme),
                EditorView.lineWrapping,
              ]}
              onChange={onChange}
              onCreateEditor={(view) => {
                editorRef.current = view;
              }}
              basicSetup={{ foldGutter: true, autocompletion: false }}
            />
          </div>
        )}
      </div>
      <Modal
        open={conflict !== null}
        title="保存冲突：文件已在磁盘上被修改"
        onCancel={() => setConflict(null)}
        footer={[
          <Button key="diff" onClick={() => void openRawUrl(projectId, path)}>
            对比（查看磁盘版本）
          </Button>,
          <Button key="discard" danger onClick={discardLocal}>
            放弃本地改动
          </Button>,
          <Button
            key="overwrite"
            type="primary"
            danger
            onClick={() => {
              setConflict(null);
              void save(true);
            }}
          >
            用我的内容覆盖磁盘
          </Button>,
        ]}
      >
        <p>你的改动仍在（草稿已保留）。磁盘版本摘要：</p>
        <pre className="tt-mono" style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>
          {conflict !== null &&
            `mtime: ${conflict.disk.mtime}\nsize: ${conflict.disk.size}\nhash: ${conflict.disk.hash}`}
        </pre>
        <p style={{ opacity: 0.7 }}>选择：对比后决定 / 放弃本地 / 直接覆盖（不可撤销，建议先对比）。</p>
      </Modal>
    </div>
  );
}

/** 侧栏切换图标：圆角矩形 + 左侧分栏线 + 两条目录短线（大纲开关按钮用，随 currentColor 着色）。 */
function OutlineSidebarIcon(): React.JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1.7" y="2.7" width="12.6" height="10.6" rx="2.2" stroke="currentColor" strokeWidth="1.3" />
      <path d="M6.1 2.7v10.6" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M3.5 5.6h1.2M3.5 8h1.2M3.5 10.4h1.2"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      <path
        d="M8 5.6h4.2M8 8h3M8 10.4h3.6"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        opacity="0.45"
      />
    </svg>
  );
}
