/**
 * 媒体播放规则（T-166 / T-167）：纯函数 + 常量，卡片、灯箱状态机与单测共用。
 * 对应原型《ttFolio-媒体渲染原型.html》的规则表：
 *   短片（≤阈值）视频：打开即静音循环；长片：不自动播、默认不循环；
 *   音频：打开不自动播，播完重播；动图：原生循环，只给重播；静图：灯箱缩放平移。
 */
import type { MediaItem } from '@ttfolio/shared';
import { isAnimatedImage, isShortVideo } from './mediaHelpers';

export type MediaPhase = 'image' | 'animated' | 'video-short' | 'video-long' | 'audio';

export function phaseOf(item: MediaItem, shortMaxSec: number): MediaPhase {
  if (item.kind === 'video') return isShortVideo(item, shortMaxSec) ? 'video-short' : 'video-long';
  if (item.kind === 'audio') return 'audio';
  return isAnimatedImage(item) ? 'animated' : 'image';
}

/** 视频/音频默认循环：仅短片视频默认开；长片、音频默认关。 */
export function initialLoop(phase: MediaPhase): boolean {
  return phase === 'video-short';
}

/** 灯箱打开是否自动播放：只有短片视频（且未开启减弱动效）。 */
export function autoPlayOnOpen(phase: MediaPhase, reducedMotion: boolean): boolean {
  return phase === 'video-short' && !reducedMotion;
}

/** 卡片悬停预览是否可用（短片视频；动图看 reducedMotion 单独处理）。 */
export function canHoverPreviewVideo(item: MediaItem, shortMaxSec: number, reducedMotion: boolean): boolean {
  return !reducedMotion && isShortVideo(item, shortMaxSec);
}

/** 倍速序列：1× → 1.5× → 2× → 0.5× → 1×。 */
export const PLAYBACK_RATES = [1, 1.5, 2, 0.5] as const;

export function nextRate(rate: number): number {
  const idx = PLAYBACK_RATES.indexOf(rate as (typeof PLAYBACK_RATES)[number]);
  return PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length] ?? 1;
}

export function rateLabel(rate: number): string {
  return `${rate}×`;
}

/** 确定性伪随机（FNV-1a），用于从路径生成固定波形，无需真实音频分析。 */
function seedHash(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * 静态波形高度（px）：按固定种子生成、同一路径每次一致；最小 8、最大 maxH。
 * count 为柱子数量（卡片 34、灯箱 88）。
 */
export function waveformBars(seed: string, count: number, maxH = 44): number[] {
  const h = seedHash(seed);
  const out: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const a = Math.abs(Math.sin(i * 0.55 + (h % 97) / 31)) * (maxH * 0.68);
    const b = Math.abs(Math.sin(i * 0.21 + (h % 53) / 17)) * (maxH * 0.18);
    out.push(Math.max(6, Math.min(maxH, Math.round(6 + a + b))));
  }
  return out;
}

/** 进度条填充比例：current / duration，钳在 0..1；duration 非法返回 0。 */
export function progressRatio(currentSec: number, durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0 || !Number.isFinite(currentSec)) return 0;
  return Math.min(1, Math.max(0, currentSec / durationSec));
}

/** 时钟格式：秒 → m:ss（灯箱时间与卡片时长共用口径）。 */
export function clockText(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
