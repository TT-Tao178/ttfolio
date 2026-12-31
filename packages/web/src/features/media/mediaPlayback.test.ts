import { describe, expect, it } from 'vitest';
import type { MediaItem } from '@ttfolio/shared';
import {
  PLAYBACK_RATES,
  autoPlayOnOpen,
  canHoverPreviewVideo,
  clockText,
  initialLoop,
  nextRate,
  phaseOf,
  progressRatio,
  rateLabel,
  waveformBars,
} from './mediaPlayback';

function item(path: string, extra: Partial<MediaItem> = {}): MediaItem {
  const kind = path.endsWith('.mp4') ? 'video' : path.endsWith('.mp3') ? 'audio' : 'image';
  return {
    path,
    kind,
    bytes: 10,
    mtime: null,
    w: null,
    h: null,
    durationMs: null,
    hasAudio: null,
    animated: null,
    poster: null,
    phash: null,
    colors: null,
    ...extra,
  };
}

describe('phaseOf（媒体分支判定）', () => {
  it('短片 / 长片 / 时长未知 / 动图 / 静图 / 音频', () => {
    expect(phaseOf(item('a.mp4', { durationMs: 3200 }), 10)).toBe('video-short');
    expect(phaseOf(item('a.mp4', { durationMs: 10_000 }), 10)).toBe('video-short');
    expect(phaseOf(item('a.mp4', { durationMs: 10_001 }), 10)).toBe('video-long');
    expect(phaseOf(item('a.mp4'), 10)).toBe('video-long');
    expect(phaseOf(item('a.gif'), 10)).toBe('animated');
    expect(phaseOf(item('a.webp', { animated: true }), 10)).toBe('animated');
    expect(phaseOf(item('a.webp', { animated: false }), 10)).toBe('image');
    expect(phaseOf(item('a.png'), 10)).toBe('image');
    expect(phaseOf(item('a.mp3'), 10)).toBe('audio');
  });

  it('阈值可配：改成 2 秒后 3.2 秒短片变长片', () => {
    expect(phaseOf(item('a.mp4', { durationMs: 3200 }), 2)).toBe('video-long');
  });
});

describe('循环与自动播放规则', () => {
  it('默认循环：仅短片视频开，其余关', () => {
    expect(initialLoop('video-short')).toBe(true);
    expect(initialLoop('video-long')).toBe(false);
    expect(initialLoop('audio')).toBe(false);
    expect(initialLoop('animated')).toBe(false);
    expect(initialLoop('image')).toBe(false);
  });

  it('打开自动播放：短片视频且未开启减弱动效', () => {
    expect(autoPlayOnOpen('video-short', false)).toBe(true);
    expect(autoPlayOnOpen('video-short', true)).toBe(false);
    expect(autoPlayOnOpen('video-long', false)).toBe(false);
    expect(autoPlayOnOpen('audio', false)).toBe(false);
  });

  it('卡片悬停预览：短片且非减弱动效；长片/未知不预览', () => {
    expect(canHoverPreviewVideo(item('a.mp4', { durationMs: 3000 }), 10, false)).toBe(true);
    expect(canHoverPreviewVideo(item('a.mp4', { durationMs: 3000 }), 10, true)).toBe(false);
    expect(canHoverPreviewVideo(item('a.mp4', { durationMs: 12_000 }), 10, false)).toBe(false);
    expect(canHoverPreviewVideo(item('a.mp4'), 10, false)).toBe(false);
  });

  it('倍速按 1 → 1.5 → 2 → 0.5 → 1 循环', () => {
    expect(PLAYBACK_RATES).toEqual([1, 1.5, 2, 0.5]);
    expect(nextRate(1)).toBe(1.5);
    expect(nextRate(1.5)).toBe(2);
    expect(nextRate(2)).toBe(0.5);
    expect(nextRate(0.5)).toBe(1);
    expect(nextRate(9)).toBe(1);
    expect(rateLabel(1.5)).toBe('1.5×');
  });
});

describe('波形 / 进度 / 时钟', () => {
  it('waveformBars 同种子稳定、条数正确、高度落在 6..maxH', () => {
    const a = waveformBars('a/voice.mp3', 34);
    const b = waveformBars('a/voice.mp3', 34);
    const c = waveformBars('other.mp3', 34);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(a).toHaveLength(34);
    expect(Math.min(...a)).toBeGreaterThanOrEqual(6);
    expect(Math.max(...a)).toBeLessThanOrEqual(44);
    expect(waveformBars('x', 88, 60)).toHaveLength(88);
    expect(Math.max(...waveformBars('x', 88, 60))).toBeLessThanOrEqual(60);
  });

  it('progressRatio 钳在 0..1，非法时长返回 0', () => {
    expect(progressRatio(0, 0)).toBe(0);
    expect(progressRatio(1, 4)).toBe(0.25);
    expect(progressRatio(9, 4)).toBe(1);
    expect(progressRatio(-1, 4)).toBe(0);
    expect(progressRatio(1, Number.NaN)).toBe(0);
  });

  it('clockText 分秒口径', () => {
    expect(clockText(0)).toBe('0:00');
    expect(clockText(3.2)).toBe('0:03');
    expect(clockText(65)).toBe('1:05');
    expect(clockText(-5)).toBe('0:00');
    expect(clockText(Number.POSITIVE_INFINITY)).toBe('0:00');
  });
});
