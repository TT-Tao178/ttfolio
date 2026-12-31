import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectMediaTools, fillMediaMetadata, resetMediaToolsCache, sniffAnimated } from './mediaProbe.js';
import { posterName } from './thumbs.js';

let dir = '';

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-probe-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env['TTFOLIO_FFPROBE'];
  delete process.env['TTFOLIO_FFMPEG'];
  resetMediaToolsCache();
});

describe('sniffAnimated（动图字节嗅探）', () => {
  it('gif：单帧为 false，两个图形控制扩展为 true', () => {
    const staticGif = Buffer.concat([
      Buffer.from('GIF89a', 'latin1'),
      Buffer.from([0x21, 0xf9, 0x04, 0x00, 0x00]),
    ]);
    const animGif = Buffer.concat([
      Buffer.from('GIF89a', 'latin1'),
      Buffer.from([0x21, 0xf9, 0x04, 0x00, 0x00]),
      Buffer.from([0x21, 0xf9, 0x04, 0x00, 0x00]),
    ]);
    fs.writeFileSync(path.join(dir, 'a.gif'), staticGif);
    fs.writeFileSync(path.join(dir, 'b.gif'), animGif);
    expect(sniffAnimated(path.join(dir, 'a.gif'))).toBe(false);
    expect(sniffAnimated(path.join(dir, 'b.gif'))).toBe(true);
  });

  it('webp：静态 false，含 ANIM 块 true；非动图格式返回 null', () => {
    const head = Buffer.alloc(32, 0);
    head.write('RIFF', 0, 'latin1');
    head.write('WEBP', 8, 'latin1');
    fs.writeFileSync(path.join(dir, 's.webp'), head);
    const anim = Buffer.from(head);
    anim.write('ANIM', 20, 'latin1');
    fs.writeFileSync(path.join(dir, 'a.webp'), anim);
    fs.writeFileSync(path.join(dir, 'x.png'), head);
    expect(sniffAnimated(path.join(dir, 's.webp'))).toBe(false);
    expect(sniffAnimated(path.join(dir, 'a.webp'))).toBe(true);
    expect(sniffAnimated(path.join(dir, 'x.png'))).toBeNull();
  });
});

describe('fillMediaMetadata（缺工具降级 / 真实探测）', () => {
  it('ffprobe 与 ffmpeg 都缺：不报错，字段留空并回报缺失清单', async () => {
    process.env['TTFOLIO_FFPROBE'] = 'tt-missing-ffprobe-xyz';
    process.env['TTFOLIO_FFMPEG'] = 'tt-missing-ffmpeg-xyz';
    resetMediaToolsCache();
    fs.writeFileSync(path.join(dir, 'clip.mp4'), Buffer.alloc(64));
    const r = await fillMediaMetadata(
      dir,
      'P1',
      path.join(dir, 'thumbs'),
      [{ rel: 'clip.mp4', kind: 'video', bytes: 64, mtime: 't' }],
      new Map(),
    );
    expect(r.fills.size).toBe(0);
    expect(r.missingTools).toEqual(['ffprobe', 'ffmpeg']);
    const tools = await detectMediaTools();
    expect(tools.ffprobe).toBeNull();
    expect(tools.ffmpeg).toBeNull();
  });

  it('ffprobe：时长/宽高/音轨/动图与封面抽取，二次调用复用未失效封面', async () => {
    const tools = await detectMediaTools();
    if (tools.ffprobe === null || tools.ffmpeg === null) return; // 本机未装 ffmpeg 时跳过真实探测

    const mp4 = path.join(dir, 'clip.mp4');
    execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc=duration=1:size=160x90:rate=10',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-shortest',
        mp4,
      ],
      { timeout: 30_000 },
    );
    const gif = path.join(dir, 'anim.gif');
    execFileSync(
      'ffmpeg',
      ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=64x48:rate=8', '-loop', '0', gif],
      { timeout: 30_000 },
    );
    const thumbs = path.join(dir, 'thumbs');
    const entries = [
      {
        rel: 'clip.mp4',
        kind: 'video' as const,
        bytes: fs.statSync(mp4).size,
        mtime: '2026-01-01T00:00:00.000Z',
      },
      {
        rel: 'anim.gif',
        kind: 'image' as const,
        bytes: fs.statSync(gif).size,
        mtime: '2026-01-01T00:00:00.000Z',
      },
      { rel: 'still.png', kind: 'image' as const, bytes: 1, mtime: null },
    ];
    const r = await fillMediaMetadata(dir, 'P1', thumbs, entries, new Map());
    const v = r.fills.get('clip.mp4');
    expect(v).toBeDefined();
    expect(v?.w).toBe(160);
    expect(v?.h).toBe(90);
    expect(v?.durationMs).toBeGreaterThan(700);
    expect(v?.durationMs).toBeLessThan(1500);
    expect(v?.hasAudio).toBe(true);
    expect(v?.poster).toBe(posterName('clip.mp4'));
    const posterFile = path.join(thumbs, 'P1', posterName('clip.mp4'));
    expect(fs.existsSync(posterFile)).toBe(true);
    expect(fs.statSync(posterFile).size).toBeGreaterThan(100);

    const g = r.fills.get('anim.gif');
    expect(g?.animated).toBe(true);
    expect(g?.w).toBe(64);
    expect(g?.h).toBe(48);
    expect(g?.durationMs).toBeGreaterThan(300);
    expect(g?.poster).not.toBeNull();
    expect(r.fills.has('still.png')).toBe(false);

    // 二次探测（同一失效键）：复用已有封面，不重写文件
    const before = fs.statSync(posterFile).mtimeMs;
    const r2 = await fillMediaMetadata(
      dir,
      'P1',
      thumbs,
      entries,
      new Map([['clip.mp4', v?.posterKey ?? null]]),
    );
    expect(r2.fills.get('clip.mp4')?.poster).toBe(posterName('clip.mp4'));
    expect(fs.statSync(posterFile).mtimeMs).toBe(before);
  });
});
