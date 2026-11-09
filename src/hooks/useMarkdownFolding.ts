import { useCallback, useEffect, useRef } from 'react';
import type { RefObject } from 'react';

export interface UseMarkdownFoldingOptions {
  contentRef: RefObject<HTMLElement | null>;
  resetKey?: string | number;
}

export interface UseMarkdownFoldingResult {
  applyFoldToHeading(headingEl: HTMLElement, isFolded: boolean): void;
  restoreFoldAndTaskState(): void;
  toggleFold(headingEl: HTMLElement): void;
}

/**
 * useMarkdownFolding
 *
 * Owns the folded-section state for the Markdown viewer. Folding hides all
 * sibling elements until the next heading of equal or higher level; unfolding
 * reveals those siblings while preserving independently folded sub-headings.
 */
export function useMarkdownFolding(options: UseMarkdownFoldingOptions): UseMarkdownFoldingResult {
  const { contentRef, resetKey } = options;
  const foldedSectionsRef = useRef<Map<string, boolean>>(new Map());

  // Clear fold state when the active book changes.
  useEffect(() => {
    foldedSectionsRef.current.clear();
  }, [resetKey]);

  const applyFoldToHeading = useCallback((headingEl: HTMLElement, isFolded: boolean) => {
    const levelMatch = headingEl.tagName.match(/^H([1-6])$/i);
    const level = levelMatch ? parseInt(levelMatch[1], 10) : 1;

    if (isFolded) {
      // When folding, hide all descendant content until the next heading of equal or higher level
      let sibling = headingEl.nextElementSibling as HTMLElement | null;
      while (sibling) {
        const sibLevelMatch = sibling.tagName.match(/^H([1-6])$/i);
        if (sibLevelMatch) {
          const sibLevel = parseInt(sibLevelMatch[1], 10);
          if (sibLevel <= level) {
            break; // Stop at next heading of equal or higher level
          }
        }
        sibling.style.display = 'none';
        sibling = sibling.nextElementSibling as HTMLElement | null;
      }
    } else {
      // When unfolding, reveal siblings, but respect the independent fold state of nested sub-headings
      let sibling = headingEl.nextElementSibling as HTMLElement | null;
      let skipUntilLevel: number | null = null;

      while (sibling) {
        const sibLevelMatch = sibling.tagName.match(/^H([1-6])$/i);
        if (sibLevelMatch) {
          const sibLevel = parseInt(sibLevelMatch[1], 10);
          if (sibLevel <= level) {
            break; // Stop at next heading of equal or higher level
          }

          // If we were skipping hidden children of a folded sub-heading, check if this heading exits that scope
          if (skipUntilLevel !== null && sibLevel <= skipUntilLevel) {
            skipUntilLevel = null;
          }

          if (skipUntilLevel === null) {
            sibling.style.display = '';
            const isSubFolded =
              sibling.getAttribute('data-section-folded') === 'true' ||
              foldedSectionsRef.current.get(sibling.id) === true;
            if (isSubFolded) {
              skipUntilLevel = sibLevel;
            }
          } else {
            sibling.style.display = 'none';
          }
        } else {
          if (skipUntilLevel === null) {
            sibling.style.display = '';
          } else {
            sibling.style.display = 'none';
          }
        }

        sibling = sibling.nextElementSibling as HTMLElement | null;
      }
    }

    headingEl.setAttribute('data-section-folded', isFolded ? 'true' : 'false');
    // Expose the fold state to assistive technology (F-D04-N02): the button
    // lives inside the heading and starts as aria-expanded="true" in the
    // markdownParser heading renderer; folded sections report "false".
    const foldButton = headingEl.querySelector('.heading-fold-btn');
    foldButton?.setAttribute('aria-expanded', isFolded ? 'false' : 'true');
    // The fold indicator is the .fold-icon svg rendered inside .heading-fold-btn
    // by the markdownParser heading renderer (M7: the previous
    // .heading-fold-indicator selector never matched any real element).
    const foldIcon = headingEl.querySelector('.fold-icon');
    if (isFolded) {
      foldIcon?.classList.add('-rotate-90', 'text-swiss-red', 'opacity-100');
      headingEl.classList.add('bg-swiss-red/5', 'rounded-sm');
    } else {
      foldIcon?.classList.remove('-rotate-90', 'text-swiss-red', 'opacity-100');
      headingEl.classList.remove('bg-swiss-red/5', 'rounded-sm');
    }
  }, []);

  // Restore folded heading states after content changes. Task checkbox
  // restoration is owned by useMarkdownTaskList.
  const restoreFoldAndTaskState = useCallback(() => {
    if (!contentRef.current) return;

    if (foldedSectionsRef.current.size > 0) {
      const headings = Array.from(
        contentRef.current.querySelectorAll<HTMLElement>('.reader-heading'),
      );
      headings.forEach(headingEl => {
        if (foldedSectionsRef.current.get(headingEl.id) === true) {
          applyFoldToHeading(headingEl, true);
        }
      });
    }
  }, [applyFoldToHeading, contentRef]);

  const toggleFold = useCallback(
    (headingEl: HTMLElement) => {
      const isCurrentlyFolded = headingEl.getAttribute('data-section-folded') === 'true';
      const nextFoldState = !isCurrentlyFolded;
      foldedSectionsRef.current.set(headingEl.id, nextFoldState);
      applyFoldToHeading(headingEl, nextFoldState);
    },
    [applyFoldToHeading],
  );

  return {
    applyFoldToHeading,
    restoreFoldAndTaskState,
    toggleFold,
  };
}
