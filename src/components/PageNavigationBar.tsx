import type { ReactNode } from 'react';
import { ChevronsLeft, ChevronsRight } from 'lucide-react';
import { cn } from '@/components/ui/m3e';
import type { PageNavigationController } from '@/hooks/usePageNavigation';
import { useStoreSelector } from '@/state/createStore';

export interface PageNavigationControls {
  currentPage: number;
  pageCount: number;
  onPrevPage(): void;
  onNextPage(): void;
}

interface PageNavigationBarProps extends PageNavigationControls {
  testIdPrefix?: string;
}

const PAGE_BUTTON_CLASS =
  'inline-flex items-center gap-1.5 px-3.5 md:enabled:active:px-[18px] py-1.5 text-[11px] font-medium text-m3e-on-surface transition-[border-radius,background-color,color,transform,padding] duration-m3e-spatial-fast ease-m3e-spatial-fast enabled:hover:bg-m3e-secondary-container enabled:hover:text-m3e-on-secondary-container active:scale-95 enabled:cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed';

export function PageNavigationBar({
  currentPage,
  pageCount,
  onPrevPage,
  onNextPage,
  testIdPrefix,
}: PageNavigationBarProps): ReactNode {
  return (
    <nav
      data-print-hide
      aria-label="分页导航"
      className="shrink-0 flex items-center justify-center py-3 select-none"
      data-testid={testIdPrefix ? `${testIdPrefix}-controls` : undefined}
    >
      <div className="inline-flex items-center gap-0.5 rounded-full border border-m3e-outline-variant/70 bg-m3e-container-low p-1 shadow-m3e-1">
        <button
          type="button"
          aria-label="上一页"
          data-testid={testIdPrefix ? `${testIdPrefix}-prev` : undefined}
          disabled={currentPage <= 0}
          onClick={onPrevPage}
          className={cn(PAGE_BUTTON_CLASS, 'rounded-l-full rounded-r-m3e-xs active:rounded-m3e-md')}
        >
          <ChevronsLeft aria-hidden="true" className="size-3.5" />
          <span>上一页</span>
        </button>
        <span
          className="rounded-m3e-xs bg-m3e-container-high/80 px-3.5 py-1 font-mono text-[11px] font-medium tabular-nums text-m3e-on-surface"
          data-testid={testIdPrefix ? `${testIdPrefix}-indicator` : undefined}
          aria-live="polite"
        >
          第 {currentPage + 1} / {pageCount} 页
        </span>
        <button
          type="button"
          aria-label="下一页"
          data-testid={testIdPrefix ? `${testIdPrefix}-next` : undefined}
          disabled={currentPage >= pageCount - 1}
          onClick={onNextPage}
          className={cn(PAGE_BUTTON_CLASS, 'rounded-r-full rounded-l-m3e-xs active:rounded-m3e-md')}
        >
          <span>下一页</span>
          <ChevronsRight aria-hidden="true" className="size-3.5" />
        </button>
      </div>
    </nav>
  );
}

export function ReaderPageNavigationBar({
  controller,
  testIdPrefix,
}: {
  controller: PageNavigationController;
  testIdPrefix?: string;
}): ReactNode {
  const { currentPage, pageCount } = useStoreSelector(controller.metrics, state => state);
  return (
    <PageNavigationBar
      currentPage={currentPage}
      pageCount={pageCount}
      onPrevPage={controller.goPrevPage}
      onNextPage={controller.goNextPage}
      testIdPrefix={testIdPrefix}
    />
  );
}
