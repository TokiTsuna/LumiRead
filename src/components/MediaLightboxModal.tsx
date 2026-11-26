import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Check, Copy, Maximize, RotateCw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { ModalShell } from '@/components/ModalShell';
import { m3eButton, m3eIconButton } from '@/components/ui/m3e';
import { useOptionalUIActions } from '@/hooks/useUI';
import { sanitizeSvg } from '@/services/mermaidService';
import { copyTextToClipboard } from '@/utils/clipboard';
import { showToast } from '@/utils/toastBus';
import { CLIPBOARD_PNG_MAX_BYTES, CLIPBOARD_PNG_MAX_PIXELS } from '../../shared/ipcContract';

export interface LightboxImage {
  kind: 'image';
  src: string;
  alt?: string;
}

export type LightboxMedia = LightboxImage | { kind: 'mermaid'; svgHtml: string; code: string };

interface MediaLightboxModalProps {
  isOpen: boolean;
  onClose: () => void;
  media: LightboxMedia | null;
}

interface MediaLightboxDialogProps extends MediaLightboxModalProps {
  modalId: 'media-lightbox' | 'mermaid';
}

const IMAGE_SOURCE = /^(?:blob:|data:image\/|lumiread-asset:\/\/)/;
const ORIGIN = { x: 0, y: 0 };
const BUTTON = m3eIconButton({ variant: 'standard', size: 'sm' });

export function getReaderLightboxImage(
  target: EventTarget | null,
  content: HTMLElement | null,
): LightboxImage | null {
  const view = content?.ownerDocument.defaultView;
  if (!view || !(target instanceof view.HTMLImageElement) || !content.contains(target)) return null;
  if (target.closest('a, [data-lumi-blocked-remote]')) return null;
  const src = target.currentSrc || target.getAttribute('src') || '';
  if (!IMAGE_SOURCE.test(src)) return null;
  const { width, height } = target.getBoundingClientRect();
  return width >= 32 && height >= 32 ? { kind: 'image', src, alt: target.alt } : null;
}

function imageAsPng(image: HTMLImageElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const canvas = image.ownerDocument.createElement('canvas');
    if (
      !image.naturalWidth ||
      !image.naturalHeight ||
      image.naturalWidth * image.naturalHeight > CLIPBOARD_PNG_MAX_PIXELS
    ) {
      throw new Error('Image dimensions are outside the clipboard limits');
    }
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image is unavailable');
    context.drawImage(image, 0, 0);
    canvas.toBlob(blob => {
      if (blob && blob.size <= CLIPBOARD_PNG_MAX_BYTES) resolve(blob);
      else reject(new Error('Unable to encode image'));
    }, 'image/png');
  });
}

export function MediaLightboxModal(props: MediaLightboxModalProps): ReactNode {
  return <MediaLightboxDialog {...props} modalId="media-lightbox" />;
}

