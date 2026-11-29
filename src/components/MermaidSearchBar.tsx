import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { m3eIconButton } from '@/components/ui/m3e';

interface MermaidSearchBarProps {
  inputId: string;
  query: string;
  index: number;
  count: number;
  onChange(query: string): void;
  onStep(direction: number): void;
  onClose(): void;
}

const BUTTON = m3eIconButton({ variant: 'standard', size: 'sm' });

export function MermaidSearchBar({
  inputId,
  query,
  index,
  count,
  onChange,
  onStep,
  onClose,
}: MermaidSearchBarProps): ReactNode {
  const inputRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);
  return (
    <div
      id={`${inputId}-panel`}
      role="search"
      aria-label="在 Mermaid 图表中搜索"
      className="absolute right-3 top-3 z-10 flex max-w-[calc(100%-1.5rem)] items-center gap-0.5 rounded-m3e-md border border-m3e-outline-variant bg-m3e-container-high px-2 py-1 shadow-m3e-2"
    >
      <Search aria-hidden="true" className="size-4 shrink-0 text-m3e-on-surface-variant" />
      <input
        id={inputId}
        ref={inputRef}
        value={query}
        onChange={event => onChange(event.currentTarget.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          onStep(event.shiftKey ? -1 : 1);
        }}
        aria-label="搜索图表节点"
        placeholder="搜索节点"
        className="w-40 min-w-0 rounded-m3e-xs bg-transparent px-2 py-1 text-sm focus-visible:outline-m3e-primary"
      />
      <output
        aria-label="匹配项"
        className="min-w-11 whitespace-nowrap text-center font-mono text-xs text-m3e-on-surface-variant"
      >
        {count ? index + 1 : 0} / {count}
      </output>
      <button
        type="button"
        className={BUTTON}
        aria-label="上一个匹配项"
        title="上一个匹配项 (Shift+Enter)"
        disabled={!count}
        onClick={() => onStep(-1)}
      >
        <ChevronUp aria-hidden="true" className="size-4" />
      </button>
      <button
        type="button"
        className={BUTTON}
        aria-label="下一个匹配项"
        title="下一个匹配项 (Enter)"
        disabled={!count}
        onClick={() => onStep(1)}
      >
        <ChevronDown aria-hidden="true" className="size-4" />
      </button>
      <button type="button" className={BUTTON} aria-label="关闭节点搜索" onClick={onClose}>
        <X aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}
