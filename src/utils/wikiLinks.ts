import type { BookMetadata } from '@/types/reader';

/** Shared normalization for rendered headings and WikiLink anchors. */
export function normalizeHeadingSlug(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, '-');
}

/** Compare WikiLink file references without paths or supported document extensions. */
export function normalizeWikiDocName(name: string): string {
  const basename = name.trim().split(/[\\/]/).pop() ?? '';
  return basename.replace(/\.(md|markdown|txt|epub)$/i, '').toLowerCase();
}

/** Resolve strong book identities before accepting an unambiguous fuzzy match. */
export function findBestWikiTargetBook(
  books: readonly BookMetadata[],
  targetDoc: string,
): BookMetadata | undefined {
  const targetTitle = targetDoc.trim().toLowerCase();
  const targetName = normalizeWikiDocName(targetDoc);
  if (!targetName) return undefined;
  const exactTitle = books.find(book => book.title.trim().toLowerCase() === targetTitle);
  if (exactTitle) return exactTitle;

  const candidates = books.map(book => ({
    book,
    names: [normalizeWikiDocName(book.title), normalizeWikiDocName(book.sourcePath ?? '')],
  }));
  const exactFilename = candidates.find(({ names }) => names.includes(targetName));
  if (exactFilename) return exactFilename.book;

  const escaped = targetName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Both boundaries matter: "Go" in "Learning Go" is stronger than "Good".
  const boundary = new RegExp(`(?:^|[^\\p{L}\\p{N}_])${escaped}(?=$|[^\\p{L}\\p{N}_])`, 'u');
  const boundaryMatch = candidates.find(({ names }) => names.some(name => boundary.test(name)));
  if (boundaryMatch) return boundaryMatch.book;

  const fuzzyMatches = candidates.filter(({ names }) =>
    names.some(name => name.includes(targetName)),
  );
  return fuzzyMatches.length === 1 ? fuzzyMatches[0].book : undefined;
}

/** Match heading slugs before falling back to undecorated heading text. */
export function findMarkdownHeading(content: HTMLElement, title: string): HTMLElement | null {
  const css = content.ownerDocument.defaultView?.CSS;
  const slug = normalizeHeadingSlug(title);
  const slugMatch = css?.escape
    ? content.querySelector<HTMLElement>(`[data-heading-slug="${css.escape(slug)}"]`)
    : Array.from(content.querySelectorAll<HTMLElement>('[data-heading-slug]')).find(
        heading => heading.dataset.headingSlug === slug,
      );
  if (slugMatch) return slugMatch;

  return (
    Array.from(content.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')).find(heading => {
      const text = heading.querySelector('.heading-text')?.textContent ?? heading.textContent ?? '';
      return text.trim().toLowerCase() === title.trim().toLowerCase();
    }) ?? null
  );
}
