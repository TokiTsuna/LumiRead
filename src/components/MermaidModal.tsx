import { useMemo, type ReactNode } from 'react';
import { MediaLightboxDialog, type LightboxMedia } from '@/components/MediaLightboxModal';

interface MermaidModalProps {
  isOpen: boolean;
  onClose: () => void;
  svgHtml: string;
  code: string;
}

export function MermaidModal({ isOpen, onClose, svgHtml, code }: MermaidModalProps): ReactNode {
  const media = useMemo<LightboxMedia>(() => ({ kind: 'mermaid', svgHtml, code }), [svgHtml, code]);
  return <MediaLightboxDialog isOpen={isOpen} onClose={onClose} media={media} modalId="mermaid" />;
}
