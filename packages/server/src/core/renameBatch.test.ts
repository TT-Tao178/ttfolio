import { describe, expect, it } from 'vitest';
import { buildSteps, preflight, simulate } from './renameBatch.js';

const DIR = 'D:\\proj\\docs';
const base = { dirPath: DIR, existing: [] as string[] };

describe('preflight', () => {
  it('正常改名 ok', () => {
    const rows = preflight([{ from: 'a.md', to: 'b.md' }], { ...base, existing: ['a.md'] });
    expect(rows[0]?.status).toBe('ok');
  });

  it('目标已存在', () => {
    const rows = preflight([{ from: 'a.md', to: 'b.md' }], { ...base, existing: ['a.md', 'b.md'] });
    expect(rows[0]?.status).toBe('exists');
  });

  it('互换不算冲突（A→B、B→A）', () => {
    const rows = preflight(
      [
        { from: 'a.md', to: 'b.md' },
        { from: 'b.md', to: 'a.md' },
      ],
      { ...base, existing: ['a.md', 'b.md'] },
    );
    expect(rows.map((r) => r.status)).toEqual(['ok', 'ok']);
  });

  it('组内撞名（不区分大小写）', () => {
    const rows = preflight(
      [
        { from: 'a.md', to: 'X.md' },
        { from: 'b.md', to: 'x.md' },
      ],
      { ...base, existing: ['a.md', 'b.md'] },
    );
    expect(rows[0]?.status).toBe('ok');
    expect(rows[1]?.status).toBe('duplicate');
  });

  it('非法字符 / 保留名 / 末尾点 / 空名', () => {
    const rows = preflight(
      [
        { from: 'a.md', to: 'x?.md' },
        { from: 'b.md', to: 'CON.txt' },
        { from: 'c.md', to: 'tail.' },
        { from: 'd.md', to: '   ' },
      ],
      { ...base, existing: ['a.md', 'b.md', 'c.md', 'd.md'] },
    );
    expect(rows.map((r) => r.status)).toEqual(['illegal', 'illegal', 'illegal', 'empty']);
  });

  it('仅大小写不同 → ok + caseOnly', () => {
    const rows = preflight([{ from: 'a.md', to: 'A.md' }], { ...base, existing: ['a.md'] });
    expect(rows[0]?.status).toBe('ok');
    expect(rows[0]?.caseOnly).toBe(true);
  });

  it('无变化跳过', () => {
    const rows = preflight([{ from: 'a.md', to: 'a.md' }], { ...base, existing: ['a.md'] });
    expect(rows[0]?.status).toBe('nochange');
  });

  it('超长', () => {
    const rows = preflight([{ from: 'a.md', to: 'x'.repeat(300) }], { ...base, existing: ['a.md'] });
    expect(rows[0]?.status).toBe('too-long');
  });

  it('自动避让', () => {
    const rows = preflight([{ from: 'a.md', to: 'b.md' }], {
      ...base,
      existing: ['a.md', 'b.md'],
      autoSuffix: true,
    });
    expect(rows[0]?.status).toBe('ok');
    expect(rows[0]?.resolvedTo).toBe('b-1.md');
  });

  it('避让跳过已占用的序号', () => {
    const rows = preflight([{ from: 'a.md', to: 'b.md' }], {
      ...base,
      existing: ['a.md', 'b.md', 'b-1.md'],
      autoSuffix: true,
    });
    expect(rows[0]?.resolvedTo).toBe('b-2.md');
  });
});

describe('buildSteps', () => {
  it('普通改名按输入顺序', () => {
    expect(buildSteps([{ from: 'a', to: 'b' }]).map(({ from, to }) => ({ from, to }))).toEqual([
      { from: 'a', to: 'b' },
    ]);
  });

  it('链式 A→B、B→C 先做 B→C', () => {
    const steps = buildSteps([
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
    ]);
    expect(steps[0]).toMatchObject({ from: 'b', to: 'c' });
    expect(steps[1]).toMatchObject({ from: 'a', to: 'b' });
  });

  it('两元环借临时名', () => {
    const steps = buildSteps([
      { from: 'a', to: 'b' },
      { from: 'b', to: 'a' },
    ]);
    const out = simulate(steps, ['a', 'b']);
    expect(new Set(out)).toEqual(new Set(['a', 'b']));
    expect(steps.length).toBe(3);
  });

  it('三元环也能收敛', () => {
    const steps = buildSteps([
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
      { from: 'c', to: 'a' },
    ]);
    const out = simulate(steps, ['a', 'b', 'c']);
    expect(new Set(out)).toEqual(new Set(['a', 'b', 'c']));
  });

  it('混合：普通 + 环', () => {
    const steps = buildSteps([
      { from: 'a', to: 'b' },
      { from: 'b', to: 'a' },
      { from: 'x', to: 'y' },
    ]);
    const out = simulate(steps, ['a', 'b', 'x']);
    expect(new Set(out)).toEqual(new Set(['a', 'b', 'y']));
  });
});
