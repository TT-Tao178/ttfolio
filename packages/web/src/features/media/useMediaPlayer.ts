/**
 * 灯箱媒体播放状态机（T-167）：video / audio 共用的统一控制器。
 * 状态 { playing, ended, loop, rate, muted, currentTime, duration, failed }，
 * 灯箱只渲染状态，不再各自监听媒体事件；切条时由元素 key 重建 + cleanup 释放 src。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MediaItem } from '@ttfolio/shared';
import { autoPlayOnOpen, initialLoop, nextRate, progressRatio, type MediaPhase } from './mediaPlayback';

export interface MediaPlayerState {
  playing: boolean;
  ended: boolean;
  loop: boolean;
  rate: number;
  muted: boolean;
  currentTime: number;
  duration: number;
  failed: boolean;
}

export interface MediaPlayerActions {
  togglePlay: () => void;
  replay: () => void;
  toggleLoop: () => void;
  cycleRate: () => void;
  toggleMuted: () => void;
  seekTo: (sec: number) => void;
  /** 按总时长比例跳转（±0.02 = ±2%） */
  seekByRatio: (deltaRatio: number) => void;
}

export interface MediaPlayerApi {
  /** 传给 <video> / <audio> 的 ref（统一按 HTMLMediaElement 管理） */
  setMediaEl: (el: HTMLMediaElement | null) => void;
  /** 展开到 <video> 或 <audio> 上的事件处理器与 src/preload */
  mediaProps: {
    src: string;
    preload: 'auto' | 'metadata';
    onTimeUpdate: (e: React.SyntheticEvent<HTMLMediaElement>) => void;
    onLoadedMetadata: (e: React.SyntheticEvent<HTMLMediaElement>) => void;
    onPlay: () => void;
    onPause: () => void;
    onEnded: () => void;
    onError: () => void;
  };
  state: MediaPlayerState;
  actions: MediaPlayerActions;
}

