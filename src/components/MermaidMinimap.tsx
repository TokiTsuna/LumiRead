import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { m3eIconButton } from '@/components/ui/m3e';
import { prepareMermaidSvgForExport } from '@/utils/mermaidExport';
import {
  getMermaidMinimapPoint,
  getMermaidViewportFrame,
  type Point,
  type Size,
} from '@/utils/mermaidViewport';

interface MermaidMinimapProps {
  markup: string;
  backgroundColor: string;
  diagram: Size;
  canvas: Size;
  position: Point;
  scale: number;
  onPan(point: Point): void;
}

const BUTTON = m3eIconButton({ variant: 'standard', size: 'sm' });

export function MermaidMinimap({
  markup,
  backgroundColor,
  diagram,
  canvas,
  position,
  scale,
  onPan,
}: MermaidMinimapProps): ReactNode {
  const [collapsed, setCollapsed] = useState(false);
  const mapId = useId();
  const imageRef = useRef<HTMLImageElement>(null);
  const drag = useRef<{ pointerId: number; offset: Point; clickInside: boolean } | null>(null);
  const frame = getMermaidViewportFrame(diagram, canvas, scale, position);

  useEffect(() => {
    const image = imageRef.current;
    if (!image || collapsed) return;
    let url: string;
    try {
      const thumbnail = prepareMermaidSvgForExport(markup, backgroundColor);
      url = URL.createObjectURL(
        new Blob([thumbnail.markup], { type: 'image/svg+xml;charset=utf-8' }),
      );
    } catch (error) {
      console.warn('Mermaid 小地图预览不可用', error);
      return;
    }
    image.src = url;
    return () => {
      image.removeAttribute('src');
      URL.revokeObjectURL(url);
      drag.current = null;
    };
  }, [backgroundColor, collapsed, markup]);

  const getPoint = (event: PointerEvent<HTMLButtonElement>): Point => {
    const rect = event.currentTarget.getBoundingClientRect();
    return getMermaidMinimapPoint(diagram, rect, {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    });
  };
  const pan = (point: Point) =>
    onPan({
      x: Math.max(0, Math.min(diagram.width, point.x)),
      y: Math.max(0, Math.min(diagram.height, point.y)),
    });

  return (
    <div
      data-mermaid-minimap=""
      className="absolute bottom-3 right-3 z-10 overflow-hidden rounded-m3e-md border border-m3e-outline-variant bg-m3e-container-high/90 shadow-m3e-2"
    >
      <div className="flex items-center justify-between gap-2 px-2 text-xs text-m3e-on-surface">
        <span>小地图</span>
        <button
          type="button"
          className={BUTTON}
          aria-expanded={!collapsed}
          aria-controls={mapId}
          aria-label={collapsed ? '展开小地图' : '折叠小地图'}
          onClick={() => setCollapsed(value => !value)}
        >
          {collapsed ? (
            <ChevronUp aria-hidden="true" className="size-4" />
          ) : (
            <ChevronDown aria-hidden="true" className="size-4" />
          )}
        </button>
      </div>
      {!collapsed ? (
        <button
          id={mapId}
          type="button"
          aria-label="在小地图中漫游（方向键）"
          className="relative block h-28 w-40 touch-none cursor-grab focus-visible:outline-m3e-primary active:cursor-grabbing"
          onPointerDown={event => {
            if (event.button !== 0 || drag.current) return;
            const point = getPoint(event);
            const inFrame =
              point.x >= frame.x &&
              point.x <= frame.x + frame.width &&
              point.y >= frame.y &&
              point.y <= frame.y + frame.height;
            drag.current = {
              pointerId: event.pointerId,
              clickInside: inFrame,
              offset: inFrame
                ? {
                    x: point.x - frame.x - frame.width / 2,
                    y: point.y - frame.y - frame.height / 2,
                  }
                : { x: 0, y: 0 },
            };
            event.currentTarget.setPointerCapture?.(event.pointerId);
            if (!inFrame) pan(point);
          }}
          onPointerMove={event => {
            const held = drag.current;
            if (held?.pointerId !== event.pointerId) return;
            const point = getPoint(event);
            held.clickInside = false;
            pan({ x: point.x - held.offset.x, y: point.y - held.offset.y });
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
          onPointerUp={event => {
            if (drag.current?.pointerId !== event.pointerId) return;
            if (drag.current.clickInside) pan(getPoint(event));
            drag.current = null;
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
          onKeyDown={event => {
            const directions = {
              ArrowLeft: [-1, 0],
              ArrowRight: [1, 0],
              ArrowUp: [0, -1],
              ArrowDown: [0, 1],
            };
            const offset = Object.entries(directions).find(([key]) => key === event.key)?.[1];
            if (!offset) return;
            event.preventDefault();
            pan({
              x: frame.x + frame.width / 2 + (offset[0] * frame.width) / 4,
              y: frame.y + frame.height / 2 + (offset[1] * frame.height) / 4,
            });
          }}
        >
          <img
            ref={imageRef}
            alt=""
            draggable={false}
            className="pointer-events-none absolute inset-0 size-full object-contain opacity-70"
          />
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 size-full"
            viewBox={`0 0 ${diagram.width} ${diagram.height}`}
          >
            <rect
              data-mermaid-viewport-frame=""
              x={frame.x}
              y={frame.y}
              width={frame.width}
              height={frame.height}
              className="fill-m3e-primary/20 stroke-m3e-primary"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        </button>
      ) : null}
    </div>
  );
}
