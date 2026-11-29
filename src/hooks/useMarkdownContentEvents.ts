import { use, useContext, useEffect, useEffectEvent, useRef } from 'react';
import type { RefObject } from 'react';
import { ReaderContext, ReaderStoreContext } from '@/contexts/ReaderContext';
import type { NavigationCoordinator } from '@/controllers/navigationCoordinator';
import { dispatchReaderLayoutChange, scrollReaderElement } from '@/utils/readerScroll';
import type { BookMetadata } from '../types/reader';
import type { MermaidLook } from '@/schemas/reader';
import { getCachedMermaidSvg, renderMermaidSvgSafe } from '@/services/mermaidService';
import { getMermaidThemeVariables, resolveMermaidTheme } from '@/services/mermaidTheme';
import {
  collectMermaidGallery,
  readMountedMermaidSvg,
  type MermaidGallery,
} from '@/utils/mermaidGallery';
import { formatMermaidDiagnostic } from '@/utils/mermaidTemplates';
import {
  copyMermaidPngToClipboard,
  exportMermaidSvg,
  renderMermaidSvgToPngBlob,
} from '@/utils/mermaidExport';
import { downloadBlob } from '@/utils/exporter';
import { handleReaderLinkClick } from '@/utils/linkNavigation';
import { safeDecodeURIComponent } from '../utils/linkUtils';
import { documentRelativeReference } from '@/utils/vaultPaths';
import { vaultController } from '@/controllers/vaultController';
import { releaseBookSession } from '@/services/bookSource';
import { useSafeTimeout } from './useSafeTimeout';
import { copyTextToClipboard } from '../utils/clipboard';
import { revealFoldScope } from '@/utils/readerNavigation';
import type { FootnotePreview } from '@/components/FootnotePopover';
import { formatTableForClipboard } from '@/utils/tableClipboard';
import {
  findBestWikiTargetBook,
  findMarkdownHeading,
  normalizeHeadingSlug,
  normalizeWikiDocName,
} from '@/utils/wikiLinks';

export interface UseMarkdownContentEventsOptions {
  contentRef: RefObject<HTMLElement | null>;
  books: BookMetadata[];
  currentBook: BookMetadata | null;
  onSelectBook: (bookId: string, opts?: { keepPendingAnchor?: boolean }) => Promise<void>;
  setPendingAnchor: (anchor: string | null) => void;
  settings: { theme: string; enableMermaid: boolean; mermaidLook?: MermaidLook };
  hydrateMermaidContainers(targetContainer?: HTMLElement): Promise<void>;
  openMermaidModal(svgHtml: string, code: string, gallery?: MermaidGallery): void;
  openWideTable?(table: HTMLTableElement): void;
  showToast(msg: string): void;
  toggleFold(headingEl: HTMLElement): void;
  handleTaskChange(e: Event): void;
  navigation?: NavigationCoordinator;
  onFootnotePreview?(preview: FootnotePreview): void;
}

const COPIED_BUTTON_HTML =
  '<svg aria-hidden="true" class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" /></svg><span>COPIED</span>';

function setMermaidView(container: HTMLElement, view: string): void {
  if (view !== 'diagram' && view !== 'source') return;
  if (view === (container.dataset.mermaidView ?? 'diagram')) return;
  container.dataset.mermaidView = view;
  for (const button of container.querySelectorAll<HTMLButtonElement>(
    'button[data-mermaid-view-action]',
  )) {
    button.setAttribute('aria-pressed', String(button.dataset.mermaidViewAction === view));
  }
  dispatchReaderLayoutChange(container);
}

const ANCHOR_FLASH_CLASSES = [
  'ring-2',
  'ring-m3e-primary',
  'rounded-m3e-sm',
  'transition-shadow',
] as const;

