/**
 * 媒体灯箱（FR-13.5 / T-099 + T-167）：
 * 图片缩放平移 / 翻页 / 幻灯片；短片打开静音循环、长片不自动播；循环关时播完停在末帧
 * 并出现「重播」；音频不自动播 + 波形点击定位；动图原生循环只给重播。
 * 播放状态统一由 useMediaPlayer 管理，切条释放旧 src，避免后台残留播放。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Tooltip } from 'antd';
import {
  ArrowLeftOutlined,
  ArrowRightOutlined,
  CloseOutlined,
  FullscreenOutlined,
  PauseOutlined,
  CaretRightOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import { rawUrl, thumbUrl } from '@/lib/api';
import { KIND_LABEL } from './mediaHelpers';
import { phaseOf } from './mediaPlayback';
import { useMediaPlayer } from './useMediaPlayer';
import { LightboxControls } from './LightboxControls';
import { stopAllCardPreviews, usePrefersReducedMotion } from './MediaCard';
import type { MediaItem } from '@ttfolio/shared';
import type { ThumbState } from './useThumbQueue';
import { useContentTicket } from '@/lib/contentTicket';
import { useSettings } from '@/app/settings';

function appendQuery(url: string, key: string, value: string): string {
  return `${url}${url.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(value)}`;
}

export function Lightbox({
  projectId,
  items,
  index,
  onIndexChange,
  onClose,
  loop,
  thumbs,
  requestPreview,
  onFindSimilar,
  findingSimilar,
  filteredHint = false,
}: {
  projectId: string;
  items: MediaItem[];
  index: number;
  onIndexChange: (next: number) => void;
  onClose: () => void;
  loop: boolean;
  thumbs: Map<string, ThumbState>;
  requestPreview: (path: string) => void;
  /** 找相似（FR-15.4 / T-145）：对当前条目发起感知哈希相似检索（父组件负责计算与过滤） */
  onFindSimilar?: (item: MediaItem) => void;
  findingSimilar?: boolean;
  /** 由树点开的条目不在当前筛选结果里时，灯箱头标注「当前筛选」 */
  filteredHint?: boolean;
}): React.JSX.Element | null {
  useContentTicket(projectId);
  const { settings } = useSettings();
  const shortMaxSec = Number.isFinite(settings.mediaShortMaxSec) ? settings.mediaShortMaxSec : 10;
  const reducedMotion = usePrefersReducedMotion();
  const item = items[index];
  const phase = item !== undefined ? phaseOf(item, shortMaxSec) : 'image';
  const raw = item !== undefined ? rawUrl(projectId, item.path) : '';
  const player = useMediaPlayer(item, phase, raw, reducedMotion);
  const [animNonce, setAnimNonce] = useState(0);

  /** 桌面版有原生窗口按钮（右上角约 140px），浏览器模式没有——只在有窗控时避让 */
  const hasNativeChrome =
    typeof window !== 'undefined' && (window as { ttfolioNative?: unknown }).ttfolioNative !== undefined;
  const [isFs, setIsFs] = useState(false);
  useEffect(() => {
    const onFs = (): void => setIsFs(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', onFs);
    onFs();
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);
  const reserveChrome = hasNativeChrome && !isFs;

  const [scale, setScale] = useState<number | null>(null); // null=适应窗口
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [playing, setPlaying] = useState(false);
  /** 图片灯箱先出 p 档预览（快），按需切回原图（T-113）。 */
  const [showOriginal, setShowOriginal] = useState(false);
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const shellRef = useRef<HTMLDivElement>(null);

  const go = useCallback(
    (delta: number) => {
      if (items.length === 0) return;
      let next = index + delta;
      if (next < 0) next = loop ? items.length - 1 : 0;
      if (next >= items.length) next = loop ? 0 : items.length - 1;
      onIndexChange(next);
    },
    [index, items.length, loop, onIndexChange],
  );

  // 打开灯箱：停掉全部卡片预览，锁住 body 滚动；关闭恢复
  useEffect(() => {
    stopAllCardPreviews();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const currentPath = item?.path ?? '';
  const requestPreviewRef = useRef(requestPreview);
  requestPreviewRef.current = requestPreview;

  // 换条目重置视图，并按需请求 p 档预览（图片）。
  // 只以条目路径为依赖：items 数组身份会随派生数据回填变化，进依赖会把动图重播计数等状态反复清零。
  useEffect(() => {
    setScale(null);
    setOffset({ x: 0, y: 0 });
    setShowOriginal(false);
    setPlaying(false);
    setAnimNonce(0);
    const cur = items.find((m) => m.path === currentPath);
    if (cur !== undefined && cur.kind === 'image') requestPreviewRef.current(cur.path);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPath]);

  const replayCurrent = useCallback((): void => {
    if (phase === 'video-short' || phase === 'video-long' || phase === 'audio') {
      player.actions.replay();
    } else if (phase === 'animated') {
      setAnimNonce((n) => n + 1);
    }
  }, [phase, player.actions]);

  // 键盘：Esc 关闭；←/→ 翻页（进度条聚焦时 ±2%）；空格播放/暂停（图片 = 幻灯片）；R 重播；M 静音；L 循环
  useEffect(() => {
    const isVideo = phase === 'video-short' || phase === 'video-long';
    const isMedia = isVideo || phase === 'audio';
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? '';
      const inInput =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        (target !== null && target.isContentEditable === true);
      if (e.key === 'Escape') {
        // 全屏状态下浏览器会先吃掉 Esc 去退出全屏，灯箱却留在原地——两步一起做
        if (document.fullscreenElement !== null) void document.exitFullscreen();
        onClose();
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const onSeek = target?.getAttribute('data-testid') === 'lightbox-seek';
        if (onSeek && isMedia) {
          e.preventDefault();
          player.actions.seekByRatio(e.key === 'ArrowLeft' ? -0.02 : 0.02);
          return;
        }
        if (inInput) return;
        e.preventDefault();
        go(e.key === 'ArrowLeft' ? -1 : 1);
        return;
      }
      if (inInput) return; // 焦点在输入框（含进度条）时不劫持其余按键
      if (e.key === ' ' || e.key === 'Spacebar') {
        if (phase === 'image') {
          e.preventDefault();
          setPlaying((p) => !p);
        } else if (isMedia) {
          e.preventDefault();
          player.actions.togglePlay();
        }
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        replayCurrent();
        return;
      }
      if (e.key === 'm' || e.key === 'M') {
        if (isVideo) {
          e.preventDefault();
          player.actions.toggleMuted();
        }
        return;
      }
      if (e.key === 'l' || e.key === 'L') {
        if (isMedia) {
          e.preventDefault();
          player.actions.toggleLoop();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, go, onClose, player.actions, replayCurrent]);

  // 幻灯片：仅图片翻页（音视频交给播放器自身）
  useEffect(() => {
    if (!playing) return undefined;
    if (phase !== 'image') return undefined;
    const timer = setInterval(() => go(1), 3000);
    return () => clearInterval(timer);
  }, [playing, phase, go]);

  if (item === undefined) return null;

  const previewName = item.kind === 'image' ? thumbs.get(item.path)?.p : undefined;
  const imgUrl =
    item.kind === 'image' && previewName !== undefined && !showOriginal
      ? thumbUrl(projectId, previewName, item.mtime)
      : rawUrl(projectId, item.path);
  const name = item.path.slice(item.path.lastIndexOf('/') + 1);
  const zoomBy = (factor: number): void => {
    setScale((s) => {
      const cur = s ?? 1;
      return Math.min(8, Math.max(0.1, cur * factor));
    });
  };
  const posterThumb = item.poster !== null ? item.poster : thumbs.get(item.path)?.g;
  const posterUrl = posterThumb !== undefined ? thumbUrl(projectId, posterThumb, item.mtime) : undefined;
  const isVideo = phase === 'video-short' || phase === 'video-long';
  const isMedia = isVideo || phase === 'audio';
  const animSrc = appendQuery(rawUrl(projectId, item.path), 'r', String(animNonce));

  return (
    <div
      ref={shellRef}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: 'rgba(0,0,0,.88)',
        display: 'flex',
        flexDirection: 'column',
      }}
      data-testid="media-lightbox"
      data-phase={phase}
    >
      {/* 顶栏 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: reserveChrome ? '8px 148px 8px 12px' : '8px 12px',
          color: 'rgba(255,255,255,.85)',
        }}
      >
        <span
          className="tt-mono"
          style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis' }}
          title={item.path}
        >
          {item.path}
        </span>
        <span style={{ fontSize: 12, opacity: 0.6 }} data-testid="lightbox-count">
          {index + 1}/{items.length}
          {filteredHint ? '（当前筛选）' : ''} · {KIND_LABEL[item.kind]}
        </span>
        <span style={{ flex: 1 }} />
        {item.kind !== 'audio' && onFindSimilar !== undefined && (
          <Tooltip title="按画面感知哈希找相似图（汉明距离 ≤10）">
            <Button
              size="small"
              ghost
              loading={findingSimilar === true}
              onClick={() => onFindSimilar(item)}
              data-testid="lightbox-find-similar"
            >
              找相似
            </Button>
          </Tooltip>
        )}
        {phase === 'image' && (
          <>
            <Button
              size="small"
              ghost
              onClick={() => setPlaying((p) => !p)}
              icon={playing ? <PauseOutlined /> : <CaretRightOutlined />}
              data-testid="lightbox-slideshow"
            >
              {playing ? '暂停放映' : '幻灯片'}
            </Button>
            <Button
              size="small"
              ghost
              icon={<ReloadOutlined />}
              onClick={() => setScale(null)}
              title="适应窗口"
            />
            <Button size="small" ghost onClick={() => zoomBy(1.25)}>
              +
            </Button>
            <Button size="small" ghost onClick={() => zoomBy(0.8)}>
              −
            </Button>
            {previewName !== undefined && (
              <Button size="small" ghost onClick={() => setShowOriginal((v) => !v)}>
                {showOriginal ? '预览图' : '原图'}
              </Button>
            )}
            <Button
              size="small"
              ghost
              icon={<FullscreenOutlined />}
              onClick={() => {
                if (document.fullscreenElement !== null) void document.exitFullscreen();
                else void shellRef.current?.requestFullscreen();
              }}
            />
          </>
        )}
        <Button size="small" ghost icon={<CloseOutlined />} onClick={onClose} data-testid="lightbox-close" />
      </div>

      {/* 内容区 */}
      <div
        style={{ flex: 1, minHeight: 0, position: 'relative', overflow: 'hidden', textAlign: 'center' }}
        onMouseDown={(e) => {
          // 点击空白（不是媒体本身）= 关闭
          if (e.target === e.currentTarget) {
            dragRef.current = null;
            onClose();
            return;
          }
          if (phase !== 'image') return;
          dragRef.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
        }}
        onMouseMove={(e) => {
          const d = dragRef.current;
          if (d === null) return;
          setOffset({ x: d.ox + (e.clientX - d.x), y: d.oy + (e.clientY - d.y) });
        }}
        onMouseUp={() => {
          dragRef.current = null;
        }}
        onMouseLeave={() => {
          dragRef.current = null;
        }}
        onWheel={(e) => {
          if (phase !== 'image') return;
          if (e.ctrlKey || Math.abs(e.deltaY) > 0) zoomBy(e.deltaY < 0 ? 1.1 : 0.9);
        }}
      >
        {phase === 'image' && (
          <img
            src={imgUrl}
            alt={name}
            draggable={false}
            style={{
              position: 'absolute',
              inset: 0,
              margin: 'auto',
              maxWidth: '100%',
              maxHeight: '100%',
              userSelect: 'none',
              cursor: scale === null ? 'zoom-in' : 'grab',
              transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale ?? 1})`,
              transition: dragRef.current === null ? 'transform .12s' : 'none',
            }}
          />
        )}
        {phase === 'animated' && (
          <img
            key={`${item.path}|${animNonce}`}
            src={animSrc}
            alt={name}
            draggable={false}
            data-testid="lightbox-anim"
            style={{
              position: 'absolute',
              inset: 0,
              margin: 'auto',
              maxWidth: '100%',
              maxHeight: '100%',
              objectFit: 'contain',
            }}
          />
        )}
        {isVideo && (
          <video
            key={item.path}
            ref={player.setMediaEl as React.Ref<HTMLVideoElement>}
            {...player.mediaProps}
            poster={posterUrl}
            playsInline
            data-testid="lightbox-video"
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              inset: 0,
              margin: 'auto',
              maxWidth: '100%',
              maxHeight: '100%',
              background: '#000',
            }}
          />
        )}
        {phase === 'audio' && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              color: 'rgba(255,255,255,.85)',
            }}
          >
            <div style={{ fontSize: 40 }}>♪</div>
            <div className="tt-mono" style={{ fontSize: 13 }}>
              {name}
            </div>
            <audio
              key={item.path}
              ref={player.setMediaEl as React.Ref<HTMLAudioElement>}
              {...player.mediaProps}
              data-testid="lightbox-audio"
              style={{ display: 'none' }}
            />
          </div>
        )}

        {/* 播完停末帧：大号「重播」按钮 */}
        {isMedia && player.state.ended && (
          <button
            type="button"
            className="tt-lb-replay-big"
            data-testid="lightbox-replay-big"
            onClick={(e) => {
              e.stopPropagation();
              replayCurrent();
            }}
          >
            重播 <kbd>R</kbd>
          </button>
        )}

        {/* 翻页热区 */}
        {items.length > 1 && (
          <>
            <Tooltip title="上一个（←）">
              <Button
                shape="circle"
                ghost
                icon={<ArrowLeftOutlined />}
                onClick={() => go(-1)}
                disabled={!loop && index === 0}
                style={{ position: 'absolute', left: 16, top: '50%', transform: 'translateY(-50%)' }}
                data-testid="lightbox-prev"
              />
            </Tooltip>
            <Tooltip title="下一个（→）">
              <Button
                shape="circle"
                ghost
                icon={<ArrowRightOutlined />}
                onClick={() => go(1)}
                disabled={!loop && index === items.length - 1}
                style={{ position: 'absolute', right: 16, top: '50%', transform: 'translateY(-50%)' }}
                data-testid="lightbox-next"
              />
            </Tooltip>
          </>
        )}
      </div>

      <LightboxControls
        phase={phase}
        item={item}
        player={player}
        shortMaxSec={shortMaxSec}
        onReplayAnim={() => setAnimNonce((n) => n + 1)}
      />

      <div className="tt-lb-footer">
        ←/→ 翻页 · Esc 或点空白处关闭{phase === 'image' ? ' · 图片 Ctrl+滚轮缩放拖动平移 · 空格放映' : ''}
        {isMedia ? ' · 空格 播放/暂停 · R 重播 · M 静音 · L 循环' : phase === 'animated' ? ' · R 重播' : ''}
        {loop ? '' : ' · 循环关'}
      </div>
    </div>
  );
}
