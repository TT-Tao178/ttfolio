/**
 * 灯箱底部控制条（T-167）：只渲染播放状态机 state，不直接读媒体元素。
 * 视频：播放/暂停、时间、进度、循环、重播、倍速、静音；
 * 音频：额外渲染 88 柱波形（点击定位，按进度填色）；
 * 动图：只给「重播」；静图：不渲染控制条。
 */
import { Button } from 'antd';
import type { MediaItem } from '@ttfolio/shared';
import type { MediaPhase } from './mediaPlayback';
import { clockText, progressRatio, rateLabel, waveformBars } from './mediaPlayback';
import type { MediaPlayerApi } from './useMediaPlayer';

export interface LightboxControlsProps {
  phase: MediaPhase;
  item: MediaItem;
  player: MediaPlayerApi;
  shortMaxSec: number;
  onReplayAnim: () => void;
}

const BAR_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexWrap: 'wrap',
  padding: '8px 16px 2px',
  color: 'rgba(255,255,255,.85)',
};

function DarkButton({
  children,
  onClick,
  active,
  testId,
  ariaPressed,
}: {
  children: React.ReactNode;
  onClick: () => void;
  active?: boolean;
  testId?: string;
  ariaPressed?: boolean;
}): React.JSX.Element {
  return (
    <Button
      size="small"
      ghost
      onClick={onClick}
      data-testid={testId}
      aria-pressed={ariaPressed}
      style={
        active === true
          ? {
              background: 'rgba(96,165,250,.22)',
              borderColor: 'rgba(96,165,250,.62)',
              color: '#bcd7ff',
            }
          : undefined
      }
    >
      {children}
    </Button>
  );
}

export function LightboxControls({
  phase,
  item,
  player,
  shortMaxSec,
  onReplayAnim,
}: LightboxControlsProps): React.JSX.Element | null {
  const { state, actions } = player;
  const durationSec = state.duration > 0 ? state.duration : Math.max(0, (item.durationMs ?? 0) / 1000);
  const ratio = progressRatio(state.currentTime, durationSec);

  if (phase === 'image') return null;
  if (phase === 'animated') {
    return (
      <div>
        <div style={BAR_STYLE}>
          <DarkButton onClick={onReplayAnim} testId="lightbox-replay">
            重播 <kbd>R</kbd>
          </DarkButton>
        </div>
        <div className="tt-lb-note" data-testid="lightbox-note">
          GIF / WebP 动图：浏览器原生循环播放，无法暂停或拖动；「重播」（或 R）通过重置图片从头开始。
        </div>
      </div>
    );
  }

  const isVideo = phase === 'video-short' || phase === 'video-long';
  const wave = phase === 'audio' ? waveformBars(item.path, 88, 56) : [];
  const onWaveClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || durationSec <= 0) return;
    const r = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    actions.seekTo(r * durationSec);
  };
  const note = state.failed
    ? '媒体加载失败：浏览器可能不支持该文件编码。'
    : phase === 'video-short'
      ? `短片（≤ ${shortMaxSec}s）：打开即静音循环播放；可暂停、拖进度、切倍速、取消静音；关掉循环后播完停在末帧并出现「重播」（R）。`
      : phase === 'video-long'
        ? `长片（> ${shortMaxSec}s）：不自动播放、默认不循环；按空格或「播放」开始，播完停在末帧并出现「重播」（R）。`
        : '音频：不自动播放（避免突然出声）；空格或「播放」开始，点击波形可定位；播完出现「重播」。';

  return (
    <div>
      {phase === 'audio' && (
        <div className="tt-lb-audio-wrap">
          <div
            className="tt-lb-wave"
            data-testid="lightbox-wave"
            role="slider"
            aria-label="音频波形（点击定位）"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(ratio * 100)}
            tabIndex={0}
            onClick={onWaveClick}
          >
            {wave.map((h, i) => (
              <i
                key={i}
                className={i / Math.max(1, wave.length) < ratio ? 'on' : undefined}
                style={{ height: h }}
              />
            ))}
          </div>
        </div>
      )}
      <div style={BAR_STYLE} data-testid="lightbox-controls">
        <DarkButton onClick={actions.togglePlay} testId="lightbox-play">
          {state.playing ? '暂停' : state.ended ? '从 0 播放' : '播放'}
        </DarkButton>
        <span className="tt-lb-time" data-testid="lightbox-time">
          {clockText(state.currentTime)} / {clockText(durationSec)}
        </span>
        <input
          className="tt-lb-seek"
          data-testid="lightbox-seek"
          type="range"
          min={0}
          max={1000}
          step={1}
          value={Math.round(ratio * 1000)}
          aria-label="播放进度"
          onChange={(e) => {
            const v = Number(e.target.value);
            actions.seekTo((v / 1000) * durationSec);
          }}
        />
        <DarkButton
          onClick={actions.toggleLoop}
          active={state.loop}
          ariaPressed={state.loop}
          testId="lightbox-loop"
        >
          {state.loop ? '循环：开' : '循环：关'}
        </DarkButton>
        <DarkButton onClick={actions.replay} testId="lightbox-replay">
          重播 <kbd>R</kbd>
        </DarkButton>
        <DarkButton onClick={actions.cycleRate} testId="lightbox-rate">
          {rateLabel(state.rate)}
        </DarkButton>
        {isVideo && (
          <DarkButton onClick={actions.toggleMuted} testId="lightbox-mute">
            {state.muted ? '取消静音' : '静音'}
          </DarkButton>
        )}
      </div>
      <div className="tt-lb-note" data-testid="lightbox-note">
        {note}
      </div>
    </div>
  );
}