export function useMediaPlayer(
  item: MediaItem | undefined,
  phase: MediaPhase,
  src: string,
  reducedMotion: boolean,
): MediaPlayerApi {
  const elRef = useRef<HTMLMediaElement | null>(null);
  const loopRef = useRef(false);
  const rateRef = useRef(1);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [loop, setLoop] = useState(() => initialLoop(phase));
  const [rate, setRate] = useState(1);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);
  loopRef.current = loop;
  rateRef.current = rate;

  const itemPath = item?.path ?? '';
  const fallbackDuration = (item?.durationMs ?? 0) / 1000;

  // 切条：重置状态；短片视频自动播放（静音循环），长片 / 音频不自动播
  useEffect(() => {
    if (item === undefined) return;
    const loop0 = initialLoop(phase);
    setLoop(loop0);
    loopRef.current = loop0;
    setRate(1);
    rateRef.current = 1;
    setEnded(false);
    setPlaying(false);
    setFailed(false);
    setCurrentTime(0);
    setDuration((item.durationMs ?? 0) / 1000);
    const startMuted = phase === 'video-short' || phase === 'video-long';
    setMuted(startMuted);
    const el = elRef.current;
    if (el === null) return;
    el.muted = startMuted;
    el.playbackRate = 1;
    if (autoPlayOnOpen(phase, reducedMotion)) {
      try {
        el.currentTime = 0;
      } catch {
        /* 元数据未就绪忽略 */
      }
      void el.play().catch(() => {
        /* 自动播放被拦：保持暂停，用户点播放即可 */
      });
    }
    // 只在条目 / 阶段变化时重置；reducedMotion 变化不重播当前条
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemPath, phase]);

  // 切条 / 卸载清理：先 pause，再 removeAttribute('src') + load()，避免后台残留播放
  useEffect(() => {
    const el = elRef.current;
    return () => {
      if (el === null) return;
      try {
        el.pause();
      } catch {
        /* 忽略 */
      }
      el.removeAttribute('src');
      try {
        el.load();
      } catch {
        /* 忽略 */
      }
    };
  }, [itemPath]);

  const setMediaEl = useCallback((el: HTMLMediaElement | null): void => {
    elRef.current = el;
  }, []);

  const togglePlay = useCallback((): void => {
    const el = elRef.current;
    if (el === null) return;
    if (el.ended || ended) {
      try {
        el.currentTime = 0;
      } catch {
        /* 忽略 */
      }
      setEnded(false);
    }
    if (el.paused) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [ended]);

  const replay = useCallback((): void => {
    const el = elRef.current;
    if (el === null) return;
    try {
      el.currentTime = 0;
    } catch {
      /* 忽略 */
    }
    setCurrentTime(0);
    setEnded(false);
    void el.play().catch(() => {});
  }, []);

  const toggleLoop = useCallback((): void => {
    const next = !loopRef.current;
    loopRef.current = next;
    setLoop(next);
    const el = elRef.current;
    if (next && el !== null && (el.ended || ended)) {
      try {
        el.currentTime = 0;
      } catch {
        /* 忽略 */
      }
      setEnded(false);
      void el.play().catch(() => {});
    }
  }, [ended]);

  const cycleRate = useCallback((): void => {
    const next = nextRate(rateRef.current);
    rateRef.current = next;
    setRate(next);
    const el = elRef.current;
    if (el !== null) {
      try {
        el.playbackRate = next;
      } catch {
        /* 忽略 */
      }
    }
  }, []);

  const toggleMuted = useCallback((): void => {
    const el = elRef.current;
    if (el === null) return;
    el.muted = !el.muted;
    setMuted(el.muted);
  }, []);

  const seekTo = useCallback(
    (sec: number): void => {
      const el = elRef.current;
      if (el === null) return;
      const d = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration || fallbackDuration;
      const target = Math.min(Math.max(0, sec), d > 0 ? d : sec);
      try {
        el.currentTime = target;
      } catch {
        /* 元数据未就绪忽略 */
      }
      setCurrentTime(target);
      setEnded(false);
    },
    [duration, fallbackDuration],
  );

  const seekByRatio = useCallback(
    (deltaRatio: number): void => {
      const el = elRef.current;
      if (el === null) return;
      const d = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration || fallbackDuration;
      if (d <= 0) return;
      seekTo(el.currentTime + d * deltaRatio);
    },
    [duration, fallbackDuration, seekTo],
  );

  const mediaProps = {
    src,
    preload: 'auto' as const,
    onTimeUpdate: (e: React.SyntheticEvent<HTMLMediaElement>): void => {
      const el = e.currentTarget;
      setCurrentTime(el.currentTime);
      if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration);
    },
    onLoadedMetadata: (e: React.SyntheticEvent<HTMLMediaElement>): void => {
      const el = e.currentTarget;
      if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration);
      try {
        el.playbackRate = rateRef.current;
      } catch {
        /* 忽略 */
      }
    },
    onPlay: (): void => {
      setPlaying(true);
    },
    onPause: (): void => {
      setPlaying(false);
    },
    onEnded: (): void => {
      const el = elRef.current;
      if (loopRef.current && el !== null) {
        try {
          el.currentTime = 0;
        } catch {
          /* 忽略 */
        }
        setCurrentTime(0);
        void el.play().catch(() => {});
        return;
      }
      setEnded(true);
      setPlaying(false);
    },
    onError: (): void => {
      setFailed(true);
      setPlaying(false);
    },
  };

  return {
    setMediaEl,
    mediaProps,
    state: { playing, ended, loop, rate, muted, currentTime, duration, failed },
    actions: { togglePlay, replay, toggleLoop, cycleRate, toggleMuted, seekTo, seekByRatio },
  };
}

/** 当前播放进度比例（0..1），供控制条 / 波形高亮使用。 */
export function playerProgress(state: MediaPlayerState, fallbackDurationMs: number | null): number {
  const d = state.duration > 0 ? state.duration : (fallbackDurationMs ?? 0) / 1000;
  return progressRatio(state.currentTime, d);
}
