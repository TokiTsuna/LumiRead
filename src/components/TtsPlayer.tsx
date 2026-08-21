import React from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  X,
} from 'lucide-react';
import { TtsState } from '../services/tts';

interface TtsPlayerProps {
  ttsState: TtsState;
  onTogglePlayPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onStop: () => void;
  rate: number;
  onChangeRate: (rate: number) => void;
}

export const TtsPlayer: React.FC<TtsPlayerProps> = ({
  ttsState,
  onTogglePlayPause,
  onPrev,
  onNext,
  onStop,
  rate,
  onChangeRate,
}) => {
  if (!ttsState.isPlaying && !ttsState.isPaused) return null;

  return (
    <div className="fixed bottom-12 left-1/2 -translate-x-1/2 z-40 w-11/12 max-w-lg bg-neutral-900/95 text-white backdrop-blur-lg px-4 py-3 rounded-2xl shadow-2xl border border-white/15 select-none animate-bounce-short">
      {/* Top Sentence Display */}
      <div className="flex items-center gap-2 mb-2">
        <Volume2 className="w-4 h-4 text-amber-400 shrink-0 animate-pulse" />
        <div className="text-xs text-neutral-300 truncate font-sans">
          {ttsState.currentSentence || '正在朗读中...'}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="w-full h-1 bg-white/10 rounded-full mb-3 overflow-hidden">
        <div
          className="h-full bg-amber-400 transition-all duration-300"
          style={{ width: `${ttsState.progress}%` }}
        />
      </div>

      {/* Control Buttons */}
      <div className="flex items-center justify-between">
        {/* Rate switcher */}
        <div className="flex items-center gap-1">
          {[0.75, 1, 1.25, 1.5].map(r => (
            <button
              key={r}
              onClick={() => onChangeRate(r)}
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono cursor-pointer transition-colors ${
                rate === r ? 'bg-amber-500 font-bold text-white' : 'bg-white/10 hover:bg-white/20 text-neutral-300'
              }`}
            >
              {r}x
            </button>
          ))}
        </div>

        {/* Media Controls */}
        <div className="flex items-center gap-2">
          <button
            onClick={onPrev}
            className="p-1.5 rounded-full hover:bg-white/10 text-neutral-200 hover:text-white transition-colors cursor-pointer"
            title="上一句"
          >
            <SkipBack className="w-4 h-4" />
          </button>

          <button
            onClick={onTogglePlayPause}
            className="w-8 h-8 rounded-full bg-amber-500 hover:bg-amber-600 flex items-center justify-center text-white transition-colors cursor-pointer shadow-md"
            title={ttsState.isPaused ? '继续播放' : '暂停'}
          >
            {ttsState.isPaused ? <Play className="w-4 h-4 fill-current ml-0.5" /> : <Pause className="w-4 h-4 fill-current" />}
          </button>

          <button
            onClick={onNext}
            className="p-1.5 rounded-full hover:bg-white/10 text-neutral-200 hover:text-white transition-colors cursor-pointer"
            title="下一句"
          >
            <SkipForward className="w-4 h-4" />
          </button>
        </div>

        {/* Stop / Close */}
        <button
          onClick={onStop}
          className="p-1.5 rounded-full hover:bg-white/10 text-neutral-400 hover:text-white transition-colors cursor-pointer"
          title="停止朗读"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