export function MediaLightboxDialog({
  isOpen,
  onClose,
  media,
  modalId,
}: MediaLightboxDialogProps): ReactNode {
  const validMedia = media?.kind === 'image' && !IMAGE_SOURCE.test(media.src) ? null : media;
  const open = isOpen && validMedia !== null;
  const isTopModal = useOptionalUIActions()?.isTopModal;
  const titleId = useId();
  const canvasRef = useRef<HTMLDivElement>(null);
  const transformRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [display, setDisplay] = useState({ open, media: open ? validMedia : null });
  const [zoom, setZoom] = useState<number | null>(null);
  const [fit, setFit] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [position, setPosition] = useState(ORIGIN);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [isCopied, setIsCopied] = useState(false);
  if (open !== display.open || (open && validMedia !== display.media)) {
    setDisplay({ open, media: open ? validMedia : display.media });
    if (open) {
      setZoom(null);
      setFit(1);
      setRotation(0);
      setPosition(ORIGIN);
      setDragStart(null);
      setIsCopied(false);
    }
  }

  const displayed = display.media;
  const currentMedia = useRef<LightboxMedia | null>(null);
  const svg = displayed?.kind === 'mermaid' ? displayed.svgHtml : '';
  const svgMarkup = useMemo(() => ({ __html: svg ? sanitizeSvg(svg) : '' }), [svg]);
  const scale = zoom ?? fit;
  const isMermaid = displayed?.kind === 'mermaid';
  const title = isMermaid ? 'Mermaid 矢量图表查看器' : '图片灯箱';

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const transform = transformRef.current;
    if (!open || !canvas || !transform) return;
    const image = imageRef.current;
    const measure = () => {
      const sideways = rotation % 180 !== 0;
      const width = sideways ? transform.offsetHeight : transform.offsetWidth;
      const height = sideways ? transform.offsetWidth : transform.offsetHeight;
      const availableWidth = canvas.clientWidth - 48;
      const availableHeight = canvas.clientHeight - 48;
      if (width > 0 && height > 0 && availableWidth > 0 && availableHeight > 0) {
        setFit(Math.min(1, availableWidth / width, availableHeight / height));
      }
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(canvas);
    observer?.observe(transform);
    image?.addEventListener('load', measure);
    return () => {
      observer?.disconnect();
      image?.removeEventListener('load', measure);
    };
  }, [open, displayed, rotation]);

  function resetView(nextZoom: number | null): void {
    setZoom(nextZoom);
    setPosition(ORIGIN);
  }

  function stepZoom(delta: number): void {
    setZoom(previous => {
      const scale = previous ?? fit;
      return delta > 0
        ? Math.min(scale + delta, Math.max(scale, 4))
        : Math.max(scale + delta, Math.min(scale, fit, 0.4));
    });
  }

  const onKeyboard = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      (isTopModal && !isTopModal(modalId))
    )
      return;
    if (event.key === '+' || event.key === '=') stepZoom(0.25);
    else if (event.key === '-') stepZoom(-0.25);
    else if (event.key === '0') resetView(1);
    else return;
    event.preventDefault();
  });
  const onWheel = useEffectEvent((event: WheelEvent) => {
    if (isTopModal && !isTopModal(modalId)) return;
    event.preventDefault();
    if (event.deltaY === 0) return;
    const factor = event.deltaY < 0 ? 1.15 : 0.85;
    setZoom(previous => Math.min(5, Math.max(Math.min(fit, 0.3), (previous ?? fit) * factor)));
  });
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!open || !canvas) return;
    const keyboard = (event: KeyboardEvent) => onKeyboard(event);
    const wheel = (event: WheelEvent) => onWheel(event);
    window.addEventListener('keydown', keyboard);
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', keyboard);
      canvas.removeEventListener('wheel', wheel);
    };
  }, [open]);

  function beginDrag(event: MouseEvent): void {
    if (event.button !== 0 || !open) return;
    event.preventDefault();
    setDragStart({ x: event.clientX - position.x, y: event.clientY - position.y });
  }

  useEffect(() => {
    if (!open || !dragStart) return;
    const move = (event: globalThis.MouseEvent) => {
      setPosition({ x: event.clientX - dragStart.x, y: event.clientY - dragStart.y });
    };
    const end = () => setDragStart(null);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', end);
    window.addEventListener('blur', end);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', end);
      window.removeEventListener('blur', end);
    };
  }, [open, dragStart]);

  useLayoutEffect(() => {
    currentMedia.current = open ? displayed : null;
    return () => {
      currentMedia.current = null;
      clearTimeout(copyTimer.current);
    };
  }, [open, displayed]);

  async function copyMedia(): Promise<void> {
    if (!open || !displayed) return;
    try {
      if (displayed.kind === 'mermaid') {
        if (!(await copyTextToClipboard(displayed.code))) throw new Error('Clipboard copy failed');
      } else {
        const image = imageRef.current;
        const writeClipboardPng = window.electronAPI?.writeClipboardPng;
        if (!image) throw new Error('Image is unavailable');
        if (writeClipboardPng) {
          const png = await imageAsPng(image);
          if (currentMedia.current !== displayed) return;
          if (!(await writeClipboardPng(await png.arrayBuffer())))
            throw new Error('Clipboard write failed');
        } else if (navigator.clipboard?.write && typeof ClipboardItem === 'function') {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': imageAsPng(image) })]);
        } else {
          throw new Error('Image clipboard is unavailable');
        }
      }
      if (currentMedia.current !== displayed) return;
      setIsCopied(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setIsCopied(false), 2000);
    } catch (error) {
      console.warn('灯箱复制失败', error);
      showToast('复制失败，请重试');
    }
  }

  return (
    <ModalShell
      modalId={modalId}
      isOpen={open}
      onClose={onClose}
      exitMs={modalId === 'media-lightbox' ? 0 : undefined}
      onExited={() => setDisplay({ open: false, media: null })}
      titleId={titleId}
      overlayClassName="p-4 backdrop-blur-md"
      panelClassName="w-full max-w-5xl h-[85vh] overflow-hidden flex flex-col text-m3e-on-surface"
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-m3e-outline-variant/60 bg-m3e-container-low/90 px-5 py-3.5">
        <div className="min-w-0">
          <h2 id={titleId} className="text-sm font-semibold tracking-tight text-m3e-on-surface">
            {title}
          </h2>
          {displayed?.kind === 'image' && displayed.alt ? (
            <p className="truncate text-xs text-m3e-on-surface-variant">{displayed.alt}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-0.5 rounded-full border border-m3e-outline-variant/50 bg-m3e-container-high/80 p-1">
            <button
              type="button"
              onClick={() => stepZoom(-0.25)}
              title="缩小 (-)"
              aria-label="缩小"
              className={BUTTON}
            >
              <ZoomOut aria-hidden="true" className="size-3.5" />
            </button>
            <output
              aria-label="缩放比例"
              className="min-w-11 text-center font-mono text-xs font-semibold text-m3e-primary"
            >
              {Math.round(scale * 100)}%
            </output>
            <button
              type="button"
              onClick={() => stepZoom(0.25)}
              title="放大 (+)"
              aria-label="放大"
              className={BUTTON}
            >
              <ZoomIn aria-hidden="true" className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => resetView(1)}
              title="原始尺寸 (0)"
              aria-label="原始尺寸 1:1"
              className={m3eButton({
                variant: 'text',
                size: 'sm',
                className: 'px-2.5 py-1 font-mono text-xs text-m3e-on-surface',
              })}
            >
              1:1
            </button>
            <button
              type="button"
              onClick={() => resetView(null)}
              title="适应屏幕"
              aria-label="适应屏幕"
              className={BUTTON}
            >
              <Maximize aria-hidden="true" className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setRotation(value => (value + 90) % 360)}
              title="顺时针旋转 90°"
              aria-label="顺时针旋转 90°"
              className={BUTTON}
            >
              <RotateCw aria-hidden="true" className="size-3.5" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => void copyMedia()}
            className={m3eButton({ variant: 'tonal', size: 'sm' })}
            aria-label={isMermaid ? '复制 Mermaid 原始代码' : '复制图片'}
            title={isMermaid ? '复制 Mermaid 原始代码' : '复制图片'}
          >
            {isCopied ? (
              <Check aria-hidden="true" className="size-3.5" />
            ) : (
              <Copy aria-hidden="true" className="size-3.5" />
            )}
            <span>{isCopied ? '已复制' : isMermaid ? '复制源码' : '复制图片'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            title="关闭 (Esc)"
            aria-label="关闭"
            className={m3eIconButton({ variant: 'tonal', size: 'sm' })}
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>
      </div>
      <div
        ref={canvasRef}
        onMouseDown={beginDrag}
        data-media-canvas=""
        className={`flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-m3e-surface p-6 select-none ${dragStart ? 'cursor-grabbing' : 'cursor-grab'}`}
      >
        <div
          ref={transformRef}
          data-lumi-diagram={isMermaid ? '' : undefined}
          className="w-max shrink-0 transition-transform duration-75"
          style={{
            transform: `translate(${position.x}px, ${position.y}px) scale(${scale})${rotation ? ` rotate(${rotation}deg)` : ''}`,
          }}
          dangerouslySetInnerHTML={isMermaid ? svgMarkup : undefined}
        >
          {displayed?.kind === 'image' ? (
            <img
              ref={imageRef}
              src={displayed.src}
              alt={displayed.alt ?? ''}
              crossOrigin={displayed.src.startsWith('lumiread-asset://') ? 'anonymous' : undefined}
              draggable={false}
              className="block max-w-none"
            />
          ) : null}
        </div>
      </div>
    </ModalShell>
  );
}
