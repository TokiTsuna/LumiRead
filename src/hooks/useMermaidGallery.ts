import { useEffect, useState } from 'react';
import type { MermaidLook } from '@/schemas/reader';
import { getCachedMermaidSvg, renderMermaidSvgSafe } from '@/services/mermaidService';
import { readMountedMermaidSvg, type MermaidGallery } from '@/utils/mermaidGallery';

interface GallerySession {
  session: number;
  code: string;
  svgHtml: string;
  theme: string;
  look: MermaidLook;
  gallery?: MermaidGallery;
}

interface Selection {
  session: number;
  index: number;
  code: string;
  svgHtml: string;
}

interface GalleryView {
  index: number;
  count: number;
  code: string;
  svgHtml: string;
  error?: string;
  select(index: number): void;
}

function initialSelection(display: GallerySession): Selection {
  return {
    session: display.session,
    index: display.gallery?.initialIndex ?? 0,
    code: display.code,
    svgHtml: display.svgHtml,
  };
}

export function useMermaidGallery(display: GallerySession, open: boolean): GalleryView {
  const [selection, setSelection] = useState(() => initialSelection(display));
  const [result, setResult] = useState<{ selection: Selection; svgHtml: string; error?: string }>();
  if (selection.session !== display.session) {
    setSelection(initialSelection(display));
    setResult(undefined);
  }
  const { theme, look, gallery } = display;

  useEffect(() => {
    if (!open || selection.svgHtml || selection.session !== display.session) return;
    let active = true;
    const settle = (svgHtml?: string, error?: string) => {
      if (active) setResult({ selection, svgHtml: svgHtml ?? '', error });
    };
    void renderMermaidSvgSafe(selection.code, theme, {
      look,
      onLateSettled: late => {
        if (late.success) settle(late.svg);
      },
    }).then(
      response =>
        settle(response.svg, response.success ? undefined : (response.error ?? '图表语法解析异常')),
      error => settle(undefined, error instanceof Error ? error.message : '图表渲染异常'),
    );
    return () => {
      active = false;
    };
  }, [display.session, look, open, selection, theme]);

  function select(index: number): void {
    const entry = gallery?.entries[index];
    if (!open || !entry) return;
    const initialSvg = index === gallery?.initialIndex ? display.svgHtml : '';
    const svgHtml =
      readMountedMermaidSvg(entry.container, theme, look) ||
      initialSvg ||
      getCachedMermaidSvg(entry.code, theme, look) ||
      '';
    setSelection({ session: display.session, index, code: entry.code, svgHtml });
    setResult(undefined);
  }

  const settled = result?.selection === selection ? result : undefined;
  return {
    index: selection.index,
    count: gallery?.entries.length ?? 1,
    code: selection.code,
    svgHtml: selection.svgHtml || settled?.svgHtml || '',
    error: settled?.error,
    select,
  };
}
