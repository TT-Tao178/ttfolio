import { describe, expect, it } from 'vitest';
import { Buffer } from 'node:buffer';
import { sniffMime } from './userContent.js';

/** 造 head：前若干字节给定，其余补 0 */
const head = (...bytes: number[]): Buffer => {
  const b = Buffer.alloc(16);
  bytes.forEach((v, i) => {
    b[i] = v;
  });
  return b;
};

describe('sniffMime：无扩展名时的类型判定', () => {
  it('常见图片格式', () => {
    expect(sniffMime(head(0x89, 0x50, 0x4e, 0x47))).toBe('image/png');
    expect(sniffMime(head(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(sniffMime(head(0x47, 0x49, 0x46, 0x38))).toBe('image/gif');
    expect(sniffMime(head(0x42, 0x4d))).toBe('image/bmp');
  });

  it('WebP 需要同时匹配 RIFF 与 WEBP 标记', () => {
    const webp = head(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50);
    expect(sniffMime(webp)).toBe('image/webp');
    // 只有 RIFF（例如 wav）不算 webp
    expect(sniffMime(head(0x52, 0x49, 0x46, 0x46))).toBeNull();
  });

  it('视频与 PDF', () => {
    const mp4 = head(0, 0, 0, 0, 0x66, 0x74, 0x79, 0x70);
    expect(sniffMime(mp4)).toBe('video/mp4');
    expect(sniffMime(head(0x25, 0x50, 0x44, 0x46))).toBe('application/pdf');
  });

  it('认不出就返回 null（调用方退回 octet-stream）', () => {
    expect(sniffMime(head(0x00, 0x01, 0x02))).toBeNull();
    expect(sniffMime(Buffer.alloc(0))).toBeNull();
  });
});
