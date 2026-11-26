import { useEffect, useEffectEvent } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useAnnotationsActions, useAnnotationsSelector } from '@/hooks/useAnnotations';
import { useUISelector } from '@/hooks/useUI';
import { shallowEqual } from '@/state/createStore';

const buttonClass =
  'grid size-7 place-items-center rounded-full text-m3e-on-surface hover:bg-m3e-state-hover transition-colors cursor-pointer';

export function SearchStepperBar() {
  const { total, ordinal, query } = useAnnotationsSelector(
    state => ({
      total: state.searchTotal,
      ordinal: state.searchDetails?.selection?.ordinal ?? 0,
      query: state.searchQuery,
    }),
    shallowEqual,
  );
  const { stepSearch, setSearchQuery } = useAnnotationsActions();
  const isAnyModalOpen = useUISelector(state => state.isAnyModalOpen);
  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.key !== 'F3' ||
      event.defaultPrevented ||
      event.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      isAnyModalOpen ||
      !query ||
      !total
    )
      return;
    event.preventDefault();
    stepSearch?.(event.shiftKey ? -1 : 1);
  });

  useEffect(() => {
    const listener = (event: KeyboardEvent) => handleKey(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  if (!query || !total) return null;
  return (
    <div
      role="group"
      aria-label="搜索命中导航"
      className="m3e-popover theme-surface absolute right-4 top-3 z-30 flex items-center gap-0.5 rounded-full border border-m3e-outline-variant/75 px-1.5 py-1 text-m3e-on-surface shadow-m3e-2"
    >
      <output
        aria-live="polite"
        className="px-2.5 text-xs tabular-nums font-mono text-m3e-on-surface"
      >
        {ordinal}/{total}
      </output>
      <button
        type="button"
        className={buttonClass}
        aria-label="上一处匹配"
        title="上一处匹配（Shift+F3）"
        aria-keyshortcuts="Shift+F3"
        onClick={() => stepSearch?.(-1)}
      >
        <ChevronUp aria-hidden="true" className="size-4" />
      </button>
      <button
        type="button"
        className={buttonClass}
        aria-label="下一处匹配"
        title="下一处匹配（F3）"
        aria-keyshortcuts="F3"
        onClick={() => stepSearch?.(1)}
      >
        <ChevronDown aria-hidden="true" className="size-4" />
      </button>
      <button
        type="button"
        className={buttonClass}
        aria-label="关闭搜索导航"
        onClick={() => setSearchQuery('')}
      >
        <X aria-hidden="true" className="size-3.5" />
      </button>
    </div>
  );
}
