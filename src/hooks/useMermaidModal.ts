import { useCallback, useState } from 'react';

export interface MermaidModalState {
  isOpen: boolean;
  svgHtml: string;
  code: string;
}

export interface UseMermaidModalResult {
  modalDiagram: MermaidModalState | null;
  openMermaidModal(svgHtml: string, code: string): void;
  closeMermaidModal(): void;
}

/**
 * useMermaidModal
 *
 * Owns the fullscreen Mermaid diagram modal state for the Markdown viewer.
 * Opening stores the rendered SVG HTML plus the original Mermaid source so the
 * modal can display and copy it; closing resets the state to null.
 */
export function useMermaidModal(): UseMermaidModalResult {
  const [modalDiagram, setModalDiagram] = useState<MermaidModalState | null>(null);

  const openMermaidModal = useCallback((svgHtml: string, code: string) => {
    setModalDiagram({
      isOpen: true,
      svgHtml,
      code,
    });
  }, []);

  const closeMermaidModal = useCallback(() => {
    setModalDiagram(null);
  }, []);

  return {
    modalDiagram,
    openMermaidModal,
    closeMermaidModal,
  };
}
