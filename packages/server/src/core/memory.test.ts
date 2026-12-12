import { describe, expect, it } from 'vitest';
import { memorySnapshot } from './memory.js';

describe('memorySnapshot：/api/health 的内存口径', () => {
  it('四个字段都是非负的数字（MB，1 位小数）', () => {
    const m = memorySnapshot();
    for (const v of [m.rssMb, m.heapUsedMb, m.heapTotalMb, m.externalMb]) {
      expect(typeof v).toBe('number');
      expect(v).toBeGreaterThan(0);
      // 1 位小数：乘以 10 应接近整数
      expect(Math.abs(v * 10 - Math.round(v * 10))).toBeLessThan(1e-6);
    }
  });

  it('heapUsed 不应超过 heapTotal（同一时刻的自洽性）', () => {
    const m = memorySnapshot();
    expect(m.heapUsedMb).toBeLessThanOrEqual(m.heapTotalMb);
  });

  it('rss 一般不小于堆总量（常驻集包含堆）', () => {
    const m = memorySnapshot();
    expect(m.rssMb).toBeGreaterThanOrEqual(m.heapTotalMb * 0.5);
  });
});
