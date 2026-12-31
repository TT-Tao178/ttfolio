import { describe, expect, it } from 'vitest';
import {
  applyRule,
  isValidRegex,
  joinName,
  sortRows,
  splitName,
  toProjectRelative,
  type RuleOp,
} from './renameRules';

describe('renameRules.splitName', () => {
  it('把最后一个点之后当扩展名；点开头与无扩展名都算整名', () => {
    expect(splitName('报告-v2.md')).toEqual({ base: '报告-v2', ext: '.md' });
    expect(splitName('archive.tar.gz')).toEqual({ base: 'archive.tar', ext: '.gz' });
    expect(splitName('.bashrc')).toEqual({ base: '.bashrc', ext: '' });
    expect(splitName('README')).toEqual({ base: 'README', ext: '' });
    expect(joinName('报告-v2', '.md')).toBe('报告-v2.md');
  });
});

describe('renameRules.applyRule', () => {
  it('替换：纯文本大小写敏感/不敏感，以及留空删除', () => {
    const r = (op: RuleOp, base: string, i = 0): string => applyRule(base, op, i);
    expect(
      r({ type: 'replace', find: '旧', repl: '新', regex: false, caseSensitive: true }, '旧稿-旧稿'),
    ).toBe('新稿-新稿');
    expect(
      r({ type: 'replace', find: 'abc', repl: 'x', regex: false, caseSensitive: false }, 'ABC-abc'),
    ).toBe('x-x');
    expect(r({ type: 'replace', find: 'abc', repl: 'x', regex: false, caseSensitive: true }, 'ABC-abc')).toBe(
      'ABC-x',
    );
    expect(
      r({ type: 'replace', find: ' 副本', repl: '', regex: false, caseSensitive: true }, '稿 副本'),
    ).toBe('稿');
  });

  it('替换：正则 + 捕获组，大小写由标志控制；坏正则不改名', () => {
    expect(
      applyRule(
        'IMG_2024_001',
        { type: 'replace', find: 'IMG_(\\d+)_(\\d+)', repl: '$2-$1', regex: true, caseSensitive: true },
        0,
      ),
    ).toBe('001-2024');
    expect(
      applyRule(
        'Chap-01',
        { type: 'replace', find: '^chap', repl: 'Chapter', regex: true, caseSensitive: false },
        0,
      ),
    ).toBe('Chapter-01');
    expect(
      applyRule('原样', { type: 'replace', find: '(', repl: 'x', regex: true, caseSensitive: true }, 0),
    ).toBe('原样');
    expect(isValidRegex('(')).toBe(false);
    expect(isValidRegex('^(\\d+)')).toBe(true);
  });

  it('序号：前缀/后缀 + 起始 + 位数，按行序递增', () => {
    expect(applyRule('稿', { type: 'seq', position: 'prefix', text: '项目-', start: 1, pad: 2 }, 0)).toBe(
      '项目-01稿',
    );
    expect(applyRule('稿', { type: 'seq', position: 'prefix', text: '项目-', start: 8, pad: 2 }, 3)).toBe(
      '项目-11稿',
    );
    expect(applyRule('稿', { type: 'seq', position: 'suffix', text: '-', start: 1, pad: 3 }, 4)).toBe(
      '稿-005',
    );
  });

  it('大小写：全大写/全小写/首字母（含分隔符后的首字母）', () => {
    expect(applyRule('Hello World', { type: 'case', mode: 'upper' }, 0)).toBe('HELLO WORLD');
    expect(applyRule('Hello World', { type: 'case', mode: 'lower' }, 0)).toBe('hello world');
    expect(applyRule('hello-world_foo bar', { type: 'case', mode: 'capitalize' }, 0)).toBe(
      'Hello-World_Foo Bar',
    );
  });

  it('截取：去头/去尾 N 字符，N 超长时截成空串而不是报错', () => {
    expect(applyRule('前缀-正文', { type: 'trim', side: 'head', count: 2 }, 0)).toBe('-正文');
    expect(applyRule('正文-后缀', { type: 'trim', side: 'tail', count: 3 }, 0)).toBe('正文');
    expect(applyRule('短', { type: 'trim', side: 'head', count: 10 }, 0)).toBe('');
    expect(applyRule('不变', { type: 'trim', side: 'tail', count: 0 }, 0)).toBe('不变');
  });

  it('移除：空格/括号（半角与全角）/数字', () => {
    expect(applyRule('a b\tc', { type: 'remove', what: 'space' }, 0)).toBe('abc');
    expect(applyRule('稿(终版)（副本）', { type: 'remove', what: 'parens' }, 0)).toBe('稿');
    expect(applyRule('第12章-2024', { type: 'remove', what: 'digits' }, 0)).toBe('第章-');
  });
});

