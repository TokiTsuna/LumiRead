import { useLayoutEffect } from 'react';
import { useReaderSelector } from '@/hooks/useReader';
import { useUISelector } from '@/hooks/useUI';
import { DEFAULT_M3E_SEED } from '@/schemas/reader';
import { cacheM3eTokens } from '@/utils/m3eThemeOverrides';
import { showToast } from '@/utils/toastBus';

export function useM3eDynamicTheme(): void {
  const enabled = useUISelector(state => state.settings.m3eDynamicEnabled);
  const theme = useUISelector(state => state.settings.theme);
  const seed = useUISelector(state => state.settings.m3eSeed ?? DEFAULT_M3E_SEED);
  const followCover = useUISelector(state => state.settings.m3eFollowCover ?? false);
  const cover = useReaderSelector(state =>
    enabled && followCover && state.currentBook?.format === 'epub'
      ? (state.currentBook.coverUrl ?? state.epubParseResult?.coverBlobUrl)
      : undefined,
  );

  useLayoutEffect(() => {
    if (!enabled) return;
    const request = new AbortController();
    const { signal } = request;
    void import('@/services/m3eDynamicTheme')
      .then(async ({ generateM3eTokens, seedFromEpubCover }) => {
        if (signal.aborted) return;
        const source = followCover ? await seedFromEpubCover(cover, signal) : seed;
        if (signal.aborted) return;
        cacheM3eTokens({ theme, seed, followCover }, generateM3eTokens(source, theme));
      })
      .catch(error => {
        if (signal.aborted) return;
        console.warn('无法生成动态配色', error);
        showToast('动态配色暂不可用');
      });
    return () => request.abort();
  }, [enabled, theme, seed, followCover, cover]);
}
