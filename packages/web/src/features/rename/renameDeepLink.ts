/**
 * 批量重命名页的深链（FR-17.1 / T-157）。
 *
 * 形式：`?kind=file|folder&dir=<项目内相对目录>&select=<名字>`（select 可重复）。
 * 桌面端没有地址栏，深链放在标签页的 targetPath 里；Web 端同时兼容 window.location.search。
 * dir 为项目内相对目录（留空 = 项目根），与服务端 resolveInProject 的入参一致。
 */
export interface RenameDeepLink {
  kind: 'file' | 'dir';
  dir: string;
  select: string[];
}

export function buildRenameDeepLink(kind: 'file' | 'dir', dir: string, select?: string[]): string {
  const p = new URLSearchParams();
  p.set('kind', kind === 'dir' ? 'folder' : 'file');
  p.set('dir', dir);
  for (const name of select ?? []) p.append('select', name);
  return `?${p.toString()}`;
}

/** 不是深链形式返回 null（调用方按旧约定把整个 raw 当 dir） */
export function parseRenameDeepLink(raw: string | null | undefined): RenameDeepLink | null {
  if (raw === null || raw === undefined) return null;
  const s = raw.trim();
  if (s === '') return null;
  const q = s.indexOf('?');
  const query = q >= 0 ? s.slice(q + 1) : s;
  if (!/(^|&)(kind|dir|select)=/.test(query)) return null;
  const p = new URLSearchParams(query);
  const k = (p.get('kind') ?? '').toLowerCase();
  return {
    kind: k === 'folder' || k === 'dir' ? 'dir' : 'file',
    dir: p.get('dir') ?? '',
    select: p.getAll('select').filter((x) => x !== ''),
  };
}