function readCopyCodeText(button: HTMLElement): string {
  if (button.classList.contains('lumi-mermaid-copy-btn')) {
    const container = button.closest('.lumi-mermaid-container');
    const encoded =
      container?.getAttribute('data-mermaid-code') ?? button.getAttribute('data-code');
    return encoded ? safeDecodeURIComponent(encoded) : '';
  }
  const codeEl = button.closest('.code-block-wrapper')?.querySelector('pre code');
  if (codeEl?.textContent) {
    return codeEl.textContent;
  }
  const fallback = button.getAttribute('data-code');
  return fallback ? safeDecodeURIComponent(fallback) : '';
}

async function copyCodeButtonWithFeedback(
  button: HTMLElement,
  safeSetTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>,
  showToast: (msg: string) => void,
): Promise<void> {
  const code = readCopyCodeText(button);
  if (!code) return;

  const copied = await copyTextToClipboard(code);
  if (!copied) {
    showToast('复制失败，请重试');
    return;
  }

  if (button.getAttribute('data-copied') === 'true') return;

  const originalHtml = button.innerHTML;
  button.innerHTML = COPIED_BUTTON_HTML;
  button.setAttribute('data-copied', 'true');
  safeSetTimeout(() => {
    button.innerHTML = originalHtml;
    button.removeAttribute('data-copied');
  }, 1800);
}

