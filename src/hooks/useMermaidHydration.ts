import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import {
  getCachedMermaidSvg,
  mermaidThemeVariant,
  renderMermaidSvgSafe,
  type MermaidThemeVariant,
} from '@/services/mermaidService';
import {
  renderMermaidDisabledHtml,
  renderMermaidErrorHtml,
  renderMermaidLoadingHtml,
  renderMermaidSvgWrapperHtml,
} from '@/utils/mermaidTemplates';
import { dispatchReaderLayoutChange } from '@/utils/readerScroll';

export interface UseMermaidHydrationOptions {
  contentRef: RefObject<HTMLElement | null>;
  /** 可选滚动视口容器，供 IntersectionObserver 懒水合使用。 */
  containerRef?: RefObject<HTMLElement | null>;
  settings: { enableMermaid: boolean; theme: string };
  /** Changes only when the sanitized base body is replaced. */
  contentVersion?: string;
}

export interface UseMermaidHydrationResult {
  hydrateMermaidContainers(targetContainer?: HTMLElement): Promise<void>;
  hydrateMermaidForPrint(targetContainer: HTMLElement): Promise<void>;
}

function decodeMermaidCode(rawEncoded: string): string {
  try {
    return decodeURIComponent(rawEncoded);
  } catch {
    return rawEncoded;
  }
}

/**
 * A render result may only be painted while its
 * container is still mounted and waiting on this exact render and theme variant.
 * A caller timeout leaves the same render in error state; its late success
 * may recover that fallback, but never supersede a retry or disabled state.
 */
function isStillCurrentRender(
  container: HTMLElement,
  themeVariantAtRender: MermaidThemeVariant,
  renderId: string,
): boolean {
  const state = container.getAttribute('data-mermaid-rendered');
  return (
    container.isConnected &&
    (state === 'loading' || state === 'error') &&
    container.getAttribute('data-mermaid-render-id') === renderId &&
    container.getAttribute('data-mermaid-theme') === themeVariantAtRender
  );
}

/**
 * useMermaidHydration
 *
 * Owns the native DOM hydration pipeline for Mermaid diagrams rendered by the
 * Markdown viewer:
 * - Normalizes the 5 reading themes to `'light' | 'dark'` so `paper <-> sepia`
 *   or `dark <-> forest <-> amber` triggers 0 SVG innerHTML rewrites.
 * - Uses `IntersectionObserver({ rootMargin: '400px 0px' })` to lazily hydrate
 *   off-screen diagrams only when approaching the viewport.
 * - Dispatches `lumi-layout-change` when a diagram body changes so pagination
 *   recalculates without a broad MutationObserver.
 */
