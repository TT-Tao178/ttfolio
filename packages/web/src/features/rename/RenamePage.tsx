/**
 * 批量重命名页面（FR-17 / T-157~T-160）：
 * 选目录 → 列出条目 → 每行直接改新名 → 确认执行 → 会话内可撤销。
 *
 * 视觉约定（与项目其它页面一致）：
 *  · 外层一张 Card，内容分「工具条 / 规则条 / 表格 / 吸底操作条」四段；
 *  · 间距统一 8/12/16，颜色全部取 antd token，不写死色值（深色主题不掉色）；
 *  · 冲突行整行淡红，状态列给可读原因，悬浮有完整说明。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Divider,
  Input,
  InputNumber,
  Modal,
  Progress,
  Segmented,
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
import { api } from '@/lib/api';
import { useAppStore } from '@/app/store';

interface TreeNode {
  name: string;
  path: string;
  kind: 'file' | 'dir';
  symlink?: boolean;
  linkOutside?: boolean;
}

interface Row {
  key: string;
  name: string;
  base: string;
  ext: string;
  draft: string;
  symlink?: boolean;
}

interface BatchResp {
  blocked: boolean;
  batchId: string | null;
  ok: number;
  failed: Array<{ from: string; to: string; reason: string }>;
  rows: Array<{ from: string; to: string; status: string; reason?: string; resolvedTo?: string }>;
}

interface Status {
  text: string;
  tone: 'muted' | 'ok' | 'error';
  hint?: string;
}

const splitName = (n: string): [string, string] => {
  const i = n.lastIndexOf('.');
  return i > 0 ? [n.slice(0, i), n.slice(i)] : [n, ''];
};

const ILLEGAL = /[\\/:*?"<>|]/;
/** 超过这个条数关闭行内编辑（FR-17.9）：2 万个输入框会把 DOM 拖死 */
const OVERSIZE = 20000;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
const MAX_PATH = 260;

/**
 * 行内单元格做成 memo：451 行时，每次按键若重渲染全部 antd Input，
 * 实测 5 个字符要 1 秒（明显卡顿）。只让"正在改的那一行"重渲染。
 */
const NameCell = React.memo(function NameCell({
  row,
  onChange,
  readOnly,
  extColor,
}: {
  row: Row;
  onChange: (key: string, value: string) => void;
  readOnly: boolean;
  extColor: string;
}) {
  return (
    <Input
      readOnly={readOnly}
      value={row.draft}
      onChange={(e) => onChange(row.key, e.target.value)}
      onFocus={(e) => {
        const el = e.currentTarget;
        requestAnimationFrame(() => el.setSelectionRange(el.value.length, el.value.length));
      }}
      suffix={
        <span style={{ color: extColor, fontFamily: 'Consolas, monospace', fontSize: 12 }}>
          {row.ext || ''}
        </span>
      }
    />
  );
});

const StatusCell = React.memo(function StatusCell({ status }: { status: Status }) {
  if (status.tone === 'muted')
    return (
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        未改
      </Typography.Text>
    );
  const tag = <Tag color={status.tone === 'ok' ? 'green' : 'red'}>{status.text}</Tag>;
  return status.hint !== undefined ? <Tooltip title={status.hint}>{tag}</Tooltip> : tag;
});

