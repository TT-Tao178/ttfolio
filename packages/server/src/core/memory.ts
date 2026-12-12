/**
 * 进程内存快照（给 `/api/health` 用）。
 *
 * 为什么单独抽出来：
 * - 单位统一在服务端定好（MB、1 位小数），前端与运维命令行看到的数字口径一致；
 * - 可以单测（不必起一个服务去断言 health 的形状）；
 * - 以后要加 `external` / `arrayBuffers` 只改一处。
 */
export interface MemorySnapshot {
  /** 常驻集大小：系统看到的进程占用 */
  rssMb: number;
  /** V8 已用堆 */
  heapUsedMb: number;
  /** V8 已申请堆 */
  heapTotalMb: number;
  /** C++ 对象占用的堆外内存（Buffer / ArrayBuffer 等） */
  externalMb: number;
}

const toMb = (bytes: number): number => Math.round((bytes / 1024 / 1024) * 10) / 10;

export function memorySnapshot(): MemorySnapshot {
  const m = process.memoryUsage();
  return {
    rssMb: toMb(m.rss),
    heapUsedMb: toMb(m.heapUsed),
    heapTotalMb: toMb(m.heapTotal),
    externalMb: toMb(m.external),
  };
}
