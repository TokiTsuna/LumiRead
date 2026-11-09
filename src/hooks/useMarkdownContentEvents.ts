import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { BookMetadata } from '../types/reader';
import { renderMermaidSvgSafe } from '../services/mermaidService';
import { getHrefScheme, isExternalHref, isBlockedEmbeddedHref } from '../utils/linkUtils';
import { useSafeTimeout } from './useSafeTimeout';

export interface UseMarkdownContentEventsOptions {
  contentRef: RefObject<HTMLElement | null>;
  books: BookMetadata[];
  currentBook: BookMetadata | null;
  onSelectBook: (bookId: string, opts?: { keepPendingAnchor?: boolean }) => Promise<void>;
  setPendingAnchor: (anchor: string | null) => void;
  settings: { theme: string; enableMermaid: boolean };
  hydrateMermaidContainers(): Promise<void>;
  openMermaidModal(svgHtml: string, code: string): void;
  showToast(msg: string): void;
  toggleFold(headingEl: HTMLElement): void;
  handleTaskChange(e: Event): void;
}

/**
 * useMarkdownContentEvents
 *
 * Owns the delegated DOM event handling for Markdown viewer content:
 * copy-code buttons, Mermaid copy/zoom/retry, section folding, WikiLinks,
 * footnote/backreference navigation, task-list checkbox changes, and standard
 * anchor-link interception.
 */
/**
 * Normalize a WikiLink document reference for same-document comparison: keep
 * only the basename, strip a known document extension, compare case-insensitively.
 * `[[mynote#H]]` and `[[MyNote.md#H]]` must both resolve inside the current book.
 */
function normalizeWikiDocName(name: string): string {
  const trimmed = name.trim();
  const basename = trimmed.split(/[\\/]/).pop() ?? trimmed;
  return basename.replace(/\.(md|markdown|txt)$/i, '').toLowerCase();
}

