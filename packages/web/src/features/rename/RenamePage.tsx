/**
 * 批量重命名页面（FR-17 / T-156~T-163）：
 * 选目录 → 列出条目 → 每行直接改新名 / 规则批量生成 → 预检避让 → 确认执行 → 会话内可撤销。
 *
 * 视觉约定（与项目其它页面一致）：
 *  · 外层一张 Card，内容分「工具条 / 规则条 / 选择条 / 表格 / 吸底操作条」；
 *  · 间距统一 8/12/16，颜色全部取 antd token，不写死色值（深色主题不掉色）；
 *  · 冲突行整行淡红，状态列给可读原因，悬浮有完整说明。
 *
 * 判定与避让全部走 renamePreflight（与服务端 renameBatch 同源）：
 * 打开「自动避让」后冲突行立刻显示最终避让名，执行结果与预览一致。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Divider,
  Input,
  InputNumber,
  Modal,
  Progress,
  Segmented,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
  theme,
} from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { ProjectSummary } from '@ttfolio/shared';
import { api } from '@/lib/api';
import { useAppStore } from '@/app/store';
import { copyTextToClipboard } from '@/features/docs/mdView';
import {
  applyRule,
  isValidRegex,
  joinName,
  sortRows,
  splitName,
  toProjectRelative,
  type RuleOp,
  type SortBy,
  type SortMeta,
} from './renameRules';
import { preflight, type PreflightRow } from './renamePreflight';
import { parseRenameDeepLink } from './renameDeepLink';

interface EntryNode {
  name: string;
  kind: 'file' | 'dir';
  symlink?: true;
  size?: number;
  mtime?: string;
}

interface EntriesResp {
  nodes: EntryNode[];
  total: number;
  /** 目录里的全部名字（含被隐藏/忽略过滤掉的），前端预检用它做目标已存在判定 */
  names: string[];
  hiddenCount: number;
  ignoredCount: number;
  statOmitted: boolean;
  truncated: boolean;
}

interface Row {
  key: string;
  name: string;
  /** 扩展名：扩展名并入编辑时为空串（此时 draft 是完整名） */
  ext: string;
  /** 编辑缓冲：扩展名不并入时只是基础名 */
  draft: string;
  symlink?: boolean;
  mtime?: string;
  size?: number;
}

interface FailItem {
  from: string;
  to: string;
  reason: string;
}

interface BatchResp {
  blocked: boolean;
  batchId: string | null;
  ok: number;
  failed: FailItem[];
  rows: Array<{
    from: string;
    to: string;
    status: string;
    reason?: string;
    resolvedTo?: string;
    caseOnly?: boolean;
  }>;
}

interface RowStatus {
  label: string;
  tone: 'muted' | 'ok' | 'error';
  hint?: string;
}

interface HistoryEntry {
  rows: Row[];
  manual: Set<string>;
}

/** 超过这个条数关闭行内编辑（FR-17.9）：2 万个输入框会把 DOM 拖死 */
const OVERSIZE = 20000;
const CHUNK = 200;

/**
 * 行内单元格做成 memo：451 行时，每次按键若重渲染全部 antd Input，
 * 实测 5 个字符要 1 秒（明显卡顿）。只让"正在改的那一行"重渲染。
 */
const NameCell = React.memo(function NameCell({
  row,
  extEditing,
  readOnly,
  onChange,
  onKeyDown,
  extColor,
}: {
  row: Row;
  extEditing: boolean;
  readOnly: boolean;
  onChange: (key: string, value: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>, row: Row) => void;
  extColor: string;
}) {
  return (
    <Input
      data-rename-input="1"
      readOnly={readOnly}
      value={row.draft}
      onChange={(e) => onChange(row.key, e.target.value)}
      onKeyDown={(e) => onKeyDown(e, row)}
      onFocus={(e) => {
        const el = e.currentTarget;
        // 聚焦时把光标放到末尾：直接输入就是"在原名后追加"（FR-17.3）
        requestAnimationFrame(() => el.setSelectionRange(el.value.length, el.value.length));
      }}
      suffix={
        extEditing ? undefined : (
          <span style={{ color: extColor, fontFamily: 'Consolas, monospace', fontSize: 12 }}>
            {row.ext || ''}
          </span>
        )
      }
    />
  );
});

const StatusCell = React.memo(function StatusCell({
  label,
  tone,
  hint,
}: {
  label: string;
  tone: RowStatus['tone'];
  hint?: string;
}) {
  if (tone === 'muted')
    return (
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        {label}
      </Typography.Text>
    );
  const tag = (
    <Tag
      color={tone === 'ok' ? 'green' : 'red'}
      style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', verticalAlign: 'bottom' }}
    >
      {label}
    </Tag>
  );
  return hint !== undefined ? <Tooltip title={hint}>{tag}</Tooltip> : tag;
});

