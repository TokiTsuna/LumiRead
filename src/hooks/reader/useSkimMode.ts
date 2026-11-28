import { use, useContext, useLayoutEffect, type RefObject } from 'react';
import { UIContext, UIStoreContext } from '@/contexts/UIContext';

const SKIM_COLLAPSIBLE_SELECTOR = 'p, ul, ol, blockquote';
const SKIM_PROTECTED_ANCESTOR_SELECTOR =
  'pre, .code-block-wrapper, .lumi-mermaid-container, .katex-display, .katex-display-wrapper, math[display="block"], .obsidian-callout, .callout, table, .table-wrapper, figure, figcaption';
const SKIM_INTERACTIVE_SELECTOR = 'a, button, input, summary, mark[data-highlight-id]';

function isSkimCollapsibleBlock(root: HTMLElement, block: Element): boolean {
  if (!root.contains(block)) return false;
  if (block.closest(SKIM_PROTECTED_ANCESTOR_SELECTOR)) return false;
  if (
    block.tagName === 'P' &&
    block.querySelector('img, figure, .katex-display, math[display="block"]')
  ) {
    return false;
  }
  return true;
}

/**
 * 非破坏性骨架速览（Skim Mode）：仅在根节点切换 `.reader-content--skim` CSS 类，
 * 并允许点击已折叠段落/列表切换 `data-skim-expanded` 局部展开细读，零 DOM 节点增删。
 */
export function useSkimMode(contentRef: RefObject<HTMLElement | null>, syncKey?: string): void {
  const uiStore = useContext(UIStoreContext)?.store;
  const legacyUI = uiStore ? undefined : use(UIContext);
  const legacyActive = legacyUI?.isSkimMode ?? false;

  useLayoutEffect(() => {
    const root = contentRef.current;
    if (!root) return;

    const clearExpanded = () => {
      root.querySelectorAll('[data-skim-expanded]').forEach(node => {
        node.removeAttribute('data-skim-expanded');
      });
    };

    const handleClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest(SKIM_INTERACTIVE_SELECTOR)) return;
      const selection = root.ownerDocument.defaultView?.getSelection?.()?.toString().trim();
      if (selection) return;
      const block = target.closest(SKIM_COLLAPSIBLE_SELECTOR);
      if (!block || !isSkimCollapsibleBlock(root, block)) return;
      if (block.getAttribute('data-skim-expanded') === 'true') {
        block.removeAttribute('data-skim-expanded');
      } else {
        block.setAttribute('data-skim-expanded', 'true');
      }
    };

    let listening = false;
    const sync = (active: boolean) => {
      root.classList.toggle('reader-content--skim', active);
      if (active && !listening) {
        root.addEventListener('click', handleClick);
        listening = true;
      } else if (!active && listening) {
        root.removeEventListener('click', handleClick);
        listening = false;
        clearExpanded();
      } else if (!active) {
        clearExpanded();
      }
    };

    sync(uiStore ? uiStore.getState().isSkimMode : legacyActive);
    const unsubscribe = uiStore
      ? uiStore.subscribe(() => sync(uiStore.getState().isSkimMode))
      : undefined;

    return () => {
      unsubscribe?.();
      if (listening) root.removeEventListener('click', handleClick);
      root.classList.remove('reader-content--skim');
      clearExpanded();
    };
  }, [uiStore, legacyActive, contentRef, syncKey]);
}
