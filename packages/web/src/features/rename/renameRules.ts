/**
 * 批量重命名的规则引擎（FR-17.4 / T-158 / T-159）：纯前端计算，零请求。
 *
 * 所有规则只作用于「基础名」（不含扩展名），扩展名始终由调用方单独保全；
 * 只有"扩展名并入编辑"开关打开时，调用方才会把整串交给输入框。
 */

export interface NameParts {
  base: string;
  ext: string;
}

/** 拆分扩展名：`.bashrc`、无扩展名都算整名；`a.tar.gz` 只把 `.gz` 当扩展名（与服务端一致） */
export function splitName(name: string): NameParts {
  const i = name.lastIndexOf('.');
  return i > 0 ? { base: name.slice(0, i), ext: name.slice(i) } : { base: name, ext: '' };
}

export function joinName(base: string, ext: string): string {
  return base + ext;
}

export type RuleOp =
  | { type: 'replace'; find: string; repl: string; regex: boolean; caseSensitive: boolean }
  | { type: 'seq'; position: 'prefix' | 'suffix'; text: string; start: number; pad: number }
  | { type: 'case'; mode: 'upper' | 'lower' | 'capitalize' }
  | { type: 'trim'; side: 'head' | 'tail'; count: number }
  | { type: 'remove'; what: 'space' | 'parens' | 'digits' };

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 对单个基础名应用一条规则；index 为该行在列表中的序号（从 0 起，序号规则用）。
 * 正则非法时按"不改"处理，绝不让一条坏正则把整表清空。
 */
export function applyRule(base: string, op: RuleOp, index: number): string {
  switch (op.type) {
    case 'replace': {
      if (op.find === '') return base;
      if (op.regex) {
        try {
          const re = new RegExp(op.find, op.caseSensitive ? 'g' : 'gi');
          return base.replace(re, op.repl);
        } catch {
          return base;
        }
      }
      if (op.caseSensitive) return base.split(op.find).join(op.repl);
      return base.replace(new RegExp(escapeRegExp(op.find), 'gi'), op.repl);
    }
    case 'seq': {
      const num = String(op.start + index).padStart(Math.max(1, op.pad), '0');
      const piece = `${op.text}${num}`;
      return op.position === 'prefix' ? `${piece}${base}` : `${base}${piece}`;
    }
    case 'case': {
      if (op.mode === 'upper') return base.toUpperCase();
      if (op.mode === 'lower') return base.toLowerCase();
      return base.replace(/(^|[\s\-_.])(\S)/g, (_m, p1: string, p2: string) => p1 + p2.toUpperCase());
    }
    case 'trim': {
      const n = Math.max(0, Math.floor(op.count));
      if (n === 0) return base;
      return op.side === 'head' ? base.slice(n) : base.slice(0, Math.max(0, base.length - n));
    }
    case 'remove': {
      if (op.what === 'space') return base.replace(/\s+/g, '');
      if (op.what === 'parens') return base.replace(/\([^)]*\)|（[^）]*）/g, '');
      return base.replace(/\d+/g, '');
    }
  }
}

/** 校验正则是否合法（UI 用于输入即时提示） */
export function isValidRegex(source: string): boolean {
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
}

export type SortBy = 'name' | 'mtime' | 'size';
export interface SortSpec {
  by: SortBy;
  dir: 'asc' | 'desc';
}
export interface SortMeta {
  mtime?: string;
  size?: number;
}

/**
 * 重排当前行（只改顺序，不改 draft）：序号规则按重排后的顺序分配号码。
 * 元数据缺失（大目录未 stat）时，时间/大小按"未知"排在同组后面，再按名称兜底。
 */
export function sortRows<T extends { key: string; name: string }>(
  rows: T[],
  spec: SortSpec,
  meta?: Map<string, SortMeta>,
): T[] {
  const dir = spec.dir === 'desc' ? -1 : 1;
  const cmpName = (a: T, b: T): number => a.name.localeCompare(b.name, 'zh-CN');
  const copy = [...rows];
  copy.sort((a, b) => {
    if (spec.by === 'name') return cmpName(a, b) * dir;
    const ma = meta?.get(a.key);
    const mb = meta?.get(b.key);
    let r: number;
    if (spec.by === 'mtime') {
      const va = ma?.mtime ?? '';
      const vb = mb?.mtime ?? '';
      if (va === '' && vb === '') r = cmpName(a, b);
      else if (va === '') return 1;
      else if (vb === '') return -1;
      else r = va.localeCompare(vb);
      if (r === 0) r = cmpName(a, b);
    } else {
      const va = ma?.size;
      const vb = mb?.size;
      if (va === undefined && vb === undefined) r = cmpName(a, b);
      else if (va === undefined) return 1;
      else if (vb === undefined) return -1;
      else {
        r = va - vb;
        if (r === 0) r = cmpName(a, b);
      }
    }
    return r * dir;
  });
  return copy;
}

/**
 * 把绝对路径折成项目内相对路径（`''` = 项目根）；不在项目内返回 null。
 * 目录选择器给的是系统绝对路径，而改名接口只收项目内相对目录。
 */
export function toProjectRelative(root: string, abs: string): string | null {
  const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const r = norm(root);
  const a = norm(abs);
  if (r === '') return null;
  // POSIX 区分大小写，Windows 盘符/目录名大小写不敏感
  const posix = r.startsWith('/');
  const fold = (x: string): string => (posix ? x : x.toLowerCase());
  const rf = fold(r);
  const af = fold(a);
  if (af === rf) return '';
  if (!af.startsWith(`${rf}/`)) return null;
  return a.slice(r.length + 1);
}
