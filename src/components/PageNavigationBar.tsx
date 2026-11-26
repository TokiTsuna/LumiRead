import type { ReactNode } from 'react';
import { ChevronsLeft, ChevronsRight } from 'lucide-react';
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
  'flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-current/15 text-[11px] font-medium transition-colors enabled:hover:border-current/60 enabled:hover:bg-current/10 enabled:cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed';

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
      className="shrink-0 flex items-center justify-center gap-3 py-3 select-none"
      data-testid={testIdPrefix ? `${testIdPrefix}-controls` : undefined}
    >
      <button
        type="button"
        aria-label="上一页"
        data-testid={testIdPrefix ? `${testIdPrefix}-prev` : undefined}
        disabled={currentPage <= 0}
        onClick={onPrevPage}
        className={PAGE_BUTTON_CLASS}
      >
        <ChevronsLeft aria-hidden="true" className="w-3.5 h-3.5" />
        <span>上一页</span>
      </button>
      <span
        className="font-mono text-[11px] tabular-nums opacity-70"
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
        className={PAGE_BUTTON_CLASS}
      >
        <span>下一页</span>
        <ChevronsRight aria-hidden="true" className="w-3.5 h-3.5" />
      </button>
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
