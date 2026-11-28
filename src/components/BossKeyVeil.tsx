import { useContext, useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { TTSContext, TTSStoreContext } from '@/contexts/TTSContext';
import { useOptionalUIActions, useUISelector } from '@/hooks/useUI';
import { unrefTimer } from '@/utils/timers';

interface BossKeyVeilSurfaceProps {
  onClose: () => void;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

function padTwo(value: number): string {
  return String(value).padStart(2, '0');
}

function formatClockTime(date: Date): string {
  return `${padTwo(date.getHours())}:${padTwo(date.getMinutes())}:${padTwo(date.getSeconds())}`;
}

function formatClockDate(date: Date): string {
  const year = date.getFullYear();
  const month = padTwo(date.getMonth() + 1);
  const day = padTwo(date.getDate());
  const weekday = WEEKDAYS[date.getDay()];
  return `${year}-${month}-${day} · ${weekday}`;
}

function formatElapsed(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${padTwo(hours)}:${padTwo(minutes)}:${padTwo(seconds)}`
    : `${padTwo(minutes)}:${padTwo(seconds)}`;
}

function BossKeyVeilSurface({ onClose }: BossKeyVeilSurfaceProps): ReactNode {
  const tts = useContext(TTSStoreContext);
  const legacyTts = useContext(TTSContext);
  const [clockState, setClockState] = useState<{ now: Date; elapsedSeconds: number }>(() => ({
    now: new Date(),
    elapsedSeconds: 0,
  }));

  const pauseTtsIfPlaying = useEffectEvent(() => {
    const ttsState = tts?.store.getState().ttsState ?? legacyTts?.ttsState;
    const isPreparingText =
      tts?.store.getState().isPreparingText ?? legacyTts?.isPreparingText ?? false;
    const ttsActions = tts?.actions ?? legacyTts;
    if (ttsState?.isPlaying && !ttsState.isPaused) {
      ttsActions?.pause();
    } else if (isPreparingText) {
      ttsActions?.stop();
    }
  });

  useEffect(() => {
    pauseTtsIfPlaying();
  }, []);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Focus Clock';
    const timer = setInterval(() => {
      setClockState(prev => ({
        now: new Date(),
        elapsedSeconds: prev.elapsedSeconds + 1,
      }));
    }, 1000);
    unrefTimer(timer);
    return () => {
      clearInterval(timer);
      document.title = previousTitle;
    };
  }, []);

  const clockText = formatClockTime(clockState.now);

  return (
    <div
      data-boss-veil="true"
      data-print-hide=""
      role="region"
      aria-label="专注时钟"
      className="fixed inset-0 z-[200] flex flex-col items-center justify-center bg-[#09090b] text-zinc-100 select-none font-mono"
    >
      <span className="mb-4 text-[11px] uppercase tracking-[0.35em] text-zinc-500">
        FOCUS SESSION
      </span>
      <time
        dateTime={clockText}
        className="text-6xl sm:text-8xl font-light tracking-wider tabular-nums text-zinc-100"
      >
        {clockText}
      </time>
      <p className="mt-4 text-sm tracking-widest text-zinc-500">
        {formatClockDate(clockState.now)}
      </p>
      <div
        data-boss-veil-timer=""
        className="mt-10 rounded-full border border-zinc-800 bg-zinc-950 px-5 py-1.5 text-xs tracking-widest text-zinc-400 tabular-nums"
      >
        {`ELAPSED  ${formatElapsed(clockState.elapsedSeconds)}`}
      </div>
      <button
        type="button"
        data-boss-veil-exit="true"
        aria-label="退出专注时钟"
        onClick={onClose}
        className="fixed bottom-3 right-3 flex size-10 items-center justify-center rounded-full text-zinc-600 opacity-0 transition-opacity duration-150 hover:opacity-50 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-zinc-500 cursor-pointer"
      >
        <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      </button>
    </div>
  );
}

export function BossKeyVeil(): ReactNode {
  const isBossVeilOpen = useUISelector(state => state.isBossVeilOpen, undefined, false);
  const ui = useOptionalUIActions();

  if (!isBossVeilOpen || typeof document === 'undefined') return null;

  return createPortal(
    <BossKeyVeilSurface onClose={() => ui?.setIsBossVeilOpen(false)} />,
    document.body,
  );
}
