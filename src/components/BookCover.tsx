import { useState, type ReactElement } from 'react';
import { cn } from '@/components/ui/m3e';
import { coverUrlSchema } from '@/schemas/reader';
import type { BookFormat, BookMetadata } from '@/types/reader';
import { getBookCoverStyle } from '@/utils/bookCoverStyle';

interface BookCoverProps {
  book: Pick<BookMetadata, 'title' | 'format'> &
    Partial<
      Pick<BookMetadata, 'id' | 'author' | 'tags' | 'wordCount' | 'coverUrl' | 'readingProgress'>
    >;
  size?: 'sm' | 'md';
}

const SPINE =
  'after:pointer-events-none after:absolute after:inset-y-0 after:left-0 after:w-[10%] after:bg-gradient-to-r after:from-m3e-on-surface/20 after:via-m3e-surface/15 after:to-transparent';

const COVER_EDITION: Record<BookFormat, string> = {
  markdown: '',
  epub: 'EPUB',
  txt: 'TXT',
  html: 'WEB · HTML',
};

export function BookCover({ book, size = 'md' }: BookCoverProps): ReactElement {
  const [brokenCover, setBrokenCover] = useState<string>();
  const { coverUrl, format, title, author, tags, wordCount } = book;
  const cover = coverUrl !== brokenCover ? coverUrlSchema.safeParse(coverUrl).data : undefined;
  const { tone, catalogMark, formatLabel } = getBookCoverStyle(book);
  const note =
    format === 'markdown'
      ? [author, tags?.[0], wordCount ? `${wordCount.toLocaleString('zh-CN')} 字` : undefined]
          .filter(Boolean)
          .join(' · ')
      : author;
  const serif = format === 'epub' || format === 'txt';

  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative block aspect-[9/13] w-full overflow-hidden rounded-[4px] bg-m3e-container-high [container-type:inline-size]',
        (cover || format === 'epub') && SPINE,
      )}
    >
      {cover ? (
        <img
          src={cover}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover"
          onError={() => setBrokenCover(cover)}
        />
      ) : (
        <span
          data-generated-cover=""
          className={cn(
            tone,
            'relative flex size-full flex-col justify-between gap-[5cqw] overflow-hidden bg-[var(--cover-paper)] px-[11cqw] py-[12cqw] text-m3e-on-surface',
            format === 'markdown' && 'border-l-[4cqw] border-[var(--cover-accent)] pl-[9cqw]',
            format === 'txt' &&
              'before:pointer-events-none before:absolute before:inset-[6%] before:border before:border-m3e-outline',
            format === 'html' && 'border-t-[4cqw] border-[var(--cover-accent)] pt-[8cqw]',
          )}
        >
          <span className="flex justify-between gap-[3cqw] font-mono text-[length:8cqw] font-bold leading-none text-m3e-on-surface">
            {format === 'markdown' ? <span>{formatLabel}</span> : null}
            {size === 'md' && format === 'markdown' ? <span>{catalogMark}</span> : null}
          </span>
          <span>
            <span
              className={cn(
                'break-words font-black tracking-tight',
                serif && 'font-serif font-bold',
                size === 'sm'
                  ? 'line-clamp-2 text-[length:15cqw]'
                  : 'line-clamp-3 text-[length:13cqw]',
                'leading-[1.12]',
              )}
            >
              {title}
            </span>
            {format === 'markdown' && size === 'md' ? (
              <span className="mt-[6cqw] block h-px w-[24%] bg-[var(--cover-accent)]" />
            ) : null}
          </span>
          <span className="block truncate font-mono text-[length:7.5cqw] font-semibold leading-tight">
            {size === 'md' && note ? (
              <span className="line-clamp-2 whitespace-normal break-words">{note}</span>
            ) : null}
            {COVER_EDITION[format]}
          </span>
        </span>
      )}
      <span className="pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-inset ring-m3e-on-surface/15" />
    </span>
  );
}
