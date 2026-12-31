/**
 * 批量改名预检的前端镜像（FR-17.5 / T-160）。
 *
 * 必须与 `packages/server/src/core/renameBatch.ts` 的 `preflight` 逐条同源：
 * 同一份判定顺序、同一套避让算法（-1/-2），否则会出现"预览说能改、执行报错"。
 * 服务端执行前仍会重算一次，前端这份只用于即时反馈与禁用按钮。
 */

export interface RenameItem {
  from: string;
  to: string;
}

export type PreflightStatus = 'ok' | 'nochange' | 'empty' | 'illegal' | 'too-long' | 'exists' | 'duplicate';

export interface PreflightRow extends RenameItem {
  status: PreflightStatus;
  reason?: string;
  /** 仅大小写不同：NTFS 上要经临时名才能生效（不算冲突，执行会自动处理） */
  caseOnly?: boolean;
  /** 由避让算法改写后的最终目标名 */
  resolvedTo?: string;
}

const MAX_SEGMENT = 255;
const MAX_PATH = 260;
/** 与 pathGuard / 服务端 renameBatch 一致的非法字符集 */
const ILLEGAL = /[\\/:*?"<>|]/;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

export interface PreflightOptions {
  /** 目录下已存在的**全部**条目名（含隐藏/被忽略的，靠接口的 names 字段拿） */
  existing: string[];
  /** 该目录的绝对路径，用于整路径长度校验 */
  dirPath: string;
  /** 冲突时自动加 -1/-2 */
  autoSuffix?: boolean;
}

/**
 * 预检，返回与输入同序的行；status='ok' 才可执行。
 *
 * 关键规则（与服务端一致）：
 * - 目标已存在，但那个名字本身也在"被改走"的集合里 → 不算冲突（允许互换）
 * - 组内撞名不区分大小写（Windows）
 * - 仅大小写不同 → ok + caseOnly
 * - 自动避让只处理 exists / duplicate，其它错误不掩盖
 */
export function preflight(items: RenameItem[], opts: PreflightOptions): PreflightRow[] {
  const existingLower = new Set(opts.existing.map((n) => n.toLowerCase()));
  const sourcesLower = new Set(items.map((i) => i.from.toLowerCase()));
  const taken = new Set<string>();
  const rows: PreflightRow[] = [];

  for (const item of items) {
    const row: PreflightRow = { ...item, status: 'ok' };
    const to = item.to;
    const lower = to.toLowerCase();

    if (to !== item.from && lower === item.from.toLowerCase()) {
      row.caseOnly = true;
    } else if (to === item.from) {
      row.status = 'nochange';
      row.reason = '与新名相同';
    } else if (to.trim() === '') {
      row.status = 'empty';
      row.reason = '名字为空';
    } else if (ILLEGAL.test(to)) {
      row.status = 'illegal';
      row.reason = '包含非法字符';
    } else if (RESERVED.test(to)) {
      row.status = 'illegal';
      row.reason = 'Windows 保留名';
    } else if (/[ .]$/.test(to)) {
      row.status = 'illegal';
      row.reason = '结尾不能是空格或点';
    } else if (to.length > MAX_SEGMENT || opts.dirPath.length + 1 + to.length > MAX_PATH) {
      row.status = 'too-long';
      row.reason = '名称或路径过长';
    } else if (existingLower.has(lower) && !sourcesLower.has(lower)) {
      row.status = 'exists';
      row.reason = '目标已存在';
    } else if (taken.has(lower)) {
      row.status = 'duplicate';
      row.reason = '与其他项撞名';
    }

    if (row.status === 'ok') taken.add(lower);

    if (opts.autoSuffix === true && (row.status === 'exists' || row.status === 'duplicate')) {
      const ext = to.includes('.') ? to.slice(to.lastIndexOf('.')) : '';
      const base = ext === '' ? to : to.slice(0, to.length - ext.length);
      let k = 1;
      let candidate = `${base}-${k}${ext}`;
      while (existingLower.has(candidate.toLowerCase()) || taken.has(candidate.toLowerCase())) {
        k += 1;
        candidate = `${base}-${k}${ext}`;
      }
      taken.add(candidate.toLowerCase());
      row.status = 'ok';
      row.resolvedTo = candidate;
      row.reason = '冲突已自动避让';
    }

    rows.push(row);
  }

  return rows;
}

/** 该状态是否阻断执行（nochange 不算冲突，只是没改） */
export function isBlocking(row: PreflightRow): boolean {
  return row.status !== 'ok' && row.status !== 'nochange';
}
