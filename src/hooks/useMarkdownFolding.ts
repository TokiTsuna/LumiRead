import { useCallback, useLayoutEffect } from 'react';
import type { RefObject } from 'react';
import { useMarkdownBookState } from '@/hooks/useMarkdownBookState';
import { registerHeadingUnfolder } from '@/utils/readerNavigation';
import { dispatchReaderLayoutChange } from '@/utils/readerScroll';

function isHeadingId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function setFoldVisibility(element: HTMLElement, hidden: boolean): void {
  element.style.display = hidden ? 'none' : '';
  element.toggleAttribute('data-reader-fold-hidden', hidden);
}

export interface UseMarkdownFoldingOptions {
  contentRef: RefObject<HTMLElement | null>;
  resetKey?: string | number;
  contentVersion?: string | number;
}

export interface UseMarkdownFoldingResult {
  applyFoldToHeading(headingEl: HTMLElement, isFolded: boolean): void;
  restoreFoldState(): void;
  toggleFold(headingEl: HTMLElement): void;
  unfoldHeadings(headingIds: string[]): void;
}

/**
 * useMarkdownFolding
 *
 * Owns the folded-section state for the Markdown viewer. Folding hides all
 * sibling elements until the next heading of equal or higher level; unfolding
 * reveals those siblings while preserving independently folded sub-headings.
 */
export function useMarkdownFolding(options: UseMarkdownFoldingOptions): UseMarkdownFoldingResult {
  const { contentRef, resetKey, contentVersion } = options;
  const { getState: getFoldedSections, persistState } = useMarkdownBookState(
    'folds',
    resetKey,
    isHeadingId,
  );

  const applyFoldToHeading = useCallback(
    (headingEl: HTMLElement, isFolded: boolean) => {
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
          setFoldVisibility(sibling, true);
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
              setFoldVisibility(sibling, false);
              const isSubFolded =
                sibling.getAttribute('data-section-folded') === 'true' ||
                getFoldedSections().get(sibling.id) === true;
              if (isSubFolded) {
                skipUntilLevel = sibLevel;
              }
            } else {
              setFoldVisibility(sibling, true);
            }
          } else {
            if (skipUntilLevel === null) {
              setFoldVisibility(sibling, false);
            } else {
              setFoldVisibility(sibling, true);
            }
          }

          sibling = sibling.nextElementSibling as HTMLElement | null;
        }
      }

      headingEl.setAttribute('data-section-folded', isFolded ? 'true' : 'false');
      // Assistive technology must receive the same state as the visible content.
      const foldButton = headingEl.querySelector('.heading-fold-btn');
      foldButton?.setAttribute('aria-expanded', isFolded ? 'false' : 'true');
      // Keep the parser's fold indicator in sync with navigation-driven changes too.
      const foldIcon = headingEl.querySelector('.fold-icon');
      if (isFolded) {
        foldIcon?.classList.add('-rotate-90', 'text-m3e-primary', 'opacity-100');
        headingEl.classList.add('bg-m3e-primary/10', 'rounded-m3e-sm');
      } else {
        foldIcon?.classList.remove('-rotate-90', 'text-m3e-primary', 'opacity-100');
        headingEl.classList.remove('bg-m3e-primary/10', 'rounded-m3e-sm');
      }
      dispatchReaderLayoutChange(headingEl);
    },
    [getFoldedSections],
  );

  // Initialize only when a base body mounts or its owning book changes.
  const restoreFoldState = useCallback(() => {
    const content = contentRef.current;
    if (!content) return;

    const foldedSections = getFoldedSections();
    if (foldedSections.size === 0 && !content.querySelector('[data-section-folded="true"]')) return;

    const headings = Array.from(content.querySelectorAll<HTMLElement>('.reader-heading'));
    // Restore children first so a parent respects their current persisted state,
    // including when identical body HTML is reused by a different book.
    headings.reverse().forEach(headingEl => {
      const isFolded = foldedSections.get(headingEl.id) === true;
      if (isFolded || headingEl.dataset.sectionFolded === 'true') {
        applyFoldToHeading(headingEl, isFolded);
      }
    });
  }, [applyFoldToHeading, contentRef, getFoldedSections]);

  const toggleFold = useCallback(
    (headingEl: HTMLElement) => {
      const isCurrentlyFolded = headingEl.getAttribute('data-section-folded') === 'true';
      const nextFoldState = !isCurrentlyFolded;
      const foldedSections = getFoldedSections();
      if (nextFoldState) foldedSections.set(headingEl.id, true);
      else foldedSections.delete(headingEl.id);
      persistState();
      applyFoldToHeading(headingEl, nextFoldState);
    },
    [applyFoldToHeading, getFoldedSections, persistState],
  );

  const unfoldHeadings = useCallback(
    (headingIds: string[]): void => {
      const content = contentRef.current;
      if (!content) return;
      const ids = new Set(headingIds);
      const headings = Array.from(content.querySelectorAll<HTMLElement>('.reader-heading')).filter(
        heading => ids.has(heading.id),
      );
      if (headings.length === 0) return;

      const foldedSections = getFoldedSections();
      headings.forEach(heading => foldedSections.delete(heading.id));
      persistState();
      // Inner headings clear their DOM fold flags before parents reveal siblings;
      // otherwise the parent would preserve an already-unfolded child's stale flag.
      headings.reverse().forEach(heading => applyFoldToHeading(heading, false));
    },
    [applyFoldToHeading, contentRef, getFoldedSections, persistState],
  );

  // Rebind only when the content root or its owning book can change.
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (content) return registerHeadingUnfolder(content, unfoldHeadings);
  }, [contentRef, contentVersion, unfoldHeadings]);

  return {
    applyFoldToHeading,
    restoreFoldState,
    toggleFold,
    unfoldHeadings,
  };
}
