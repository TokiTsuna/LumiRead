import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { Edit3, Copy, Volume2, X, Check } from 'lucide-react';
import { Highlight, TextSelectionData } from '../types/reader';
import { useUI } from '../hooks/useUI';
import { useAnnotations } from '../hooks/useAnnotations';
import { useTTS } from '../hooks/useTTS';
import { copyTextToClipboard } from '../utils/clipboard';
import { showToast } from '../utils/toastBus';

interface TextSelectionMenuProps {
  selection?: TextSelectionData | null;
  onClose?: () => void;
  onAddHighlight?: (
    color: Highlight['color'],
    note?: string,
    selectionOverride?: TextSelectionData | null,
  ) => Promise<boolean | void> | boolean | void;
  onSpeakText?: (text: string) => void;
}

export interface SelectionRect {
  top: number;
  bottom: number;
  left: number;
  width: number;
}

export interface MenuPosition {
  top: number;
  left: number;
}

/** 工具栏与选区间距 / 与视口边缘的最小留白（px）。 */
const MENU_GAP = 8;
/** 工具栏基准宽度（与既有居中算法保持一致）。 */
const MENU_WIDTH = 260;

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * computeMenuPosition
 *
 * 划词工具栏的纯定位函数（视口坐标，`position: fixed`）：
 * 1. 选区下方放得下（含 GAP）就放下方；
 * 2. 否则上方放得下就放上方；
 * 3. 上下都不够时把底边夹到 `viewportH - menuH - GAP`（顶部兜底 GAP）。
 * 水平方向沿用「以选区中心居中、夹在视口内」的既有算法。
 */
export function computeMenuPosition(
  rect: SelectionRect,
  viewportW: number,
  viewportH: number,
  menuW: number,
  menuH: number,
): MenuPosition {
  const belowTop = rect.bottom + MENU_GAP;
  let top: number;
  if (belowTop + menuH <= viewportH - MENU_GAP) {
    top = belowTop;
  } else if (rect.top - MENU_GAP - menuH >= MENU_GAP) {
    top = rect.top - MENU_GAP - menuH;
  } else {
    top = viewportH - menuH - MENU_GAP;
  }
  top = Math.max(MENU_GAP, top);

  const left = Math.max(
    16,
    Math.min(viewportW - menuW - 16, rect.left + rect.width / 2 - menuW / 2),
  );

  return { top, left };
}

