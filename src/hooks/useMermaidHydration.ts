import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { MermaidLook, ReadingMode } from '@/schemas/reader';
import { resolveMermaidTheme } from '@/services/mermaidTheme';
import {
  getCachedMermaidSvg,
  renderMermaidSvgSafe,
  type MermaidRenderResult,
} from '@/services/mermaidService';
import {
  renderMermaidDisabledHtml,
  renderMermaidErrorHtml,
  renderMermaidLoadingHtml,
  renderMermaidSvgWrapperHtml,
} from '@/utils/mermaidTemplates';
import { dispatchReaderLayoutChange } from '@/utils/readerScroll';
import { safeDecodeURIComponent } from '@/utils/linkUtils';

export interface UseMermaidHydrationOptions {
  contentRef: RefObject<HTMLElement | null>;
  /** 可选滚动视口容器，供 IntersectionObserver 懒水合使用。 */
  containerRef?: RefObject<HTMLElement | null>;
  settings: {
    enableMermaid: boolean;
    theme: string;
    mermaidLook?: MermaidLook;
    readingMode?: ReadingMode;
  };
  /** Changes only when the sanitized base body is replaced. */
  contentVersion?: string;
}

export interface UseMermaidHydrationResult {
  hydrateMermaidContainers(targetContainer?: HTMLElement): Promise<void>;
  hydrateMermaidForPrint(targetContainer: HTMLElement): Promise<void>;
}

function matchesAppearance(container: HTMLElement, theme: string, look: MermaidLook): boolean {
  return container.dataset.mermaidTheme === theme && container.dataset.mermaidLook === look;
}

function measureMermaidCard(svg: Element): Element | null {
  const container = svg.closest('.lumi-mermaid-container');
  const height = svg.getBoundingClientRect().height;
  const large = height > 560;
  if (!container || height <= 0 || container.hasAttribute('data-mermaid-large') === large)
    return null;
  container.toggleAttribute('data-mermaid-large', large);
  return container;
}