/**
 * useMarkdownContentEvents
 *
 * Owns the delegated DOM event handling for Markdown viewer content:
 * code and table controls, Mermaid copy/zoom/retry, section folding, WikiLinks,
 * footnote/backreference navigation, task-list checkbox changes, and standard
 * anchor-link interception.
 */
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
    openWideTable,
    showToast,
    toggleFold,
    handleTaskChange,
    navigation: suppliedNavigation,
    onFootnotePreview,
  } = options;
  const { safeSetTimeout } = useSafeTimeout();
  const readerScope = useContext(ReaderStoreContext);
  const legacyReader = readerScope ? undefined : use(ReaderContext);
  const navigation = suppliedNavigation ?? readerScope?.navigation ?? legacyReader?.navigation;

  const openLocalMarkdown = useEffectEvent(
    async (href: string, wikiHeading?: string): Promise<void> => {
      const api = window.electronAPI;
      const getSession = () => readerScope?.store.getState().session;
      const session = getSession();
      const opened = session?.document;
      const result = opened?.kind === 'text' ? opened.result : legacyReader?.mdParseResult;
      const id = result?.sourceSessionId;
      const openFile = readerScope?.actions.openFilePayload ?? legacyReader?.openFilePayload;
      if (wikiHeading !== undefined && (!api?.openVaultFile || !openFile)) {
        showToast(`未在本地书架找到文档: "${href}"`);
        return;
      }
      const ref =
        wikiHeading === undefined
          ? documentRelativeReference(href, result?.vaultRelativePath)
          : null;
      if (
        !openFile ||
        (wikiHeading === undefined &&
          (!id ||
            !api?.openRelativeMarkdown ||
            !ref ||
            !/\.(?:md|markdown)$/i.test(ref.segments.at(-1) ?? '')))
      )
        return;
      const failure = ref ? '无法打开相对 Markdown 链接' : `未找到本地文档: "${href}"`;
      try {
        const payload =
          ref && id
            ? await api?.openRelativeMarkdown?.(id, ref.encodedPath)
            : await vaultController.openWikiTarget(href, result?.vaultRelativePath);
        if (getSession()?.epoch !== session?.epoch) {
          releaseBookSession(payload?.sessionId);
          return;
        }
        if (!payload) {
          showToast(failure);
          return;
        }
        await openFile(payload);
        const current = getSession()?.document;
        const anchor = wikiHeading || (ref?.hash ? safeDecodeURIComponent(ref.hash) : '');
        if (
          anchor &&
          current?.kind === 'text' &&
          current.result.sourceSessionId === payload.sessionId
        ) {
          navigation?.dispatch({
            type: 'anchor',
            bookId: current.book.id,
            anchor,
            highlightFlash: true,
            recordHistory: false,
          });
        }
      } catch (error) {
        console.warn(failure, error);
        showToast(failure);
      }
    },
  );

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
    openWideTable,
    showToast,
    toggleFold,
    handleTaskChange,
    navigation,
    onFootnotePreview,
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
      openWideTable,
      showToast,
      toggleFold,
      handleTaskChange,
      navigation,
      onFootnotePreview,
    };
  }, [
    books,
    currentBook,
    onSelectBook,
    setPendingAnchor,
    settings,
    hydrateMermaidContainers,
    openMermaidModal,
    openWideTable,
    showToast,
    toggleFold,
    handleTaskChange,
    navigation,
    onFootnotePreview,
  ]);

  useEffect(() => {
    const contentEl = contentRef.current;
    if (!contentEl) return;

    async function runMermaidAction(container: HTMLElement, action: string): Promise<void> {
      const { settings, showToast, openMermaidModal } = delegatedRef.current;
      const content = contentRef.current;
      if (!settings.enableMermaid || !content?.contains(container)) return;
      const code = safeDecodeURIComponent(container.dataset.mermaidCode ?? '');
      const theme = resolveMermaidTheme(settings.theme);
      const look = settings.mermaidLook ?? 'classic';
      const available =
        readMountedMermaidSvg(container, theme, look) ?? getCachedMermaidSvg(code, theme, look);
      if (action === 'zoom') {
        const gallery = collectMermaidGallery(content, container);
        if (gallery) openMermaidModal(available ?? '', code, gallery);
        return;
      }
      const isCurrent = () => {
        const current = delegatedRef.current.settings;
        return (
          container.isConnected &&
          contentRef.current?.contains(container) === true &&
          current.enableMermaid &&
          resolveMermaidTheme(current.theme) === theme &&
          (current.mermaidLook ?? 'classic') === look
        );
      };
      try {
        let markup = available;
        if (!markup) {
          const result = await renderMermaidSvgSafe(code, theme, { look });
          if (!isCurrent()) return;
          if (!result.success || !result.svg) {
            showToast('图表渲染失败，请检查源码');
            return;
          }
          markup = result.svg;
        }
        const { background } = getMermaidThemeVariables(theme);
        if (action === 'copy-png') {
          await copyMermaidPngToClipboard(markup, background);
          showToast('已复制 PNG');
        }
        if (action === 'svg') exportMermaidSvg(markup, 'mermaid.svg', background);
        if (action === 'png') {
          downloadBlob(
            await renderMermaidSvgToPngBlob(markup, { backgroundColor: background }),
            'mermaid.png',
          );
        }
      } catch (error) {
        console.warn('Mermaid 图表操作失败', error);
        showToast(action === 'copy-png' ? '复制失败，请重试' : '图表操作失败，请重试');
      }
    }

    const handleClick = async (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const latest = delegatedRef.current;

      const tableButton = target.closest('button.table-tool-btn');
      if (tableButton) {
        const table = tableButton
          .closest('.table-wrapper')
          ?.querySelector<HTMLTableElement>(':scope > .table-scroll > table');
        if (!table || !contentEl.contains(table)) return;

        const action = tableButton.getAttribute('data-table-action');
        if (action === 'expand') {
          latest.openWideTable?.(table);
        } else if (action === 'markdown' || action === 'tsv') {
          const copied = await copyTextToClipboard(formatTableForClipboard(table, action));
          const format = action === 'markdown' ? 'Markdown' : 'TSV';
          latest.showToast(copied ? `已复制 ${format} 表格` : '复制失败，请重试');
        }
        return;
      }

      const codeFoldBtn = target.closest('button.code-fold-btn');
      if (codeFoldBtn) {
        const wrapper = codeFoldBtn.closest('.code-block-wrapper[data-code-line-count]');
        if (!wrapper || !contentEl.contains(wrapper) || wrapper.closest('.epub-content--paginated'))
          return;

        const expanded = wrapper.toggleAttribute('data-code-expanded');
        codeFoldBtn.setAttribute('aria-expanded', String(expanded));
        codeFoldBtn.textContent = expanded
          ? '收起'
          : `展开全部 ${wrapper.getAttribute('data-code-line-count')} 行`;
        dispatchReaderLayoutChange(wrapper);
        if (!expanded) codeFoldBtn.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        return;
      }

      const wrapBtn = target.closest('button.code-wrap-btn');
      if (wrapBtn) {
        const wrapper = wrapBtn.closest('.code-block-wrapper');
        if (!wrapper || !contentEl.contains(wrapper)) return;

        const wrap = wrapper.getAttribute('data-code-wrap') !== 'true';
        if (wrap) {
          wrapper.setAttribute('data-code-wrap', 'true');
        } else {
          wrapper.removeAttribute('data-code-wrap');
        }
        wrapBtn.setAttribute('aria-pressed', String(wrap));
        dispatchReaderLayoutChange(wrapper);
        return;
      }

      // 1 & 2. Copy Code button in standard code blocks and Mermaid header
      const copyBtn = target.closest('.copy-code-btn, .lumi-mermaid-copy-btn');
      if (copyBtn instanceof HTMLElement) {
        await copyCodeButtonWithFeedback(copyBtn, safeSetTimeout, latest.showToast);
        return;
      }

      const mermaidTool = target.closest<HTMLButtonElement>(
        'button[data-mermaid-view-action], button[data-mermaid-action]',
      );
      const mermaidCard = mermaidTool?.closest<HTMLElement>('.lumi-mermaid-container');
      if (mermaidTool && mermaidCard) {
        const { mermaidViewAction, mermaidAction } = mermaidTool.dataset;
        if (mermaidViewAction) {
          setMermaidView(mermaidCard, mermaidViewAction);
          if (mermaidViewAction === 'diagram') void latest.hydrateMermaidContainers(mermaidCard);
        } else if (mermaidAction) {
          await runMermaidAction(mermaidCard, mermaidAction);
        }
        return;
      }

      // 4. Retry button for failed Mermaid diagrams
      const expandButton = target.closest<HTMLButtonElement>('.lumi-mermaid-expand-btn');
      const expandCard = expandButton?.closest<HTMLElement>('.lumi-mermaid-container');
      if (expandButton && expandCard) {
        const expanded = expandCard.toggleAttribute('data-mermaid-expanded');
        expandButton.setAttribute('aria-expanded', String(expanded));
        expandButton.textContent = expanded ? '收起图表' : '展开完整图表';
        dispatchReaderLayoutChange(expandCard);
        if (!expanded && expandButton.getBoundingClientRect().top < 0) {
          expandButton.scrollIntoView?.({ block: 'nearest' });
        }
        return;
      }

      const copyError = target.closest('.lumi-mermaid-copy-error-btn');
      const errorCard = copyError?.closest<HTMLElement>('.lumi-mermaid-container');
      if (errorCard) {
        const code = safeDecodeURIComponent(errorCard.dataset.mermaidCode ?? '');
        const error = errorCard.querySelector('[data-mermaid-error-message]')?.textContent ?? '';
        const copied = await copyTextToClipboard(formatMermaidDiagnostic(code, error));
        latest.showToast(copied ? '已复制源码与报错' : '复制失败，请重试');
        return;
      }

      const mermaidRetryBtn = target.closest('.lumi-mermaid-retry-btn') as HTMLButtonElement | null;
      if (mermaidRetryBtn) {
        const container = mermaidRetryBtn.closest<HTMLElement>('.lumi-mermaid-container');
        if (container) {
          container.removeAttribute('data-mermaid-rendered');
          container.removeAttribute('data-mermaid-theme');
          container.removeAttribute('data-mermaid-look');
          void latest.hydrateMermaidContainers(container);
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

      // 6. Obsidian WikiLinks [[Doc#Heading|Alias]] Click Resolution
      const wikiLink = target.closest('.obsidian-wikilink') as HTMLAnchorElement | null;
      if (wikiLink) {
        e.preventDefault();
        e.stopPropagation();
        const rawDoc = wikiLink.getAttribute('data-wikilink-doc') || '';
        const rawHeading = wikiLink.getAttribute('data-wikilink-heading') || '';

        const targetDoc = safeDecodeURIComponent(rawDoc).trim();
        const targetHeading = safeDecodeURIComponent(rawHeading).trim();

        // A. Same document heading jump (case-insensitive, extension-insensitive)
        if (
          targetHeading &&
          (!targetDoc ||
            normalizeWikiDocName(targetDoc) ===
              normalizeWikiDocName(latest.currentBook?.title ?? ''))
        ) {
          if (latest.navigation?.hasExecutor()) {
            latest.navigation.dispatch({
              type: 'anchor',
              bookId: latest.currentBook?.id,
              anchor: targetHeading,
              highlightFlash: true,
              notFoundToast: `本篇未找到对应章节: "${targetHeading}"`,
            });
            return;
          }
          const content = contentRef.current;
          const matchedEl = content
            ? (findMarkdownHeading(content, targetHeading) ??
              Array.from(content.querySelectorAll<HTMLElement>('[id]')).find(
                element => element.id === `heading-${targetHeading}`,
              ))
            : null;
          if (matchedEl) {
            revealFoldScope(matchedEl);
            scrollReaderElement(matchedEl, { behavior: 'smooth' });
            matchedEl.classList.add(...ANCHOR_FLASH_CLASSES);
            safeSetTimeout(() => {
              matchedEl.classList.remove(...ANCHOR_FLASH_CLASSES);
            }, 1600);
          } else {
            latest.showToast(`本篇未找到对应章节: "${targetHeading}"`);
          }
          return;
        }

        // B. Cross-document Link: Search in Bookshelf (never reload the current book)
        if (targetDoc) {
          const matchedBook = findBestWikiTargetBook(
            latest.books.filter(book => book.id !== latest.currentBook?.id),
            targetDoc,
          );

          if (matchedBook) {
            latest.showToast(`正在跳转至书架笔记: "${matchedBook.title}"...`);
            const slug = targetHeading ? normalizeHeadingSlug(targetHeading) : null;
            // Publish after the new book opens. The session already records the cross-book departure.
            await latest.onSelectBook(matchedBook.id, { keepPendingAnchor: true });
            if (slug) {
              latest.setPendingAnchor(slug);
              latest.navigation?.dispatch({
                type: 'anchor',
                bookId: matchedBook.id,
                anchor: slug,
                highlightFlash: true,
                recordHistory: false,
              });
            }
          } else await openLocalMarkdown(targetDoc, targetHeading);
          return;
        }
      }

      // 7. Footnotes References & Backreferences
      const fnRef = target.closest<HTMLElement>('.footnote-ref');
      if (fnRef) {
        e.preventDefault();
        e.stopPropagation();
        const id = fnRef.getAttribute('data-footnote-ref');
        if (!id) return;
        const targetId = `fn-${id}`;
        const targetEl = document.getElementById(targetId);
        if (!targetEl || !contentEl.contains(targetEl)) return;
        const jump = () => {
          if (latest.navigation?.hasExecutor()) {
            latest.navigation.dispatch({
              type: 'footnote',
              bookId: latest.currentBook?.id,
              targetId,
              flashVariant: 'ref',
            });
            return;
          }
          revealFoldScope(targetEl);
          scrollReaderElement(targetEl, { behavior: 'smooth' });
          targetEl.classList.add('bg-m3e-primary/15', 'rounded-m3e-sm', 'transition-colors');
          safeSetTimeout(() => {
            targetEl.classList.remove('bg-m3e-primary/15', 'rounded-m3e-sm', 'transition-colors');
          }, 1800);
        };
        if (latest.onFootnotePreview) {
          latest.onFootnotePreview({
            anchor: fnRef,
            target: targetEl,
            jump,
            followLink: event => {
              void handleClick(event);
            },
          });
        } else jump();
        return;
      }

      const fnBackref = target.closest('.footnote-backref') as HTMLAnchorElement | null;
      if (fnBackref) {
        e.preventDefault();
        e.stopPropagation();
        const id = fnBackref.getAttribute('data-footnote-backref');
        if (!id) return;
        const targetId = `fnref-${id}`;
        if (latest.navigation?.hasExecutor()) {
          latest.navigation.dispatch({
            type: 'footnote',
            bookId: latest.currentBook?.id,
            targetId,
            flashVariant: 'backref',
          });
          return;
        }
        const targetEl = document.getElementById(targetId);
        if (targetEl) {
          revealFoldScope(targetEl);
          scrollReaderElement(targetEl, { behavior: 'smooth' });
          targetEl.classList.add('bg-m3e-primary/25', 'rounded-m3e-sm', 'transition-colors');
          safeSetTimeout(() => {
            targetEl.classList.remove('bg-m3e-primary/25', 'rounded-m3e-sm', 'transition-colors');
          }, 1800);
        }
        return;
      }

      // 8. Standard external / embedded / internal anchor links
      const anchor = target.closest('a');
      if (!anchor) return;
      if (
        anchor.classList.contains('obsidian-wikilink') ||
        anchor.classList.contains('footnote-ref') ||
        anchor.classList.contains('footnote-backref')
      ) {
        return;
      }
      const href = anchor.getAttribute('href');
      if (!href) return;

      if (handleReaderLinkClick(e, href, { showToast: latest.showToast }) !== 'unhandled') {
        return;
      }

      if (href.startsWith('#')) {
        e.preventDefault();
        e.stopPropagation();
        const targetId = safeDecodeURIComponent(href.slice(1).trim());
        if (!targetId) return;
        if (latest.navigation?.hasExecutor()) {
          latest.navigation.dispatch({
            type: 'anchor',
            bookId: latest.currentBook?.id,
            anchor: targetId,
          });
          return;
        }
        const content = contentRef.current;
        const targetEl =
          document.getElementById(targetId) ??
          document.getElementById(`heading-${targetId}`) ??
          (content ? findMarkdownHeading(content, targetId) : null);
        if (targetEl) {
          revealFoldScope(targetEl);
          scrollReaderElement(targetEl, { behavior: 'smooth' });
        }
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      await openLocalMarkdown(href);
    };

    // B-30：change 也走 ref 转发，handleTaskChange 身份变化同样不应重绑监听。
    const handleChange = (e: Event) => delegatedRef.current.handleTaskChange(e);
    const handleToggle = (event: Event) => {
      if (event.target instanceof Element && event.target.matches('.lumi-mermaid-error-details')) {
        dispatchReaderLayoutChange(event.target);
      }
    };
    const handleDoubleClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const container = event.target
        .closest('.mermaid-svg-container')
        ?.closest<HTMLElement>('.lumi-mermaid-container');
      if (container) void runMermaidAction(container, 'zoom');
    };
    contentEl.addEventListener('click', handleClick);
    contentEl.addEventListener('change', handleChange);
    contentEl.addEventListener('dblclick', handleDoubleClick);
    contentEl.addEventListener('toggle', handleToggle, true);
    return () => {
      contentEl.removeEventListener('click', handleClick);
      contentEl.removeEventListener('change', handleChange);
      contentEl.removeEventListener('dblclick', handleDoubleClick);
      contentEl.removeEventListener('toggle', handleToggle, true);
    };
  }, [contentRef, safeSetTimeout]);
}