export function RenamePage({ projectId, initialPath }: { projectId: string; initialPath: string }) {
  const { token } = theme.useToken();
  const [dir, setDir] = useState(initialPath);
  const [kind, setKind] = useState<'file' | 'dir'>('file');
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const cancelRef = useRef(false);
  /** 一次确认可能拆成多块提交，撤销要按相反顺序逐块回滚 */
  const [batchIds, setBatchIds] = useState<string[]>([]);
  const [lastFailed, setLastFailed] = useState<BatchResp['failed']>([]);
  const [autoSuffix, setAutoSuffix] = useState(false);
  const [find, setFind] = useState('');
  const [repl, setRepl] = useState('');
  const [seqStart, setSeqStart] = useState(1);
  const [seqPad, setSeqPad] = useState(2);
  const forceReset = useRef(false);
  const openTab = useAppStore((s) => s.openTab);

  // 用 /api/fs/entries 而不是 /api/fs/tree：后者逐条 stat 且截断 2000 条，
  // 会让"2 万条降级"永远触发不了；这个接口只读名字，万级也很快。
  const tree = useQuery({
    queryKey: ['rename-entries', projectId, dir, kind],
    queryFn: () =>
      api.get<{ nodes: TreeNode[]; total: number; truncated: boolean }>(
        `/api/fs/entries?projectId=${projectId}&path=${encodeURIComponent(dir)}`,
      ),
  });

  /**
   * 只在"换目录/换模式/主动刷新/提交后"重建行。
   * 后台 refetch（窗口聚焦、SSE）不能把用户没提交的修改冲掉——否则改到一半会突然全变回原名。
   * 也刻意不在这里 setBatchId(null)：提交后正是走这条路径，清掉的话撤销按钮立刻变灰。
   */
  useEffect(() => {
    if (!tree.data) return;
    const hasDirty = rows.some((r) => r.draft + r.ext !== r.name);
    if (hasDirty && !forceReset.current) return;
    forceReset.current = false;
    const nodes = tree.data.nodes.filter((n) => (kind === 'dir' ? n.kind === 'dir' : n.kind === 'file'));
    setRows(
      nodes.map((n) => {
        const [base, ext] = splitName(n.name);
        return { key: n.name, name: n.name, base, ext, draft: base, symlink: n.symlink };
      }),
    );
    // rows 刻意不进依赖：它每次输入都会变，进依赖就成死循环
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree.data, kind]);

  const nameSet = useMemo(() => new Set(rows.map((r) => r.name.toLowerCase())), [rows]);
  const draftSet = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const k = (r.draft + r.ext).toLowerCase();
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [rows]);

  /** 九类校验的"客户端即时反馈"：服务端执行前还会再判一次，以后者为准。 */
  const statusOf = (r: Row): Status => {
    const full = r.draft + r.ext;
    if (full === r.name) return { text: '未改', tone: 'muted' };
    if (r.draft.trim() === '') return { text: '名字为空', tone: 'error', hint: '新名不能只由扩展名组成' };
    if (ILLEGAL.test(full)) return { text: '非法字符', tone: 'error', hint: '不能包含 \\ / : * ? " < > |' };
    if (RESERVED.test(r.draft))
      return { text: '保留名', tone: 'error', hint: 'CON、PRN、AUX、NUL 等是 Windows 保留名' };
    if (/[ .]$/.test(r.draft))
      return { text: '结尾非法', tone: 'error', hint: '结尾不能是空格或点，资源管理器会截断' };
    if (r.draft.length > 255 || dir.length + full.length + 1 > MAX_PATH)
      return { text: '过长', tone: 'error', hint: '名称超过 255 或完整路径超过 260' };
    if (nameSet.has(full.toLowerCase()) && full.toLowerCase() !== r.name.toLowerCase())
      return { text: '目标已存在', tone: 'error', hint: '目录里已经有同名条目，改名会覆盖它' };
    if ((draftSet.get(full.toLowerCase()) ?? 0) > 1)
      return { text: '与其他项撞名', tone: 'error', hint: '多行改成了同一个名字' };
    return { text: '可执行', tone: 'ok' };
  };

  const oversize = rows.length > OVERSIZE;
  const dirty = rows.filter((r) => r.draft + r.ext !== r.name);
  const conflicts = rows.filter((r) => statusOf(r).tone === 'error');

  const applyReplace = () => {
    if (find === '') return;
    setRows((prev) => prev.map((r) => ({ ...r, draft: r.draft.split(find).join(repl) })));
  };

  const applySeq = () => {
    setRows((prev) =>
      prev.map((r, i) => ({ ...r, draft: `项目-${String(seqStart + i).padStart(seqPad, '0')}-${r.base}` })),
    );
  };

  const reset = () => setRows((prev) => prev.map((r) => ({ ...r, draft: r.base })));

  /** 稳定引用，配合 NameCell 的 memo，避免每次按键都重建整表 */
  const onDraft = React.useCallback((key: string, value: string) => {
    setRows((prev) => prev.map((x) => (x.key === key ? { ...x, draft: value } : x)));
  }, []);

  /**
   * 分块提交（T-161）：每块 200 条，逐块 preflight + 执行。
   * 为什么不用服务端任务队列：取消只需"不再发下一块"，进度也天然准确；
   * 代价是一次操作会产多个 batchId，撤销按相反顺序逐块回滚即可。
   */
  const CHUNK = 200;
  /** 改文件夹名前问一句"会影响多少文件"（FR-17.9 / T-163） */
  const confirmDirImpact = async (): Promise<boolean> => {
    if (kind !== 'dir' || dirty.length === 0) return true;
    try {
      const res = await api.post<{
        counts: Record<string, { files: number; bytes: number; truncated: boolean }>;
      }>('/api/fs/count-tree', { projectId, dir, names: dirty.map((r) => r.name) });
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
          title: `将影响 ${dirty.length} 个文件夹`,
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

  const commit = async () => {
    if (dirty.length === 0 || conflicts.length > 0) return;
    if (!(await confirmDirImpact())) return;
    const all = dirty.map((r) => ({ from: r.name, to: r.draft + r.ext }));
    const total = all.length;
    cancelRef.current = false;
    setBusy(true);
    setLastFailed([]);
    setBatchIds([]);
    setProgress({ done: 0, total });

    const ids: string[] = [];
    const failures: BatchResp['failed'] = [];
    let okCount = 0;
    let cancelled = false;

    try {
      for (let i = 0; i < total; i += CHUNK) {
        if (cancelRef.current) {
          cancelled = true;
          break;
        }
        const slice = all.slice(i, i + CHUNK);
        try {
          const res = await api.post<BatchResp>('/api/fs/rename-batch', {
            projectId,
            dir,
            items: slice,
            options: { autoSuffix },
          });
          if (res.blocked) {
            const firstBad = res.rows.find((x) => x.status !== 'ok');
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
      if (cancelled) {
        message.warning(`已取消：完成 ${okCount} 个，未处理 ${total - okCount - failures.length} 个`);
      } else if (failures.length > 0) {
        message.warning(`已重命名 ${okCount} 个，失败 ${failures.length} 个`);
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

  const undo = async () => {
    if (batchIds.length === 0) return;
    setBusy(true);
    try {
      let reverted = 0;
      // 相反顺序回滚：后提交的先撤，避免名字互相占用
      for (const id of [...batchIds].reverse()) {
        await api.post('/api/fs/rename-batch/undo', { projectId, batchId: id });
        reverted += 1;
      }
      message.success(`已撤销 ${reverted} 批改名`);
      setBatchIds([]);
      setLastFailed([]);
      forceReset.current = true;
      await tree.refetch();
    } catch (e) {
      message.error(e instanceof Error ? e.message : '撤销失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{ padding: 16, height: '100%', display: 'flex', flexDirection: 'column', gap: 12, minHeight: 0 }}
    >
      <div>
        <Typography.Title level={4} style={{ margin: 0, fontSize: 18 }}>
          批量重命名
        </Typography.Title>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          选择目录后列出条目，直接在新名列里改；扩展名固定不参与输入，确认后才会真正改名。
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
        {/* 工具条 */}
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
              setKind(v as 'file' | 'dir');
              setBatchIds([]);
              setLastFailed([]);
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
            style={{ width: 320 }}
            value={dir}
            onChange={(e) => setDir(e.target.value)}
            onPressEnter={() => {
              forceReset.current = true;
              void tree.refetch();
            }}
            placeholder="项目内目录，留空=项目根"
          />
          <Button
            onClick={() => {
              forceReset.current = true;
              setBatchIds([]);
              setLastFailed([]);
              void tree.refetch();
            }}
            loading={tree.isFetching}
          >
            列出
          </Button>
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

        {/* 规则条 */}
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
          <Space size={8}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              替换
            </Typography.Text>
            <Input
              size="small"
              style={{ width: 150 }}
              value={find}
              onChange={(e) => setFind(e.target.value)}
              placeholder="查找"
            />
            <Input
              size="small"
              style={{ width: 170 }}
              value={repl}
              onChange={(e) => setRepl(e.target.value)}
              placeholder="替换为，留空=删除"
            />
            <Button size="small" onClick={applyReplace} disabled={find === ''}>
              应用
            </Button>
          </Space>

          <Divider type="vertical" style={{ margin: '0 4px' }} />

          <Space size={8}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              序号
            </Typography.Text>
            <InputNumber
              size="small"
              style={{ width: 74 }}
              min={1}
              value={seqStart}
              onChange={(v) => setSeqStart(Number(v) || 1)}
            />
            <InputNumber
              size="small"
              style={{ width: 62 }}
              min={1}
              max={6}
              value={seqPad}
              onChange={(v) => setSeqPad(Number(v) || 1)}
            />
            <Button size="small" onClick={applySeq}>
              生成
            </Button>
          </Space>

          <Divider type="vertical" style={{ margin: '0 4px' }} />

          <Space size={6}>
            <Switch size="small" checked={autoSuffix} onChange={setAutoSuffix} />
            <Typography.Text style={{ fontSize: 12 }}>冲突自动加序号</Typography.Text>
          </Space>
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
            message={`${lastFailed.length} 个文件改名失败`}
            description={
              <div style={{ fontSize: 12, lineHeight: 1.9 }}>
                {lastFailed.slice(0, 5).map((f) => (
                  <div key={f.from}>
                    <Typography.Text code>{f.from}</Typography.Text> → {f.reason}
                  </div>
                ))}
                {lastFailed.length > 5 ? <div>…还有 {lastFailed.length - 5} 条</div> : null}
              </div>
            }
          />
        ) : null}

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
            dataSource={rows}
            loading={tree.isLoading}
            rowClassName={(r) => (statusOf(r).tone === 'error' ? 'rp-row-error' : '')}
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
                width: '38%',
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
                    onChange={onDraft}
                    readOnly={oversize}
                    extColor={token.colorTextTertiary}
                  />
                ),
              },
              {
                title: '状态',
                width: '22%',
                render: (_v, r) => <StatusCell status={statusOf(r)} />,
              },
            ]}
          />
        </div>

        {/* 吸底操作条 */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '12px 14px',
            borderTop: `1px solid ${token.colorSplit}`,
          }}
        >
          <Typography.Text style={{ fontSize: 12 }}>
            已修改 <b>{dirty.length}</b> 项 / 共 <b>{rows.length}</b> 项
          </Typography.Text>
          {conflicts.length > 0 ? (
            <Tag color="red" style={{ marginInlineEnd: 0 }}>
              {conflicts.length} 项冲突
            </Tag>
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
              <Button size="small" onClick={reset} disabled={dirty.length === 0 || busy}>
                重置全部
              </Button>
              <Typography.Text type="secondary" style={{ fontSize: 11, marginLeft: 4 }}>
                撤销只在本次会话有效
              </Typography.Text>
              <Button disabled={batchIds.length === 0 || busy} onClick={() => void undo()} loading={busy}>
                撤销本次改名
              </Button>
              <Button
                type="primary"
                disabled={dirty.length === 0 || conflicts.length > 0}
                loading={busy}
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
      `}</style>
    </div>
  );
}
