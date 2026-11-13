import type { Highlight, HighlightRange } from '@/types/reader';

interface LocatedRange extends HighlightRange {
  startOffset: number;
  endOffset: number;
}

export interface HighlightUpdate {
  highlight: Highlight;
  replacedIds: string[];
  duplicate: boolean;
}

function isLocatedRange(range: HighlightRange | undefined): range is LocatedRange {
  return (
    range !== undefined &&
    typeof range.startOffset === 'number' &&
    typeof range.endOffset === 'number' &&
    Number.isFinite(range.startOffset) &&
    Number.isFinite(range.endOffset) &&
    range.startOffset >= 0 &&
    range.endOffset > range.startOffset
  );
}

/** Same interval updates in place; wider selections absorb covered Highlight entries. */
export function planHighlightUpdate(candidate: Highlight, existing: Highlight[]): HighlightUpdate {
  const sameTarget = existing.filter(
    h =>
      h.bookId === candidate.bookId &&
      h.chapterHref === candidate.chapterHref &&
      h.targetId === candidate.targetId,
  );
  const candidateRange = candidate.range;
  const exact = sameTarget.find(h => {
    if (isLocatedRange(candidateRange) && isLocatedRange(h.range)) {
      return (
        candidateRange.startOffset === h.range.startOffset &&
        candidateRange.endOffset === h.range.endOffset
      );
    }
    // Legacy Highlight entries may only have text and an occurrence index.
    return h.text === candidate.text && h.occurrenceIndex === candidate.occurrenceIndex;
  });
  const covered = sameTarget.filter(
    h =>
      h === exact ||
      (isLocatedRange(candidateRange) &&
        isLocatedRange(h.range) &&
        candidateRange.startOffset <= h.range.startOffset &&
        candidateRange.endOffset >= h.range.endOffset),
  );
  // Recoloring without a note preserves annotations. An explicitly empty note
  // clears it; expanding a selection keeps all distinct covered annotations.
  const note =
    candidate.note === undefined
      ? [...new Set(covered.map(h => h.note).filter(Boolean))].join('\n\n') || undefined
      : candidate.note.trim() || undefined;
  const duplicate =
    exact !== undefined &&
    covered.length === 1 &&
    exact.text === candidate.text &&
    exact.color === candidate.color &&
    exact.note === note;
  // A strict ordering also handles rapid updates within the same millisecond.
  const createdAt = sameTarget.reduce(
    (latest, h) => Math.max(latest, h.createdAt + 1),
    candidate.createdAt,
  );
  return {
    highlight: { ...candidate, id: exact?.id ?? candidate.id, note, createdAt },
    replacedIds: covered.map(h => h.id),
    duplicate,
  };
}
