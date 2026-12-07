/**
 * 文件树的会话级缓存（0.7.3）。
 *
 * 解决两个体感问题：
 *  1. 切到别的标签再回来，FilesTab 卸载重建 → 展开状态与已加载子节点全丢，树"塌了"。
 *  2. 同一目录反复展开/进出，每次都重新请求 `/api/fs/tree`（服务端实时 stat，贵）。
 *
 * 缓存放在模块级（跨组件挂载存活），按 projectId 分桶：
 *  - 目录内容：30 秒 TTL，过期即弃（外部改动最多滞后 30 秒；手动刷新会整桶清空）。
 *  - 展开状态：不过期，只按项目存在（切换项目互不影响）。
 *
 * 刻意不做 SSE 精准失效——那需要一个"哪个目录变了"的映射，留到下一步做；
 * 现在有 TTL + 手动刷新兜底，语义是"最多旧 30 秒"，不会无限陈旧。
 */
import type { TreeNode } from '@ttfolio/shared';

/** 目录缓存 TTL：外部改动最多滞后这么久 */
export const DIR_TTL_MS = 30_000;

interface DirEntry {
  nodes: TreeNode[];
  at: number;
}

const dirs = new Map<string, DirEntry>();
const expanded = new Map<string, string[]>();

function dirKey(projectId: string, rel: string, showIgnored: boolean): string {
  return `${projectId}\u0000${rel}\u0000${showIgnored ? '1' : '0'}`;
}

/** 取某目录的缓存节点；过期返回 null（并顺手清掉） */
export function readDir(
  projectId: string,
  rel: string,
  showIgnored: boolean,
  now: number = Date.now(),
): TreeNode[] | null {
  const key = dirKey(projectId, rel, showIgnored);
  const hit = dirs.get(key);
  if (hit === undefined) return null;
  if (now - hit.at > DIR_TTL_MS) {
    dirs.delete(key);
    return null;
  }
  return hit.nodes;
}

export function writeDir(
  projectId: string,
  rel: string,
  showIgnored: boolean,
  nodes: TreeNode[],
  now: number = Date.now(),
): void {
  dirs.set(dirKey(projectId, rel, showIgnored), { nodes, at: now });
}

/** 展开状态：按项目记住（切标签回来原样恢复） */
export function readExpanded(projectId: string): string[] {
  return expanded.get(projectId) ?? [];
}

export function writeExpanded(projectId: string, keys: React.Key[]): void {
  expanded.set(
    projectId,
    keys.map((k) => String(k)),
  );
}

/** 手动刷新 / 结构变更后调用：该项目的目录缓存全部作废（展开状态保留） */
export function clearProject(projectId: string): void {
  for (const key of Array.from(dirs.keys())) {
    if (key.startsWith(`${projectId}\u0000`)) dirs.delete(key);
  }
}

/** fs.changed 的订阅方：缓存被作废后通知已挂载的树去重取 */
type ReloadListener = (projectId: string) => void;
const reloadListeners = new Set<ReloadListener>();

export function onTreeInvalidate(cb: ReloadListener): () => void {
  reloadListeners.add(cb);
  return () => reloadListeners.delete(cb);
}

/**
 * 外部改动（SSE fs.changed）→ 作废该项目的目录缓存并通知挂载中的树重取。
 *
 * 粒度说明：不做"按路径精确到某个目录"，而是作废整个项目 + 重新加载**当前展开的**目录。
 * 理由：展开目录通常个位数，重取成本远低于维护"路径 → 目录"映射的复杂度；
 * 而且这样不会漏掉"父目录因文件增删而顺序变化"这类间接影响。
 */
export function invalidateProject(projectId: string): void {
  clearProject(projectId);
  for (const cb of reloadListeners) {
    try {
      cb(projectId);
    } catch {
      /* 单个订阅方异常不影响其他 */
    }
  }
}

/** 测试用：清空全部 */
export function resetTreeCache(): void {
  dirs.clear();
  expanded.clear();
  reloadListeners.clear();
}
