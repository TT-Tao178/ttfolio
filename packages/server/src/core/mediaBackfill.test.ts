import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runMigrations } from '../db/migrate.js';
import { backfillProjectMedia, detectMediaTools } from './mediaProbe.js';

let root = '';
let db: Database.Database;

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-backfill-'));
  db = new Database(path.join(root, 'library.db'));
  runMigrations(db, null);
});

afterAll(() => {
  db.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('backfillProjectMedia（旧库回填，T-168）', () => {
  it('迁移 0022 加上探测列；旧行回填补齐 probed_at 与时长', async () => {
    const version = db.pragma('user_version', { simple: true }) as number;
    expect(version).toBeGreaterThanOrEqual(22);
    const cols = db.prepare('PRAGMA table_info(media_files)').all() as Array<{ name: string }>;
    const names = cols.map((c) => c.name);
    for (const c of ['has_audio', 'animated', 'poster', 'poster_key', 'probed_at']) {
      expect(names).toContain(c);
    }

    const projectDir = path.join(root, 'proj');
    fs.mkdirSync(projectDir, { recursive: true });
    const tools = await detectMediaTools();
    const hasTools = tools.ffprobe !== null;
    let duration = 0;
    if (hasTools) {
      execFileSync(
        'ffmpeg',
        [
          '-v',
          'error',
          '-y',
          '-f',
          'lavfi',
          '-i',
          'testsrc=duration=1:size=80x60:rate=10',
          '-pix_fmt',
          'yuv420p',
          path.join(projectDir, 'clip.mp4'),
        ],
        { timeout: 30_000 },
      );
      duration = fs.statSync(path.join(projectDir, 'clip.mp4')).size;
    } else {
      fs.writeFileSync(path.join(projectDir, 'clip.mp4'), Buffer.alloc(32));
    }
    fs.writeFileSync(path.join(projectDir, 'pic.png'), Buffer.alloc(16));
    db.prepare(
      "INSERT INTO projects (id, dir_path, dir_path_key, disk_name, default_arch_dir, created_at, updated_at) VALUES ('P1', ?, ?, 'proj', '架构图', '2026-01-01', '2026-01-01')",
    ).run(projectDir, projectDir);
    // 旧库形态：只写路径与大小，探测字段全空
    db.prepare(
      "INSERT INTO media_files (id, project_id, path, kind, bytes, mtime) VALUES ('m1', 'P1', 'clip.mp4', 'video', ?, '2026-01-01T00:00:00.000Z')",
    ).run(duration);
    db.prepare(
      "INSERT INTO media_files (id, project_id, path, kind, bytes, mtime) VALUES ('m2', 'P1', 'pic.png', 'image', 16, '2026-01-01T00:00:00.000Z')",
    ).run();

    const thumbs = path.join(root, 'thumbs');
    const updated = await backfillProjectMedia(db, { id: 'P1', dirPath: projectDir }, thumbs);
    if (!hasTools) {
      // 缺工具：不报错、不回写（装好工具后下次启动还能补）
      expect(updated).toBe(0);
      return;
    }
    expect(updated).toBe(1);
    const row = db
      .prepare("SELECT duration_ms, w, h, has_audio, poster, probed_at FROM media_files WHERE id = 'm1'")
      .get() as {
      duration_ms: number | null;
      w: number | null;
      h: number | null;
      has_audio: number | null;
      poster: string | null;
      probed_at: string | null;
    };
    expect(row.duration_ms).toBeGreaterThan(700);
    expect(row.w).toBe(80);
    expect(row.h).toBe(60);
    expect(row.has_audio).toBe(0);
    expect(row.poster).not.toBeNull();
    expect(row.probed_at).not.toBeNull();
    const pic = db.prepare("SELECT probed_at FROM media_files WHERE id = 'm2'").get() as {
      probed_at: string | null;
    };
    expect(pic.probed_at).toBeNull();
    // 第二次调用不再重复回填
    expect(await backfillProjectMedia(db, { id: 'P1', dirPath: projectDir }, thumbs)).toBe(0);
  });
});
