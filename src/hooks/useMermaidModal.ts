import { useCallback, useState } from 'react';
import type { MermaidGallery } from '@/utils/mermaidGallery';

export interface MermaidModalState {
  isOpen: boolean;
  svgHtml: string;
  code: string;
  gallery?: MermaidGallery;
}

export interface UseMermaidModalResult {
  modalDiagram: MermaidModalState | null;
  openMermaidModal(svgHtml: string, code: string, gallery?: MermaidGallery): void;
  closeMermaidModal(): void;
}

/**
 * useMermaidModal
 *
 * Owns the fullscreen Mermaid diagram modal state for the Markdown viewer.
 * Opening stores the rendered SVG HTML plus the original Mermaid source so the
 * modal can display and copy it; closing resets the state to null.
 */
export function useMermaidModal(
  documentId?: string,
  contentVersion?: string,
): UseMermaidModalResult {
  const [session, setSession] = useState<{
    documentId?: string;
    contentVersion?: string;
    diagram: MermaidModalState;
  } | null>(null);
  if (session && (documentId !== session.documentId || contentVersion !== session.contentVersion)) {
    setSession(null);
  }

  const openMermaidModal = useCallback(
    (svgHtml: string, code: string, gallery?: MermaidGallery) => {
      setSession({
        documentId,
        contentVersion,
        diagram: { isOpen: true, svgHtml, code, ...(gallery ? { gallery } : {}) },
      });
    },
    [documentId, contentVersion],
  );

  const closeMermaidModal = useCallback(() => {
    setSession(null);
  }, []);

  return {
    modalDiagram: session?.diagram ?? null,
    openMermaidModal,
    closeMermaidModal,
  };
}
