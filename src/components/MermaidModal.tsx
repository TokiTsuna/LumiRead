import React, { useState, useRef, useEffect, useId, useMemo } from 'react';
import { X, ZoomIn, ZoomOut, RotateCcw, Copy, Check } from 'lucide-react';
import { sanitizeSvg } from '../services/mermaidService';
import { ModalShell } from '@/components/ModalShell';
import { useOptionalUIActions } from '@/hooks/useUI';
import { copyTextToClipboard } from '../utils/clipboard';
import { showToast } from '../utils/toastBus';

interface MermaidModalProps {
  isOpen: boolean;
  onClose: () => void;
  svgHtml: string;
  code: string;
}

export const MermaidModal: React.FC<MermaidModalProps> = ({ isOpen, onClose, svgHtml, code }) => {
  const isTopModal = useOptionalUIActions()?.isTopModal;
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [isCopied, setIsCopied] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  // The viewer clears its open diagram immediately. Keep the displayed payload through the exit.
  const [displayed, setDisplayed] = useState({
    isOpen,
    diagram: isOpen ? { svgHtml, code } : null,
  });
  const { diagram } = displayed;
  const diagramChanged = isOpen && (diagram?.svgHtml !== svgHtml || diagram.code !== code);
  if (displayed.isOpen !== isOpen || diagramChanged) {
    setDisplayed({ isOpen, diagram: isOpen ? { svgHtml, code } : diagram });
    if (isOpen) {
      setScale(1);
      setPosition({ x: 0, y: 0 });
      setIsDragging(false);
      setIsCopied(false);
    }
  }

  // Defense in depth: this component is an innerHTML sink, so sanitize again
  // here instead of trusting every caller to pass pre-sanitized SVG.
  // Memoized: drag/zoom re-renders must not re-run DOMPurify on the hot path.
  const displayedSvg = diagram?.svgHtml;
  const safeSvgHtml = useMemo(
    () => (displayedSvg ? sanitizeSvg(displayedSvg) : ''),
    [displayedSvg],
  );
  // Also memoize the innerHTML object: a new object per render would make React
  // re-set innerHTML on every drag/zoom state update, causing SVG flicker.
  const svgHtmlObject = useMemo(() => ({ __html: safeSvgHtml }), [safeSvgHtml]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || (isTopModal && !isTopModal('mermaid'))) return;
      if (e.key === '+' || e.key === '=') {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault();
        setScale(prev => Math.min(prev + 0.25, 4));
      } else if (e.key === '-') {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault();
        setScale(prev => Math.max(prev - 0.25, 0.4));
      } else if (e.key === '0') {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault();
        setScale(1);
        setPosition({ x: 0, y: 0 });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isTopModal]);

  // Non-passive wheel event handler for smooth zooming without scrolling parent document
  useEffect(() => {
    if (!isOpen) return;
    const container = containerRef.current;
    if (!container) return;

    const handleNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      const zoomFactor = e.deltaY < 0 ? 1.15 : 0.85;
      setScale(prev => Math.min(Math.max(prev * zoomFactor, 0.3), 5));
    };

    container.addEventListener('wheel', handleNativeWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleNativeWheel);
  }, [isOpen]);

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    setIsDragging(true);
    setDragStart({ x: e.clientX - position.x, y: e.clientY - position.y });
  };

  useEffect(() => {
    if (!isOpen || !isDragging) return;

    const handleWindowMouseMove = (e: MouseEvent) => {
      setPosition({
        x: e.clientX - dragStart.x,
        y: e.clientY - dragStart.y,
      });
    };

    const handleWindowMouseUp = () => {
      setIsDragging(false);
    };

    window.addEventListener('mousemove', handleWindowMouseMove);
    window.addEventListener('mouseup', handleWindowMouseUp);

    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
    };
  }, [isOpen, isDragging, dragStart]);

  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyCode = async () => {
    if (!isOpen || !diagram) return;
    const copied = await copyTextToClipboard(diagram.code);
    if (!copied) {
      showToast('复制失败，请重试');
      return;
    }
    setIsCopied(true);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => setIsCopied(false), 2000);
  };

  return (
    <ModalShell
      modalId="mermaid"
      isOpen={isOpen}
      onClose={onClose}
      onExited={() => setDisplayed({ isOpen: false, diagram: null })}
      titleId={titleId}
      overlayClassName="p-4 backdrop-blur-md"
      panelClassName="w-full max-w-5xl h-[85vh] border border-current/20 shadow-2xl rounded-lg overflow-hidden flex flex-col relative"
    >
      {/* Modal Header */}
      <div className="px-4 py-3 bg-neutral-950 border-b border-neutral-800 flex items-center justify-between z-10 shrink-0">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 bg-swiss-red inline-block" />
          <h2 id={titleId} className="font-bold text-xs text-white">
            Mermaid 矢量图表查看器
          </h2>
          <span className="text-[10px] font-mono text-neutral-400 hidden sm:inline">
            (滚轮缩放 / 按住拖拽平移)
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* Zoom Controls */}
          <div className="flex items-center gap-1 bg-neutral-800 p-0.5 rounded border border-neutral-700">
            <button
              onClick={() => setScale(prev => Math.max(prev - 0.25, 0.4))}
              title="缩小 (-)"
              className="p-1 hover:bg-neutral-700 text-neutral-300 hover:text-white rounded cursor-pointer transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] font-mono font-bold px-1.5 text-swiss-red min-w-[42px] text-center">
              {Math.round(scale * 100)}%
            </span>
            <button
              onClick={() => setScale(prev => Math.min(prev + 0.25, 4))}
              title="放大 (+)"
              className="p-1 hover:bg-neutral-700 text-neutral-300 hover:text-white rounded cursor-pointer transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => {
                setScale(1);
                setPosition({ x: 0, y: 0 });
              }}
              title="重置视图 (0)"
              className="p-1 hover:bg-neutral-700 text-neutral-300 hover:text-white rounded cursor-pointer transition-colors ml-0.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Copy Source Button */}
          <button
            onClick={handleCopyCode}
            title="复制 Mermaid 原始代码"
            className="flex items-center gap-1 px-2.5 py-1 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 hover:text-white rounded border border-neutral-700 text-xs font-medium cursor-pointer transition-colors"
          >
            {isCopied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-[11px] text-emerald-400">已复制</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span className="text-[11px]">复制源码</span>
              </>
            )}
          </button>

          {/* Close Button */}
          <button
            onClick={onClose}
            title="关闭 (Esc)"
            className="p-1.5 hover:bg-neutral-800 text-neutral-400 hover:text-white rounded cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Viewport Canvas */}
      <div
        ref={containerRef}
        onMouseDown={handleMouseDown}
        className={`flex-1 overflow-hidden bg-neutral-950 flex items-center justify-center p-6 relative ${
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
        style={{
          backgroundImage: 'radial-gradient(circle, rgba(255,255,255,0.06) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      >
        <div
          data-lumi-diagram=""
          className="transition-transform duration-75 select-none"
          style={{
            transform: `translate(${position.x}px, ${position.y}px) scale(${scale})`,
            transformOrigin: 'center center',
          }}
          dangerouslySetInnerHTML={svgHtmlObject}
        />
      </div>
    </ModalShell>
  );
};
