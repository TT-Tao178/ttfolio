/**
 * 「移动到集合…」弹窗（0.7.7）。
 *
 * 与「归属集合…」的分工：
 * - 归属集合 = 多选勾选，表达"它属于哪几个集合"（可同时属于多个）；
 * - 移动到集合 = 单选，表达"把它挪到那里"——**语义上会从其它集合移出**。
 *
 * 为什么需要它：目前把项目从 A 挪到 B 要在两个弹窗里各点一次（先取消 A，再勾 B），
 * 用户的操作意图是"移动"，界面却要求拆成两个动作。
 */
import { App as AntdApp, Modal, Radio, Space, Spin } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { CollectionInfo, ProjectSummary } from '@ttfolio/shared';
import { api, ApiClientError } from '@/lib/api';

const NO_COLLECTION = '__none__';

export function MoveToCollectionModal({
  project,
  onClose,
}: {
  project: Pick<ProjectSummary, 'id' | 'alias' | 'diskName' | 'collections'>;
  onClose: () => void;
}): React.JSX.Element {
  const { message } = AntdApp.useApp();
  const queryClient = useQueryClient();
  const { data: cols, isLoading } = useQuery({
    queryKey: ['collections'],
    queryFn: () => api.get<CollectionInfo[]>('/api/collections'),
  });

  // 默认值：项目当前唯一所属集合；属于多个或零个时，默认"不归属任何集合"需用户显式选择
  const [target, setTarget] = useState<string>(NO_COLLECTION);
  useEffect(() => {
    if (cols === undefined) return;
    const mine = project.collections.filter((cid) => cols.some((c) => c.id === cid));
    setTarget(mine.length === 1 ? (mine[0] ?? NO_COLLECTION) : NO_COLLECTION);
  }, [cols, project.collections]);

  const move = useMutation({
    mutationFn: async (): Promise<void> => {
      const all = cols ?? [];
      const others = all
        .filter((c) => c.id !== target && project.collections.includes(c.id) && c.kind !== 'rule')
        .map((c) => api.del(`/api/collections/${c.id}/members/${project.id}`));
      // 先加入目标（幂等），再移出其它；失败时前端会拿到具体错误
      if (target !== NO_COLLECTION) {
        const t = all.find((c) => c.id === target);
        if (t?.kind === 'rule') throw new Error('规则集合的成员由规则决定，不能手动移入');
        await api.post(`/api/collections/${target}/members`, { projectIds: [project.id] });
      }
      await Promise.all(others);
    },
    onSuccess: () => {
      void message.success('已移动');
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['collections'] });
      void queryClient.invalidateQueries({ queryKey: ['project'] });
      onClose();
    },
    onError: (e) =>
      void message.error(
        e instanceof ApiClientError ? e.message : e instanceof Error ? e.message : '移动失败',
      ),
  });

  const name = project.alias ?? project.diskName;

  return (
    <Modal
      title={`移动「${name}」到集合`}
      open
      destroyOnClose
      onCancel={onClose}
      onOk={() => move.mutate()}
      confirmLoading={move.isPending}
      okText="移动"
      cancelText="取消"
      data-testid="move-to-collection-modal"
    >
      <div style={{ fontSize: 12, opacity: 0.7, marginBottom: 12 }}>
        移动会把它从原来所在的其它集合中移出；项目本身的磁盘文件不受影响。
      </div>
      {isLoading ? (
        <Spin />
      ) : (
        <Radio.Group
          value={target}
          onChange={(e) => setTarget(String(e.target.value))}
          style={{ width: '100%' }}
        >
          <Space direction="vertical" style={{ width: '100%' }}>
            {(cols ?? []).map((c) => (
              <Radio key={c.id} value={c.id} disabled={c.kind === 'rule'}>
                {c.name}
                {c.kind === 'rule' ? '（规则集合，不可手动移入）' : ''}
                {project.collections.includes(c.id) ? '（当前在此）' : ''}
              </Radio>
            ))}
            <Radio value={NO_COLLECTION}>不归属任何集合</Radio>
          </Space>
        </Radio.Group>
      )}
    </Modal>
  );
}
