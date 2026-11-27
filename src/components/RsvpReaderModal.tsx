import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw, X } from 'lucide-react';
import { ModalShell } from '@/components/ModalShell';
import { M3ESlider } from '@/components/ui/M3ESlider';
import { m3eIconButton } from '@/components/ui/m3e';
import type { NavigationCoordinator } from '@/controllers/navigationCoordinator';
import { useOptionalUIActions } from '@/hooks/useUI';
import {
  DEFAULT_RSVP_WPM,
  getRsvpTokenDuration,
  MAX_RSVP_WPM,
  MIN_RSVP_WPM,
  seekRsvp,
  tokenizeRsvp,
} from '@/services/rsvpEngine';
import type { ReaderViewportHandle } from '@/types/viewport';
import { getRsvpTargetRatio, type RsvpSource } from '@/utils/rsvpPosition';

interface RsvpReaderModalProps {
  viewport: ReaderViewportHandle;
  source: RsvpSource;
  navigation: NavigationCoordinator;
  bookId: string;
  chapterIndex?: number;
  onClose: () => void;
}

const MODAL_ID = 'rsvp-reader';

export function RsvpReaderModal({
  viewport,
  source,
  navigation,
  bookId,
  chapterIndex,
  onClose,
}: RsvpReaderModalProps): ReactNode {
  const titleId = useId();
  const hintId = useId();
  const stage = useRef<HTMLDivElement>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  const ui = useOptionalUIActions();
  const [tokens] = useState(() => tokenizeRsvp(source.text.slice(source.startOffset)));
  const [playback, setPlayback] = useState({ cursor: 0, playing: false });
  const [wpm, setWpm] = useState(DEFAULT_RSVP_WPM);
  const remaining = useRef<{ cursor: number; fraction: number } | null>(null);
  const { cursor, playing } = playback;
  const finished = tokens.length > 0 && cursor === tokens.length;
  const token = tokens[Math.min(cursor, tokens.length - 1)];

  useEffect(() => {
    if (!token || !playing) return;
    const duration = getRsvpTokenDuration(token, wpm);
    const fraction = remaining.current?.cursor === cursor ? remaining.current.fraction : 1;
    const started = performance.now();
    let elapsed = false;
    const timer = setTimeout(
      () => {
        elapsed = true;
        remaining.current = null;
        const next = cursor + 1;
        setPlayback({ cursor: next, playing: next < tokens.length });
      },
      Math.ceil(duration * fraction),
    );
    return () => {
      clearTimeout(timer);
      // Keep the fraction already shown when the user pauses or adjusts WPM.
      if (!elapsed) {
        remaining.current = {
          cursor,
          fraction: Math.max(0, fraction - (performance.now() - started) / duration),
        };
      }
    };
  }, [cursor, playing, token, tokens.length, wpm]);

  function togglePlayback(): void {
    if (!token) return;
    setPlayback({ cursor: finished ? 0 : cursor, playing: !playing });
  }

  function move(direction: -1 | 1, bySentence = false): void {
    if (!token) return;
    const next = seekRsvp(tokens, cursor, direction, bySentence);
    if (next === cursor) return;
    remaining.current = null;
    setPlayback({ cursor: next, playing });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (
      (ui && !ui.isTopModal(MODAL_ID)) ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      (event.target instanceof Element && event.target.closest('input'))
    )
      return;
    if (event.key === ' ') {
      const button = event.target instanceof Element ? event.target.closest('button') : null;
      if (button && button !== playButton.current) return;
      event.preventDefault();
      if (!event.repeat) togglePlayback();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      move(event.key === 'ArrowLeft' ? -1 : 1, event.shiftKey);
    }
  }

  function close(): void {
    if (token && (cursor >= 5 || finished)) {
      const ratio = getRsvpTargetRatio(viewport, source, source.startOffset + token.offset);
      if (ratio !== undefined && ratio > viewport.getScrollRatio()) {
        navigation.dispatch({
          type: 'bookmark',
          bookId,
          ...(chapterIndex === undefined ? {} : { chapterIndex }),
          ratio,
        });
      }
    }
    onClose();
  }

  const focusEnd = token ? token.orpIndex + token.orpLength : 0;
  const playLabel = playing ? '暂停速读' : finished ? '重新速读' : '播放速读';

  return (
    <ModalShell
      modalId={MODAL_ID}
      isOpen
      onClose={close}
      titleId={titleId}
      descriptionId={hintId}
      initialFocusRef={stage}
      panelClassName="max-h-[calc(100dvh-2rem)] w-full max-w-2xl overflow-y-auto p-4 text-m3e-on-surface sm:p-6"
    >
      <div onKeyDown={handleKeyDown}>
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 id={titleId} className="text-lg font-semibold">
            ORP 焦点速读
          </h2>
          <button
            type="button"
            aria-label="关闭速读"
            onClick={close}
            className={m3eIconButton({ variant: 'standard', size: 'sm' })}
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>

        <div
          ref={stage}
          tabIndex={-1}
          className="relative grid h-32 w-full select-none place-items-center rounded-m3e-lg border border-m3e-outline-variant bg-m3e-container-low outline-none sm:h-44"
        >
          {token ? (
            <>
              <span className="sr-only">{token.text}</span>
              <div
                aria-hidden="true"
                className="grid w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-baseline overflow-hidden px-3 text-4xl font-semibold leading-none tracking-tight [font-kerning:none] sm:text-6xl"
              >
                <span className="flex justify-end overflow-hidden whitespace-pre">
                  {token.text.slice(0, token.orpIndex)}
                </span>
                <span data-rsvp-orp className="text-m3e-primary">
                  {token.text.slice(token.orpIndex, focusEnd)}
                </span>
                <span className="overflow-hidden whitespace-pre">{token.text.slice(focusEnd)}</span>
              </div>
              <span
                aria-hidden="true"
                className="absolute left-1/2 top-0 h-4 w-px -translate-x-1/2 bg-m3e-primary"
              />
              <span
                aria-hidden="true"
                className="absolute bottom-0 left-1/2 h-4 w-px -translate-x-1/2 bg-m3e-primary"
              />
            </>
          ) : (
            <p className="text-sm text-m3e-on-surface-variant">当前位置没有可速读的正文</p>
          )}
        </div>

        <div className="mt-3 flex items-center gap-3">
          <progress
            aria-label="速读进度"
            max={tokens.length || 1}
            value={Math.min(cursor + 1, tokens.length)}
            className="h-1.5 min-w-0 flex-1 appearance-none overflow-hidden rounded-full bg-m3e-outline-variant/50 [&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:bg-m3e-primary [&::-moz-progress-bar]:bg-m3e-primary"
          />
          <span className="shrink-0 text-xs tabular-nums text-m3e-on-surface-variant">
            {finished ? '已读完' : `${Math.min(cursor + 1, tokens.length)} / ${tokens.length} 词`}
          </span>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1">
            <button
              type="button"
              title="后退 5 词"
              aria-label="后退 5 词"
              onClick={() => move(-1)}
              disabled={cursor === 0}
              className={m3eIconButton({ variant: 'tonal', size: 'sm' })}
            >
              <ChevronLeft aria-hidden="true" className="size-4" />
            </button>
            <button
              ref={playButton}
              type="button"
              title={playLabel}
              aria-label={playLabel}
              aria-keyshortcuts="Space"
              onClick={togglePlayback}
              disabled={!token}
              className={m3eIconButton({ variant: 'filled', size: 'sm' })}
            >
              {playing ? (
                <Pause aria-hidden="true" className="size-4" />
              ) : finished ? (
                <RotateCcw aria-hidden="true" className="size-4" />
              ) : (
                <Play aria-hidden="true" className="size-4" />
              )}
            </button>
            <button
              type="button"
              title="前进 5 词"
              aria-label="前进 5 词"
              onClick={() => move(1)}
              disabled={cursor >= tokens.length - 1}
              className={m3eIconButton({ variant: 'tonal', size: 'sm' })}
            >
              <ChevronRight aria-hidden="true" className="size-4" />
            </button>
          </div>
          <div className="flex max-w-64 flex-1 items-center gap-2.5">
            <M3ESlider
              aria-label="速读速度"
              min={MIN_RSVP_WPM}
              max={MAX_RSVP_WPM}
              value={wpm}
              valueText={`${wpm} WPM`}
              onChange={setWpm}
              showValueIndicator={false}
              disabled={!token}
              className="min-w-20"
            />
            <span className="w-16 shrink-0 text-right text-xs font-semibold tabular-nums">
              {wpm} WPM
            </span>
          </div>
        </div>
        <p id={hintId} className="mt-3 text-xs leading-relaxed text-m3e-on-surface-variant">
          空格 播放 / 暂停 · ← / → 跳 5 词 · Shift + ← / → 跳句
        </p>
      </div>
    </ModalShell>
  );
}
