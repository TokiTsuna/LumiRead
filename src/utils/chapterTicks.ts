import type { EpubChapter, TocItem } from '@/types/reader';
import { getEpubChapterWeight } from '@/utils/htmlUtils';

export interface ChapterTick {
  positionPercent: number;
  title: string;
}

export interface ComputeChapterTicksOptions {
  bookId?: string;
  getChapterWeight?: (chapter: EpubChapter, index: number) => number;
}

/**
 * EPUB 的 totalLength 与滚动进度共用各章纯文本长度口径（空章按 1 计）。
 * 没有可用总长度时按章节数均分；Markdown/TXT 只使用传入的顶层 TOC。
 */
export function computeChapterTicks(
  chaptersOrToc: readonly EpubChapter[] | readonly TocItem[],
  totalLength: number,
  options?: ComputeChapterTicksOptions,
): ChapterTick[] {
  const ticks: ChapterTick[] = [];
  const weighted = Number.isFinite(totalLength) && totalLength > 0;
  let accumulated = 0;
  let previousPosition = 0;

  for (const [index, item] of chaptersOrToc.entries()) {
    const positionPercent =
      'htmlContent' in item && weighted
        ? Math.min(100, (accumulated / totalLength) * 100)
        : (index / chaptersOrToc.length) * 100;
    if (positionPercent - previousPosition >= 1.5 && 100 - positionPercent >= 1.5) {
      ticks.push({ positionPercent, title: item.title });
      previousPosition = positionPercent;
    }
    if ('htmlContent' in item && weighted) {
      const rawWeight = options?.getChapterWeight
        ? options.getChapterWeight(item, index)
        : getEpubChapterWeight(item, options?.bookId);
      accumulated += Number.isFinite(rawWeight) ? Math.max(1, rawWeight) : 1;
    }
  }

  return ticks;
}
