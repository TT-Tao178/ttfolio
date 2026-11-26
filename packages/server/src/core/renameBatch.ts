/**
 * 批量改名的纯逻辑（T-156）：预检、拓扑排序、循环依赖拆解。
 *
 * 刻意不碰 fs —— 所有 IO 由调用方以回调注入，这样才能用内存表把
 * "A→B、B→A"、"A→B→C→A"、"大小写改名"这些边界直接测出来。
 */

export interface RenameItem {
  from: string;
  to: string;
}

/** 执行步骤：key = 该步骤属于输入的第几项（借临时名时沿用同一 key，便于按项统计成败） */
export interface RenameStep extends RenameItem {
  key: number;
}

export type PreflightStatus = 'ok' | 'nochange' | 'empty' | 'illegal' | 'too-long' | 'exists' | 'duplicate';

export interface PreflightRow extends RenameItem {
  status: PreflightStatus;
  reason?: string;
  /** 仅大小写不同：NTFS 上要经临时名才能生效 */
  caseOnly?: boolean;
  /** 由服务端改写后的最终目标名（自动避让时用） */
  resolvedTo?: string;
}

const MAX_SEGMENT = 255;
const MAX_PATH = 260;

/** 与 pathGuard 保持一致的非法字符集（这里只是预检，真正写入仍走 assertSafeName） */
const ILLEGAL = /[\\/:*?"<>|]/;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

export interface PreflightOptions {
  /** 目录下已存在的条目名（原样，大小写敏感集合由本函数自行折叠） */
  existing: string[];
  /** 该目录的绝对路径，用于整路径长度校验 */
  dirPath: string;
  /** 冲突时自动加 -1/-2 */
  autoSuffix?: boolean;
}

/**
 * 预检。返回与输入**同序**的行，status='ok' 才可执行。
 *
 * 关键规则：
 * - 目标已存在，但那个名字本身也在"被改走"的集合里 → 不算冲突（允许互换）
 * - 组内撞名不区分大小写（Windows）
 * - 仅大小写不同 → ok + caseOnly（执行时走临时名）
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
      // 仅大小写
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

    // 自动避让：只处理"目标已存在/撞名"，其它错误不掩盖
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

/**
 * 把"改名对"排成可顺序执行的步骤。
 *
 * 为什么不能直接按输入顺序执行：A→B 时如果 B 还在，就会撞名；而 A→B、B→A 直接做
 * 必然互相覆盖。这里用"目标不是待改源"优先出队，卡住说明全是环，就借一个临时名破环。
 */
export function buildSteps(items: RenameItem[]): RenameStep[] {
  const pending = new Map<string, { to: string; key: number }>();
  items.forEach((it, key) => pending.set(it.from, { to: it.to, key }));

  const steps: RenameStep[] = [];
  let guard = 0;
  const limit = items.length * 4 + 16;

  while (pending.size > 0) {
    guard += 1;
    if (guard > limit) throw new Error('改名计划无法收敛（可能存在重复源）');

    let progressed = false;
    for (const [from, entry] of [...pending.entries()]) {
      const { to, key } = entry;
      // 目标仍是某个待改项的源 → 得等它先挪走
      if (pending.has(to) && to !== from) continue;
      steps.push({ from, to, key });
      pending.delete(from);
      progressed = true;
    }
    if (progressed) continue;

    // 全是环：挑第一个借临时名
    const first = [...pending.entries()][0];
    if (first === undefined) break;
    const [from, entry] = first;
    const temp = `${from}.ttmp-${steps.length}`;
    steps.push({ from, to: temp, key: entry.key });
    pending.delete(from);
    pending.set(temp, entry);
  }

  return steps;
}

/** 供测试与调试：把执行步骤在内存表上跑一遍，返回最终映射 */
export function simulate(steps: RenameItem[], start: string[]): string[] {
  const set = new Set(start);
  for (const s of steps) {
    if (!set.has(s.from)) throw new Error(`模拟失败：${s.from} 不存在`);
    set.delete(s.from);
    set.add(s.to);
  }
  return [...set];
}
