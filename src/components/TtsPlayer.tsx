import React from 'react';
import { Play, Pause, SkipBack, SkipForward, Volume2, X, LocateFixed } from 'lucide-react';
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

  return (
    <div
      data-open={isVisible || undefined}
      data-exiting={isExiting || undefined}
      data-preparing={isPreparingText || undefined}
      aria-busy={isPreparingText || undefined}
      className="tts-player fixed bottom-10 left-1/2 -translate-x-1/2 z-40 w-11/12 max-w-lg bg-neutral-950 text-white border-2 border-white px-4 py-3 shadow-2xl select-none font-mono"
    >
      {/* Top Sentence Display */}
      <div className="flex items-center gap-2 mb-2">
        <Volume2 className="w-3.5 h-3.5 text-swiss-red shrink-0" />
        <div className="text-[11px] text-neutral-300 truncate font-sans">
          {isPreparingText ? '正在准备朗读文本…' : ttsState.currentSentence || 'READING STREAM...'}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="w-full h-1 border border-white/20 mb-3 overflow-hidden bg-neutral-900">
        <div
          className="h-full bg-swiss-red transition-all duration-200"
          style={{ width: `${ttsState.progress}%` }}
        />
      </div>

      {/* Controls */}
      <div className="flex items-center justify-between text-xs">
        {/* Rate switcher */}
        <div className="flex items-center gap-1">
          {[0.75, 1, 1.25, 1.5].map(r => (
            <button
              key={r}
              type="button"
              aria-pressed={rate === r}
              onClick={() => onChangeRate?.(r)}
              className={`px-1.5 py-0.5 border text-[9px] font-bold cursor-pointer transition-colors ${
                rate === r
                  ? 'border-white bg-white text-black'
                  : 'border-white/20 hover:border-white/60 text-neutral-300'
              }`}
            >
              {r}X
            </button>
          ))}
        </div>

        {/* Media Controls */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={tts?.startFromCurrentPosition}
            title="从当前屏幕位置开始读"
            aria-label="从当前屏幕位置开始读"
            className="p-1 border border-white/20 hover:border-white text-neutral-200 transition-colors cursor-pointer"
          >
            <LocateFixed className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onPrev}
            className="p-1 border border-white/20 hover:border-white text-neutral-200 transition-colors cursor-pointer"
            title="上一句"
            aria-label="上一句"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={onTogglePlayPause}
            className="p-1.5 border-2 border-white bg-white text-black hover:bg-neutral-200 transition-colors cursor-pointer"
            title={ttsState.isPaused ? '继续' : '暂停'}
            aria-label={ttsState.isPaused ? '继续朗读' : '暂停朗读'}
          >
            {ttsState.isPaused ? (
              <Play className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Pause className="w-3.5 h-3.5 fill-current" />
            )}
          </button>

          <button
            onClick={onNext}
            className="p-1 border border-white/20 hover:border-white text-neutral-200 transition-colors cursor-pointer"
            title="下一句"
            aria-label="下一句"
          >
            <SkipForward className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Close */}
        <button
          onClick={onStop}
          className="p-1 border border-white/20 hover:border-white text-neutral-300 hover:text-white transition-colors cursor-pointer"
          title="停止"
          aria-label="停止朗读"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
