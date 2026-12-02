import type { BookFormat, BookMetadata } from '@/types/reader';

const COVER_TONES = [
  '[--cover-paper:color-mix(in_srgb,var(--m3e-surface)_60%,var(--m3e-primary-container))] [--cover-accent:var(--m3e-primary)]',
  '[--cover-paper:color-mix(in_srgb,var(--m3e-surface)_60%,var(--m3e-secondary-container))] [--cover-accent:var(--m3e-on-secondary-container)]',
  '[--cover-paper:color-mix(in_srgb,var(--m3e-surface)_60%,var(--m3e-tertiary-container))] [--cover-accent:var(--m3e-on-tertiary-container)]',
  '[--cover-paper:color-mix(in_srgb,var(--m3e-surface)_88%,var(--m3e-primary))] [--cover-accent:var(--m3e-primary)]',
  '[--cover-paper:color-mix(in_srgb,var(--m3e-surface-container-lowest)_50%,var(--m3e-surface-container-high))] [--cover-accent:var(--m3e-on-surface-variant)]',
  '[--cover-paper:color-mix(in_srgb,var(--m3e-surface)_87%,var(--m3e-on-tertiary-container))] [--cover-accent:var(--m3e-on-tertiary-container)]',
] as const;

export const BOOK_FORMAT_LABELS: Record<BookFormat, string> = {
  markdown: 'MD',
  epub: 'EPUB',
  txt: 'TXT',
  html: 'HTML',
};

interface BookCoverStyle {
  tone: (typeof COVER_TONES)[number];
  catalogMark: string;
  formatLabel: string;
}

export function getBookCoverStyle(
  book: Pick<BookMetadata, 'title' | 'format'> & Partial<Pick<BookMetadata, 'id'>>,
): BookCoverStyle {
  let hash = 2166136261;
  for (const char of book.id || book.title) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619);
  const unsigned = hash >>> 0;
  return {
    tone: COVER_TONES[unsigned % COVER_TONES.length],
    catalogMark: unsigned.toString(36).toUpperCase().padStart(4, '0').slice(-4),
    formatLabel: BOOK_FORMAT_LABELS[book.format],
  };
}
