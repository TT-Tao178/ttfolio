import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyRenameSideEffects, moveThumbs, relJoin } from './renameSideEffects.js';

let tmp = '';
let db: Database.Database;
const PROJECT = 'P1';

const sha1 = (s: string) => {
  // 与实现同源：这里独立算一遍，避免"用被测代码算期望值"
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createHash } = require('node:crypto') as typeof import('node:crypto');
  return createHash('sha1').update(s).digest('hex');
};

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ttfolio-se-'));
  db = new Database(path.join(tmp, 'test.db'));
  db.exec(`
    CREATE TABLE media_files (project_id TEXT, path TEXT);
    CREATE TABLE recent_files (project_id TEXT, path TEXT, opened_at TEXT, PRIMARY KEY (project_id, path));
    CREATE VIRTUAL TABLE content_fts USING fts5(project_id UNINDEXED, rel_path UNINDEXED, body, tokenize='trigram');
  `);
  fs.mkdirSync(path.join(tmp, 'thumbs', PROJECT), { recursive: true });
});

afterEach(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const touchThumb = (rel: string, suffix: string) => {
  const f = path.join(tmp, 'thumbs', PROJECT, `${sha1(rel)}${suffix}`);
  fs.writeFileSync(f, 'x');
  return f;
};

describe('relJoin', () => {
  it('根目录时不加斜杠', () => {
    expect(relJoin('', 'a.md')).toBe('a.md');
    expect(relJoin('docs', 'a.md')).toBe('docs/a.md');
  });
});

describe('moveThumbs', () => {
  it('两级缩略图与旧版 png 一起搬', () => {
    const a = touchThumb('docs/a.md', '@g.webp');
    const b = touchThumb('docs/a.md', '@p.webp');
    const c = touchThumb('docs/a.md', '.png');
    const moved = moveThumbs(path.join(tmp, 'thumbs'), PROJECT, [
      { fromRel: 'docs/a.md', toRel: 'docs/b.md' },
    ]);
    expect(moved).toBe(3);
    for (const p of [a, b, c]) expect(fs.existsSync(p)).toBe(false);
    expect(fs.existsSync(path.join(tmp, 'thumbs', PROJECT, `${sha1('docs/b.md')}@g.webp`))).toBe(true);
  });

  it('没有缩略图时不报错', () => {
    expect(moveThumbs(path.join(tmp, 'thumbs'), PROJECT, [{ fromRel: 'x.md', toRel: 'y.md' }])).toBe(0);
  });
});

describe('applyRenameSideEffects', () => {
  it('媒体、最近打开、搜索索引三处路径同步', () => {
    db.prepare('INSERT INTO media_files VALUES (?, ?)').run(PROJECT, 'docs/a.png');
    db.prepare('INSERT INTO recent_files VALUES (?, ?, ?)').run(
      PROJECT,
      'docs/a.png',
      '2026-11-27T00:00:00Z',
    );
    db.prepare('INSERT INTO content_fts (project_id, rel_path, body) VALUES (?, ?, ?)').run(
      PROJECT,
      'docs/a.png',
      '内容',
    );

    const r = applyRenameSideEffects(db, {
      thumbsDir: path.join(tmp, 'thumbs'),
      projectId: PROJECT,
      dirRel: 'docs',
      items: [{ from: 'a.png', to: 'b.png' }],
    });

    expect(r.media).toBe(1);
    expect(r.recent).toBe(1);
    expect(r.fts).toBe(1);
    expect(db.prepare('SELECT path FROM media_files').get()).toEqual({ path: 'docs/b.png' });
    expect(db.prepare('SELECT path FROM recent_files').get()).toEqual({ path: 'docs/b.png' });
    expect(db.prepare('SELECT rel_path FROM content_fts').get()).toEqual({ rel_path: 'docs/b.png' });
  });

  it('其它项目的同名路径不受影响', () => {
    db.prepare('INSERT INTO media_files VALUES (?, ?)').run('P2', 'docs/a.png');
    applyRenameSideEffects(db, {
      thumbsDir: path.join(tmp, 'thumbs'),
      projectId: PROJECT,
      dirRel: 'docs',
      items: [{ from: 'a.png', to: 'b.png' }],
    });
    expect(db.prepare('SELECT path FROM media_files').get()).toEqual({ path: 'docs/a.png' });
  });
});
