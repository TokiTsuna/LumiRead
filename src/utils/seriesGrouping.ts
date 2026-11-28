import type { BookMetadata } from '@/types/reader';
import { deriveReadingStatus, normalizeLibraryText } from '@/utils/libraryFilter';

export interface SeriesGroup {
  key: string;
  name: string;
  books: BookMetadata[];
  finishedCount: number;
  totalCount: number;
  averageProgress: number;
}

export type ShelfEntry =
  { kind: 'series'; group: SeriesGroup } | { kind: 'book'; book: BookMetadata };

const titleCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function parseSeriesNumber(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : undefined;
  }
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

export function extractFrontmatterSeries(frontmatter: Record<string, unknown> | null | undefined): {
  series?: string;
  seriesIndex?: number;
} {
  if (!frontmatter) return {};
  const rawSeries = typeof frontmatter.series === 'string' ? frontmatter.series.trim() : '';
  const series = rawSeries ? rawSeries.slice(0, 120) : undefined;
  const seriesIndex = parseSeriesNumber(
    frontmatter.seriesIndex ?? frontmatter.series_index ?? frontmatter.volume ?? frontmatter.vol,
  );
  return {
    ...(series ? { series } : {}),
    ...(seriesIndex !== undefined ? { seriesIndex } : {}),
  };
}

function compareSeriesBooks(a: BookMetadata, b: BookMetadata): number {
  const hasA = a.seriesIndex !== undefined && Number.isFinite(a.seriesIndex);
  const hasB = b.seriesIndex !== undefined && Number.isFinite(b.seriesIndex);
  if (hasA && hasB && a.seriesIndex !== b.seriesIndex) {
    return a.seriesIndex! - b.seriesIndex!;
  }
  if (hasA !== hasB) return hasA ? -1 : 1;
  return titleCollator.compare(a.title, b.title);
}

export function groupBooksBySeries(books: readonly BookMetadata[]): ShelfEntry[] {
  const buckets = new Map<string, { name: string; books: BookMetadata[] }>();
  const entries: ShelfEntry[] = [];

  for (const book of books) {
    const trimmedSeries = book.series?.trim() ?? '';
    if (!trimmedSeries) {
      entries.push({ kind: 'book', book });
      continue;
    }
    const key = normalizeLibraryText(trimmedSeries);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { name: trimmedSeries, books: [] };
      buckets.set(key, bucket);
      entries.push({
        kind: 'series',
        group: {
          key,
          name: bucket.name,
          books: bucket.books,
          finishedCount: 0,
          totalCount: 0,
          averageProgress: 0,
        },
      });
    }
    bucket.books.push(book);
  }

  for (const entry of entries) {
    if (entry.kind !== 'series') continue;
    const sorted = [...entry.group.books].sort(compareSeriesBooks);
    const totalCount = sorted.length;
    const finishedCount = sorted.filter(book => deriveReadingStatus(book) === 'finished').length;
    const progressSum = sorted.reduce(
      (sum, book) => sum + Math.min(100, Math.max(0, book.readingProgress)),
      0,
    );
    entry.group = {
      ...entry.group,
      books: sorted,
      finishedCount,
      totalCount,
      averageProgress: totalCount > 0 ? Math.round(progressSum / totalCount) : 0,
    };
  }

  return entries;
}

export function formatSeriesProgressLabel(
  group: Pick<SeriesGroup, 'finishedCount' | 'totalCount'>,
): string {
  return `本系列进度 ${group.finishedCount} / ${group.totalCount} 册`;
}

export function formatSeriesVolumeBadge(
  book: Pick<BookMetadata, 'series' | 'seriesIndex'>,
): string | null {
  const series = book.series?.trim();
  if (!series) return null;
  return book.seriesIndex !== undefined ? `${series} #${book.seriesIndex}` : series;
}
