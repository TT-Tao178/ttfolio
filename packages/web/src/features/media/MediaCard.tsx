/**
 * 媒体卡片（T-166）：双行文件名 + 悬停预览 + 长片规则 + 音频卡片播放。
 *
 * 资源约束：
 * - 视频只带 poster 与 preload="none"，悬停延迟 300ms 后才赋 src 播放；移出 pause + 复位 + 释放 src。
 * - 动图默认只显示首帧静态图，悬停才换真实动图（移出移除 src）。
 * - 音频不自动播，点击中央按钮播放 / 暂停 / 播完重播。
 * - 全局互斥：任一时刻最多 1 个卡片预览（视频 / 动图 / 音频）在播放；打开灯箱、切范围、
 *   切页签时由父组件调用 stopAllCardPreviews() 全部停掉。
 * - prefers-reduced-motion: reduce 时关闭视频 / 动图悬停预览（只显封面）。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { CaretRightOutlined, PauseOutlined, ReloadOutlined } from '@ant-design/icons';
import { rawUrl, thumbUrl } from '@/lib/api';
import type { MediaItem } from '@ttfolio/shared';
import {
  KIND_LABEL,
  MEDIA_HOVER_DELAY_MS,
  MEDIA_PREVIEW_BAR_PX,
  fmtDuration,
  isAnimatedImage,
  mediaSubLabel,
  splitMediaName,
  type MediaFit,
  type MediaLayout,
} from './mediaHelpers';
import { canHoverPreviewVideo, progressRatio, waveformBars } from './mediaPlayback';
import type { ThumbState } from './useThumbQueue';

/** 全局唯一正在播放的卡片预览停止函数。 */
let activeStop: (() => void) | null = null;

function claimPreview(stop: () => void): void {
  if (activeStop !== null && activeStop !== stop) activeStop();
  activeStop = stop;
}

function releasePreview(stop: () => void): void {
  if (activeStop === stop) activeStop = null;
}

/** 停掉所有卡片预览（打开灯箱 / 切筛选 / 切页签时调用）。 */
export function stopAllCardPreviews(): void {
  const stop = activeStop;
  activeStop = null;
  if (stop !== null) stop();
}

/** 减弱动效偏好（prefers-reduced-motion: reduce）。 */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (): void => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

export interface MediaCardProps {
  projectId: string;
  item: MediaItem;
  thumb?: ThumbState;
  width: number;
  height: number;
  fit: MediaFit;
  layout: MediaLayout;
  shortMaxSec: number;
  reducedMotion: boolean;
  multiMode: boolean;
  selected: boolean;
  /** 单击卡片：非多选模式打开灯箱 */
  onOpen: () => void;
  /** 多选模式单击（Ctrl/⌘ 单个、Shift 范围） */
  onToggleSelect: (mods: { ctrl: boolean; shift: boolean }) => void;
}

