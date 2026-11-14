import React, { useState, useRef, useEffect, useId, useMemo, useContext } from 'react';
import { X, ZoomIn, ZoomOut, RotateCcw, Copy, Check } from 'lucide-react';
import { sanitizeSvg } from '../services/mermaidService';
import { usePresence } from '../hooks/usePresence';
import { UIContext } from '../contexts/UIContext';
import { copyTextToClipboard } from '../utils/clipboard';
import { showToast } from '../utils/toastBus';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/** B-36：对话框内可聚焦元素（Tab/Shift+Tab 首尾循环用）。 */
function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    el => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true',
  );
}

interface MermaidModalProps {
  isOpen: boolean;
  onClose: () => void;
  svgHtml: string;
  code: string;
}

export const MermaidModal: React.FC<MermaidModalProps> = ({ isOpen, onClose, svgHtml, code }) => {
  const { shouldRender, isExiting } = usePresence(isOpen);
  // B-33: register with UIContext's modal registry while open so useHotkeys can
  // isolate reader shortcuts without a document-wide [data-modal] query. The modal
  // open state stays owned by useMermaidModal; this component only observes isOpen.
  // Optional context keeps standalone renders (tests) working without a provider.
  const registerModal = useContext(UIContext)?.registerModal;
  useEffect(() => {
    if (!isOpen || !registerModal) return;
    return registerModal('mermaid');
  }, [isOpen, registerModal]);
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [isCopied, setIsCopied] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const titleId = useId();

  // B-36：打开时记录来源焦点并把焦点移入对话框；关闭/卸载时归还。
  useEffect(() => {
    if (!shouldRender) return;
    const previous = document.activeElement;
    previouslyFocusedRef.current =
      previous instanceof HTMLElement && typeof previous.focus === 'function' ? previous : null;
    panelRef.current?.focus();
    return () => {
      const previousEl = previouslyFocusedRef.current;
      previouslyFocusedRef.current = null;
      if (previousEl && previousEl.isConnected) {
        previousEl.focus();
      }
    };
  }, [shouldRender]);

  // B-36：Tab / Shift+Tab 在面板内首尾循环。
  const handleDialogKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return;
    const panel = panelRef.current;
    if (!panel) return;
    const focusable = getFocusableElements(panel);
    if (focusable.length === 0) {
      e.preventDefault();
      panel.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    const isInside = active instanceof Node && panel.contains(active);
    if (e.shiftKey) {
      if (!isInside || active === first || active === panel) {
        e.preventDefault();
        last.focus();
      }
    } else if (!isInside || active === last || active === panel) {
      e.preventDefault();
      first.focus();
    }
  };

  // Defense in depth: this component is an innerHTML sink, so sanitize again
  // here instead of trusting every caller to pass pre-sanitized SVG.
  // Memoized: drag/zoom re-renders must not re-run DOMPurify on the hot path.
  const safeSvgHtml = useMemo(() => sanitizeSvg(svgHtml), [svgHtml]);
  // Also memoize the innerHTML object: a new object per render would make React
  // re-set innerHTML on every drag/zoom state update, causing SVG flicker.
  const svgHtmlObject = useMemo(() => ({ __html: safeSvgHtml }), [safeSvgHtml]);

  // Reset zoom & pan on open
  useEffect(() => {
    if (isOpen) {
      setScale(1);
      setPosition({ x: 0, y: 0 });
      setIsCopied(false);
    }
  }, [isOpen, svgHtml]);

  // Handle escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === '+' || e.key === '=') {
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
  }, [isOpen, onClose]);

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
    if (!isDragging) return;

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
  }, [isDragging, dragStart]);

  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyCode = async () => {
    const copied = await copyTextToClipboard(code);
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

  if (!shouldRender) return null;

  return (
    <div
      data-modal="mermaid"
      data-exiting={isExiting || undefined}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md select-none font-sans animate-fade-in"
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={handleDialogKeyDown}
        className="w-full max-w-5xl h-[85vh] bg-neutral-900 text-neutral-100 border border-neutral-700 shadow-2xl rounded-lg overflow-hidden flex flex-col relative outline-none"
        onClick={e => e.stopPropagation()}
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
      </div>
    </div>
  );
};