/** Hydrate diagrams near the viewport, or on demand for retry and printing. */
export function useMermaidHydration(
  options: UseMermaidHydrationOptions,
): UseMermaidHydrationResult {
  const { contentRef, containerRef, settings, contentVersion } = options;
  const theme = resolveMermaidTheme(settings.theme);
  const { mermaidLook: look = 'classic', enableMermaid } = settings;
  const runIdRef = useRef(0);
  const renderIdRef = useRef(0);
  const sizeObserverRef = useRef<ResizeObserver | null>(null);
  const [pendingRenders] = useState(() => new WeakMap<HTMLElement, Promise<void>>());

  const hydrateSingleContainer = useCallback(
    (container: HTMLElement, currentRunId: number): Promise<void> | undefined => {
      const rawEncoded = container.dataset.mermaidCode;
      const body = container.querySelector<HTMLElement>('.lumi-mermaid-body');
      if (rawEncoded === undefined || !body) return;

      const code = safeDecodeURIComponent(rawEncoded);
      const { dataset } = container;
      const paint = (state: string, html: string): void => {
        if (state === 'disabled' || dataset.mermaidRendered === 'disabled') {
          for (const button of container.querySelectorAll<HTMLButtonElement>(
            'button[data-mermaid-action]',
          )) {
            button.disabled = state === 'disabled';
          }
        }
        const previousSvg = body.querySelector('.mermaid-svg-container > svg');
        if (previousSvg) sizeObserverRef.current?.unobserve(previousSvg);
        container.removeAttribute('data-mermaid-large');
        body.innerHTML = html;
        dataset.mermaidRendered = state;
        dataset.mermaidTheme = theme;
        dataset.mermaidLook = look;
        const svg = body.querySelector('.mermaid-svg-container > svg');
        if (svg) {
          measureMermaidCard(svg);
          sizeObserverRef.current?.observe(svg);
        }
        dispatchReaderLayoutChange(container);
      };
      const showSvg = (svg: string) =>
        paint(
          'rendered',
          renderMermaidSvgWrapperHtml(svg, container.hasAttribute('data-mermaid-expanded')),
        );

      const state = dataset.mermaidRendered;
      if (!enableMermaid) {
        if (state !== 'disabled') paint('disabled', renderMermaidDisabledHtml(code));
        return;
      }

      const currentAppearance = matchesAppearance(container, theme, look);
      if (
        currentAppearance &&
        state === 'rendered' &&
        body.querySelector('.mermaid-svg-container > svg')
      ) {
        return;
      }

      const cached = getCachedMermaidSvg(code, theme, look);
      if (cached) {
        showSvg(cached);
        return;
      }
      if (currentAppearance && state === 'error') return;
      if (
        currentAppearance &&
        state === 'loading' &&
        dataset.mermaidRenderId?.startsWith(`${currentRunId}:`)
      ) {
        return pendingRenders.get(container);
      }

      const renderId = `${currentRunId}:${++renderIdRef.current}`;
      dataset.mermaidRenderId = renderId;
      paint('loading', renderMermaidLoadingHtml());

      const isCurrent = () =>
        runIdRef.current === currentRunId &&
        dataset.mermaidRenderId === renderId &&
        (dataset.mermaidRendered === 'loading' || dataset.mermaidRendered === 'error') &&
        matchesAppearance(container, theme, look) &&
        container.isConnected &&
        contentRef.current?.contains(body) === true;

      const paintResult = (result: MermaidRenderResult) => {
        if (!isCurrent()) return;
        if (result.success && result.svg) {
          showSvg(result.svg);
        } else {
          paint('error', renderMermaidErrorHtml(result.error ?? '图表语法解析异常', code));
        }
      };

      const pending = renderMermaidSvgSafe(code, theme, {
        look,
        onLateSettled: result => {
          if (result.success) paintResult(result);
        },
      })
        .then(paintResult)
        .catch((error: unknown) =>
          paintResult({
            success: false,
            error: error instanceof Error ? error.message : '图表渲染异常',
            code,
          }),
        );
      pendingRenders.set(container, pending);
      return pending;
    },
    [contentRef, enableMermaid, look, pendingRenders, theme],
  );

  const hydrateMermaidContainers = useCallback(
    async (targetContainer?: HTMLElement) => {
      if (!contentRef.current) return;
      const currentRunId = runIdRef.current;

      if (targetContainer) {
        if (contentRef.current.contains(targetContainer)) {
          void hydrateSingleContainer(targetContainer, currentRunId);
        }
        return;
      }

      const containers =
        contentRef.current.querySelectorAll<HTMLElement>('.lumi-mermaid-container');
      if (containers.length === 0) return;

      for (const container of containers) {
        void hydrateSingleContainer(container, currentRunId);
      }
    },
    [contentRef, hydrateSingleContainer],
  );

  const hydrateMermaidForPrint = useCallback(
    async (targetContainer: HTMLElement) => {
      if (contentRef.current?.contains(targetContainer)) {
        await hydrateSingleContainer(targetContainer, runIdRef.current);
      }
    },
    [contentRef, hydrateSingleContainer],
  );

  // Invalidate stale render callbacks when the rendering settings change.
  useLayoutEffect(() => {
    return () => {
      runIdRef.current += 1;
    };
  }, [hydrateSingleContainer]);

  useLayoutEffect(() => {
    if (typeof ResizeObserver !== 'function' || !contentRef.current) return;
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) dispatchReaderLayoutChange(measureMermaidCard(entry.target));
    });
    sizeObserverRef.current = observer;
    contentRef.current
      .querySelectorAll('.mermaid-svg-container > svg')
      .forEach(svg => observer.observe(svg));
    return () => {
      observer.disconnect();
      sizeObserverRef.current = null;
    };
  }, [contentRef, contentVersion]);

  const readingMode = settings.readingMode;
  useLayoutEffect(() => {
    contentRef.current
      ?.querySelectorAll('.lumi-mermaid-container[data-mermaid-large]')
      .forEach(dispatchReaderLayoutChange);
  }, [contentRef, readingMode]);

  // Lazy hydration via IntersectionObserver (rootMargin: '400px 0px');
  // falls back to eager hydration when Mermaid is disabled or IntersectionObserver is unavailable.
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const containers = Array.from(content.querySelectorAll<HTMLElement>('.lumi-mermaid-container'));
    if (containers.length === 0) return;

    const currentRunId = runIdRef.current;
    if (!enableMermaid || typeof IntersectionObserver !== 'function') {
      for (const container of containers) {
        hydrateSingleContainer(container, currentRunId);
      }
      return;
    }

    const observer = new IntersectionObserver(
      entries => {
        if (runIdRef.current !== currentRunId) return;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const target = entry.target as HTMLElement;
          observer.unobserve(target);
          hydrateSingleContainer(target, currentRunId);
        }
      },
      {
        root: containerRef?.current ?? null,
        rootMargin: '400px 0px',
      },
    );

    for (const container of containers) {
      const state = container.getAttribute('data-mermaid-rendered');
      const hasSvg = container.querySelector('.mermaid-svg-container > svg');
      if (state === 'rendered' && matchesAppearance(container, theme, look) && hasSvg) {
        continue;
      }
      observer.observe(container);
    }

    return () => {
      observer.disconnect();
    };
  }, [
    contentRef,
    containerRef,
    contentVersion,
    enableMermaid,
    theme,
    look,
    hydrateSingleContainer,
  ]);

  return { hydrateMermaidContainers, hydrateMermaidForPrint };
}
