import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useState,
  type MouseEvent,
  type RefObject,
} from 'react';
import { useOptionalUIActions } from '@/hooks/useUI';
import { centerMermaidViewportOn, type Point, type Size } from '@/utils/mermaidViewport';

const CENTER = { x: 0, y: 0 };
const MAX_ZOOM = 5;
const FIT_VIEW = { zoom: null, position: CENTER, smooth: false };
const EMPTY_SIZE = { width: 0, height: 0 };

interface ViewportSize {
  diagram: Size;
  canvas: Size;
}

interface View {
  zoom: number | null;
  position: Point;
  smooth: boolean;
}

interface MermaidViewport {
  scale: number;
  position: Point;
  size: ViewportSize;
  smooth: boolean;
  dragging: boolean;
  beginDrag(event: MouseEvent): void;
  stepZoom(delta: number): void;
  reset(zoom: number | null): void;
  toggleSize(): void;
  centerOn(point: Point, minScale?: number, smooth?: boolean): void;
}

export function useMermaidViewport(
  canvasRef: RefObject<HTMLDivElement | null>,
  diagramRef: RefObject<HTMLDivElement | null>,
  open: boolean,
  svgMarkup: string,
): MermaidViewport {
  const isTopModal = useOptionalUIActions()?.isTopModal;
  const [size, setSize] = useState<ViewportSize>({ diagram: EMPTY_SIZE, canvas: EMPTY_SIZE });
  const [view, setView] = useState<View>(FIT_VIEW);
  const [dragStart, setDragStart] = useState<Point | null>(null);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const diagram = diagramRef.current;
    if (!open || !canvas || !diagram) return;
    const svg = diagram.querySelector<SVGSVGElement>('[data-mermaid-svg] > svg');
    const viewBox = svg
      ?.getAttribute('viewBox')
      ?.trim()
      .split(/[\s,]+/)
      .map(Number);
    if (svg && viewBox?.length === 4 && viewBox.slice(2).every(n => Number.isFinite(n) && n > 0)) {
      // Inline Mermaid uses responsive dimensions. At 100% use the drawing's SVG units.
      svg.style.width = `${viewBox[2]}px`;
      svg.style.height = `${viewBox[3]}px`;
      svg.style.maxWidth = 'none';
    }
    const measure = () => {
      const diagramSize = { width: diagram.offsetWidth, height: diagram.offsetHeight };
      const canvasSize = { width: canvas.clientWidth, height: canvas.clientHeight };
      setSize(previous =>
        previous.diagram.width === diagramSize.width &&
        previous.diagram.height === diagramSize.height &&
        previous.canvas.width === canvasSize.width &&
        previous.canvas.height === canvasSize.height
          ? previous
          : { diagram: diagramSize, canvas: canvasSize },
      );
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(canvas);
    observer?.observe(diagram);
    return () => observer?.disconnect();
  }, [canvasRef, diagramRef, open, svgMarkup]);

  const fit =
    size.diagram.width && size.diagram.height && size.canvas.width > 48 && size.canvas.height > 48
      ? Math.min(
          1,
          (size.canvas.width - 48) / size.diagram.width,
          (size.canvas.height - 48) / size.diagram.height,
        )
      : 1;

  function reset(zoom: number | null): void {
    setView({ zoom, position: CENTER, smooth: false });
  }

  function centerOn(point: Point, minScale = 0, smooth = false): void {
    const element = diagramRef.current;
    const diagram = element
      ? { width: element.offsetWidth, height: element.offsetHeight }
      : size.diagram;
    setView(previous => {
      const zoom = Math.min(MAX_ZOOM, Math.max(previous.zoom ?? fit, minScale));
      return { zoom, smooth, position: centerMermaidViewportOn(point, diagram, zoom) };
    });
  }

  function zoomBy(update: (scale: number) => number, focus = CENTER): void {
    setView(previous => {
      const before = previous.zoom ?? fit;
      const zoom = Math.min(MAX_ZOOM, Math.max(Math.min(fit, 0.3), update(before)));
      const ratio = zoom / before;
      const { x, y } = previous.position;
      return {
        zoom,
        smooth: false,
        position: { x: focus.x - (focus.x - x) * ratio, y: focus.y - (focus.y - y) * ratio },
      };
    });
  }

  const onKeyboard = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      (isTopModal && !isTopModal('mermaid')) ||
      (event.target instanceof Element &&
        event.target.closest('select, input, textarea, [contenteditable]'))
    )
      return;
    if (event.key === '+' || event.key === '=') zoomBy(scale => scale + 0.25);
    else if (event.key === '-') zoomBy(scale => scale - 0.25);
    else if (event.key === '0') reset(1);
    else return;
    event.preventDefault();
  });

  const onWheel = useEffectEvent((event: WheelEvent, canvas: HTMLDivElement) => {
    if (isTopModal && !isTopModal('mermaid')) return;
    event.preventDefault();
    if (event.deltaY === 0) return;
    const rect = canvas.getBoundingClientRect();
    zoomBy(scale => scale * (event.deltaY < 0 ? 1.15 : 0.85), {
      x: event.clientX - rect.left - rect.width / 2,
      y: event.clientY - rect.top - rect.height / 2,
    });
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!open || !canvas) return;
    const keyboard = (event: KeyboardEvent) => onKeyboard(event);
    const wheel = (event: WheelEvent) => onWheel(event, canvas);
    window.addEventListener('keydown', keyboard);
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', keyboard);
      canvas.removeEventListener('wheel', wheel);
    };
  }, [canvasRef, open]);

  function beginDrag(event: MouseEvent): void {
    if (!open || event.button !== 0) return;
    event.preventDefault();
    setDragStart({ x: event.clientX - view.position.x, y: event.clientY - view.position.y });
  }

  useEffect(() => {
    if (!open || !dragStart) return;
    const move = (event: globalThis.MouseEvent) =>
      setView(previous => ({
        ...previous,
        smooth: false,
        position: { x: event.clientX - dragStart.x, y: event.clientY - dragStart.y },
      }));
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

  return {
    scale: view.zoom ?? fit,
    position: view.position,
    size,
    smooth: view.smooth,
    dragging: dragStart !== null,
    beginDrag,
    stepZoom: (delta: number) => zoomBy(scale => scale + delta),
    reset,
    toggleSize: () => reset(view.zoom === null ? 1 : null),
    centerOn,
  };
}
