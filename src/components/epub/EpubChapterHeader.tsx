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
      className="mx-auto mb-8 pb-3 border-b border-current/10 flex items-center justify-between text-xs opacity-60 font-mono select-none"
      style={{ maxWidth: maxWidth >= 1400 ? '100%' : `${maxWidth}px` }}
    >
      <span className="truncate">{title || 'Chapter'}</span>
      <span>
        {current} / {total} 节
      </span>
    </div>
  );
};