describe('renameRules.sortRows', () => {
  const rows = [
    { key: 'b.md', name: 'b.md' },
    { key: 'a.md', name: 'a.md' },
    { key: 'c.md', name: 'c.md' },
  ];
  const meta = new Map([
    ['b.md', { mtime: '2024-02-01T00:00:00.000Z', size: 30 }],
    ['a.md', { mtime: '2024-03-01T00:00:00.000Z', size: 10 }],
    ['c.md', { mtime: '2024-01-01T00:00:00.000Z', size: 20 }],
  ]);

  it('按名称升/降', () => {
    expect(sortRows(rows, { by: 'name', dir: 'asc' }).map((r) => r.key)).toEqual(['a.md', 'b.md', 'c.md']);
    expect(sortRows(rows, { by: 'name', dir: 'desc' }).map((r) => r.key)).toEqual(['c.md', 'b.md', 'a.md']);
  });

  it('按修改时间/大小升/降', () => {
    expect(sortRows(rows, { by: 'mtime', dir: 'asc' }, meta).map((r) => r.key)).toEqual([
      'c.md',
      'b.md',
      'a.md',
    ]);
    expect(sortRows(rows, { by: 'mtime', dir: 'desc' }, meta).map((r) => r.key)).toEqual([
      'a.md',
      'b.md',
      'c.md',
    ]);
    expect(sortRows(rows, { by: 'size', dir: 'asc' }, meta).map((r) => r.key)).toEqual([
      'a.md',
      'c.md',
      'b.md',
    ]);
    expect(sortRows(rows, { by: 'size', dir: 'desc' }, meta).map((r) => r.key)).toEqual([
      'b.md',
      'c.md',
      'a.md',
    ]);
  });

  it('元数据缺失的行排在同组后面，缺数据不抛错', () => {
    const noMeta = new Map([['b.md', { mtime: '2024-01-01T00:00:00.000Z', size: 1 }]]);
    expect(sortRows(rows, { by: 'mtime', dir: 'asc' }, noMeta).map((r) => r.key)).toEqual([
      'b.md',
      'a.md',
      'c.md',
    ]);
    expect(sortRows(rows, { by: 'size', dir: 'asc' }).map((r) => r.key)).toEqual(['a.md', 'b.md', 'c.md']);
  });
});

describe('renameRules.toProjectRelative', () => {
  it('Windows 路径大小写不敏感，反斜杠折叠', () => {
    expect(toProjectRelative('D:\\work\\proj', 'd:/work/proj/docs')).toBe('docs');
    expect(toProjectRelative('D:\\work\\proj\\', 'D:\\work\\proj')).toBe('');
    expect(toProjectRelative('D:\\work\\proj', 'D:\\work\\proj2')).toBeNull();
    expect(toProjectRelative('D:\\work\\proj', 'E:\\work\\proj')).toBeNull();
  });

  it('POSIX 路径区分大小写', () => {
    expect(toProjectRelative('/home/u/proj', '/home/u/proj/src')).toBe('src');
    expect(toProjectRelative('/home/u/proj', '/home/u/Proj/src')).toBeNull();
    expect(toProjectRelative('', '/x')).toBeNull();
  });
});
