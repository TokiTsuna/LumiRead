import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { ModalShell } from '@/components/ModalShell';
import { cn, m3eButton } from '@/components/ui/m3e';
import { searchCommands, type CommandEntry } from '@/services/commandRegistry';
import { showToast } from '@/utils/toastBus';

interface CommandPaletteModalProps {
  entries: readonly CommandEntry[];
  onClose: () => void;
}

const KIND_LABEL = { command: '命令', outline: '大纲', book: '书籍' };

export function CommandPaletteModal({ entries, onClose }: CommandPaletteModalProps): ReactNode {
  const titleId = useId();
  const hintId = useId();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const deferredQuery = useDeferredValue(query);
  const results = useMemo(() => searchCommands(entries, deferredQuery), [entries, deferredQuery]);
  const activeIndex = Math.min(index, results.length - 1);

  useEffect(() => {
    listRef.current?.children[activeIndex]?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, results]);

  async function activate(entry: CommandEntry): Promise<void> {
    onClose();
    try {
      await entry.run();
    } catch (error) {
      console.warn('命令执行失败', error);
      showToast('命令执行失败，请重试');
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    switch (event.key) {
      case 'ArrowDown':
        setIndex(activeIndex < results.length - 1 ? activeIndex + 1 : 0);
        break;
      case 'ArrowUp':
        setIndex(activeIndex > 0 ? activeIndex - 1 : Math.max(0, results.length - 1));
        break;
      case 'Home':
        setIndex(0);
        break;
      case 'End':
        setIndex(Math.max(0, results.length - 1));
        break;
      case 'Enter': {
        const entry =
          query === deferredQuery ? results[activeIndex] : searchCommands(entries, query, 1)[0];
        if (entry && !event.repeat) void activate(entry);
        break;
      }
      default:
        return;
    }
    event.preventDefault();
  }

  return (
    <ModalShell
      modalId="command-palette"
      isOpen
      exitMs={0}
      onClose={onClose}
      titleId={titleId}
      initialFocusRef={inputRef}
      overlayClassName="!items-start px-4 pt-[12vh] backdrop-blur-sm"
      panelClassName="w-full max-w-xl p-5 text-m3e-on-surface"
    >
      <div className="mb-3 flex items-center justify-between gap-4">
        <h2 id={titleId} className="text-base font-semibold">
          命令面板
        </h2>
        <button
          type="button"
          onClick={onClose}
          className={m3eButton({ variant: 'tonal', size: 'sm', className: 'px-3 py-1 text-xs' })}
        >
          关闭
        </button>
      </div>
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label="搜索命令、大纲和书籍"
        aria-describedby={hintId}
        aria-controls={listId}
        aria-expanded={results.length > 0}
        aria-autocomplete="list"
        aria-activedescendant={activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        autoComplete="off"
        value={query}
        onChange={event => {
          setQuery(event.target.value);
          setIndex(0);
        }}
        onKeyDown={onKeyDown}
        className="w-full rounded-full border border-m3e-outline-variant bg-m3e-container-low px-4 py-2 text-sm text-m3e-on-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-m3e-primary"
      />
      <p id={hintId} className="py-2 text-xs text-m3e-on-surface-variant">
        <kbd>&gt;</kbd> 命令 · <kbd>#</kbd> 大纲 · <kbd>@</kbd> 书籍
      </p>
      <ul
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label="搜索结果"
        hidden={!results.length}
        className="max-h-[48vh] space-y-0.5 overflow-y-auto overscroll-contain"
      >
        {results.map((entry, position) => (
          <li
            key={entry.id}
            id={`${listId}-${position}`}
            role="option"
            aria-selected={position === activeIndex}
            onMouseDown={event => event.preventDefault()}
            onClick={() => {
              if (query === deferredQuery) void activate(entry);
            }}
            className={cn(
              'flex cursor-pointer items-center justify-between gap-3 rounded-m3e-md px-3.5 py-2 text-sm transition-colors',
              position === activeIndex
                ? 'bg-m3e-primary-container text-m3e-on-primary-container font-medium'
                : 'text-m3e-on-surface hover:bg-m3e-state-hover',
            )}
          >
            <span className="min-w-0 truncate">{entry.label}</span>
            <span className="shrink-0 text-xs" aria-hidden="true">
              {KIND_LABEL[entry.kind]}
            </span>
          </li>
        ))}
      </ul>
      {!results.length && query === deferredQuery ? (
        <p role="status" className="px-3 py-4 text-sm text-m3e-on-surface-variant">
          没有匹配结果
        </p>
      ) : null}
    </ModalShell>
  );
}
