/**
 * 批量重命名页面（FR-17 / T-157~T-159）：
 * 选目录 → 列出条目 → 每行直接改新名 → 确认执行 → 会话内可撤销。
 *
 * 与原型一致的三个手感：
 *  ① 新名单元格只编辑主名，扩展名以灰色后缀固定在右侧；
 *  ② 聚焦时光标落在末尾，直接输入就是"在原名后追加"；
 *  ③ 冲突/非法在行内标出，存在冲突时不允许提交。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Segmented, Space, Table, Tag, Typography, message } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAppStore } from '@/app/store';

interface TreeNode {
  name: string;
  path: string;
  kind: 'file' | 'dir';
  size?: number;
  mtime?: string;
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

const splitName = (n: string): [string, string] => {
  const i = n.lastIndexOf('.');
  return i > 0 ? [n.slice(0, i), n.slice(i)] : [n, ''];
};

const ILLEGAL = /[\\/:*?"<>|]/;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

export function RenamePage({ projectId, initialPath }: { projectId: string; initialPath: string }) {
  const [dir, setDir] = useState(initialPath);
  const [kind, setKind] = useState<'file' | 'dir'>('file');
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [find, setFind] = useState('');
  const [repl, setRepl] = useState('');
  const [seqStart, setSeqStart] = useState(1);
  const [seqPad, setSeqPad] = useState(2);
  const openTab = useAppStore((s) => s.openTab);

  const tree = useQuery({
    queryKey: ['rename-tree', projectId, dir, kind],
    queryFn: () =>
      api.get<{ nodes: TreeNode[] }>(`/api/fs/tree?projectId=${projectId}&path=${encodeURIComponent(dir)}`),
  });

  /**
   * 只在"换目录/换模式/主动刷新"时重建行；
   * 后台 refetch（窗口聚焦、SSE）不能把用户没提交的修改冲掉——否则改到一半会突然全灰。
   */
  const forceReset = useRef(false);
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
    // 刻意不在这里 setBatchId(null)：提交后会 forceReset + refetch，
    // 若在重建时清空，刚拿到的撤销凭据立刻失效（实测撤销按钮一直是灰的）。
    // rows 刻意不进依赖：它每次输入都会变，进依赖就成死循环
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree.data, kind]);

  const nameSet = useMemo(() => new Set(rows.map((r) => r.name.toLowerCase())), [rows]);

  const statusOf = (r: Row): { text: string; color: string } | null => {
    const full = r.draft + r.ext;
    if (full === r.name) return null;
    if (r.draft.trim() === '') return { text: '名字为空', color: 'error' };
    if (ILLEGAL.test(full)) return { text: '非法字符', color: 'error' };
    if (RESERVED.test(r.draft)) return { text: '保留名', color: 'error' };
    if (/[ .]$/.test(r.draft)) return { text: '结尾不能是空格或点', color: 'error' };
    if (nameSet.has(full.toLowerCase()) && full.toLowerCase() !== r.name.toLowerCase()) {
      return { text: '目标已存在', color: 'error' };
    }
    const dup = rows.filter((x) => (x.draft + x.ext).toLowerCase() === full.toLowerCase());
    if (dup.length > 1) return { text: '与其他项撞名', color: 'error' };
    return { text: '可执行', color: 'success' };
  };

  const dirty = rows.filter((r) => r.draft + r.ext !== r.name);
  const conflicts = rows.filter((r) => statusOf(r)?.color === 'error');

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

  const commit = async () => {
    if (dirty.length === 0 || conflicts.length > 0) return;
    setBusy(true);
    try {
      const res = await api.post<BatchResp>('/api/fs/rename-batch', {
        projectId,
        dir,
        items: dirty.map((r) => ({ from: r.name, to: r.draft + r.ext })),
      });
      if (res.blocked) {
        message.error('存在冲突，已阻止执行');
        setRows((prev) =>
          prev.map((r) => {
            const hit = res.rows.find((x) => x.from === r.name);
            return hit && hit.status !== 'ok' ? { ...r, draft: splitName(hit.to)[0] } : r;
          }),
        );
        return;
      }
      setBatchId(res.batchId);
      message.success(
        `已重命名 ${res.ok} 个${res.failed.length > 0 ? `，失败 ${res.failed.length} 个` : ''}`,
      );
      await tree.refetch();
    } catch (e) {
      message.error(e instanceof Error ? e.message : '执行失败');
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    if (batchId === null) return;
    setBusy(true);
    try {
      await api.post('/api/fs/rename-batch/undo', { projectId, batchId });
      message.success('已撤销本次改名');
      setBatchId(null);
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
      style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12, height: '100%', minHeight: 0 }}
    >
      <div>
        <Typography.Title level={4} style={{ margin: 0 }}>
          批量重命名
        </Typography.Title>
        <Typography.Text type="secondary">
          选择目录后列出条目，直接在新名列里改；扩展名固定不参与输入。确认后才会真正改名。
        </Typography.Text>
      </div>

      <Space wrap>
        <Segmented
          value={kind}
          onChange={(v) => {
            setKind(v as 'file' | 'dir');
            setBatchId(null);
          }}
          options={[
            { label: '文件', value: 'file' },
            { label: '文件夹', value: 'dir' },
          ]}
        />
        <Input
          style={{ width: 340 }}
          value={dir}
          onChange={(e) => setDir(e.target.value)}
          onPressEnter={() => void tree.refetch()}
          placeholder="项目内目录，留空=项目根"
        />
        <Button
          onClick={() => {
            forceReset.current = true;
            setBatchId(null);
            void tree.refetch();
          }}
          loading={tree.isFetching}
        >
          列出
        </Button>
        <Button
          onClick={() =>
            openTab({ kind: 'project', projectId, targetPath: null, subTab: 'files', scroll: 0 }, '文件')
          }
        >
          返回文件页
        </Button>
      </Space>

      <Space wrap size={8}>
        <span style={{ fontSize: 12, color: 'var(--ant-color-text-secondary)' }}>替换</span>
        <Input
          size="small"
          style={{ width: 140 }}
          value={find}
          onChange={(e) => setFind(e.target.value)}
          placeholder="查找"
        />
        <Input
          size="small"
          style={{ width: 140 }}
          value={repl}
          onChange={(e) => setRepl(e.target.value)}
          placeholder="替换为"
        />
        <Button size="small" onClick={applyReplace}>
          应用
        </Button>
        <span style={{ width: 12 }} />
        <span style={{ fontSize: 12, color: 'var(--ant-color-text-secondary)' }}>序号</span>
        <Input
          size="small"
          type="number"
          style={{ width: 70 }}
          value={seqStart}
          onChange={(e) => setSeqStart(Number(e.target.value) || 1)}
        />
        <Input
          size="small"
          type="number"
          style={{ width: 60 }}
          value={seqPad}
          onChange={(e) => setSeqPad(Math.max(1, Math.min(6, Number(e.target.value) || 1)))}
        />
        <Button size="small" onClick={applySeq}>
          生成
        </Button>
        <Button size="small" onClick={reset}>
          重置
        </Button>
      </Space>

      <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        <Table<Row>
          size="small"
          rowKey="key"
          pagination={false}
          dataSource={rows}
          loading={tree.isLoading}
          locale={{ emptyText: '这个目录下没有可改名的条目' }}
          columns={[
            {
              title: '原名（只读）',
              dataIndex: 'name',
              width: '38%',
              render: (v: string, r) => (
                <Space size={6}>
                  <Typography.Text code>{v}</Typography.Text>
                  {r.symlink === true ? <Tag color="warning">链接</Tag> : null}
                </Space>
              ),
            },
            {
              title: '新名（直接改）',
              width: '42%',
              render: (_v, r) => (
                <Space.Compact style={{ width: '100%' }}>
                  <Input
                    value={r.draft}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((x) => (x.key === r.key ? { ...x, draft: e.target.value } : x)),
                      )
                    }
                    onFocus={(e) => {
                      const el = e.currentTarget;
                      requestAnimationFrame(() => el.setSelectionRange(el.value.length, el.value.length));
                    }}
                  />
                  <span
                    style={{
                      display: 'grid',
                      placeItems: 'center',
                      padding: '0 8px',
                      border: '1px solid var(--ant-color-border)',
                      borderLeft: 0,
                      borderRadius: '0 6px 6px 0',
                      color: 'var(--ant-color-text-tertiary)',
                      fontFamily: 'Consolas, monospace',
                      fontSize: 12,
                      background: 'var(--ant-color-fill-quaternary)',
                    }}
                  >
                    {r.ext || '—'}
                  </span>
                </Space.Compact>
              ),
            },
            {
              title: '状态',
              width: '20%',
              render: (_v, r) => {
                const st = statusOf(r);
                if (st === null) return <Typography.Text type="secondary">未改</Typography.Text>;
                return <Tag color={st.color === 'error' ? 'red' : 'green'}>{st.text}</Tag>;
              },
            },
          ]}
        />
      </div>

      <Space>
        <Typography.Text>
          已修改 <b>{dirty.length}</b> 项 / 共 <b>{rows.length}</b> 项
          {conflicts.length > 0 ? (
            <Typography.Text type="danger"> · {conflicts.length} 项冲突</Typography.Text>
          ) : null}
        </Typography.Text>
        <Button disabled={batchId === null} onClick={() => void undo()} loading={busy}>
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
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          撤销只在本次会话有效，应用退出后不可用
        </Typography.Text>
      </Space>
    </div>
  );
}
