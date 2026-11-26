import { useState, type ReactNode } from 'react';
import { coverUrlSchema } from '@/schemas/reader';
import type { BookMetadata } from '@/types/reader';

interface BookCoverProps {
  book: Pick<BookMetadata, 'title' | 'format' | 'coverUrl' | 'readingProgress'>;
}

export function BookCover({ book }: BookCoverProps): ReactNode {
  const [brokenCover, setBrokenCover] = useState<string>();
  const cover =
    book.coverUrl !== brokenCover && coverUrlSchema.safeParse(book.coverUrl).success
      ? book.coverUrl
      : undefined;
  const [initial = '?'] = book.title.trim();
  const format = book.format === 'markdown' ? 'MD' : book.format.toUpperCase();
  return (
    <span
      aria-hidden="true"
      className="relative block aspect-[9/13] w-full overflow-hidden rounded-m3e-sm border border-m3e-outline-variant/60 bg-m3e-container-high text-m3e-on-surface [container-type:inline-size]"
    >
      {cover ? (
        <img
          src={cover}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-contain"
          onError={() => setBrokenCover(cover)}
        />
      ) : (
        <span className="grid size-full place-items-center bg-m3e-container-default">
          <span className="absolute inset-y-0 left-0 w-[5%] bg-m3e-primary" />
          <span className="select-none text-[clamp(1rem,45cqw,6rem)] font-black leading-none tracking-tighter">
            {initial.toUpperCase()}
          </span>
        </span>
      )}
      <span className="theme-surface absolute bottom-1.5 right-1.5 rounded-full border border-m3e-outline-variant/75 px-1.5 font-mono text-[9px] font-bold leading-4">
        {format}
      </span>
      <progress
        max={100}
        value={book.readingProgress}
        className="absolute inset-x-0 bottom-0 block h-0.5 w-full appearance-none border-0 bg-transparent [&::-moz-progress-bar]:bg-m3e-primary [&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:bg-m3e-primary"
      />
    </span>
  );
}