export function RenamePage({ projectId, initialPath }: { projectId: string; initialPath: string }) {
  const { token } = theme.useToken();
  const openTab = useAppStore((s) => s.openTab);

  // 深链（FR-17.1）：优先标签页 targetPath（桌面端没有地址栏），其次浏览器地址栏（Web 端）；
  // 都没有则按旧约定：整个 initialPath 就是项目内相对目录。
  const link = useMemo(() => {
    const fromProp = parseRenameDeepLink(initialPath);
    if (fromProp !== null) return fromProp;
    if (typeof window !== 'undefined' && window.location.search !== '') {
      const fromUrl = parseRenameDeepLink(window.location.search);
      if (fromUrl !== null) return fromUrl;
    }
    return null;
  }, [initialPath]);

  const [kind, setKind] = useState<'file' | 'dir'>(link?.kind ?? 'file');
  const [dir, setDir] = useState(link?.dir ?? (link === null ? initialPath : ''));
  /** 深链带来的已选项：只在第一次建表时生效 */
  const pendingSelect = useRef<string[] | null>(link !== null && link.select.length > 0 ? link.select : null);
  /** 未选目录前不预加载任何目录（FR-17.1 空态）；入口带目录或用户选过目录后才开始列 */
  const [ready, setReady] = useState(link !== null || initialPath !== '');

  const [rows, setRows] = useState<Row[]>([]);
  const rowsRef = useRef<Row[]>([]);
  rowsRef.current = rows;
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [extEditing, setExtEditing] = useState(false);
  const extEditingRef = useRef(extEditing);
  extEditingRef.current = extEditing;
  const [autoSuffix, setAutoSuffix] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [showIgnored, setShowIgnored] = useState(false);
  /** 被手工改过的行（应用规则前用来提示"将覆盖 N 行手工改动"） */
  const [manualSet, setManualSet] = useState<Set<string>>(new Set());
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const cancelRef = useRef(false);
  /** 一次确认可能拆成多块提交，撤销要按相反顺序逐块回滚 */
  const [batchIds, setBatchIds] = useState<string[]>([]);
  const [lastFailed, setLastFailed] = useState<FailItem[]>([]);
  const [undoFailed, setUndoFailed] = useState<FailItem[]>([]);
  /** 失败项按原名标红保留；重新列出 / 再次提交时清空 */
  const [failedByName, setFailedByName] = useState<Map<string, string>>(new Map());

  // 规则条参数
  const [sortBy, setSortBy] = useState<SortBy>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [find, setFind] = useState('');
  const [repl, setRepl] = useState('');
  const [useRegex, setUseRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [seqPos, setSeqPos] = useState<'prefix' | 'suffix'>('prefix');
  const [seqText, setSeqText] = useState('项目-');
  const [seqStart, setSeqStart] = useState(1);
  const [seqPad, setSeqPad] = useState(2);
  const [caseMode, setCaseMode] = useState<'upper' | 'lower' | 'capitalize'>('lower');
  const [trimSide, setTrimSide] = useState<'head' | 'tail'>('head');
  const [trimCount, setTrimCount] = useState(2);
  const [removeWhat, setRemoveWhat] = useState<'space' | 'parens' | 'digits'>('space');

  const forceReset = useRef(false);

  const projectQ = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => api.get<ProjectSummary>(`/api/projects/${projectId}`),
    enabled: projectId !== '',
  });
  const projectRoot = projectQ.data?.dirPath ?? '';

  const tree = useQuery({
    queryKey: ['rename-entries', projectId, dir, showHidden, showIgnored],
    enabled: projectId !== '' && ready,
    queryFn: () =>
      api.get<EntriesResp>(
        `/api/fs/entries?projectId=${encodeURIComponent(projectId)}&path=${encodeURIComponent(dir)}` +
          `&showHidden=${showHidden ? '1' : '0'}&showIgnored=${showIgnored ? '1' : '0'}&stat=1`,
      ),
  });

  const absDir = useMemo(() => {
    const rel = dir.replace(/\//g, '\\');
    if (projectRoot === '') return rel;
    const trimmed = projectRoot.replace(/\\+$/, '');
    return rel === '' ? trimmed : `${trimmed}\\${rel}`;
  }, [projectRoot, dir]);

  const fullOf = (r: Row): string => (extEditing ? r.draft : r.draft + r.ext);

  /**
   * 只在"换目录/换模式/主动刷新/提交后"重建行。
   * 后台 refetch（窗口聚焦、SSE）不能把用户没提交的修改冲掉——否则改到一半会突然全变回原名。
   * 也刻意不在这里清 batchId：提交后正是走这条路径，清掉的话撤销按钮立刻变灰。
   */
  useEffect(() => {
    const data = tree.data;
    if (data === undefined) return;
    const editingExt = extEditingRef.current;
    const hasDirty = rowsRef.current.some((r) => (editingExt ? r.draft : r.draft + r.ext) !== r.name);
    if (hasDirty && !forceReset.current) return;
    forceReset.current = false;
    const nodes = data.nodes.filter((n) => (kind === 'dir' ? n.kind === 'dir' : n.kind === 'file'));
    const next: Row[] = nodes.map((n) => {
      if (editingExt) {
        return {
          key: n.name,
          name: n.name,
          ext: '',
          draft: n.name,
          symlink: n.symlink,
          mtime: n.mtime,
          size: n.size,
        };
      }
      const parts = splitName(n.name);
      return {
        key: n.name,
        name: n.name,
        ext: parts.ext,
        draft: parts.base,
        symlink: n.symlink,
        mtime: n.mtime,
        size: n.size,
      };
    });
    setRows(next);
    setManualSet(new Set());
    setHistory([]);
    setFailedByName(new Map());
    const pend = pendingSelect.current;
    pendingSelect.current = null;
    if (pend !== null) {
      const names = new Set(next.map((r) => r.name));
      setSelectedKeys(new Set(pend.filter((n) => names.has(n))));
    } else {
      setSelectedKeys(new Set(next.map((r) => r.key)));
    }
    // rows 刻意不进依赖：它每次输入都会变，进依赖就成死循环
  }, [tree.data, kind]);

  const existingNames = useMemo(() => tree.data?.names ?? [], [tree.data]);

  const preflightRows = useMemo<PreflightRow[]>(() => {
    const items: Array<{ from: string; to: string }> = [];
    for (const r of rows) {
      const to = extEditing ? r.draft : r.draft + r.ext;
      if (to !== r.name) items.push({ from: r.name, to });
    }
    return preflight(items, { existing: existingNames, dirPath: absDir, autoSuffix });
  }, [rows, extEditing, existingNames, absDir, autoSuffix]);

  const pfByFrom = useMemo(() => {
    const m = new Map<string, PreflightRow>();
    for (const p of preflightRows) m.set(p.from, p);
    return m;
  }, [preflightRows]);

  const statusOf = (r: Row): RowStatus => {
    const failed = failedByName.get(r.name);
    if (failed !== undefined) return { label: '失败', tone: 'error', hint: failed };
    const to = fullOf(r);
    if (to === r.name) return { label: '未改', tone: 'muted' };
    const p = pfByFrom.get(r.name);
    if (p === undefined) return { label: '可执行', tone: 'ok' };
    if (p.status === 'ok') {
      if (p.resolvedTo !== undefined)
        return { label: `避让为 ${p.resolvedTo}`, tone: 'ok', hint: '与已有条目冲突，执行时自动加序号' };
      if (p.caseOnly === true)
        return { label: '仅大小写', tone: 'ok', hint: '只有大小写不同，执行时经临时名生效' };
      return { label: '可执行', tone: 'ok' };
    }
    return { label: p.reason ?? '冲突', tone: 'error', hint: p.reason };
  };

  const oversize = rows.length > OVERSIZE;
  const dirtyRows = useMemo(
    () => rows.filter((r) => (extEditing ? r.draft : r.draft + r.ext) !== r.name),
    [rows, extEditing],
  );
  const conflictRows = useMemo(
    () =>
      dirtyRows.filter((r) => {
        const p = pfByFrom.get(r.name);
        return p !== undefined && p.status !== 'ok' && p.status !== 'nochange';
      }),
    [dirtyRows, pfByFrom],
  );
  const selectedDirty = useMemo(
    () => dirtyRows.filter((r) => selectedKeys.has(r.key)),
    [dirtyRows, selectedKeys],
  );
  const selectedBlocked = useMemo(
    () =>
      selectedDirty.filter((r) => {
        const p = pfByFrom.get(r.name);
        return p !== undefined && p.status !== 'ok' && p.status !== 'nochange';
      }),
    [selectedDirty, pfByFrom],
  );
  const canCommit = selectedDirty.length > 0 && selectedBlocked.length === 0 && !busy;

  const pushHistory = (): void => {
    setHistory((h) => [...h.slice(-19), { rows: rowsRef.current, manual: new Set(manualSet) }]);
  };

  /** 应用一条规则（纯前端、零请求）；有手工改动时先确认再覆盖 */
  const runRule = (op: RuleOp): void => {
    const apply = (): void => {
      pushHistory();
      setRows((prev) =>
        prev.map((r, i) => {
          if (extEditingRef.current) {
            const parts = splitName(r.draft);
            return { ...r, draft: joinName(applyRule(parts.base, op, i), parts.ext) };
          }
          return { ...r, draft: applyRule(r.draft, op, i) };
        }),
      );
      setManualSet(new Set());
    };
    if (manualSet.size > 0) {
      Modal.confirm({
        title: '将覆盖手工改动',
        content: `应用这条规则将覆盖 ${manualSet.size} 行手工修改，是否继续？`,
        okText: '继续应用',
        cancelText: '取消',
        onOk: apply,
        onCancel: () => undefined,
      });
      return;
    }
    apply();
  };

  const undoRule = (): void => {
    const last = history[history.length - 1];
    if (last === undefined) return;
    setRows(last.rows);
    setManualSet(last.manual);
    setHistory((h) => h.slice(0, -1));
  };

  const resetAll = (): void => {
    setRows((prev) =>
      prev.map((r) => {
        if (extEditingRef.current) return { ...r, draft: r.name, ext: '' };
        const parts = splitName(r.name);
        return { ...r, draft: parts.base, ext: parts.ext };
      }),
    );
    setManualSet(new Set());
    setHistory([]);
  };

  const applySort = (): void => {
    if (sortBy !== 'name' && tree.data?.statOmitted === true) {
      message.warning('目录条目过多，未统计修改时间与大小，暂时只能按名称排序');
      return;
    }
    pushHistory();
    const meta = new Map<string, SortMeta>();
    for (const r of rowsRef.current) meta.set(r.key, { mtime: r.mtime, size: r.size });
    // 只重排表格、不改名字（决定序号规则的行序），因此不动 manualSet
    setRows((prev) => sortRows(prev, { by: sortBy, dir: sortDir }, meta));
  };

  const applyReplace = (): void => {
    if (find === '') return;
    if (useRegex && !isValidRegex(find)) {
      message.error('正则表达式不合法');
      return;
    }
    runRule({ type: 'replace', find, repl, regex: useRegex, caseSensitive });
  };
  const applySeq = (): void =>
    runRule({ type: 'seq', position: seqPos, text: seqText, start: seqStart, pad: seqPad });
  const applyCase = (): void => runRule({ type: 'case', mode: caseMode });
  const applyTrim = (): void => runRule({ type: 'trim', side: trimSide, count: trimCount });
  const applyRemove = (): void => runRule({ type: 'remove', what: removeWhat });

  /** 扩展名并入编辑（FR-17.3）：切换时把 draft 在"基础名"与"完整名"之间折算 */
  const toggleExtEditing = (on: boolean): void => {
    setExtEditing(on);
    setHistory([]);
    setManualSet(new Set());
    setRows((prev) =>
      prev.map((r) => {
        if (on) return { ...r, draft: r.draft + r.ext, ext: '' };
        const parts = splitName(r.draft);
        return { ...r, draft: parts.base, ext: parts.ext };
      }),
    );
  };

  /** 稳定引用，配合 NameCell 的 memo，避免每次按键都重建整表 */
  const onDraft = React.useCallback((key: string, value: string) => {
    const row = rowsRef.current.find((r) => r.key === key);
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, draft: value } : r)));
    if (row !== undefined) {
      const orig = extEditingRef.current ? row.name : splitName(row.name).base;
      setManualSet((prev) => {
        const n = new Set(prev);
        if (value === orig) n.delete(key);
        else n.add(key);
        return n;
      });
    }
  }, []);

  /** 键盘：Enter/下移、Tab/Shift+Tab 行间移动、Esc 只回滚当前格（FR-17.3） */
  const onCellKeyDown = React.useCallback((e: React.KeyboardEvent<HTMLInputElement>, row: Row) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      const orig = extEditingRef.current ? row.name : splitName(row.name).base;
      setRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, draft: orig } : r)));
      setManualSet((prev) => {
        const n = new Set(prev);
        n.delete(row.key);
        return n;
      });
      e.currentTarget.blur();
      return;
    }
    if (e.key !== 'Enter' && e.key !== 'Tab') return;
    e.preventDefault();
    const delta = e.key === 'Enter' ? 1 : e.shiftKey ? -1 : 1;
    const list = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-rename-input]'));
    const i = list.indexOf(e.currentTarget);
    if (i < 0) return;
    const next = list[i + delta];
    if (next === undefined) return;
    next.focus();
    requestAnimationFrame(() => next.setSelectionRange(next.value.length, next.value.length));
  }, []);

  const selectAll = (): void => setSelectedKeys(new Set(rows.map((r) => r.key)));
  const invertSelection = (): void =>
    setSelectedKeys((prev) => {
      const n = new Set<string>();
      for (const r of rows) if (!prev.has(r.key)) n.add(r.key);
      return n;
    });
  const clearSelection = (): void => setSelectedKeys(new Set());

  const reload = (): void => {
    setReady(true);
    forceReset.current = true;
    setBatchIds([]);
    setLastFailed([]);
    setUndoFailed([]);
    setFailedByName(new Map());
    void tree.refetch();
  };

  /** 系统原生目录选择器（FR-17.2）：选中的绝对路径折成项目内相对目录 */
  const pickDir = async (): Promise<void> => {
    try {
      const r = await api.post<{ paths: string[] }>('/api/dialogs/pick-folder');
      const abs = r.paths[0];
      if (abs === undefined) return;
      if (projectRoot === '') {
        message.warning('项目路径尚未加载，请稍后再试');
        return;
      }
      const rel = toProjectRelative(projectRoot, abs);
      if (rel === null) {
        message.warning('只能选择当前项目内的目录');
        return;
      }
      forceReset.current = true;
      setBatchIds([]);
      setLastFailed([]);
      setUndoFailed([]);
      setFailedByName(new Map());
      setReady(true);
      setDir(rel);
    } catch {
      message.info('当前环境调不起系统目录选择器，请直接输入项目内相对目录');
    }
  };

  /**
   * 分块提交（T-161）：每块 200 条，逐块 preflight + 执行。
   * 为什么不用服务端任务队列：取消只需"不再发下一块"，进度也天然准确；
   * 代价是一次操作会产多个 batchId，撤销按相反顺序逐块回滚即可。
   */
  const confirmDirImpact = async (): Promise<boolean> => {
    if (kind !== 'dir' || selectedDirty.length === 0) return true;
    try {
      const res = await api.post<{
        counts: Record<string, { files: number; bytes: number; truncated: boolean }>;
      }>('/api/fs/count-tree', { projectId, dir, names: selectedDirty.map((r) => r.name) });
      const list = Object.values(res.counts);
      const files = list.reduce((a, c) => a + c.files, 0);
      const bytes = list.reduce((a, c) => a + c.bytes, 0);
      const truncated = list.some((c) => c.truncated);
      if (files === 0 && !truncated) return true;
      const size =
        bytes > 1048576
          ? `${(bytes / 1048576).toFixed(1)} MB`
          : `${Math.max(1, Math.round(bytes / 1024))} KB`;
      return await new Promise<boolean>((resolve) => {
        Modal.confirm({
          title: `将影响 ${selectedDirty.length} 个文件夹`,
          content: (
            <div style={{ fontSize: 13, lineHeight: 1.8 }}>
              其下共 <b>{files}</b> 个文件（{size}）。改名后这些文件的路径全部变化， Git 会识别为
              rename，但外部引用（IDE 配置、脚本路径）可能失效。
              {truncated ? (
                <div style={{ color: '#b45309' }}>统计未完成：目录太大，实际数量可能更多。</div>
              ) : null}
            </div>
          ),
          okText: '继续改名',
          cancelText: '取消',
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        });
      });
    } catch {
      return true; // 统计失败不阻断，下面正常走
    }
  };

  const commit = async (): Promise<void> => {
    if (!canCommit) return;
    if (!(await confirmDirImpact())) return;
    const todo = selectedDirty.map((r) => {
      const p = pfByFrom.get(r.name);
      return { from: r.name, to: p?.resolvedTo ?? fullOf(r) };
    });
    const total = todo.length;
    cancelRef.current = false;
    setBusy(true);
    setLastFailed([]);
    setUndoFailed([]);
    setFailedByName(new Map());
    setBatchIds([]);
    setProgress({ done: 0, total });

    const ids: string[] = [];
    const failures: FailItem[] = [];
    let okCount = 0;
    let cancelled = false;
    let sent = 0;

    try {
      for (let i = 0; i < total; i += CHUNK) {
        if (cancelRef.current) {
          cancelled = true;
          break;
        }
        const slice = todo.slice(i, i + CHUNK);
        sent = i + slice.length;
        try {
          const res = await api.post<BatchResp>('/api/fs/rename-batch', {
            projectId,
            dir,
            items: slice,
            options: { autoSuffix },
          });
          if (res.blocked) {
            const firstBad = res.rows.find((x) => x.status !== 'ok' && x.status !== 'nochange');
            failures.push({
              from: slice[0]?.from ?? '',
              to: slice[0]?.to ?? '',
              reason: `预检未通过：${firstBad?.reason ?? '存在冲突'}`,
            });
            break;
          }
          okCount += res.ok;
          failures.push(...res.failed);
          if (res.batchId !== null) ids.push(res.batchId);
        } catch (e) {
          failures.push({
            from: slice[0]?.from ?? '',
            to: slice[0]?.to ?? '',
            reason: e instanceof Error ? e.message : '请求失败',
          });
          break;
        }
        setProgress({ done: Math.min(total, i + slice.length), total });
      }

      setBatchIds(ids);
      setLastFailed(failures);
      if (failures.length > 0) {
        const fmap = new Map<string, string>();
        for (const f of failures) fmap.set(f.from, f.reason);
        setFailedByName(fmap);
      }
      if (cancelled) {
        message.warning(`已取消：已改 ${okCount} 个，未处理 ${Math.max(0, total - sent)} 个`);
      } else if (failures.length > 0) {
        message.warning(`已重命名 ${okCount} 个，失败或未处理 ${failures.length} 个`);
      } else {
        message.success(`已重命名 ${okCount} 个`);
      }
      forceReset.current = true;
      await tree.refetch();
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const undo = async (): Promise<void> => {
    if (batchIds.length === 0) return;
    setBusy(true);
    const fails: FailItem[] = [];
    let reverted = 0;
    try {
      // 相反顺序回滚：后提交的先撤，避免名字互相占用
      for (const id of [...batchIds].reverse()) {
        try {
          const res = await api.post<{ ok: number; failed: FailItem[] }>('/api/fs/rename-batch/undo', {
            projectId,
            batchId: id,
          });
          reverted += res.ok;
          fails.push(...res.failed);
        } catch (e) {
          fails.push({
            from: id.slice(0, 8),
            to: '',
            reason: e instanceof Error ? e.message : '撤销请求失败',
          });
        }
      }
      setUndoFailed(fails);
      if (fails.length > 0) {
        message.warning(`撤销完成 ${reverted} 项，${fails.length} 项失败`);
        // 有失败时保留 batchIds 允许重试
      } else {
        message.success(`已撤销 ${reverted} 项改名`);
        setBatchIds([]);
        setLastFailed([]);
      }
      forceReset.current = true;
      await tree.refetch();
    } finally {
      setBusy(false);
    }
  };

  const copyFailures = async (list: FailItem[]): Promise<void> => {
    const text = list.map((f) => `${f.from}${f.to === '' ? '' : ` → ${f.to}`}：${f.reason}`).join('\n');
    const ok = await copyTextToClipboard(text);
    if (ok) message.success('已复制失败原因');
    else message.error('复制失败');
  };

  const failList = (list: FailItem[]): React.ReactNode => (
    <div style={{ fontSize: 12, lineHeight: 1.9 }}>
      {list.slice(0, 5).map((f, i) => (
        <div key={`${f.from}-${i}`}>
          <Typography.Text code>{f.from}</Typography.Text>
          {f.to === '' ? '：' : ` → ${f.to}：`}
          {f.reason}
        </div>
      ))}
      {list.length > 5 ? <div>…还有 {list.length - 5} 条</div> : null}
    </div>
  );

  return (
    <div
      style={{ padding: 16, height: '100%', display: 'flex', flexDirection: 'column', gap: 12, minHeight: 0 }}
    >
      <div>
        <Typography.Title level={4} style={{ margin: 0, fontSize: 18 }}>
          批量重命名
        </Typography.Title>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          选择目录后列出条目，直接在新名列里改，或用规则一次性生成；扩展名默认固定不参与输入，确认后才会真正改名。
        </Typography.Text>
      </div>

      <Card
        size="small"
        styles={{ body: { padding: 0, display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 } }}
        style={{
          borderColor: token.colorBorderSecondary,
          borderRadius: token.borderRadiusLG,
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {/* 工具条：模式 / 目录选择 / 过滤开关 / 计数 */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            padding: '12px 14px',
            borderBottom: `1px solid ${token.colorSplit}`,
          }}
        >
          <Segmented
            value={kind}
            onChange={(v) => {
              forceReset.current = true;
              setKind(v as 'file' | 'dir');
              setBatchIds([]);
              setLastFailed([]);
              setUndoFailed([]);
              setFailedByName(new Map());
            }}
            options={[
              { label: '文件', value: 'file' },
              { label: '文件夹', value: 'dir' },
            ]}
          />
          <Divider type="vertical" style={{ margin: 0 }} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            目录
          </Typography.Text>
          <Input
            style={{ width: 280 }}
            value={dir}
            onChange={(e) => setDir(e.target.value)}
            onPressEnter={() => reload()}
            placeholder="项目内目录，留空=项目根"
          />
          <Button onClick={() => void pickDir()} title="调起系统目录选择器（只能选当前项目内的目录）">
            选择目录
          </Button>
          <Button onClick={() => reload()} loading={tree.isFetching}>
            列出
          </Button>
          <Checkbox
            checked={showHidden}
            onChange={(e) => {
              forceReset.current = true;
              setShowHidden(e.target.checked);
            }}
          >
            <span style={{ fontSize: 12 }}>显示隐藏项</span>
          </Checkbox>
          <Checkbox
            checked={showIgnored}
            onChange={(e) => {
              forceReset.current = true;
              setShowIgnored(e.target.checked);
            }}
          >
            <span style={{ fontSize: 12 }}>显示忽略项</span>
          </Checkbox>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            共 {tree.data?.total ?? rows.length} 项
            {tree.data !== undefined && tree.data.hiddenCount > 0 ? `（隐藏 ${tree.data.hiddenCount}）` : ''}
            {tree.data !== undefined && tree.data.ignoredCount > 0
              ? `（忽略 ${tree.data.ignoredCount}）`
              : ''}
          </Typography.Text>
          <div style={{ marginLeft: 'auto' }}>
            <Button
              type="text"
              onClick={() =>
                openTab({ kind: 'project', projectId, targetPath: null, subTab: 'files', scroll: 0 }, '文件')
              }
            >
              返回文件页
            </Button>
          </div>
        </div>

        {/* 规则条：排序 / 替换 / 序号 / 大小写 / 截取 / 移除 / 扩展名开关 / 撤销本次修改 */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            padding: '10px 14px',
            background: token.colorFillQuaternary,
            borderBottom: `1px solid ${token.colorSplit}`,
            opacity: busy ? 0.6 : 1,
            pointerEvents: busy ? 'none' : 'auto',
          }}
        >
          <Space size={6}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              排序
            </Typography.Text>
            <Select
              size="small"
              style={{ width: 96 }}
              value={sortBy}
              onChange={(v) => setSortBy(v as SortBy)}
              options={[
                { value: 'name', label: '名称' },
                { value: 'mtime', label: '修改时间' },
                { value: 'size', label: '大小' },
              ]}
            />
            <Select
              size="small"
              style={{ width: 76 }}
              value={sortDir}
              onChange={(v) => setSortDir(v as 'asc' | 'desc')}
              options={[
                { value: 'asc', label: '升序' },
                { value: 'desc', label: '降序' },
              ]}
            />
            <Button size="small" onClick={applySort}>
              排序
            </Button>
          </Space>

          <Divider type="vertical" style={{ margin: '0 2px' }} />

          <Space size={6}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              替换
            </Typography.Text>
            <Input
              size="small"
              style={{ width: 120 }}
              value={find}
              onChange={(e) => setFind(e.target.value)}
              placeholder="查找"
            />
            <Input
              size="small"
              style={{ width: 140 }}
              value={repl}
              onChange={(e) => setRepl(e.target.value)}
              placeholder="替换为，留空=删除"
            />
            <Checkbox checked={useRegex} onChange={(e) => setUseRegex(e.target.checked)}>
              <span style={{ fontSize: 12 }}>正则</span>
            </Checkbox>
            <Checkbox checked={caseSensitive} onChange={(e) => setCaseSensitive(e.target.checked)}>
              <span style={{ fontSize: 12 }}>区分大小写</span>
            </Checkbox>
            <Button
              size="small"
              onClick={applyReplace}
              disabled={find === ''}
              data-testid="rename-apply-replace"
            >
              应用
            </Button>
          </Space>

          <Divider type="vertical" style={{ margin: '0 2px' }} />

          <Space size={6}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              序号
            </Typography.Text>
            <Select
              size="small"
              style={{ width: 70 }}
              value={seqPos}
              onChange={(v) => setSeqPos(v as 'prefix' | 'suffix')}
              options={[
                { value: 'prefix', label: '前缀' },
                { value: 'suffix', label: '后缀' },
              ]}
            />
            <Input
              size="small"
              style={{ width: 84 }}
              value={seqText}
              onChange={(e) => setSeqText(e.target.value)}
              placeholder="文本"
            />
            <InputNumber
              size="small"
              style={{ width: 64 }}
              min={0}
              value={seqStart}
              onChange={(v) => setSeqStart(Number(v) || 1)}
              title="起始序号"
            />
            <InputNumber
              size="small"
              style={{ width: 56 }}
              min={1}
              max={6}
              value={seqPad}
              onChange={(v) => setSeqPad(Number(v) || 1)}
              title="位数"
            />
            <Button size="small" onClick={applySeq}>
              生成
            </Button>
          </Space>

          <Divider type="vertical" style={{ margin: '0 2px' }} />

          <Space size={6}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              大小写
            </Typography.Text>
            <Select
              size="small"
              style={{ width: 84 }}
              value={caseMode}
              onChange={(v) => setCaseMode(v as 'upper' | 'lower' | 'capitalize')}
              options={[
                { value: 'upper', label: '全大写' },
                { value: 'lower', label: '全小写' },
                { value: 'capitalize', label: '首字母' },
              ]}
            />
            <Button size="small" onClick={applyCase}>
              转换
            </Button>
          </Space>

          <Divider type="vertical" style={{ margin: '0 2px' }} />

          <Space size={6}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              截取
            </Typography.Text>
            <Select
              size="small"
              style={{ width: 70 }}
              value={trimSide}
              onChange={(v) => setTrimSide(v as 'head' | 'tail')}
              options={[
                { value: 'head', label: '去头' },
                { value: 'tail', label: '去尾' },
              ]}
            />
            <InputNumber
              size="small"
              style={{ width: 56 }}
              min={0}
              max={99}
              value={trimCount}
              onChange={(v) => setTrimCount(Number(v) || 0)}
              title="字符数"
            />
            <Button size="small" onClick={applyTrim} disabled={trimCount === 0}>
              应用
            </Button>
          </Space>

          <Divider type="vertical" style={{ margin: '0 2px' }} />

          <Space size={6}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              移除
            </Typography.Text>
            <Select
              size="small"
              style={{ width: 80 }}
              value={removeWhat}
              onChange={(v) => setRemoveWhat(v as 'space' | 'parens' | 'digits')}
              options={[
                { value: 'space', label: '空格' },
                { value: 'parens', label: '括号' },
                { value: 'digits', label: '数字' },
              ]}
            />
            <Button size="small" onClick={applyRemove}>
              移除
            </Button>
          </Space>

          <Divider type="vertical" style={{ margin: '0 2px' }} />

          <Space size={6}>
            <Switch
              size="small"
              data-testid="rename-ext-edit"
              checked={extEditing}
              onChange={toggleExtEditing}
            />
            <Typography.Text style={{ fontSize: 12 }}>扩展名并入编辑</Typography.Text>
            <Button size="small" type="text" onClick={undoRule} disabled={history.length === 0 || busy}>
              撤销本次修改
            </Button>
          </Space>
        </div>

        {/* 选择条：全选 / 反选 / 清零 + 自动避让 */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            padding: '8px 14px',
            borderBottom: `1px solid ${token.colorSplit}`,
          }}
        >
          <Button size="small" onClick={selectAll} disabled={rows.length === 0}>
            全选
          </Button>
          <Button size="small" onClick={invertSelection} disabled={rows.length === 0}>
            反选
          </Button>
          <Button size="small" onClick={clearSelection} disabled={selectedKeys.size === 0}>
            清零
          </Button>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            已选 {selectedKeys.size} / {rows.length} 项
          </Typography.Text>
          <Divider type="vertical" style={{ margin: '0 2px' }} />
          <Space size={6}>
            <Switch
              size="small"
              data-testid="rename-auto-suffix"
              checked={autoSuffix}
              onChange={setAutoSuffix}
            />
            <Typography.Text style={{ fontSize: 12 }}>冲突自动避让（-1 / -2）</Typography.Text>
          </Space>
          {manualSet.size > 0 ? (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              （手工改动 {manualSet.size} 行）
            </Typography.Text>
          ) : null}
        </div>

        {oversize ? (
          <Alert
            type="info"
            showIcon
            style={{ margin: '10px 14px 0' }}
            message={`条目超过 ${OVERSIZE.toLocaleString()} 条，已关闭逐行编辑`}
            description="这个目录太大，逐行改会卡死。请改用上方「替换 / 序号」这类规则批量生成，再一次性确认。"
          />
        ) : null}

        {lastFailed.length > 0 ? (
          <Alert
            type="warning"
            showIcon
            style={{ margin: '10px 14px 0' }}
            message={`${lastFailed.length} 项改名失败`}
            action={
              <Button size="small" type="link" onClick={() => void copyFailures(lastFailed)}>
                复制原因
              </Button>
            }
            description={failList(lastFailed)}
          />
        ) : null}

        {undoFailed.length > 0 ? (
          <Alert
            type="error"
            showIcon
            style={{ margin: '10px 14px 0' }}
            message={`撤销有 ${undoFailed.length} 项失败`}
            action={
              <Button size="small" type="link" onClick={() => void copyFailures(undoFailed)}>
                复制原因
              </Button>
            }
            description={failList(undoFailed)}
          />
        ) : null}

        {ready ? (
          <div data-testid="rp-table-wrap" style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
            <Table<Row>
              size="small"
              rowKey="key"
              // 分页是性能手段：一次性渲染 451 行时，每次按键要 ~150ms；
              // 每页 100 行后单页重渲染量降到 1/4.5，打字才跟手（状态仍存在全量 rows 里）
              pagination={{
                defaultPageSize: 100,
                pageSizeOptions: [50, 100, 200, 500],
                showSizeChanger: true,
                size: 'small',
                showTotal: (t) => `共 ${t} 项`,
                // 分页放表格右上角：放在底部会被内部滚动区吃掉，用户根本看不到
                position: ['topRight'],
              }}
              rowSelection={{
                selectedRowKeys: rows.filter((r) => selectedKeys.has(r.key)).map((r) => r.key),
                onChange: (keys) => setSelectedKeys(new Set(keys.map((k) => String(k)))),
                preserveSelectedRowKeys: true,
                columnWidth: 34,
              }}
              dataSource={rows}
              loading={tree.isLoading}
              rowClassName={(r) => {
                if (statusOf(r).tone === 'error') return 'rp-row-error';
                if (fullOf(r) !== r.name) return 'rp-row-dirty';
                return '';
              }}
              locale={{
                emptyText: (
                  <div style={{ padding: '28px 0', color: token.colorTextTertiary, fontSize: 12 }}>
                    这个目录下没有可改名的{kind === 'dir' ? '文件夹' : '文件'}
                    <div style={{ marginTop: 4 }}>换个目录再点「列出」，或把目录留空看项目根。</div>
                  </div>
                ),
              }}
              columns={[
                {
                  title: '原名',
                  dataIndex: 'name',
                  width: '36%',
                  render: (v: string, r) => (
                    <Space size={6}>
                      <Typography.Text
                        style={{
                          fontFamily: 'Consolas, monospace',
                          fontSize: 12,
                          color: token.colorTextSecondary,
                        }}
                      >
                        {v}
                      </Typography.Text>
                      {r.symlink === true ? (
                        <Tooltip title="这是符号链接，改名只改链接本身，不会动它指向的目标">
                          <Tag color="warning" style={{ marginInlineEnd: 0 }}>
                            链接
                          </Tag>
                        </Tooltip>
                      ) : null}
                    </Space>
                  ),
                },
                {
                  title: '新名',
                  width: '40%',
                  render: (_v, r) => (
                    <NameCell
                      row={r}
                      extEditing={extEditing}
                      readOnly={oversize}
                      onChange={onDraft}
                      onKeyDown={onCellKeyDown}
                      extColor={token.colorTextTertiary}
                    />
                  ),
                },
                {
                  title: '状态',
                  width: '24%',
                  render: (_v, r) => {
                    const st = statusOf(r);
                    return <StatusCell label={st.label} tone={st.tone} hint={st.hint} />;
                  },
                },
              ]}
            />
          </div>
        ) : (
          <div
            data-testid="rename-empty"
            style={{
              flex: 1,
              minHeight: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 24,
            }}
          >
            <div
              style={{
                border: `1px dashed ${token.colorBorder}`,
                borderRadius: token.borderRadiusLG,
                padding: '36px 28px',
                textAlign: 'center',
                maxWidth: 460,
              }}
            >
              <Typography.Title level={5} style={{ marginTop: 0 }}>
                先选择一个目录
              </Typography.Title>
              <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
                只会列出所选目录的一层条目（不递归），改名也只改这一层。
              </Typography.Paragraph>
              <Space>
                <Button type="primary" onClick={() => void pickDir()}>
                  选择目录…
                </Button>
                <Button
                  onClick={() => {
                    forceReset.current = true;
                    setDir('');
                    setReady(true);
                  }}
                >
                  打开项目根
                </Button>
              </Space>
              <div style={{ marginTop: 10, fontSize: 12, color: token.colorTextTertiary }}>
                也可以在上方「目录」输入项目内相对目录后按回车
              </div>
            </div>
          </div>
        )}

        {/* 吸底操作条 */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 10,
            padding: '12px 14px',
            borderTop: `1px solid ${token.colorSplit}`,
          }}
        >
          <Typography.Text style={{ fontSize: 12 }}>
            已修改 <b>{dirtyRows.length}</b> 项 / 已选 <b>{selectedDirty.length}</b> 项 / 共{' '}
            <b>{rows.length}</b> 项
          </Typography.Text>
          {conflictRows.length > 0 ? (
            <Tag color="red" style={{ marginInlineEnd: 0 }}>
              {conflictRows.length} 项冲突
            </Tag>
          ) : null}
          {selectedBlocked.length > 0 ? (
            <Typography.Text type="danger" style={{ fontSize: 12 }}>
              已选中含 {selectedBlocked.length} 项冲突：取消勾选该行，或开启「冲突自动避让」
            </Typography.Text>
          ) : null}
          {progress !== null ? (
            <div
              style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10, minWidth: 320 }}
            >
              <Progress
                percent={Math.round((progress.done / Math.max(1, progress.total)) * 100)}
                size="small"
                style={{ width: 180, marginBottom: 0 }}
                format={() => `${progress.done}/${progress.total}`}
              />
              <Button size="small" danger onClick={() => (cancelRef.current = true)}>
                取消
              </Button>
            </div>
          ) : (
            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Button size="small" onClick={resetAll} disabled={dirtyRows.length === 0 || busy}>
                重置全部
              </Button>
              <Typography.Text type="secondary" style={{ fontSize: 11, marginLeft: 4 }}>
                撤销只在本次会话有效
              </Typography.Text>
              <Button
                disabled={batchIds.length === 0 || busy}
                onClick={() => void undo()}
                loading={busy && progress === null}
              >
                撤销本次改名
              </Button>
              <Button
                type="primary"
                disabled={!canCommit}
                loading={busy && progress !== null}
                onClick={() => void commit()}
              >
                确认重命名
              </Button>
            </div>
          )}
        </div>
      </Card>

      <style>{`
        .rp-row-error > td { background: ${token.colorErrorBg} !important; }
        .rp-row-error:hover > td { background: ${token.colorErrorBgHover} !important; }
        .rp-row-dirty > td { background: ${token.colorPrimaryBg}; }
      `}</style>
    </div>
  );
}
