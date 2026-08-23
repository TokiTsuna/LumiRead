import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { ReaderSettings, Highlight, TextSelectionData } from '../types/reader';
import { getFontFamilyClass } from '../utils/typography';
import { getCachedMermaidSvg, renderMermaidSvgSafe } from '../services/mermaidService';
import { MermaidModal } from './MermaidModal';
import { escapeHtml } from '../utils/htmlUtils';
import { injectHighlightsSafely, buildMatchCorpus, countMatchesInCorpus } from '../utils/documentStream';

import { useReader } from '../hooks/useReader';
import { useProgressSetter } from '../hooks/useProgress';
import { DEFAULT_SETTINGS } from '../services/storage';

interface MarkdownViewerProps {
  htmlContent?: string;
  settings?: ReaderSettings;
  onActiveHeadingChange?: (headingId: string) => void;
  onScrollProgress?: (progress: number) => void;
  onTextSelected?: (selection: TextSelectionData) => void;
  highlights?: Highlight[];
  activeSearchQuery?: string;
  expectedMatchCount?: number;
  initialScrollPosition?: string;
}

/**
 * Obsidian-Style Frontmatter Properties Card View
 */
const FrontmatterPropertiesCard: React.FC<{ frontmatter: Record<string, any> }> = ({ frontmatter }) => {
  const [isOpen, setIsOpen] = useState(true);
  const keys = Object.keys(frontmatter);

  if (keys.length === 0) return null;

  return (
    <div className="obsidian-properties-card mb-8 border border-current/15 bg-current/3 rounded-lg overflow-hidden font-sans transition-all text-xs">
      <button
        type="button"
        onClick={() => setIsOpen(prev => !prev)}
        className="w-full flex items-center justify-between px-3.5 py-2 bg-current/5 hover:bg-current/10 transition-colors cursor-pointer select-none text-current/80"
      >
        <div className="flex items-center gap-2 font-bold tracking-wider uppercase text-[11px]">
          <svg className="w-3.5 h-3.5 text-swiss-red" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
          </svg>
          <span>PROPERTIES / 文档属性</span>
          <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-current/10 font-mono opacity-70">
            {keys.length}
          </span>
        </div>
        <svg
          className={`w-4 h-4 transform transition-transform duration-200 opacity-60 ${isOpen ? 'rotate-180' : ''}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {isOpen && (
        <div className="p-3.5 divide-y divide-current/10 space-y-2">
          {keys.map(key => {
            const val = frontmatter[key];
            const isTag = key.toLowerCase() === 'tags' || key.toLowerCase() === 'tag';

            return (
              <div key={key} className="flex items-start justify-between gap-4 pt-2 first:pt-0">
                <span className="font-mono text-[11px] uppercase tracking-wider opacity-60 min-w-[90px] select-none pt-0.5">
                  {key}
                </span>
                <div className="flex-1 text-right flex flex-wrap justify-end gap-1.5">
                  {isTag && Array.isArray(val) ? (
                    val.map((t, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-600 dark:text-blue-400 font-medium text-[11px] select-all"
                      >
                        <span className="opacity-60">#</span>
                        {t}
                      </span>
                    ))
                  ) : Array.isArray(val) ? (
                    val.map((item, idx) => (
                      <span
                        key={idx}
                        className="inline-block px-1.5 py-0.5 rounded bg-current/10 text-[11px] font-mono"
                      >
                        {String(item)}
                      </span>
                    ))
                  ) : typeof val === 'boolean' ? (
                    <span
                      className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${
                        val ? 'bg-green-500/20 text-green-600 dark:text-green-400' : 'bg-red-500/20 text-red-600 dark:text-red-400'
                      }`}
                    >
                      {val ? 'TRUE' : 'FALSE'}
                    </span>
                  ) : (
                    <span className="font-medium text-current/90 break-all select-all">{String(val)}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

const MarkdownViewerComponent: React.FC<MarkdownViewerProps> = (props) => {
  const {
    books,
    currentBook,
    mdParseResult,
    handleSelectBook,
    pendingAnchor,
    setPendingAnchor,
    setActiveTocId,
    persistProgress,
  } = useReader();
  const setReadingProgress = useProgressSetter();

  const htmlContent = props.htmlContent !== undefined ? props.htmlContent : (mdParseResult?.html || '');
  const settings = props.settings || DEFAULT_SETTINGS;
  const onActiveHeadingChange = props.onActiveHeadingChange || setActiveTocId;
  const onScrollProgress = props.onScrollProgress || setReadingProgress;
  const onTextSelected = props.onTextSelected || (() => {});
  const highlights = props.highlights !== undefined ? props.highlights : [];
  const activeSearchQuery = props.activeSearchQuery;
  const expectedMatchCount = props.expectedMatchCount;
  const initialScrollPosition = props.initialScrollPosition;
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const isInitialScrollApplied = useRef(false);
  const rafPendingRef = useRef<number | null>(null);

  const foldedSectionsRef = useRef<Map<string, boolean>>(new Map());
  const taskStateRef = useRef<Map<number, boolean>>(new Map());
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const safeSetTimeout = useCallback((fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timersRef.current.delete(id);
      fn();
    }, ms);
    timersRef.current.add(id);
    return id;
  }, []);

  // Cleanup all timers on unmount
  useEffect(() => {
    return () => {
      timersRef.current.forEach(clearTimeout);
      timersRef.current.clear();
    };
  }, []);

  // Clear fold and task states when changing book
  useEffect(() => {
    foldedSectionsRef.current.clear();
    taskStateRef.current.clear();
  }, [currentBook?.id]);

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
    const foldIndicator = headingEl.querySelector('.heading-fold-indicator');
    if (foldIndicator) {
      if (isFolded) {
        foldIndicator.classList.add('-rotate-90', 'text-swiss-red', 'opacity-100');
        headingEl.classList.add('bg-swiss-red/5', 'rounded-sm');
      } else {
        foldIndicator.classList.remove('-rotate-90', 'text-swiss-red', 'opacity-100');
        headingEl.classList.remove('bg-swiss-red/5', 'rounded-sm');
      }
    }
  }, []);

  // Restore Folded Sections & Task Checkboxes on Content Change
  const restoreFoldAndTaskState = useCallback(() => {
    if (!contentRef.current) return;

    // 1. Restore heading fold states in DOM document order
    if (foldedSectionsRef.current.size > 0) {
      const headings = Array.from(contentRef.current.querySelectorAll<HTMLElement>('.reader-heading'));
      headings.forEach(headingEl => {
        if (foldedSectionsRef.current.get(headingEl.id) === true) {
          applyFoldToHeading(headingEl, true);
        }
      });
    }

    // 2. Restore task checkbox states
    if (taskStateRef.current.size > 0) {
      const checkboxes = contentRef.current.querySelectorAll<HTMLInputElement>('.task-list-checkbox');
      checkboxes.forEach((cb, idx) => {
        const isChecked = taskStateRef.current.get(idx);
        if (isChecked !== undefined) {
          cb.checked = isChecked;
          const itemLi = cb.closest('.task-list-item');
          const contentDiv = itemLi?.querySelector('.task-content');
          if (contentDiv) {
            if (isChecked) {
              contentDiv.classList.add('line-through', 'opacity-60');
            } else {
              contentDiv.classList.remove('line-through', 'opacity-60');
            }
          }
        }
      });
    }
  }, [applyFoldToHeading]);

  useLayoutEffect(() => {
    restoreFoldAndTaskState();
  }, [restoreFoldAndTaskState]);

  // Floating Toast State for WikiLinks or feedback
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      timersRef.current.delete(toastTimerRef.current);
    }
    setToastMessage(msg);
    toastTimerRef.current = safeSetTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2500);
  }, [safeSetTimeout]);

  // State for Fullscreen Zoom Modal
  const [modalDiagram, setModalDiagram] = useState<{
    isOpen: boolean;
    svgHtml: string;
    code: string;
  } | null>(null);

  // Process highlights safely
  const processedHtml = useMemo(() => {
    return injectHighlightsSafely(htmlContent, highlights, activeSearchQuery, 'markdown', expectedMatchCount);
  }, [htmlContent, highlights, activeSearchQuery, expectedMatchCount]);

  /**
   * Native DOM Hydration Pipeline for Mermaid Diagrams
   */
  const hydrateMermaidContainers = useCallback(async () => {
    if (!contentRef.current) return;

    const containers = contentRef.current.querySelectorAll<HTMLElement>('.lumi-mermaid-container');
    if (containers.length === 0) return;

    // Check if Mermaid rendering is disabled in settings
    if (!settings.enableMermaid) {
      for (const container of Array.from(containers)) {
        if (container.getAttribute('data-mermaid-rendered') === 'disabled') continue;
        const rawEncoded = container.getAttribute('data-mermaid-code');
        if (!rawEncoded) continue;
        const bodyEl = container.querySelector<HTMLElement>('.lumi-mermaid-body');
        if (!bodyEl) continue;

        let rawCode = '';
        try {
          rawCode = decodeURIComponent(rawEncoded);
        } catch {
          rawCode = rawEncoded;
        }

        bodyEl.innerHTML = `
          <div class="w-full p-3 bg-black/20 border border-current/10 font-mono text-xs rounded-md text-left opacity-80">
            <div class="text-[10px] opacity-60 mb-1">// Mermaid 图表已禁用（可在设置中开启）</div>
            <pre class="overflow-x-auto text-[11px] p-2 bg-black/30 rounded border border-current/5 text-neutral-300 font-mono">${escapeHtml(rawCode)}</pre>
          </div>
        `;
        container.setAttribute('data-mermaid-rendered', 'disabled');
        container.setAttribute('data-mermaid-theme', settings.theme);
      }
      return;
    }

    for (const container of Array.from(containers)) {
      const rawEncoded = container.getAttribute('data-mermaid-code');
      if (!rawEncoded) continue;

      const bodyEl = container.querySelector<HTMLElement>('.lumi-mermaid-body');
      if (!bodyEl) continue;

      let rawCode = '';
      try {
        rawCode = decodeURIComponent(rawEncoded);
      } catch {
        rawCode = rawEncoded;
      }

      // Check current render state
      const currentThemeState = container.getAttribute('data-mermaid-rendered');
      const renderedTheme = container.getAttribute('data-mermaid-theme');
      const hasSvg = !!bodyEl.querySelector('svg');

      // 1. Instant Cache Check (0ms restore)
      const cachedSvg = getCachedMermaidSvg(rawCode, settings.theme);
      if (cachedSvg) {
        if (renderedTheme !== settings.theme || !hasSvg) {
          bodyEl.innerHTML = `<div class="mermaid-svg-container w-full overflow-x-auto flex justify-center py-2">${cachedSvg}</div>`;
          container.setAttribute('data-mermaid-rendered', 'rendered');
          container.setAttribute('data-mermaid-theme', settings.theme);
        }
        continue;
      }

      // If already rendered with current theme and has SVG, skip
      if (currentThemeState === 'rendered' && renderedTheme === settings.theme && hasSvg) {
        continue;
      }

      // If currently loading, skip
      if (currentThemeState === 'loading') {
        continue;
      }

      // If already errored for this theme, skip auto retry
      if (currentThemeState === 'error' && renderedTheme === settings.theme) {
        continue;
      }

      // 2. Asynchronous Render through Sequential Mutex Queue
      container.setAttribute('data-mermaid-rendered', 'loading');
      container.setAttribute('data-mermaid-theme', settings.theme);
      bodyEl.innerHTML = `
        <div class="lumi-mermaid-loading flex items-center gap-2 opacity-60 font-mono text-xs py-4">
          <span class="inline-block w-2 h-2 bg-swiss-red rounded-full animate-ping"></span>
          <span>RENDERING DIAGRAM...</span>
        </div>
      `;

      renderMermaidSvgSafe(rawCode, settings.theme).then(result => {
        if (!container.isConnected) return;

        if (result.success && result.svg) {
          bodyEl.innerHTML = `<div class="mermaid-svg-container w-full overflow-x-auto flex justify-center py-2">${result.svg}</div>`;
          container.setAttribute('data-mermaid-rendered', 'rendered');
          container.setAttribute('data-mermaid-theme', settings.theme);
        } else {
          // 3. Graceful Error Fallback with XSS escaping & manual retry button
          const errorMsg = result.error || '图表语法解析异常';
          bodyEl.innerHTML = `
            <div class="w-full p-4 border border-red-500/30 bg-red-500/5 rounded-md flex flex-col items-center justify-center text-center font-sans space-y-2">
              <div class="flex items-center gap-1.5 text-red-500 font-bold text-xs">
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                <span>图表渲染异常</span>
              </div>
              <p class="text-[11px] text-red-500/80 font-mono break-all max-w-xl">${escapeHtml(errorMsg)}</p>
              <div class="flex items-center gap-2 mt-1">
                <button type="button" class="lumi-mermaid-retry-btn px-2.5 py-1 bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 border border-red-500/30 rounded text-[11px] font-mono cursor-pointer transition-colors" title="重新尝试渲染此图表">
                  重试渲染
                </button>
              </div>
              <details class="w-full text-left text-xs opacity-75 mt-2">
                <summary class="cursor-pointer font-mono text-[10px] text-neutral-400 hover:text-neutral-200 uppercase select-none">// 查看图表源码</summary>
                <pre class="mt-2 p-3 bg-black/40 border border-current/10 font-mono text-[10px] overflow-x-auto leading-relaxed text-neutral-300">${escapeHtml(result.code)}</pre>
              </details>
            </div>
          `;
          container.setAttribute('data-mermaid-rendered', 'error');
          container.setAttribute('data-mermaid-theme', settings.theme);
        }
      }).catch((err) => {
        if (!container.isConnected) return;
        const errorMsg = err instanceof Error ? err.message : '图表渲染异常';
        bodyEl.innerHTML = `
          <div class="w-full p-4 border border-red-500/30 bg-red-500/5 rounded-md flex flex-col items-center justify-center text-center font-sans space-y-2">
            <div class="flex items-center gap-1.5 text-red-500 font-bold text-xs">
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
              <span>图表渲染异常</span>
            </div>
            <p class="text-[11px] text-red-500/80 font-mono break-all max-w-xl">${escapeHtml(errorMsg)}</p>
          </div>
        `;
        container.setAttribute('data-mermaid-rendered', 'error');
        container.setAttribute('data-mermaid-theme', settings.theme);
      });
    }
  }, [settings.theme, settings.enableMermaid]);

  // Initial and reactive hydration + MutationObserver guardian
  useEffect(() => {
    hydrateMermaidContainers();
    restoreFoldAndTaskState();

    if (!contentRef.current) return;

    const observer = new MutationObserver(() => {
      hydrateMermaidContainers();
    });

    observer.observe(contentRef.current, {
      childList: true,
      subtree: true,
    });

    return () => observer.disconnect();
  }, [processedHtml, settings.theme, hydrateMermaidContainers, restoreFoldAndTaskState]);

  // Main Event Delegation Hub: Copy Buttons, Zoom Modal, Section Folding, WikiLinks, Task Checkboxes, Footnotes
  useEffect(() => {
    if (!contentRef.current) return;

    const handleClick = async (e: MouseEvent) => {
      const target = e.target as HTMLElement;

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
            setModalDiagram({
              isOpen: true,
              svgHtml: svgEl.outerHTML,
              code,
            });
          } else {
            renderMermaidSvgSafe(code, settings.theme).then(res => {
              if (res.success && res.svg) {
                setModalDiagram({
                  isOpen: true,
                  svgHtml: res.svg,
                  code,
                });
              }
            }).catch((err) => {
              console.error('Failed to render Mermaid for zoom:', err);
              showToast('图表渲染失败，请重试');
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
          hydrateMermaidContainers();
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

        const isCurrentlyFolded = headingEl.getAttribute('data-section-folded') === 'true';
        const nextFoldState = !isCurrentlyFolded;
        foldedSectionsRef.current.set(headingEl.id, nextFoldState);
        applyFoldToHeading(headingEl, nextFoldState);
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

        // A. Same document heading jump
        if (targetHeading && (!targetDoc || targetDoc === currentBook?.title)) {
          const headings = contentRef.current?.querySelectorAll<HTMLElement>('.reader-heading');
          let matchedEl: HTMLElement | null = null;
          if (headings) {
            for (const h of Array.from(headings)) {
              const plain = (h.innerText || h.textContent || '').replace(/^#\s*/, '').trim();
              if (plain.toLowerCase() === targetHeading.toLowerCase() || h.id === `heading-${targetHeading}`) {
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
            showToast(`本篇未找到对应章节: "${targetHeading}"`);
          }
          return;
        }

        // B. Cross-document Link: Search in Bookshelf
        if (targetDoc) {
          const matchedBook = books.find(
            b => b.title.toLowerCase() === targetDoc.toLowerCase() || b.title.toLowerCase().includes(targetDoc.toLowerCase())
          );

          if (matchedBook) {
            showToast(`正在跳转至书架笔记: "${matchedBook.title}"...`);
            if (targetHeading) {
              setPendingAnchor(`heading-${encodeURIComponent(targetHeading)}`);
            }
            await handleSelectBook(matchedBook.id, { keepPendingAnchor: true });
          } else {
            showToast(`未在本地书架找到文档: "${targetDoc}"`);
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

    // Task list checkboxes: let the browser perform the native toggle, then sync
    // strike-through state and persist the index in taskStateRef.
    const handleTaskChange = (e: Event) => {
      const target = e.target as HTMLInputElement;
      if (!target.classList.contains('task-list-checkbox')) return;

      const itemLi = target.closest('.task-list-item');
      const contentDiv = itemLi?.querySelector('.task-content');
      const allCheckboxes = Array.from(contentRef.current?.querySelectorAll('.task-list-checkbox') || []);
      const taskIdx = allCheckboxes.indexOf(target);
      if (taskIdx !== -1) {
        taskStateRef.current.set(taskIdx, target.checked);
      }
      if (contentDiv) {
        if (target.checked) {
          contentDiv.classList.add('line-through', 'opacity-60');
        } else {
          contentDiv.classList.remove('line-through', 'opacity-60');
        }
      }
    };

    const contentEl = contentRef.current;
    contentEl.addEventListener('click', handleClick);
    contentEl.addEventListener('change', handleTaskChange);
    return () => {
      contentEl.removeEventListener('click', handleClick);
      contentEl.removeEventListener('change', handleTaskChange);
    };
  }, [books, currentBook, handleSelectBook, setPendingAnchor, settings.theme, settings.enableMermaid, hydrateMermaidContainers, showToast]);

  // Intercept standard external and internal anchor links
  useEffect(() => {
    if (!contentRef.current) return;

    const handleLinkClick = (e: MouseEvent) => {
      const anchor = (e.target as HTMLElement).closest('a');
      if (!anchor) return;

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

      if (
        href.startsWith('http://') ||
        href.startsWith('https://') ||
        href.startsWith('mailto:') ||
        href.startsWith('tel:')
      ) {
        e.preventDefault();
        e.stopPropagation();
        const w = window as any;
        if (w.electronAPI?.openExternal) {
          w.electronAPI.openExternal(href);
        } else {
          if (href.startsWith('mailto:') || href.startsWith('tel:')) {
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
      if (href.startsWith('data:') || href.startsWith('blob:')) {
        e.preventDefault();
        e.stopPropagation();
        showToast('该链接类型不支持打开');
        return;
      }

      // Block relative and file:// links to prevent in-app navigation away
      e.preventDefault();
      e.stopPropagation();
    };

    const el = contentRef.current;
    el.addEventListener('click', handleLinkClick);
    return () => el.removeEventListener('click', handleLinkClick);
  }, [showToast]);

  // ScrollSpy & Progress Tracker with requestAnimationFrame throttling
  const handleScroll = useCallback(() => {
    if (rafPendingRef.current !== null) return;

    rafPendingRef.current = requestAnimationFrame(() => {
      rafPendingRef.current = null;
      if (!containerRef.current || !contentRef.current) return;

      const container = containerRef.current;
      const { scrollTop, scrollHeight, clientHeight } = container;

      // 1. Calculate reading progress percentage
      const maxScroll = scrollHeight - clientHeight;
      const progress = maxScroll > 0 ? (scrollTop / maxScroll) * 100 : 0;
      onScrollProgress(progress);
      persistProgress(progress, progress.toFixed(2));

      // 2. ScrollSpy for Active Heading
      const headings = contentRef.current.querySelectorAll<HTMLElement>('.reader-heading');
      if (headings.length === 0) return;

      let currentHeadingId = headings[0].id;
      const containerTop = container.getBoundingClientRect().top;

      for (let i = 0; i < headings.length; i++) {
        const heading = headings[i];
        if (
          heading.style.display === 'none' ||
          heading.offsetParent === null ||
          (heading.offsetWidth === 0 && heading.offsetHeight === 0)
        ) {
          continue;
        }
        const rect = heading.getBoundingClientRect();
        if (rect.top - containerTop <= 120) {
          currentHeadingId = heading.id;
        } else {
          break;
        }
      }

      if (currentHeadingId) {
        onActiveHeadingChange(currentHeadingId);
      }
    });
  }, [onActiveHeadingChange, onScrollProgress, persistProgress]);

  // Clean up pending animation frame on unmount
  useEffect(() => {
    return () => {
      if (rafPendingRef.current !== null) {
        cancelAnimationFrame(rafPendingRef.current);
      }
    };
  }, []);

  // Restore initial scroll position
  useEffect(() => {
    if (initialScrollPosition && !isInitialScrollApplied.current && containerRef.current) {
      const percent = parseFloat(initialScrollPosition);
      if (!isNaN(percent)) {
        safeSetTimeout(() => {
          if (containerRef.current) {
            const { scrollHeight, clientHeight } = containerRef.current;
            containerRef.current.scrollTop = ((scrollHeight - clientHeight) * percent) / 100;
            isInitialScrollApplied.current = true;
          }
        }, 100);
      }
    }
  }, [initialScrollPosition, processedHtml, safeSetTimeout]);

  // Handle Pending Anchor (WikiLinks cross-document jump or direct anchor jump)
  useEffect(() => {
    if (!pendingAnchor || !contentRef.current) return;
    const rawAnchor = pendingAnchor.replace(/^#/, '');
    const targetHeadingText = rawAnchor.startsWith('heading-')
      ? decodeURIComponent(rawAnchor.replace(/^heading-/, ''))
      : rawAnchor;

    const timer = safeSetTimeout(() => {
      let matchedEl: HTMLElement | null = document.getElementById(rawAnchor);
      if (!matchedEl && contentRef.current) {
        const headings = contentRef.current.querySelectorAll<HTMLElement>('.reader-heading');
        for (const h of Array.from(headings)) {
          const text = (h.innerText || h.textContent || '').replace(/^#\s*/, '').trim();
          if (
            text.toLowerCase() === targetHeadingText.toLowerCase() ||
            h.id === `heading-${targetHeadingText}`
          ) {
            matchedEl = h;
            break;
          }
        }
      }
      if (matchedEl) {
        matchedEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        matchedEl.classList.add('ring-2', 'ring-swiss-red', 'rounded', 'p-1', 'transition-all');
        safeSetTimeout(() => {
          matchedEl?.classList.remove('ring-2', 'ring-swiss-red', 'rounded', 'p-1');
        }, 1600);
      }
      setPendingAnchor(null);
    }, 150);
    return () => clearTimeout(timer);
  }, [pendingAnchor, processedHtml, safeSetTimeout, setPendingAnchor]);

  // Listen to Text Selection for Highlights with strict container boundary checking
  useEffect(() => {
    const handleMouseUp = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('.selection-toolbar') || target.closest('button')) {
        return;
      }

      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) return;

      // Container boundary check: must be entirely inside contentRef.current
      if (
        !contentRef.current ||
        !selection.anchorNode ||
        !selection.focusNode ||
        !contentRef.current.contains(selection.anchorNode) ||
        !contentRef.current.contains(selection.focusNode)
      ) {
        return;
      }

      // Protected verbatim blocks (code/pre/Mermaid) are excluded from highlight
      // injection, so do not offer a highlight toolbar for selections inside them.
      const anchorEl =
        selection.anchorNode instanceof Element
          ? selection.anchorNode
          : (selection.anchorNode.parentElement ?? null);
      const focusEl =
        selection.focusNode instanceof Element
          ? selection.focusNode
          : (selection.focusNode.parentElement ?? null);
      if (
        anchorEl?.closest('pre, code, .lumi-mermaid-container') ||
        focusEl?.closest('pre, code, .lumi-mermaid-container')
      ) {
        return;
      }

      const selectedText = selection.toString().trim();
      if (!selectedText || selectedText.length < 1) return;

      const range = selection.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      let targetId: string | undefined;
      let node: Node | null = range.startContainer;
      while (node && node !== contentRef.current) {
        if (node instanceof HTMLElement && node.id) {
          targetId = node.id;
          break;
        }
        node = node.parentNode;
      }

      // Compute exact occurrence index and character range offsets
      let occurrenceIndex = 0;
      let startOffset = 0;
      let endOffset = 0;
      try {
        const preRange = document.createRange();
        preRange.selectNodeContents(contentRef.current);
        preRange.setEnd(range.startContainer, range.startOffset);
        const fragment = preRange.cloneContents();
        const tempDiv = document.createElement('div');
        tempDiv.appendChild(fragment);
        const preHtml = tempDiv.innerHTML;
        const preCorpus = buildMatchCorpus(preHtml, 'markdown');

        occurrenceIndex = countMatchesInCorpus(preCorpus, selectedText);
        startOffset = preCorpus.length;
        endOffset = startOffset + selectedText.length;
      } catch (err) {
        console.warn('Failed to calculate selection occurrence index:', err);
      }

      onTextSelected({
        text: selectedText,
        rect,
        targetId,
        occurrenceIndex,
        range: {
          startOffset,
          endOffset,
          occurrenceIndex,
          containerId: targetId,
        },
      });

      // Re-assert the DOM selection on the next frame. The state update triggered
      // by onTextSelected can clear the native selection highlight; restoring the
      // Range keeps the blue selection visible after mouseup.
      requestAnimationFrame(() => {
        const current = window.getSelection();
        if (current && range) {
          try {
            current.removeAllRanges();
            current.addRange(range);
          } catch {
            // Range may have been invalidated by DOM updates; ignore.
          }
        }
      });
    };

    document.addEventListener('mouseup', handleMouseUp);
    return () => document.removeEventListener('mouseup', handleMouseUp);
  }, [onTextSelected]);

  const frontmatter = mdParseResult?.frontmatter;

  return (
    <div
      id="reader-scroll-container"
      ref={containerRef}
      onScroll={handleScroll}
      className="flex-1 h-full overflow-y-auto px-4 sm:px-8 py-8 md:py-12 transition-colors duration-150 relative"
    >
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 bg-neutral-900/90 dark:bg-neutral-100/90 text-white dark:text-neutral-900 text-xs font-medium rounded-full shadow-lg backdrop-blur border border-white/10 flex items-center gap-2 animate-fade-in pointer-events-none">
          <svg className="w-3.5 h-3.5 text-swiss-red shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <span>{toastMessage}</span>
        </div>
      )}

      <div
        className="mx-auto"
        style={{
          maxWidth: settings.maxWidth >= 1400 ? '100%' : `${settings.maxWidth}px`,
        }}
      >
        {/* Obsidian Frontmatter Properties Card */}
        {frontmatter && <FrontmatterPropertiesCard frontmatter={frontmatter} />}

        <article
          ref={contentRef}
          className={`reader-content select-text ${getFontFamilyClass(settings.fontFamily)}`}
          style={{
            fontSize: `${settings.fontSize}px`,
            lineHeight: settings.lineHeight,
            letterSpacing: `${settings.letterSpacing || 0}px`,
            textAlign: settings.textAlign,
            ['--paragraph-spacing' as any]: `${settings.paragraphSpacing || 1.2}rem`,
          }}
          dangerouslySetInnerHTML={{ __html: processedHtml }}
        />
      </div>

      {/* Fullscreen Interactive Mermaid Modal */}
      {modalDiagram && (
        <MermaidModal
          isOpen={modalDiagram.isOpen}
          onClose={() => setModalDiagram(null)}
          svgHtml={modalDiagram.svgHtml}
          code={modalDiagram.code}
        />
      )}
    </div>
  );
};

export const MarkdownViewer = React.memo(MarkdownViewerComponent);
