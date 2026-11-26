import React from 'react';
import { Play, Pause, SkipBack, SkipForward, Volume2, X, LocateFixed } from 'lucide-react';
import { cn, m3eIconButton, m3eSegmentedItem } from '@/components/ui/m3e';
import { M3EWavyProgress } from '@/components/ui/M3EWavyProgress';
import { TtsState } from '../services/tts';
import { useTtsActions, useTtsSelector } from '@/hooks/useTTS';
import { useUISelector } from '@/hooks/useUI';
import { usePresence } from '../hooks/usePresence';

interface TtsPlayerProps {
  ttsState?: TtsState;
  onTogglePlayPause?: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onStop?: () => void;
  rate?: number;
  onChangeRate?: (rate: number) => void;
}

export const TtsPlayer: React.FC<TtsPlayerProps> = props => {
  const tts = useTtsActions();
  const contextState = useTtsSelector(state => state.ttsState);
  const preparing = useTtsSelector(state => state.isPreparingText, undefined, false);
  const contextRate = useUISelector(state => state.settings.ttsRate, undefined, 1);

  const ttsState = props.ttsState ?? contextState;
  // B-22：toggleTts 先异步准备整书文本（EPUB 分片构建会让出主线程），准备期间也要
  // 让播放条可见并展示“正在准备朗读文本…”，否则用户点击后没有任何反馈。
  // props.ttsState 由外部完全接管状态时（测试/受控用法）不消费 context 的准备态。
  const isPreparingText = !props.ttsState && preparing;
  const onTogglePlayPause = props.onTogglePlayPause || tts?.togglePlayPause;
  const onPrev = props.onPrev || tts?.prevSentence;
  const onNext = props.onNext || tts?.nextSentence;
  const onStop = props.onStop || tts?.stop;
  const rate = props.rate !== undefined ? props.rate : contextRate;
  const onChangeRate = props.onChangeRate || tts?.setRate;
  const isVisible = ttsState?.isPlaying || ttsState?.isPaused || isPreparingText;
  // Keep the player mounted until the CSS fade-out finishes, including its final frame.
  const { shouldRender, isExiting } = usePresence(isVisible, 220);

  if (!shouldRender || !ttsState) return null;

  const isSpeaking = Boolean(ttsState.isPlaying && !ttsState.isPaused && !isPreparingText);

  return (
    <div
      data-open={isVisible || undefined}
      data-exiting={isExiting || undefined}
      data-preparing={isPreparingText || undefined}
      aria-busy={isPreparingText || undefined}
      className="tts-player fixed bottom-10 left-1/2 -translate-x-1/2 z-40 w-11/12 max-w-lg rounded-m3e-xl border border-m3e-outline-variant/75 bg-m3e-container-high/95 px-4 py-3 text-m3e-on-surface shadow-m3e-3 backdrop-blur-md select-none font-sans"
    >
      {/* Top Sentence Display */}
      <div className="flex items-center gap-2 mb-2.5">
        <Volume2 aria-hidden="true" className="size-4 text-m3e-primary shrink-0" />
        <div className="text-xs text-m3e-on-surface-variant truncate">
          {isPreparingText ? '正在准备朗读文本…' : ttsState.currentSentence || 'READING STREAM...'}
        </div>
      </div>

      {/* Progress Bar */}
      <M3EWavyProgress
        value={isPreparingText ? 0 : ttsState.progress}
        active={isSpeaking}
        aria-label="朗读进度"
        className="mb-3"
      />

      {/* Controls */}
      <div className="flex items-center justify-between gap-2 text-xs">
        {/* Rate switcher */}
        <div className="inline-flex items-center gap-0.5 rounded-full border border-m3e-outline-variant/60 bg-m3e-container-low p-0.5">
          {[0.75, 1, 1.25, 1.5].map(r => (
            <button
              key={r}
              type="button"
              aria-pressed={rate === r}
              onClick={() => onChangeRate?.(r)}
              className={m3eSegmentedItem({
                selected: rate === r,
                className:
                  'px-2 py-0.5 md:enabled:active:px-2.5 text-[10px] font-mono font-semibold',
              })}
            >
              {r}X
            </button>
          ))}
        </div>

        {/* Media Controls */}
        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-0.5 rounded-full border border-m3e-outline-variant/60 bg-m3e-container-low p-0.5">
            <button
              type="button"
              onClick={tts?.startFromCurrentPosition}
              title="从当前屏幕位置开始读"
              aria-label="从当前屏幕位置开始读"
              className={m3eIconButton({ variant: 'standard', size: 'sm' })}
            >
              <LocateFixed aria-hidden="true" className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={onPrev}
              className={m3eIconButton({ variant: 'standard', size: 'sm' })}
              title="上一句"
              aria-label="上一句"
            >
              <SkipBack aria-hidden="true" className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={onNext}
              className={m3eIconButton({ variant: 'standard', size: 'sm' })}
              title="下一句"
              aria-label="下一句"
            >
              <SkipForward aria-hidden="true" className="size-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={onTogglePlayPause}
            data-play-state={isSpeaking ? 'playing' : 'paused'}
            className={cn(
              'inline-flex size-10 shrink-0 items-center justify-center bg-m3e-primary text-m3e-on-primary shadow-m3e-2 transition-[border-radius,background-color,color,box-shadow,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast hover:brightness-105 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary cursor-pointer',
              isSpeaking ? 'rounded-m3e-md' : 'rounded-full',
            )}
            title={ttsState.isPaused ? '继续' : '暂停'}
            aria-label={ttsState.isPaused ? '继续朗读' : '暂停朗读'}
          >
            {ttsState.isPaused ? (
              <Play aria-hidden="true" className="size-4 fill-current" />
            ) : (
              <Pause aria-hidden="true" className="size-4 fill-current" />
            )}
          </button>
        </div>

        {/* Close */}
        <button
          type="button"
          onClick={onStop}
          className={m3eIconButton({ variant: 'tonal', size: 'sm' })}
          title="停止"
          aria-label="停止朗读"
        >
          <X aria-hidden="true" className="size-3.5" />
        </button>
      </div>
    </div>
  );
};