export function useMermaidHydration(
  options: UseMermaidHydrationOptions,
): UseMermaidHydrationResult {
  const { contentRef, containerRef, settings, contentVersion } = options;
  const themeVariant: MermaidThemeVariant = mermaidThemeVariant(settings.theme);
  const enableMermaid = settings.enableMermaid;
  const runIdRef = useRef(0);
  const renderIdRef = useRef(0);
  const [pendingRenders] = useState(() => new WeakMap<HTMLElement, Promise<void>>());

  const hydrateSingleContainer = useCallback(
    (container: HTMLElement, currentRunId: number): Promise<void> | undefined => {
      const rawEncoded = container.getAttribute('data-mermaid-code');
      if (!rawEncoded) return;

      const bodyEl = container.querySelector<HTMLElement>('.lumi-mermaid-body');
      if (!bodyEl) return;

      const rawCode = decodeMermaidCode(rawEncoded);

      if (!enableMermaid) {
        if (container.getAttribute('data-mermaid-rendered') === 'disabled') return;
        bodyEl.innerHTML = renderMermaidDisabledHtml(rawCode);
        container.setAttribute('data-mermaid-rendered', 'disabled');
        container.setAttribute('data-mermaid-theme', themeVariant);
        dispatchReaderLayoutChange(container);
        return;
      }

      const currentState = container.getAttribute('data-mermaid-rendered');
      const renderedTheme = container.getAttribute('data-mermaid-theme');
      const hasSvg = !!bodyEl.querySelector('svg');

      // Keep a hydrated diagram intact when theme variant (light|dark) did not change.
      if (currentState === 'rendered' && renderedTheme === themeVariant && hasSvg) {
        return;
      }

      const cachedSvg = getCachedMermaidSvg(rawCode, themeVariant);
      if (cachedSvg) {
        if (renderedTheme !== themeVariant || !hasSvg) {
          bodyEl.innerHTML = renderMermaidSvgWrapperHtml(cachedSvg);
          dispatchReaderLayoutChange(container);
        }
        container.setAttribute('data-mermaid-rendered', 'rendered');
        container.setAttribute('data-mermaid-theme', themeVariant);
        return;
      }

      if (currentState === 'loading') {
        if (
          renderedTheme === themeVariant &&
          container.getAttribute('data-mermaid-render-id')?.startsWith(`${currentRunId}:`)
        ) {
          return pendingRenders.get(container);
        }
        container.setAttribute('data-mermaid-theme', themeVariant);
      }

      if (currentState === 'error' && renderedTheme === themeVariant) {
        return;
      }

      const renderId = `${currentRunId}:${++renderIdRef.current}`;
      container.setAttribute('data-mermaid-render-id', renderId);
      container.setAttribute('data-mermaid-rendered', 'loading');
      container.setAttribute('data-mermaid-theme', themeVariant);
      bodyEl.innerHTML = renderMermaidLoadingHtml();

      const variantAtRender = themeVariant;
      const isCurrentRender = (): boolean =>
        runIdRef.current === currentRunId &&
        isStillCurrentRender(container, variantAtRender, renderId) &&
        contentRef.current?.contains(bodyEl) === true;

      const pending = renderMermaidSvgSafe(rawCode, variantAtRender, {
        onLateSettled: lateResult => {
          if (!isCurrentRender()) return;
          if (lateResult.success && lateResult.svg) {
            bodyEl.innerHTML = renderMermaidSvgWrapperHtml(lateResult.svg);
            container.setAttribute('data-mermaid-rendered', 'rendered');
            dispatchReaderLayoutChange(container);
          }
        },
      })
        .then(result => {
          if (!isCurrentRender()) return;
          if (result.success && result.svg) {
            bodyEl.innerHTML = renderMermaidSvgWrapperHtml(result.svg);
            container.setAttribute('data-mermaid-rendered', 'rendered');
            container.setAttribute('data-mermaid-theme', variantAtRender);
          } else {
            const errorMsg = result.error || '图表语法解析异常';
            bodyEl.innerHTML = renderMermaidErrorHtml(errorMsg, result.code);
            container.setAttribute('data-mermaid-rendered', 'error');
            container.setAttribute('data-mermaid-theme', variantAtRender);
          }
          dispatchReaderLayoutChange(container);
        })
        .catch(err => {
          if (!isCurrentRender()) return;
          const errorMsg = err instanceof Error ? err.message : '图表渲染异常';
          bodyEl.innerHTML = renderMermaidErrorHtml(errorMsg);
          container.setAttribute('data-mermaid-rendered', 'error');
          container.setAttribute('data-mermaid-theme', variantAtRender);
          dispatchReaderLayoutChange(container);
        });
      pendingRenders.set(container, pending);
      return pending;
    },
    [contentRef, enableMermaid, pendingRenders, themeVariant],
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

  // Invalidate stale render callbacks only when enableMermaid or light|dark variant changes.
  useLayoutEffect(() => {
    return () => {
      runIdRef.current += 1;
    };
  }, [hydrateSingleContainer]);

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
      const renderedTheme = container.getAttribute('data-mermaid-theme');
      const hasSvg = !!container.querySelector('.lumi-mermaid-body svg');
      if (state === 'rendered' && renderedTheme === themeVariant && hasSvg) {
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
    themeVariant,
    hydrateSingleContainer,
  ]);

  return { hydrateMermaidContainers, hydrateMermaidForPrint };
}