export const TextSelectionMenu: React.FC<TextSelectionMenuProps> = props => {
  const ui = useUI();
  const annotations = useAnnotations();
  const tts = useTTS();

  const selection = props.selection !== undefined ? props.selection : ui.textSelection;
  // C-31: depend on the stable state setter, not the whole UI context value.
  // The context object changes on every UI/settings update, and `onClose` feeds
  // the scroll/resize and pointer-down listener effects below — depending on
  // `ui` would tear those listeners down and reset the 250ms grace window on
  // any unrelated UI change (e.g. theme cycle).
  const { setTextSelection } = ui;
  const defaultOnClose = useCallback(() => setTextSelection(null), [setTextSelection]);
  const onClose = props.onClose || defaultOnClose;
  const onAddHighlight = props.onAddHighlight || annotations.handleAddHighlight;
  const onSpeakText = props.onSpeakText || ((text: string) => tts.startReading(text, 0));

  const [isNoteInputOpen, setIsNoteInputOpen] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [selectedColor, setSelectedColor] = useState<Highlight['color']>('yellow');
  const [isCopied, setIsCopied] = useState(false);
  // B-15：批注弹层开合会改变工具栏高度，量一次后重新计算 top，避免被视口裁掉。
  const [menuHeight, setMenuHeight] = useState(0);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const [previousSelection, setPreviousSelection] = useState(selection);
  // A new selection owns a fresh note editor; reset it before committing the menu to the DOM.
  if (previousSelection !== selection) {
    setPreviousSelection(selection);
    setIsNoteInputOpen(false);
    setNoteText('');
    setSelectedColor('yellow');
    setIsCopied(false);
  }

  useEffect(() => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [selection]);

  // Measure the floating menu before paint so the clamped position is final.
  useLayoutEffect(() => {
    if (!selection) return;
    const menu = menuRef.current;
    if (!menu) return;
    const next = menu.getBoundingClientRect().height;
    setMenuHeight(prev => (Math.abs(prev - next) > 0.5 ? next : prev));
  }, [selection, isNoteInputOpen]);

  // B-15/C-47：工具栏打开时把焦点移入首个按钮，键盘用户可立即操作。
  useEffect(() => {
    if (!selection) return;
    const first = menuRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
    first?.focus();
  }, [selection]);

  // Close selection toolbar on scroll or resize to prevent floating mismatch,
  // but ignore events in the first 250ms after opening so the initial
  // selection-related scroll/resize does not instantly dismiss it.
  useEffect(() => {
    if (!selection) return;
    const openedAt = Date.now();
    const handleScrollOrResize = (e: Event) => {
      // Scrolling inside the note editor popup should not dismiss the toolbar.
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) return;
      if (Date.now() - openedAt < 250) return;
      onClose();
    };
    window.addEventListener('scroll', handleScrollOrResize, { capture: true, passive: true });
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      window.removeEventListener('scroll', handleScrollOrResize, { capture: true });
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [selection, onClose]);

  // Close when the user clicks/touches outside the toolbar. The toolbar root
  // stops propagation, so clicks inside the menu (including the note popup)
  // are ignored here.
  useEffect(() => {
    if (!selection) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
    };
  }, [selection, onClose]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  if (!selection) return null;

  const { rect, text } = selection;

  // Viewport-relative positioning for position: fixed (no window.scrollY accumulation).
  const { top, left } = computeMenuPosition(
    rect,
    window.innerWidth,
    window.innerHeight,
    MENU_WIDTH,
    menuHeight,
  );

  const colors: { id: Highlight['color']; bg: string }[] = [
    { id: 'yellow', bg: 'bg-yellow-400' },
    { id: 'green', bg: 'bg-emerald-400' },
    { id: 'blue', bg: 'bg-blue-400' },
    { id: 'pink', bg: 'bg-pink-400' },
    { id: 'purple', bg: 'bg-purple-400' },
  ];

  const handleColorClick = async (color: Highlight['color']) => {
    const success = await onAddHighlight(color, undefined, selection);
    if (success !== false) {
      onClose();
    }
  };

  const handleSaveNote = async () => {
    const success = await onAddHighlight(selectedColor, noteText.trim(), selection);
    if (success !== false) {
      onClose();
    }
  };

  const handleCopy = async () => {
    const copied = await copyTextToClipboard(text);
    if (!copied) {
      showToast('复制失败，请重试');
      return;
    }
    setIsCopied(true);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      setIsCopied(false);
      onClose();
    }, 1000);
  };

  // B-15：Escape 先收起批注弹层（保留已输入文字），再按一次才关闭工具栏。
  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    if (isNoteInputOpen) {
      const noteButton = menuRef.current?.querySelector<HTMLElement>('button[aria-label="写批注"]');
      noteButton?.focus();
      setIsNoteInputOpen(false);
      return;
    }
    onClose();
  };

  return (
    <div
      ref={menuRef}
      role="toolbar"
      aria-label="选中文字操作工具栏"
      aria-orientation="horizontal"
      className="fixed z-50 selection-toolbar select-none font-mono"
      style={{ top: `${top}px`, left: `${left}px` }}
      onMouseDown={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()}
      onKeyDown={handleMenuKeyDown}
    >
      <div className="bg-neutral-950 text-white border-2 border-white px-2 py-1 shadow-2xl flex items-center gap-1.5 text-xs rounded-none">
        {/* Colors */}
        <div className="flex items-center gap-1 pr-1.5 border-r border-white/30">
          {colors.map(c => (
            <button
              key={c.id}
              onClick={() => handleColorClick(c.id)}
              className={`w-3.5 h-3.5 ${c.bg} border border-black/40 hover:scale-125 transition-transform cursor-pointer`}
              title={`Highlight with ${c.id}`}
              aria-label={`Highlight with ${c.id}`}
            />
          ))}
        </div>

        {/* Note button */}
        <button
          onClick={() => setIsNoteInputOpen(!isNoteInputOpen)}
          className={`p-1 hover:bg-white/20 transition-colors cursor-pointer ${
            isNoteInputOpen ? 'bg-swiss-red text-white' : 'text-neutral-200'
          }`}
          title="写批注"
          aria-label="写批注"
        >
          <Edit3 className="w-3.5 h-3.5" />
        </button>

        {/* Copy button */}
        <button
          onClick={handleCopy}
          className="p-1 hover:bg-white/20 transition-colors text-neutral-200 cursor-pointer"
          title="复制文本"
          aria-label="复制文本"
        >
          {isCopied ? (
            <Check className="w-3.5 h-3.5 text-emerald-400" />
          ) : (
            <Copy className="w-3.5 h-3.5" />
          )}
        </button>

        {/* TTS speak button */}
        <button
          onClick={() => {
            onSpeakText(text);
            onClose();
          }}
          className="p-1 hover:bg-white/20 transition-colors text-neutral-200 cursor-pointer"
          title="朗读选中文字"
          aria-label="朗读选中文字"
        >
          <Volume2 className="w-3.5 h-3.5" />
        </button>

        {/* Close toolbar */}
        <button
          onClick={onClose}
          className="p-1 hover:bg-white/20 transition-colors text-neutral-400 hover:text-white cursor-pointer ml-0.5"
          title="关闭"
          aria-label="关闭"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Note input popup */}
      {isNoteInputOpen && (
        <div className="mt-1 bg-neutral-950 text-white border-2 border-white p-2 shadow-2xl w-64 max-h-[60vh] overflow-y-auto">
          <div className="flex items-center gap-1 mb-1.5 pb-1 border-b border-white/20">
            <span className="text-[10px] uppercase font-bold text-neutral-400">选择高亮颜色：</span>
            <div className="flex items-center gap-1">
              {colors.map(c => (
                <button
                  key={c.id}
                  onClick={() => setSelectedColor(c.id)}
                  className={`w-3 h-3 ${c.bg} border ${
                    selectedColor === c.id
                      ? 'border-white scale-125 ring-1 ring-white'
                      : 'border-black/40'
                  } transition-transform cursor-pointer`}
                  aria-label={`选择 ${c.id} 颜色`}
                />
              ))}
            </div>
          </div>
          <textarea
            value={noteText}
            onChange={e => setNoteText(e.target.value)}
            placeholder="输入阅读批注与灵感..."
            className="w-full h-16 bg-neutral-900 border border-white/30 text-white text-xs p-1.5 outline-none focus:border-white font-sans resize-none"
            autoFocus
          />
          <div className="flex justify-end gap-1.5 mt-1.5">
            <button
              onClick={() => setIsNoteInputOpen(false)}
              className="px-2 py-0.5 border border-white/30 hover:bg-white/10 text-[10px] cursor-pointer"
            >
              取消
            </button>
            <button
              onClick={handleSaveNote}
              className="px-2.5 py-0.5 bg-swiss-red border border-swiss-red hover:bg-red-700 text-white text-[10px] font-bold cursor-pointer"
            >
              保存高亮
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