export function useMarkdownContentEvents(options: UseMarkdownContentEventsOptions): void {
  const {
    contentRef,
    books,
    currentBook,
    onSelectBook,
    setPendingAnchor,
    settings,
    hydrateMermaidContainers,
    openMermaidModal,
    showToast,
    toggleFold,
    handleTaskChange,
  } = options;
  const { safeSetTimeout } = useSafeTimeout();

  // B-30：books/currentBook 随每次进度落库重建、其余回调随 Context 值重建。
  // 这些高频身份走 ref，内容区 click/change 监听只在挂载时绑定一次，避免
  // 每 ≤1.5s 一次的解绑/重绑。
  const delegatedRef = useRef({
    books,
    currentBook,
    onSelectBook,
    setPendingAnchor,
    settings,
    hydrateMermaidContainers,
    openMermaidModal,
    showToast,
    toggleFold,
    handleTaskChange,
  });
  useEffect(() => {
    delegatedRef.current = {
      books,
      currentBook,
      onSelectBook,
      setPendingAnchor,
      settings,
      hydrateMermaidContainers,
      openMermaidModal,
      showToast,
      toggleFold,
      handleTaskChange,
    };
  }, [
    books,
    currentBook,
    onSelectBook,
    setPendingAnchor,
    settings,
    hydrateMermaidContainers,
    openMermaidModal,
    showToast,
    toggleFold,
    handleTaskChange,
  ]);

  // Main Event Delegation Hub: Copy Buttons, Zoom Modal, Section Folding, WikiLinks, Task Checkboxes, Footnotes
  useEffect(() => {
    if (!contentRef.current) return;

    const handleClick = async (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const latest = delegatedRef.current;

      // 1. Copy Code button in standard code blocks
      const copyCodeBtn = target.closest('.copy-code-btn') as HTMLButtonElement | null;
      if (copyCodeBtn) {
        const code = decodeURIComponent(copyCodeBtn.getAttribute('data-code') || '');
        if (code) {
          try {
            await navigator.clipboard.writeText(code);
            if (!copyCodeBtn.dataset.originalHtml) {
              copyCodeBtn.dataset.originalHtml = copyCodeBtn.innerHTML;
            }
            const originalHtml = copyCodeBtn.dataset.originalHtml;
            copyCodeBtn.innerHTML = `<svg class="w-3 h-3 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" /></svg><span class="text-emerald-400 font-bold">COPIED</span>`;
            safeSetTimeout(() => {
              copyCodeBtn.innerHTML = originalHtml;
            }, 1800);
          } catch {
            // Ignore
          }
        }
        return;
      }

      // 2. Copy Code button in Mermaid header
      const mermaidCopyBtn = target.closest('.lumi-mermaid-copy-btn') as HTMLButtonElement | null;
      if (mermaidCopyBtn) {
        const code = decodeURIComponent(mermaidCopyBtn.getAttribute('data-code') || '');
        if (code) {
          try {
            await navigator.clipboard.writeText(code);
            if (!mermaidCopyBtn.dataset.originalHtml) {
              mermaidCopyBtn.dataset.originalHtml = mermaidCopyBtn.innerHTML;
            }
            const originalHtml = mermaidCopyBtn.dataset.originalHtml;
            mermaidCopyBtn.innerHTML = `<svg class="w-3 h-3 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" /></svg><span class="text-emerald-400 font-bold">COPIED</span>`;
            safeSetTimeout(() => {
              mermaidCopyBtn.innerHTML = originalHtml;
            }, 1800);
          } catch {
            // Ignore
          }
        }
        return;
      }

      // 3. Zoom / Fullscreen button in Mermaid header
      const mermaidZoomBtn = target.closest('.lumi-mermaid-zoom-btn') as HTMLButtonElement | null;
      if (mermaidZoomBtn) {
        const container = mermaidZoomBtn.closest('.lumi-mermaid-container');
        if (container) {
          const bodyEl = container.querySelector('.lumi-mermaid-body');
          const rawEncoded = container.getAttribute('data-mermaid-code') || '';
          let code = '';
          try {
            code = decodeURIComponent(rawEncoded);
          } catch {
            code = rawEncoded;
          }

          const svgEl = bodyEl?.querySelector('svg');
          if (svgEl) {
            latest.openMermaidModal(svgEl.outerHTML, code);
          } else {
            renderMermaidSvgSafe(code, latest.settings.theme)
              .then(res => {
                if (res.success && res.svg) {
                  latest.openMermaidModal(res.svg, code);
                }
              })
              .catch(err => {
                console.error('Failed to render Mermaid for zoom:', err);
                latest.showToast('图表渲染失败，请重试');
              });
          }
        }
        return;
      }

      // 4. Retry button for failed Mermaid diagrams
      const mermaidRetryBtn = target.closest('.lumi-mermaid-retry-btn') as HTMLButtonElement | null;
      if (mermaidRetryBtn) {
        const container = mermaidRetryBtn.closest('.lumi-mermaid-container');
        if (container) {
          container.removeAttribute('data-mermaid-rendered');
          container.removeAttribute('data-mermaid-theme');
          latest.hydrateMermaidContainers();
        }
        return;
      }

      // 5. Section Folding Button on Headings (Obsidian-Style)
      const foldBtn = target.closest('.heading-fold-btn') as HTMLButtonElement | null;
      if (foldBtn) {
        e.preventDefault();
        e.stopPropagation();
        const headingEl = foldBtn.closest('.reader-heading') as HTMLElement | null;
        if (!headingEl) return;

        latest.toggleFold(headingEl);
        return;
      }

      // 5. Obsidian WikiLinks [[Doc#Heading|Alias]] Click Resolution
      const wikiLink = target.closest('.obsidian-wikilink') as HTMLAnchorElement | null;
      if (wikiLink) {
        e.preventDefault();
        e.stopPropagation();
        const rawDoc = wikiLink.getAttribute('data-wikilink-doc') || '';
        const rawHeading = wikiLink.getAttribute('data-wikilink-heading') || '';

        const targetDoc = decodeURIComponent(rawDoc).trim();
        const targetHeading = decodeURIComponent(rawHeading).trim();

        // A. Same document heading jump (case-insensitive, extension-insensitive)
        if (
          targetHeading &&
          (!targetDoc ||
            normalizeWikiDocName(targetDoc) ===
              normalizeWikiDocName(latest.currentBook?.title ?? ''))
        ) {
          const headings = contentRef.current?.querySelectorAll<HTMLElement>('.reader-heading');
          let matchedEl: HTMLElement | null = null;
          if (headings) {
            for (const h of Array.from(headings)) {
              const plain = (h.innerText || h.textContent || '').replace(/^#\s*/, '').trim();
              if (
                plain.toLowerCase() === targetHeading.toLowerCase() ||
                h.id === `heading-${targetHeading}`
              ) {
                matchedEl = h;
                break;
              }
            }
          }
          if (matchedEl) {
            matchedEl.scrollIntoView({ behavior: 'smooth' });
            matchedEl.classList.add('ring-2', 'ring-swiss-red', 'rounded', 'p-1', 'transition-all');
            safeSetTimeout(() => {
              matchedEl?.classList.remove('ring-2', 'ring-swiss-red', 'rounded', 'p-1');
            }, 1600);
          } else {
            latest.showToast(`本篇未找到对应章节: "${targetHeading}"`);
          }
          return;
        }

        // B. Cross-document Link: Search in Bookshelf (never reload the current book)
        if (targetDoc) {
          const matchedBook = latest.books.find(
            b =>
              b.id !== latest.currentBook?.id &&
              (b.title.toLowerCase() === targetDoc.toLowerCase() ||
                b.title.toLowerCase().includes(targetDoc.toLowerCase())),
          );

          if (matchedBook) {
            latest.showToast(`正在跳转至书架笔记: "${matchedBook.title}"...`);
            if (targetHeading) {
              latest.setPendingAnchor(`heading-${encodeURIComponent(targetHeading)}`);
            }
            await latest.onSelectBook(matchedBook.id, { keepPendingAnchor: true });
          } else {
            latest.showToast(`未在本地书架找到文档: "${targetDoc}"`);
          }
          return;
        }
      }

      // 6. Task list checkboxes are handled by a native `change` listener below;
      // native toggling is left intact so the checkbox always stays interactive.

      // 7. Footnotes References & Backreferences
      const fnRef = target.closest('.footnote-ref') as HTMLAnchorElement | null;
      if (fnRef) {
        e.preventDefault();
        e.stopPropagation();
        const id = fnRef.getAttribute('data-footnote-ref');
        const targetEl = document.getElementById(`fn-${id}`);
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: 'smooth' });
          targetEl.classList.add('bg-swiss-red/15', 'rounded', 'px-1', 'transition-colors');
          safeSetTimeout(() => {
            targetEl.classList.remove('bg-swiss-red/15', 'rounded', 'px-1');
          }, 1800);
        }
        return;
      }

      const fnBackref = target.closest('.footnote-backref') as HTMLAnchorElement | null;
      if (fnBackref) {
        e.preventDefault();
        e.stopPropagation();
        const id = fnBackref.getAttribute('data-footnote-backref');
        const targetEl = document.getElementById(`fnref-${id}`);
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: 'smooth' });
          targetEl.classList.add('bg-swiss-red/25', 'rounded', 'px-1', 'transition-colors');
          safeSetTimeout(() => {
            targetEl.classList.remove('bg-swiss-red/25', 'rounded', 'px-1');
          }, 1800);
        }
        return;
      }
    };

    const contentEl = contentRef.current;
    // B-30：change 也走 ref 转发，handleTaskChange 身份变化同样不应重绑监听。
    const handleChange = (e: Event) => delegatedRef.current.handleTaskChange(e);
    contentEl.addEventListener('click', handleClick);
    contentEl.addEventListener('change', handleChange);
    return () => {
      contentEl.removeEventListener('click', handleClick);
      contentEl.removeEventListener('change', handleChange);
    };
  }, [contentRef, safeSetTimeout]);

  // Intercept standard external and internal anchor links
  useEffect(() => {
    if (!contentRef.current) return;

    const handleLinkClick = (e: MouseEvent) => {
      const anchor = (e.target as HTMLElement).closest('a');
      if (!anchor) return;
      const latest = delegatedRef.current;

      // Skip custom-handled links
      if (
        anchor.classList.contains('obsidian-wikilink') ||
        anchor.classList.contains('footnote-ref') ||
        anchor.classList.contains('footnote-backref')
      ) {
        return;
      }

      const href = anchor.getAttribute('href');
      if (!href) return;

      if (isExternalHref(href)) {
        e.preventDefault();
        e.stopPropagation();
        if (window.electronAPI?.openExternal) {
          void window.electronAPI.openExternal(href).catch(() => {});
        } else {
          const scheme = getHrefScheme(href);
          if (scheme === 'mailto' || scheme === 'tel') {
            window.location.href = href;
          } else {
            window.open(href, '_blank', 'noopener,noreferrer');
          }
        }
        return;
      }

      if (href.startsWith('#')) {
        e.preventDefault();
        e.stopPropagation();
        const targetId = href.slice(1);
        const targetEl = document.getElementById(targetId);
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: 'smooth' });
        }
        return;
      }

      // Block data: and blob: links with user notification
      if (isBlockedEmbeddedHref(href)) {
        e.preventDefault();
        e.stopPropagation();
        latest.showToast('该链接类型不支持打开');
        return;
      }

      // Block relative and file:// links to prevent in-app navigation away
      e.preventDefault();
      e.stopPropagation();
    };

    const el = contentRef.current;
    el.addEventListener('click', handleLinkClick);
    return () => el.removeEventListener('click', handleLinkClick);
  }, [contentRef]);
}
