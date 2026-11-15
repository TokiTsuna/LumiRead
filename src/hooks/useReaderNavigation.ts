import { useCallback, useLayoutEffect, useRef, useState } from 'react';

interface ReaderNavigationOptions {
  bookId?: string;
  chapterIndex: number;
  contentReady: boolean;
}

interface NavigationRequest {
  id: number;
  bookId?: string;
  fromChapter: number;
  targetChapter: number;
  action(): void;
}

/** Run once after the matching Viewer commit, allowing child layout effects to decorate its text. */
export function useReaderNavigation({
  bookId,
  chapterIndex,
  contentReady,
}: ReaderNavigationOptions): {
  navigate(action: () => void, targetChapter?: number): void;
  cancel(): void;
} {
  const sequence = useRef(0);
  const [request, setRequest] = useState<NavigationRequest | null>(null);
  const navigate = useCallback(
    (action: () => void, targetChapter = chapterIndex) => {
      setRequest({
        id: ++sequence.current,
        bookId,
        fromChapter: chapterIndex,
        targetChapter,
        action,
      });
    },
    [bookId, chapterIndex],
  );
  const cancel = useCallback(() => {
    sequence.current++;
    setRequest(null);
  }, []);

  useLayoutEffect(() => {
    if (!request || request.id !== sequence.current) return;
    if (
      request.bookId !== bookId ||
      (chapterIndex !== request.fromChapter && chapterIndex !== request.targetChapter)
    ) {
      sequence.current++;
      return;
    }
    if (!contentReady || chapterIndex !== request.targetChapter) return;
    let cancelled = false;
    const frame = requestAnimationFrame(() => {
      if (cancelled || sequence.current !== request.id) return;
      sequence.current++;
      request.action();
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [request, bookId, chapterIndex, contentReady]);

  return { navigate, cancel };
}
