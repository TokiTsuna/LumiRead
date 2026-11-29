import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Maximize, ZoomIn, ZoomOut } from 'lucide-react';
import { MermaidMinimap } from '@/components/MermaidMinimap';
import { MermaidSearchBar } from '@/components/MermaidSearchBar';
import { m3eButton, m3eIconButton } from '@/components/ui/m3e';
import { useMermaidSearch } from '@/hooks/useMermaidSearch';
import { useMermaidViewport } from '@/hooks/useMermaidViewport';
import type { MermaidLook } from '@/schemas/reader';
import { highlightCode, preloadCodeLanguages } from '@/services/markdown/codeHighlight';
import { getCachedMermaidSvg, renderMermaidSvgSafe, sanitizeSvg } from '@/services/mermaidService';
import { getMermaidThemeVariables } from '@/services/mermaidTheme';
import { copyTextToClipboard } from '@/utils/clipboard';
import { downloadBlob } from '@/utils/exporter';
import {
  copyMermaidPngToClipboard,
  exportMermaidSvg,
  renderMermaidSvgToPngBlob,
} from '@/utils/mermaidExport';
import { showToast } from '@/utils/toastBus';

interface MermaidLightboxProps {
  open: boolean;
  initialSvg: string;
  code: string;
  theme: string;
  initialLook: MermaidLook;
  searchId: string;
  searchOpen: boolean;
  onCloseSearch(): void;
}

type Surface = 'theme' | 'grid' | 'white';

interface Preview {
  svg: string;
  status: 'loading' | 'ready' | 'error';
}

const ICON_BUTTON = m3eIconButton({ variant: 'standard', size: 'sm' });
const BUTTON = m3eButton({ variant: 'tonal', size: 'sm' });
const SELECT =
  'rounded-m3e-sm border border-m3e-outline-variant bg-m3e-container-low px-2 py-1.5 focus-visible:outline-m3e-primary';

