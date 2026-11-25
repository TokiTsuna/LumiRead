import { useCallback } from 'react';
import { selectReaderTocItem, type UseTocNavigationOptions } from '@/utils/tocNavigation';
import type { TocItem } from '@/types/reader';

export { resolveEpubTocJump } from '@/utils/tocNavigation';
export type { EpubTocJump, UseTocNavigationOptions } from '@/utils/tocNavigation';

export function useTocNavigation({
  currentBook,
  epubParseResult,
  currentChapterIndex,
  setCurrentChapterIndex,
  setPendingAnchor,
  setActiveTocId,
  navigation,
}: UseTocNavigationOptions): { selectTocItem(item: TocItem): void } {
  const selectTocItem = useCallback(
    (item: TocItem) =>
      selectReaderTocItem(
        {
          currentBook,
          epubParseResult,
          currentChapterIndex,
          setCurrentChapterIndex,
          setPendingAnchor,
          setActiveTocId,
          navigation,
        },
        item,
      ),
    [
      currentBook,
      epubParseResult,
      currentChapterIndex,
      setCurrentChapterIndex,
      setPendingAnchor,
      setActiveTocId,
      navigation,
    ],
  );
  return { selectTocItem };
}
