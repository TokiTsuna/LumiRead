import { useEffect, useEffectEvent, useId, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { MermaidLightbox } from '@/components/MermaidLightbox';
import { MermaidErrorPanel } from '@/components/MermaidErrorPanel';
import { ModalShell } from '@/components/ModalShell';
import { m3eIconButton } from '@/components/ui/m3e';
import { useMermaidGallery } from '@/hooks/useMermaidGallery';
import { useOptionalUIActions } from '@/hooks/useUI';
import type { MermaidLook } from '@/schemas/reader';
import { detectMermaidDiagramType } from '@/utils/mermaidTemplates';
import type { MermaidGallery } from '@/utils/mermaidGallery';

interface MermaidModalProps {
  isOpen: boolean;
  onClose: () => void;
  svgHtml: string;
  code: string;
  theme?: string;
  look?: MermaidLook;
  gallery?: MermaidGallery;
}

const ICON_BUTTON = m3eIconButton({ variant: 'standard', size: 'sm' });

export function MermaidModal({
  isOpen,
  onClose,
  svgHtml,
  code,
  theme = 'paper',
  look = 'classic',
  gallery,
}: MermaidModalProps): ReactNode {
  const titleId = useId();
  const searchId = useId();
  const isTopModal = useOptionalUIActions()?.isTopModal;
  const open = isOpen && Boolean(svgHtml || gallery);
  const [searchOpen, setSearchOpen] = useState(false);
  const [display, setDisplay] = useState({
    open,
    svgHtml,
    code,
    theme,
    look,
    gallery,
    session: 0,
  });
  if (
    open &&
    (!display.open ||
      display.svgHtml !== svgHtml ||
      display.code !== code ||
      display.gallery !== gallery)
  ) {
    setDisplay({ open, svgHtml, code, theme, look, gallery, session: display.session + 1 });
    setSearchOpen(false);
  } else if (!open && display.open) {
    setDisplay({ ...display, open: false });
    setSearchOpen(false);
  }

  const item = useMermaidGallery(display, open);
  const navigate = (direction: number) => {
    const index = item.index + direction;
    if (index < 0 || index >= item.count) return;
    setSearchOpen(false);
    item.select(index);
  };

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || (isTopModal && !isTopModal('mermaid')))
      return;
    if (
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === 'f'
    ) {
      event.preventDefault();
      if (item.svgHtml) {
        setSearchOpen(true);
        document.getElementById(searchId)?.focus();
      }
      return;
    }
    if (
      item.count < 2 ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      (event.target instanceof Element &&
        event.target.closest('input, textarea, select, [contenteditable], [data-mermaid-minimap]'))
    )
      return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      navigate(event.key === 'ArrowLeft' ? -1 : 1);
    }
  });
  useEffect(() => {
    if (!open) return;
    const handle = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener('keydown', handle, true);
    return () => window.removeEventListener('keydown', handle, true);
  }, [open]);

  return (
    <ModalShell
      modalId="mermaid"
      isOpen={open}
      onClose={onClose}
      onEscape={searchOpen ? () => setSearchOpen(false) : onClose}
      onExited={() =>
        setDisplay(previous =>
          previous.open
            ? previous
            : {
                ...previous,
                svgHtml: '',
                code: '',
                gallery: undefined,
                session: previous.session + 1,
              },
        )
      }
      titleId={titleId}
      overlayClassName="p-4 backdrop-blur-md"
      panelClassName="flex h-full w-full flex-col overflow-hidden text-m3e-on-surface"
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-m3e-outline-variant/60 bg-m3e-container-low px-4 py-2">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id={titleId} className="text-sm font-semibold">
            Mermaid 矢量图表查看器
          </h2>
          <span className="font-mono text-[11px] font-semibold text-m3e-primary">
            {detectMermaidDiagramType(item.code)}
          </span>
          {display.gallery ? (
            <div
              role="group"
              aria-label="同文档图表"
              className="flex items-center gap-1 rounded-full bg-m3e-container-high px-1"
            >
              <button
                type="button"
                className={ICON_BUTTON}
                title="上一张 (←)"
                aria-label="上一张"
                disabled={item.index === 0}
                onClick={() => navigate(-1)}
              >
                <ChevronLeft aria-hidden="true" className="size-4" />
              </button>
              <output aria-label="当前图表" className="min-w-12 text-center font-mono text-xs">
                {item.index + 1} / {item.count}
              </output>
              <button
                type="button"
                className={ICON_BUTTON}
                title="下一张 (→)"
                aria-label="下一张"
                disabled={item.index + 1 === item.count}
                onClick={() => navigate(1)}
              >
                <ChevronRight aria-hidden="true" className="size-4" />
              </button>
            </div>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={ICON_BUTTON}
            title="查找节点 (Ctrl/Cmd+F)"
            aria-label="查找节点"
            id={`${searchId}-trigger`}
            aria-controls={searchOpen ? `${searchId}-panel` : undefined}
            aria-expanded={searchOpen}
            disabled={!item.svgHtml}
            onClick={() => setSearchOpen(value => !value)}
          >
            <Search aria-hidden="true" className="size-4" />
          </button>
          <button
            type="button"
            className={ICON_BUTTON}
            title="关闭 (Esc)"
            aria-label="关闭"
            onClick={onClose}
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>
      </div>
      {item.svgHtml ? (
        <MermaidLightbox
          key={`${display.session}:${item.index}`}
          open={open}
          initialSvg={item.svgHtml}
          code={item.code}
          theme={display.theme}
          initialLook={display.look}
          searchId={searchId}
          searchOpen={open && searchOpen}
          onCloseSearch={() => setSearchOpen(false)}
        />
      ) : item.error ? (
        <MermaidErrorPanel
          error={item.error}
          code={item.code}
          onRetry={() => item.select(item.index)}
        />
      ) : (
        <p role="status" className="m-auto text-sm text-m3e-on-surface-variant">
          正在渲染图表…
        </p>
      )}
    </ModalShell>
  );
}