export function MermaidLightbox({
  open,
  initialSvg,
  code,
  theme,
  initialLook,
  searchId,
  searchOpen,
  onCloseSearch,
}: MermaidLightboxProps): ReactNode {
  const [surface, setSurface] = useState<Surface>('theme');
  const [look, setLook] = useState(initialLook);
  const [preview, setPreview] = useState<Preview>({ svg: initialSvg, status: 'ready' });
  const [source, setSource] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const previewRequest = useRef(0);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const active = useRef(false);
  const canvasRef = useRef<HTMLDivElement>(null);
  const diagramRef = useRef<HTMLDivElement>(null);
  const searchWasOpen = useRef(false);

  const markup = useMemo(() => ({ __html: sanitizeSvg(preview.svg) }), [preview.svg]);
  const viewport = useMermaidViewport(canvasRef, diagramRef, open, markup.__html);
  const search = useMermaidSearch(diagramRef, markup.__html, searchOpen, viewport.centerOn);
  const { diagram, canvas } = viewport.size;
  const showMinimap =
    open &&
    viewport.scale > 1.5 &&
    diagram.width > 0 &&
    diagram.height > 0 &&
    canvas.width > 0 &&
    canvas.height > 0 &&
    (diagram.width * viewport.scale > canvas.width ||
      diagram.height * viewport.scale > canvas.height);
  const exportBackground =
    surface === 'white' ? '#ffffff' : getMermaidThemeVariables(theme).background;
  const canExport = preview.status === 'ready';

  useLayoutEffect(() => {
    if (open && searchWasOpen.current && !searchOpen) {
      document.getElementById(`${searchId}-trigger`)?.focus();
    }
    searchWasOpen.current = searchOpen;
  }, [open, searchId, searchOpen]);

  useLayoutEffect(() => {
    active.current = open;
    return () => {
      active.current = false;
      previewRequest.current += 1;
      clearTimeout(copyTimer.current);
    };
  }, [open]);

  function updatePreview(nextLook: MermaidLook, nextSurface: Surface): void {
    const request = ++previewRequest.current;
    setLook(nextLook);
    setSurface(nextSurface);
    // White canvas needs the light palette, including standalone labels and connectors.
    const previewTheme = nextSurface === 'white' ? 'paper' : theme;
    const cached =
      previewTheme === theme && nextLook === initialLook
        ? initialSvg
        : getCachedMermaidSvg(code, previewTheme, nextLook);
    if (cached) {
      setPreview({ svg: cached, status: 'ready' });
      return;
    }
    setPreview(previous => ({ ...previous, status: 'loading' }));
    const settle = (svg?: string) => {
      if (request !== previewRequest.current) return;
      setPreview(previous => ({ svg: svg ?? previous.svg, status: svg ? 'ready' : 'error' }));
    };
    void renderMermaidSvgSafe(code, previewTheme, {
      look: nextLook,
      onLateSettled: result => {
        if (result.success) settle(result.svg);
      },
    }).then(
      result => settle(result.success ? result.svg : undefined),
      () => settle(),
    );
  }

  async function copySource(): Promise<void> {
    if (!(await copyTextToClipboard(code))) {
      showToast('复制失败，请重试');
      return;
    }
    if (!active.current) return;
    setCopied(true);
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(false), 2000);
  }

  async function toggleSource(): Promise<void> {
    if (source !== null) {
      setSource(null);
      return;
    }
    setSource(highlightCode(code, 'mermaid').html);
    try {
      await preloadCodeLanguages(['mermaid']);
      if (active.current)
        setSource(previous => (previous === null ? null : highlightCode(code, 'mermaid').html));
    } catch (error) {
      console.warn('Mermaid 源码高亮失败', error);
    }
  }

  async function exportDiagram(action: 'copy' | 'svg' | 'png'): Promise<void> {
    try {
      if (action === 'svg') exportMermaidSvg(markup.__html, 'mermaid.svg', exportBackground);
      if (action === 'png') {
        const png = await renderMermaidSvgToPngBlob(markup.__html, {
          backgroundColor: exportBackground,
        });
        downloadBlob(png, 'mermaid.png');
      }
      if (action === 'copy') {
        await copyMermaidPngToClipboard(markup.__html, exportBackground);
        showToast('已复制 PNG');
      }
    } catch (error) {
      console.warn('Mermaid 导出失败', error);
      showToast(action === 'copy' ? '复制失败，请重试' : '导出失败，请重试');
    }
  }

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-m3e-outline-variant/60 bg-m3e-container-low px-4 py-2 text-xs">
        <div className="flex items-center gap-0.5 rounded-full border border-m3e-outline-variant/50 bg-m3e-container-high p-0.5">
          <button
            type="button"
            onClick={() => viewport.stepZoom(-0.25)}
            title="缩小 (-)"
            aria-label="缩小"
            className={ICON_BUTTON}
          >
            <ZoomOut aria-hidden="true" className="size-3.5" />
          </button>
          <output
            aria-label="缩放比例"
            className="min-w-11 text-center font-mono font-semibold text-m3e-primary"
          >
            {Math.round(viewport.scale * 100)}%
          </output>
          <button
            type="button"
            onClick={() => viewport.stepZoom(0.25)}
            title="放大 (+)"
            aria-label="放大"
            className={ICON_BUTTON}
          >
            <ZoomIn aria-hidden="true" className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => viewport.reset(1)}
            title="原始尺寸 (0)"
            aria-label="原始尺寸 1:1"
            className={ICON_BUTTON}
          >
            1:1
          </button>
          <button
            type="button"
            onClick={() => viewport.reset(null)}
            title="适应屏幕"
            aria-label="适应屏幕"
            className={ICON_BUTTON}
          >
            <Maximize aria-hidden="true" className="size-3.5" />
          </button>
        </div>
        <select
          aria-label="画布底纹"
          className={SELECT}
          value={surface}
          onChange={({ currentTarget }) => {
            const value = currentTarget.value;
            if (value === 'theme' || value === 'grid' || value === 'white')
              updatePreview(look, value);
          }}
        >
          <option value="theme">主题表面</option>
          <option value="grid">点阵网格</option>
          <option value="white">纯白底</option>
        </select>
        <select
          aria-label="预览风格"
          className={SELECT}
          value={look}
          onChange={({ currentTarget }) => {
            updatePreview(currentTarget.value === 'handDrawn' ? 'handDrawn' : 'classic', surface);
          }}
        >
          <option value="classic">经典矢量</option>
          <option value="handDrawn">手绘草图</option>
        </select>
        <button
          type="button"
          className={BUTTON}
          aria-expanded={source !== null}
          onClick={() => void toggleSource()}
        >
          {source === null ? '展开源码' : '收起源码'}
        </button>
        <button
          type="button"
          className={BUTTON}
          title="复制 Mermaid 原始代码"
          aria-label="复制 Mermaid 原始代码"
          onClick={() => void copySource()}
        >
          {copied ? '已复制' : '复制源码'}
        </button>
        <button
          type="button"
          className={BUTTON}
          disabled={!canExport}
          onClick={() => void exportDiagram('copy')}
        >
          复制 PNG
        </button>
        <button
          type="button"
          className={BUTTON}
          disabled={!canExport}
          onClick={() => void exportDiagram('svg')}
        >
          下载 SVG
        </button>
        <button
          type="button"
          className={BUTTON}
          disabled={!canExport}
          onClick={() => void exportDiagram('png')}
        >
          下载 PNG
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col sm:flex-row">
        <div className="relative flex min-h-0 min-w-0 flex-1">
          <div
            ref={canvasRef}
            onMouseDown={viewport.beginDrag}
            onDoubleClick={viewport.toggleSize}
            data-media-canvas=""
            className={`relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden p-6 select-none
            ${surface === 'white' ? 'bg-white' : 'bg-m3e-container-low'}
            ${surface === 'grid' ? 'mermaid-canvas-grid' : ''}
            ${viewport.dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
          >
            <div
              ref={diagramRef}
              data-lumi-diagram=""
              className={`relative w-max shrink-0 ${canExport ? '' : 'opacity-40'} ${viewport.smooth ? 'motion-safe:transition-transform motion-safe:duration-200' : ''}`}
              style={{
                transform: `translate(${viewport.position.x}px, ${viewport.position.y}px) scale(${viewport.scale})`,
              }}
            >
              <div data-mermaid-svg="" dangerouslySetInnerHTML={markup} />
              {search.boxes.length ? (
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 size-full overflow-visible"
                >
                  {search.boxes.map((box, index) => (
                    <rect
                      key={box.id}
                      data-mermaid-search-ring={index === search.index ? 'active' : 'match'}
                      x={box.x - 4}
                      y={box.y - 3}
                      width={box.width + 8}
                      height={box.height + 6}
                      rx="4"
                      className="fill-m3e-primary/10 stroke-m3e-primary"
                      strokeWidth={index === search.index ? 3 : 1.5}
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                </svg>
              ) : null}
            </div>
            {preview.status !== 'ready' ? (
              <p
                role="status"
                className="pointer-events-none absolute bottom-4 rounded-full bg-m3e-container-high px-3 py-2 text-xs text-m3e-on-surface"
              >
                {preview.status === 'loading' ? '正在更新图表预览…' : '图表预览失败'}
              </p>
            ) : null}
          </div>
          {searchOpen ? (
            <MermaidSearchBar
              inputId={searchId}
              query={search.query}
              index={search.index}
              count={search.boxes.length}
              onChange={search.changeQuery}
              onStep={search.step}
              onClose={onCloseSearch}
            />
          ) : null}
          {showMinimap ? (
            <MermaidMinimap
              markup={markup.__html}
              backgroundColor={exportBackground}
              diagram={diagram}
              canvas={canvas}
              position={viewport.position}
              scale={viewport.scale}
              onPan={viewport.centerOn}
            />
          ) : null}
        </div>
        {source !== null ? (
          <section
            aria-label="Mermaid 源码"
            className="mermaid-source-drawer max-h-[40%] overflow-auto border-t border-m3e-outline-variant bg-m3e-container-low p-4 select-text sm:max-h-none sm:w-[min(36%,32rem)] sm:border-l sm:border-t-0"
          >
            <pre className="font-mono text-xs leading-relaxed">
              <code
                className="hljs language-mermaid"
                dangerouslySetInnerHTML={{ __html: source }}
              />
            </pre>
          </section>
        ) : null}
      </div>
    </>
  );
}
