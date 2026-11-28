import { useLayoutEffect, type RefObject } from 'react';
import { countCodeLines } from '@/utils/codeLines';
import { dispatchReaderLayoutChange, READER_LAYOUT_CHANGE_EVENT } from '@/utils/readerScroll';

export function useCodeLineNumbers(
  contentRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  contentVersion: string,
): void {
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!enabled || !content) return;

    const gutters = new Map<Element, HTMLElement>();
    for (const body of content.querySelectorAll('.code-block-wrapper > .code-body')) {
      const pre = body.querySelector(':scope > pre');
      const code = pre?.querySelector(':scope > code');
      if (!pre || !code) continue;

      const gutter = body.ownerDocument.createElement('div');
      gutter.className = 'code-gutter select-none';
      gutter.setAttribute('aria-hidden', 'true');
      gutter.setAttribute('data-lumi-decoration', 'true');
      const lineCount = countCodeLines(code.textContent ?? '');
      gutter.setAttribute(
        'data-line-numbers',
        Array.from({ length: lineCount }, (_, i) => i + 1).join('\n'),
      );
      pre.before(gutter);
      body.setAttribute('data-code-gutter', 'true');
      gutters.set(pre, gutter);
    }
    if (!gutters.size) return;

    const syncScroll = (event: Event) => {
      if (!(event.target instanceof Element)) return;
      const gutter = gutters.get(event.target);
      if (gutter) gutter.scrollTop = event.target.scrollTop;
    };
    const syncAfterWrap = (event: Event) => {
      if (!(event.target instanceof Element) || !event.target.matches('.code-block-wrapper'))
        return;
      const pre = event.target.querySelector(':scope > .code-body > pre');
      if (!pre) return;
      const gutter = gutters.get(pre);
      if (gutter) gutter.scrollTop = pre.scrollTop;
    };
    for (const [pre, gutter] of gutters) gutter.scrollTop = pre.scrollTop;
    // The inner pre can scroll vertically in paginated mode. Capture its non-bubbling scroll.
    content.addEventListener('scroll', syncScroll, { capture: true, passive: true });
    content.addEventListener(READER_LAYOUT_CHANGE_EVENT, syncAfterWrap);
    dispatchReaderLayoutChange(content);

    return () => {
      content.removeEventListener('scroll', syncScroll, true);
      content.removeEventListener(READER_LAYOUT_CHANGE_EVENT, syncAfterWrap);
      for (const gutter of gutters.values()) {
        gutter.parentElement?.removeAttribute('data-code-gutter');
        gutter.remove();
      }
      if (content.isConnected) dispatchReaderLayoutChange(content);
    };
  }, [contentRef, enabled, contentVersion]);
}
