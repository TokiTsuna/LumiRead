import { useOptionalReaderSelector } from '@/hooks/useReader';
import { useUIActions, useUISelector } from '@/hooks/useUI';

export function useSidebarVisibility(): {
  isSidebarOpen: boolean;
  setIsSidebarOpen: ReturnType<typeof useUIActions>['setIsSidebarOpen'];
} {
  const onShelf = useOptionalReaderSelector(state => !state.currentBook);
  const isSidebarOpen = useUISelector(state =>
    onShelf
      ? !state.isZenMode && (state.isShelfSidebarOpen ?? state.isSidebarOpen)
      : state.isSidebarOpen,
  );
  const { setIsSidebarOpen } = useUIActions();
  return {
    isSidebarOpen,
    setIsSidebarOpen: open => {
      if (onShelf) setIsSidebarOpen(open, true);
      else setIsSidebarOpen(open);
    },
  };
}