export function MediaCard({
  projectId,
  item,
  thumb,
  width,
  height,
  fit,
  layout,
  shortMaxSec,
  reducedMotion,
  multiMode,
  selected,
  onOpen,
  onToggleSelect,
}: MediaCardProps): React.JSX.Element {
  const [previewOn, setPreviewOn] = useState(false);
  const [progress, setProgress] = useState(0);
  const [audioState, setAudioState] = useState<'idle' | 'playing' | 'paused' | 'ended'>('idle');
  const [imgFailed, setImgFailed] = useState(false);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const stopRef = useRef<() => void>(() => {});
  const hasVideoSrc = useRef(false);

  const isVideo = item.kind === 'video';
  const isAudio = item.kind === 'audio';
  const isAnimated = isAnimatedImage(item);
  const isStill = item.kind === 'image' && !isAnimated;
  const videoPreviewable = canHoverPreviewVideo(item, shortMaxSec, reducedMotion);
  const animatedPreviewable = isAnimated && !reducedMotion;
  const longVideo = isVideo && item.durationMs !== null && item.durationMs > shortMaxSec * 1000;

  const posterThumb = thumb?.g;
  const posterUrl = isVideo
    ? item.poster !== null
      ? thumbUrl(projectId, item.poster, item.mtime)
      : undefined
    : undefined;
  const thumbUrl0 = posterThumb !== undefined ? thumbUrl(projectId, posterThumb, item.mtime) : undefined;
  const fitMode = fit === 'cover' ? 'cover' : 'contain';
  const baseName = item.path.slice(item.path.lastIndexOf('/') + 1);
  const nameParts = useMemo(() => splitMediaName(baseName), [baseName]);
  const subLabel = mediaSubLabel(item);
  const wave = useMemo(() => (isAudio ? waveformBars(item.path, 34, 32) : []), [isAudio, item.path]);

  const setStop = (fn: () => void): void => {
    stopRef.current = fn;
  };

  // 组件卸载：清理定时器、停止音视频并释放预览占用
  useEffect(() => {
    const videoEl = videoRef.current;
    return () => {
      if (hoverTimer.current !== null) clearTimeout(hoverTimer.current);
      if (videoEl !== null) {
        videoEl.pause();
        videoEl.removeAttribute('src');
        try {
          videoEl.load();
        } catch {
          /* jsdom / 已销毁元素忽略 */
        }
      }
      const a = audioRef.current;
      if (a !== null) {
        a.pause();
        a.onended = null;
        a.ontimeupdate = null;
        a.onplay = null;
        a.onpause = null;
        audioRef.current = null;
      }
      releasePreview(stopRef.current);
    };
  }, []);

  // ---- 视频 / 动图悬停预览 ----
  const stopVideoPreview = (): void => {
    if (hoverTimer.current !== null) {
      clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
    const v = videoRef.current;
    if (v !== null) {
      try {
        v.pause();
        v.currentTime = 0;
      } catch {
        /* 忽略 */
      }
      if (hasVideoSrc.current) {
        v.removeAttribute('src');
        hasVideoSrc.current = false;
        try {
          v.load();
        } catch {
          /* 忽略 */
        }
      }
    }
    setPreviewOn(false);
    setProgress(0);
    releasePreview(stopRef.current);
  };

  const stopAnimatedPreview = (): void => {
    if (hoverTimer.current !== null) {
      clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
    setPreviewOn(false);
    releasePreview(stopRef.current);
  };

  // ---- 音频卡片 ----
  const attachAudio = (): HTMLAudioElement => {
    let a = audioRef.current;
    if (a !== null) return a;
    a = new Audio();
    a.preload = 'metadata';
    a.src = rawUrl(projectId, item.path);
    a.ontimeupdate = () => {
      const d = Number.isFinite(a?.duration) ? (a?.duration ?? 0) : 0;
      setProgress(progressRatio(a?.currentTime ?? 0, d));
    };
    a.onplay = () => setAudioState('playing');
    a.onpause = () => {
      if (a !== null && !a.ended) setAudioState((s) => (s === 'playing' ? 'paused' : s));
    };
    a.onended = () => {
      setAudioState('ended');
      setProgress(1);
      releasePreview(stopRef.current);
    };
    audioRef.current = a;
    return a;
  };

  const onAudioButton = (e: React.MouseEvent): void => {
    e.stopPropagation();
    const a = attachAudio();
    if (audioState === 'playing') {
      a.pause();
      releasePreview(stopRef.current);
      return;
    }
    setStop(() => {
      const cur = audioRef.current;
      if (cur !== null) cur.pause();
      setAudioState((s) => (s === 'playing' ? 'paused' : s));
      releasePreview(stopRef.current);
    });
    claimPreview(stopRef.current);
    if (audioState === 'ended' || a.ended) {
      try {
        a.currentTime = 0;
      } catch {
        /* 忽略 */
      }
    }
    void a.play().catch(() => setAudioState('idle'));
  };

  // ---- 悬停入口 ----
  const onMouseEnter = (): void => {
    if (isVideo && videoPreviewable) {
      if (hoverTimer.current !== null) clearTimeout(hoverTimer.current);
      hoverTimer.current = setTimeout(() => {
        hoverTimer.current = null;
        const v = videoRef.current;
        if (v === null) return;
        setStop(stopVideoPreview);
        claimPreview(stopRef.current);
        if (!hasVideoSrc.current) {
          v.src = rawUrl(projectId, item.path);
          hasVideoSrc.current = true;
        }
        try {
          v.currentTime = 0;
        } catch {
          /* 元数据未就绪忽略 */
        }
        setPreviewOn(true);
        void v.play().catch(() => {
          /* 自动播放被拦：保持封面 */
        });
      }, MEDIA_HOVER_DELAY_MS);
    } else if (isAnimated && animatedPreviewable) {
      if (hoverTimer.current !== null) clearTimeout(hoverTimer.current);
      hoverTimer.current = setTimeout(() => {
        hoverTimer.current = null;
        setStop(stopAnimatedPreview);
        claimPreview(stopRef.current);
        setPreviewOn(true);
      }, MEDIA_HOVER_DELAY_MS);
    }
  };

  const onMouseLeave = (): void => {
    if (isVideo && videoPreviewable) stopVideoPreview();
    else if (isAnimated && animatedPreviewable) stopAnimatedPreview();
  };

  const onCardClick = (e: React.MouseEvent): void => {
    if (multiMode) {
      onToggleSelect({ ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
    } else {
      onOpen();
    }
  };

  const onCheckboxChange = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const shift = (e.nativeEvent as MouseEvent).shiftKey === true;
    onToggleSelect({ ctrl: false, shift });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (multiMode) onToggleSelect({ ctrl: false, shift: false });
      else onOpen();
    }
  };

  const durationText = fmtDuration(item.durationMs);
  const showOriginalFallback = imgFailed && thumb === undefined;

  return (
    <div
      role="button"
      tabIndex={0}
      className={`tt-mcard${selected ? ' is-selected' : ''}${previewOn ? ' is-previewing' : ''}`}
      data-testid="media-card"
      data-path={item.path}
      data-kind={item.kind}
      title={`${item.path}（${KIND_LABEL[item.kind]} · ${fmtDuration(item.durationMs) || `${item.bytes} B`}）`}
      onClick={onCardClick}
      onKeyDown={onKeyDown}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{ width: layout === 'grid' ? width : '100%', minWidth: 0 }}
    >
      <div
        className="tt-mcard-thumb"
        style={{
          height,
          background: 'rgba(128,128,128,.08)',
        }}
      >
        {/* 视频：poster 封面 + preload=none；悬停才赋 src */}
        {isVideo && (
          <>
            {posterUrl === undefined && (thumbUrl0 !== undefined || showOriginalFallback) && (
              <img
                src={thumbUrl0 ?? rawUrl(projectId, item.path)}
                alt={item.path}
                loading="lazy"
                decoding="async"
                draggable={false}
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  objectFit: fitMode,
                }}
              />
            )}
            <video
              ref={videoRef}
              poster={posterUrl}
              preload="none"
              muted
              playsInline
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                const d =
                  Number.isFinite(v.duration) && v.duration > 0 ? v.duration : (item.durationMs ?? 0) / 1000;
                setProgress(progressRatio(v.currentTime, d));
              }}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: fitMode,
                opacity: posterUrl !== undefined || previewOn ? 1 : 0,
                pointerEvents: 'none',
              }}
            />
            {posterUrl === undefined && thumbUrl0 === undefined && !showOriginalFallback && (
              <span className="tt-mcard-fallback">
                <VideoIcon />
              </span>
            )}
          </>
        )}

        {/* 动图：首帧静态图常驻 + 悬停才挂真实动图 */}
        {isAnimated && (
          <>
            {thumbUrl0 !== undefined || item.poster !== null ? (
              <img
                src={
                  thumbUrl0 ??
                  (item.poster !== null ? thumbUrl(projectId, item.poster, item.mtime) : undefined)
                }
                alt={item.path}
                loading="lazy"
                decoding="async"
                draggable={false}
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  objectFit: fitMode,
                }}
              />
            ) : (
              <span className="tt-mcard-fallback">
                <PictureIcon />
              </span>
            )}
            {previewOn && (
              <img
                className="tt-mcard-anim"
                src={rawUrl(projectId, item.path)}
                alt=""
                draggable={false}
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  objectFit: fitMode,
                }}
              />
            )}
          </>
        )}

        {/* 静图：缩略图优先；只有明确失败才回退原图 */}
        {isStill && (
          <>
            {thumb?.g !== undefined || thumb?.status === 'failed' || showOriginalFallback ? (
              <img
                src={
                  thumb?.g !== undefined
                    ? thumbUrl(projectId, thumb.g, item.mtime)
                    : rawUrl(projectId, item.path)
                }
                alt={item.path}
                loading="lazy"
                decoding="async"
                draggable={false}
                onError={() => setImgFailed(true)}
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  objectFit: fitMode,
                }}
              />
            ) : (
              <span className="tt-mcard-fallback">
                <PictureIcon />
              </span>
            )}
          </>
        )}

        {/* 音频：静态波形 + 中央播放/暂停/重播按钮 */}
        {isAudio && (
          <div className="tt-mcard-audio" data-testid="media-card-audio">
            <div className="tt-mcard-wave" aria-hidden>
              {wave.map((h, i) => (
                <i
                  key={i}
                  style={{
                    height: h,
                    background:
                      i / Math.max(1, wave.length) < progress
                        ? 'var(--tt-primary, #1668dc)'
                        : 'rgba(128,128,128,.38)',
                  }}
                />
              ))}
            </div>
            <button
              type="button"
              className="tt-mcard-audio-btn"
              data-testid="media-card-audio-btn"
              data-state={audioState}
              aria-label={audioState === 'playing' ? '暂停' : audioState === 'ended' ? '重播' : '播放'}
              onClick={onAudioButton}
              style={multiMode ? { pointerEvents: 'none' } : undefined}
            >
              {audioState === 'playing' ? (
                <PauseOutlined />
              ) : audioState === 'ended' ? (
                <ReloadOutlined />
              ) : (
                <CaretRightOutlined />
              )}
              <span>{audioState === 'playing' ? '暂停' : audioState === 'ended' ? '重播' : '播放'}</span>
            </button>
          </div>
        )}

        {/* 角标：时长 / 长片 / GIF */}
        {durationText !== '' && !isStill && (
          <span className="tt-mcard-badge tt-mcard-dur">{durationText}</span>
        )}
        {longVideo && (
          <span className="tt-mcard-badge tt-mcard-long" title={`长片（> ${shortMaxSec}s）：不自动预览`}>
            长片
          </span>
        )}
        {isAnimated && (
          <span className="tt-mcard-badge tt-mcard-gif" title="动图：悬停播放">
            GIF
          </span>
        )}

        {/* 多选复选框 */}
        {multiMode && (
          <input
            type="checkbox"
            className="tt-mcard-check"
            data-testid="media-card-check"
            checked={selected}
            aria-label={`选择 ${item.path}`}
            onClick={(e) => e.stopPropagation()}
            onChange={onCheckboxChange}
          />
        )}

        {/* 底部进度条（视频悬停 / 音频播放） */}
        {!isStill && (
          <span className="tt-mcard-bar" style={{ height: MEDIA_PREVIEW_BAR_PX }}>
            <i style={{ transform: `scaleX(${isVideo && previewOn ? progress : isAudio ? progress : 0})` }} />
          </span>
        )}
      </div>

      <div className="tt-mcard-meta">
        {layout === 'grid' ? (
          <>
            <div className="tt-mcard-name" title={item.path}>
              {nameParts.stem}
            </div>
            <div className="tt-mcard-sub" title={item.path}>
              {subLabel}
            </div>
          </>
        ) : (
          <div className="tt-mcard-name" title={item.path}>
            {baseName}
          </div>
        )}
      </div>
    </div>
  );
}

function VideoIcon(): React.JSX.Element {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden
    >
      <rect x="3" y="6" width="13" height="12" rx="2" />
      <path d="M16 10l5-3v10l-5-3z" />
    </svg>
  );
}

function PictureIcon(): React.JSX.Element {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden
    >
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="M21 16l-5-5-8 8" />
    </svg>
  );
}
