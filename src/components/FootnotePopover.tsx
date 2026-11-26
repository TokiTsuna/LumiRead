import { useLayoutEffect, useRef } from 'react';
import { AnchoredPopover } from '@/components/AnchoredPopover';
import { m3eButton } from '@/components/ui/m3e';

export interface FootnotePreview {
  anchor: HTMLElement;
  target: HTMLElement;
  jump(): void;
  followLink(event: MouseEvent, link: HTMLAnchorElement): void;
}

interface FootnotePopoverProps {
  preview: FootnotePreview;
  onClose(): void;
}

export function FootnotePopover({ preview, onClose }: FootnotePopoverProps) {
  const bodyRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const { target } = preview;
    const clone = target.cloneNode(true);
    if (!(clone instanceof HTMLElement)) return;
    clone
      .querySelectorAll('.footnote-backref, [role~="doc-backlink"]')
      .forEach(node => node.remove());
    clone.querySelectorAll('[id], a[name]').forEach(node => {
      node.removeAttribute('id');
      if (node.matches('a')) node.removeAttribute('name');
    });
    bodyRef.current?.replaceChildren(...Array.from(clone.childNodes));
  }, [preview]);

  return (
    <AnchoredPopover anchor={preview.anchor} label="脚注预览" onClose={onClose}>
      <h2 className="mb-2.5 pr-8 text-sm font-semibold tracking-tight text-m3e-on-surface">脚注</h2>
      <div
        ref={bodyRef}
        className="max-h-[50vh] overflow-auto break-words rounded-m3e-md bg-m3e-container-low/80 p-3 text-xs leading-relaxed text-m3e-on-surface [&_a]:underline"
        onClick={event => {
          const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
          if (!(link instanceof window.HTMLAnchorElement)) return;
          onClose();
          preview.followLink(event.nativeEvent, link);
          event.preventDefault();
        }}
      />
      <button
        type="button"
        className={m3eButton({ variant: 'tonal', size: 'sm', className: 'mt-3 w-full' })}
        onClick={() => {
          onClose();
          preview.jump();
        }}
      >
        跳转至脚注区 →
      </button>
    </AnchoredPopover>
  );
}
