import { describe, expect, it } from 'vitest';
import { isBlocking, preflight, type PreflightRow } from './renamePreflight';
import { preflight as serverPreflight } from '../../../../server/src/core/renameBatch';

const opts = { existing: ['a.md', 'b.md', 'keep.md', 'locks'], dirPath: 'D:\\w\\docs' };

describe('renamePreflight.preflight（前端镜像）', () => {
  it('互换不算冲突：目标的旧名字同时也在被改走', () => {
    const rows = preflight(
      [
        { from: 'a.md', to: 'b.md' },
        { from: 'b.md', to: 'a.md' },
      ],
      opts,
    );
    expect(rows.map((r) => r.status)).toEqual(['ok', 'ok']);
    expect(rows.every((r) => !isBlocking(r))).toBe(true);
  });

  it('八类可判定冲突全部命中且互不误判', () => {
    const rows = preflight(
      [
        { from: 'a.md', to: 'a.md' }, // nochange
        { from: 'a.md', to: '   ' }, // empty
        { from: 'a.md', to: 'x:y.md' }, // illegal 字符
        { from: 'a.md', to: 'CON.txt' }, // 保留名
        { from: 'a.md', to: 'x.md.' }, // 结尾点
        { from: 'a.md', to: 'x.md ' }, // 结尾空格
        { from: 'a.md', to: 'x'.repeat(256) }, // 超长段
        { from: 'a.md', to: 'keep.md' }, // 目标已存在
        { from: 'c.md', to: 'same.md' }, // 组内撞名 A
        { from: 'd.md', to: 'same.md' }, // 组内撞名 B
        { from: 'm.md', to: 'M.md' }, // 仅大小写
      ],
      opts,
    );
    expect(rows.map((r) => r.status)).toEqual([
      'nochange',
      'empty',
      'illegal',
      'illegal',
      'illegal',
      'illegal',
      'too-long',
      'exists',
      'ok',
      'duplicate',
      'ok',
    ]);
    expect(rows[10]?.caseOnly).toBe(true);
    expect(rows[6]?.reason).toBe('名称或路径过长');
    expect(rows[7]?.reason).toBe('目标已存在');
    expect(rows[9]?.reason).toBe('与其他项撞名');
    expect(isBlocking(rows[0] as PreflightRow)).toBe(false);
    expect(isBlocking(rows[7] as PreflightRow)).toBe(true);
  });

  it('自动避让 -1/-2：只处理已存在/撞名，不掩盖非法', () => {
    const items = [
      { from: 'a.md', to: 'keep.md' }, // 已存在 keep.md → keep-1.md
      { from: 'c.md', to: 'same.md' },
      { from: 'd.md', to: 'same.md' }, // 撞名 → same-1.md
      { from: 'e.md', to: 'x:y.md' }, // 非法，仍阻断
    ];
    const withOpt = preflight(items, { ...opts, autoSuffix: true });
    expect(withOpt.map((r) => r.status)).toEqual(['ok', 'ok', 'ok', 'illegal']);
    expect(withOpt[0]?.resolvedTo).toBe('keep-1.md');
    expect(withOpt[1]?.resolvedTo).toBeUndefined();
    expect(withOpt[2]?.resolvedTo).toBe('same-1.md');
    // 生成的 name 不会再与任何 existing 冲突
    expect(withOpt[0]?.resolvedTo).not.toBe('keep.md');
  });

  it('与服务端 renameBatch.preflight 逐项一致（同源验收）', () => {
    const exotic = [
      { from: 'a.md', to: 'b.md' },
      { from: 'b.md', to: 'a.md' },
      { from: 'c.md', to: 'same.md' },
      { from: 'd.md', to: 'same.md' },
      { from: 'e.md', to: 'locks' },
      { from: 'f.md', to: 'CON' },
      { from: 'g.md', to: 'bad|name.md' },
      { from: 'h.md', to: 'tail.md ' },
      { from: 'i.md', to: '' },
      { from: 'j.md', to: 'X'.repeat(300) },
      { from: 'm.md', to: 'M.md' },
      { from: 'n.md', to: 'n.md' },
    ];
    for (const autoSuffix of [false, true]) {
      const a = preflight(exotic, { ...opts, autoSuffix });
      const b = serverPreflight(exotic, { ...opts, autoSuffix });
      expect(a).toEqual(b);
    }
  });
});
