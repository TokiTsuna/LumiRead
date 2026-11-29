import type { MermaidLook } from '@/schemas/reader';
import { safeDecodeURIComponent } from '@/utils/linkUtils';

export interface MermaidGalleryEntry {
  code: string;
  container: HTMLElement;
}

export interface MermaidGallery {
  entries: readonly MermaidGalleryEntry[];
  initialIndex: number;
}

export function collectMermaidGallery(
  content: HTMLElement,
  selected: HTMLElement,
): MermaidGallery | undefined {
  const entries = Array.from(
    content.querySelectorAll<HTMLElement>('.lumi-mermaid-container[data-mermaid-code]'),
    container => ({ container, code: safeDecodeURIComponent(container.dataset.mermaidCode ?? '') }),
  );
  const initialIndex = entries.findIndex(entry => entry.container === selected);
  return initialIndex < 0 ? undefined : { entries, initialIndex };
}

export function readMountedMermaidSvg(
  container: HTMLElement,
  theme: string,
  look: MermaidLook,
): string | undefined {
  if (container.dataset.mermaidTheme !== theme || container.dataset.mermaidLook !== look) return;
  return container.querySelector('.mermaid-svg-container > svg')?.outerHTML;
}
