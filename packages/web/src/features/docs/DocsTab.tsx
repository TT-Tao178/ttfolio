/** 文档页签（FR-6.x）：项目内文档 + 外部挂载 + Markdown 查看/编辑（T-171 起统一走 MarkdownDoc，默认渲染可切编辑）+ 大纲。 */
import { Alert, App, Button, Empty, Input, List, Modal, Space, Tag } from 'antd';
import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiClientError } from '@/lib/api';
import MarkdownDoc from './MarkdownDoc';
import { OfficePreview } from './OfficePreview';
import { PaneSplit } from '@/components/PaneSplit';
import { SEMANTIC } from '@/theme/tokens';

interface DocItem {
  path: string;
  mountId: string | null;
  source: 'project' | 'mount';
  label: string;
  existsOk: boolean;
  refs: number;
}

export function DocsTab({ projectId }: { projectId: string }): React.JSX.Element {
  const { message, modal } = App.useApp();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<DocItem | null>(null);
  /** T-171：当前文档未保存（MarkdownDoc 上报）——切文档前先确认，不悄悄丢改动 */
  const [dirty, setDirty] = useState(false);
  const [mountOpen, setMountOpen] = useState(false);
  const [mountPath, setMountPath] = useState('');
  const [pickingFile, setPickingFile] = useState(false);

  const { data } = useQuery({
    queryKey: ['docs', projectId],
    queryFn: () => api.get<{ docs: DocItem[] }>(`/api/projects/${projectId}/docs`),
  });
  const { data: mounts } = useQuery({
    queryKey: ['mounts', projectId],
    queryFn: () =>
      api.get<Array<{ id: string; path: string; label: string | null; source: string; existsOk: boolean }>>(
        `/api/projects/${projectId}/mounts`,
      ),
  });

  // 预览文档（第 40 轮：Word/PDF/Excel）不走文本接口——二进制文件经编码检测会损坏，
  // 由 OfficePreview 走 /api/docs/raw 二进制通道，只读；其余文档由 MarkdownDoc 承载查看/编辑。
  const isPreviewable = selected !== null && /\.(docx|pdf|xlsx|xls|csv)$/i.test(selected.path);

  const selectDoc = (d: DocItem): void => {
    if (selected !== null && selected.path === d.path && selected.mountId === d.mountId) return;
    const apply = (): void => {
      setDirty(false);
      setSelected(d);
    };
    if (dirty) {
      // T-171：显式保存后才落盘——切文档前必须确认（运行中的 MarkdownDoc 实例按 key 重建）
      modal.confirm({
        title: '切换文档？',
        content: '当前文档有未保存的修改，切换后会丢失。',
        okText: '放弃修改并切换',
        cancelText: '继续编辑',
        onOk: apply,
      });
      return;
    }
    apply();
  };

  return (
    <div style={{ height: '100%', overflow: 'hidden' }}>
      <PaneSplit
        sizeKey="docsListWidth"
        defaultSize={300}
        min={200}
        max={640}
        testId="split-docs-list"
        left={
          <div
            style={{
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              paddingRight: 8,
              overflow: 'auto',
            }}
          >
            <Button size="small" onClick={() => setMountOpen(true)}>
              挂载外部文档（L1）
            </Button>
            {(mounts ?? []).filter((m) => !m.existsOk).length > 0 && (
              <Alert type="warning" message="有挂载路径失效，已标灰" />
            )}
            <List
              size="small"
              header={<strong>项目内文档</strong>}
              dataSource={(data?.docs ?? []).filter((d) => d.source === 'project')}
              renderItem={(d) => (
                <List.Item style={{ padding: '2px 0', cursor: 'pointer' }} onClick={() => selectDoc(d)}>
                  <span className="tt-ellipsis tt-mono" style={{ fontSize: 12, flex: 1 }}>
                    {d.path}
                  </span>
                  {d.refs > 1 && <Tag style={{ fontSize: 10 }}>被 {d.refs} 个项目引用</Tag>}
                </List.Item>
              )}
            />
            <List
              size="small"
              header={<strong>外部挂载（自动匹配 / 手动）</strong>}
              dataSource={(data?.docs ?? []).filter((d) => d.source === 'mount')}
              locale={{ emptyText: '无挂载' }}
              renderItem={(d) => (
                <List.Item
                  style={{
                    padding: '2px 0',
                    cursor: d.existsOk ? 'pointer' : 'not-allowed',
                    opacity: d.existsOk ? 1 : 0.45,
                  }}
                  onClick={() => {
                    if (d.existsOk) selectDoc(d);
                    else void message.warning('路径不存在：可重新定位或解绑（文档根页可操作）');
                  }}
                >
                  <span className="tt-ellipsis" style={{ fontSize: 12, flex: 1 }}>
                    {d.label}
                  </span>
                  {d.mountId === null ? <Tag>项目内</Tag> : <Tag color="blue">挂载</Tag>}
                </List.Item>
              )}
            />
          </div>
        }
        right={
          <div
            style={{
              height: '100%',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              minHeight: 0,
            }}
          >
            {selected === null ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="选择左侧文档阅读"
                style={{ marginTop: 64 }}
              />
            ) : isPreviewable ? (
              <>
                <Space style={{ marginBottom: 6 }}>
                  <span className="tt-ellipsis tt-mono" style={{ fontSize: 12, maxWidth: 420 }}>
                    {selected.label}
                  </span>
                  <Tag>只读预览格式</Tag>
                </Space>
                <div
                  style={{
                    flex: 1,
                    overflow: 'auto',
                    background: SEMANTIC.layoutBg,
                    borderRadius: 8,
                    padding: 16,
                  }}
                  data-testid="office-preview"
                >
                  <OfficePreview projectId={projectId} path={selected.path} mountId={selected.mountId} />
                </div>
              </>
            ) : (
              // 统一 Markdown 文档：默认渲染（查看），可切编辑；大纲随模式切换（查看按锚点 / 编辑按源码行）
              <MarkdownDoc
                key={`${selected.mountId ?? 'project'}|${selected.path}`}
                projectId={projectId}
                path={selected.path}
                mountId={selected.mountId}
                source="doc"
                outline
                label={selected.label}
                onDirtyChange={setDirty}
              />
            )}
          </div>
        }
      />
      <Modal
        title="挂载外部文档（任意文件夹或单文件）"
        open={mountOpen}
        onCancel={() => setMountOpen(false)}
        onOk={() => {
          // 支持一次挂载多个路径（每行一个）：系统对话框可多选文件
          const paths = mountPath
            .split(/\r?\n/)
            .map((s) => s.trim().replace(/^"|"$/g, ''))
            .filter((s) => s !== '');
          if (paths.length === 0) {
            void message.warning('请先填写或选择要挂载的路径');
            return;
          }
          void (async () => {
            let ok = 0;
            const failed: string[] = [];
            for (const p of paths) {
              try {
                await api.post(`/api/projects/${projectId}/mounts`, { path: p });
                ok += 1;
              } catch (e) {
                failed.push(`${p}：${e instanceof ApiClientError ? e.message : '挂载失败'}`);
              }
            }
            if (ok > 0) {
              void message.success(`已挂载 ${ok} 个路径`);
              setMountOpen(false);
              setMountPath('');
              void queryClient.invalidateQueries({ queryKey: ['mounts', projectId] });
              void queryClient.invalidateQueries({ queryKey: ['docs', projectId] });
            }
            for (const f of failed) void message.error(f, 6);
          })();
        }}
      >
        <Space.Compact style={{ width: '100%', marginBottom: 8, display: 'flex' }}>
          <Input.TextArea
            rows={2}
            value={mountPath}
            onChange={(e) => setMountPath(e.target.value)}
            placeholder="文件夹或 md 文件的绝对路径（可多行，每行一个）"
          />
          <Button
            loading={pickingFile}
            onClick={() => {
              void (async () => {
                setPickingFile(true);
                try {
                  // 对话框由服务端弹出，必须立刻给提示（后台进程弹窗可能被浏览器窗口挡住，Alt+Tab 可找到）
                  void message.info('正在弹出系统对话框；若被其他窗口挡住，请按 Alt+Tab 查看', 5);
                  const r = await api.post<{ paths: string[] }>('/api/dialogs/pick-file');
                  if (r.paths.length > 0)
                    setMountPath((prev) =>
                      prev === '' ? r.paths.join('\n') : `${prev}\n${r.paths.join('\n')}`,
                    );
                  else void message.info('未选择文件');
                } catch {
                  void message.error('打开系统对话框失败，请手动粘贴路径');
                } finally {
                  setPickingFile(false);
                }
              })();
            }}
          >
            选择文件…
          </Button>
        </Space.Compact>
        <p style={{ fontSize: 12, opacity: 0.6, marginBottom: 0 }}>
          「选择文件…」支持一次多选；选中的会追加到输入框，确认后逐个挂载。也可以直接粘贴路径，每行一个。
        </p>
      </Modal>
    </div>
  );
}
