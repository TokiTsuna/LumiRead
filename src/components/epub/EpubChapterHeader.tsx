import React from 'react';

export interface EpubChapterHeaderProps {
  title: string;
  current: number;
  total: number;
  maxWidth: number;
}

/**
 * EpubChapterHeader
 *
 * Renders the current chapter title and a `current / total` chapter meta line
 * above the EPUB content body.
 */
export const EpubChapterHeader: React.FC<EpubChapterHeaderProps> = ({
  title,
  current,
  total,
  maxWidth,
}) => {
  return (
    <div
      className="mx-auto mb-8 pb-3 border-b border-m3e-outline-variant/55 flex items-center justify-between gap-3 text-xs text-m3e-on-surface-variant font-mono select-none"
      style={{ maxWidth: maxWidth >= 1400 ? '100%' : `${maxWidth}px` }}
    >
      <span className="truncate font-medium">{title || 'Chapter'}</span>
      <span className="shrink-0 rounded-full bg-m3e-container-high px-2.5 py-0.5 text-[11px] font-semibold text-m3e-on-surface-variant tabular-nums">
        {current} / {total} 节
      </span>
    </div>
  );
};
