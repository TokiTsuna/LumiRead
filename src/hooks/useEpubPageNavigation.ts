// Compatibility entry point for existing EPUB callers and tests.
export { usePageNavigation as useEpubPageNavigation } from '@/hooks/usePageNavigation';
export type {
  PageMetrics as EpubPageMetrics,
  UsePageNavigationOptions as UseEpubPageNavigationOptions,
  UsePageNavigationResult as UseEpubPageNavigationResult,
} from '@/hooks/usePageNavigation';
