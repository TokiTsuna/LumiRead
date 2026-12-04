import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { Edit3, Copy, Volume2, X, Check, Gauge, Sparkles } from 'lucide-react';
import { cn, m3eButton, m3eIconButton } from '@/components/ui/m3e';
import { Highlight, TextSelectionData } from '../types/reader';
import { useUIActions, useUISelector } from '@/hooks/useUI';
import { useAnnotationsActions } from '@/hooks/useAnnotations';
import { useTtsActions } from '@/hooks/useTTS';
import { copyTextToClipboard } from '../utils/clipboard';
import { showToast } from '../utils/toastBus';
import { usePluginSlot } from '@/plugins/registry';

interface TextSelectionMenuProps {
  selection?: TextSelectionData | null;
  onClose?: () => void;
  onAddHighlight?: (
    color: Highlight['color'],
    note?: string,
    selectionOverride?: TextSelectionData | null,
  ) => Promise<boolean | void> | boolean | void;
  onSpeakText?: (text: string) => void;
  onStartRsvp?: (selection: TextSelectionData) => void;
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
  const contextSelection = useUISelector(state => state.selection, undefined, null);
  const { setTextSelection } = useUIActions();
  const { handleAddHighlight } = useAnnotationsActions();
  const startReading = useTtsActions()?.startReading;

  const selection = props.selection !== undefined ? props.selection : contextSelection;
  const defaultOnClose = useCallback(() => setTextSelection(null), [setTextSelection]);
  const onClose = props.onClose || defaultOnClose;
  const onAddHighlight = props.onAddHighlight || handleAddHighlight;
  const onSpeakText = props.onSpeakText || ((text: string) => startReading?.(text, 0));

  const [isNoteInputOpen, setIsNoteInputOpen] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [selectedColor, setSelectedColor] = useState<Highlight['color']>('yellow');
  const [isCopied, setIsCopied] = useState(false);
  // B-15：批注弹层开合会改变工具栏高度，量一次后重新计算 top，避免被视口裁掉。
  const [menuSize, setMenuSize] = useState({ width: 0, height: 0 });
  const actions = usePluginSlot('selectionActions');
  const [pluginAction, setPluginAction] = useState<{
    id: string;
    selection: TextSelectionData;
    anchor: HTMLElement;
  }>();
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
    setPluginAction(undefined);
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
    const measure = () => {
      const { width, height } = menu.getBoundingClientRect();
      setMenuSize(prev =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
    };
    measure();
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(menu);
    return () => observer?.disconnect();
  }, [selection, isNoteInputOpen, actions]);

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
  const selectionPanel =
    pluginAction?.selection === selection
      ? actions.find(({ item }) => item.id === pluginAction.id)
      : undefined;
  const SelectionPanel = selectionPanel?.item.SelectionPanel;

  // Viewport-relative positioning for position: fixed (no window.scrollY accumulation).
  const { top, left } = computeMenuPosition(
    rect,
    window.innerWidth,
    window.innerHeight,
    menuSize.width,
    menuSize.height,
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
      className="fixed z-50 selection-toolbar select-none font-sans"
      style={{ top: `${top}px`, left: `${left}px` }}
      onMouseDown={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()}
      onKeyDown={handleMenuKeyDown}
    >
      <div className="flex max-w-[calc(100vw-2rem)] flex-wrap items-center gap-1 rounded-full border border-m3e-outline-variant/75 bg-m3e-container-high/95 px-2.5 py-1.5 text-xs text-m3e-on-surface shadow-m3e-3 backdrop-blur-md">
        {/* Colors */}
        <div className="flex items-center gap-1.5 pr-2 border-r border-m3e-outline-variant/60">
          {colors.map(c => (
            <button
              key={c.id}
              type="button"
              onClick={() => handleColorClick(c.id)}
              className={cn(
                'size-4 rounded-full active:rounded-[6px] border border-black/25 transition-[border-radius,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast hover:scale-125 active:scale-95 cursor-pointer',
                c.bg,
              )}
              title={`Highlight with ${c.id}`}
              aria-label={`Highlight with ${c.id}`}
            />
          ))}
        </div>

        {/* Note button */}
        <button
          type="button"
          onClick={() => setIsNoteInputOpen(!isNoteInputOpen)}
          aria-pressed={isNoteInputOpen}
          className={m3eIconButton({
            variant: isNoteInputOpen ? 'filled' : 'standard',
            size: 'sm',
            className: 'size-7 p-1',
          })}
          title="写批注"
          aria-label="写批注"
        >
          <Edit3 aria-hidden="true" className="size-3.5" />
        </button>

        {/* Copy button */}
        <button
          type="button"
          onClick={handleCopy}
          className={m3eIconButton({ variant: 'standard', size: 'sm', className: 'size-7 p-1' })}
          title="复制文本"
          aria-label="复制文本"
        >
          {isCopied ? (
            <Check aria-hidden="true" className="size-3.5 text-m3e-primary" />
          ) : (
            <Copy aria-hidden="true" className="size-3.5" />
          )}
        </button>

        {/* TTS speak button */}
        <button
          type="button"
          onClick={() => {
            onSpeakText(text);
            onClose();
          }}
          className={m3eIconButton({ variant: 'standard', size: 'sm', className: 'size-7 p-1' })}
          title="朗读选中文字"
          aria-label="朗读选中文字"
        >
          <Volume2 aria-hidden="true" className="size-3.5" />
        </button>

        {props.onStartRsvp ? (
          <button
            type="button"
            onClick={() => {
              props.onStartRsvp?.(selection);
              onClose();
            }}
            className={m3eIconButton({ variant: 'standard', size: 'sm', className: 'size-7 p-1' })}
            title="从选中文字开始速读"
            aria-label="从选中文字开始速读"
            aria-haspopup="dialog"
          >
            <Gauge aria-hidden="true" className="size-3.5" />
          </button>
        ) : null}

        {actions.map(({ item }) =>
          item.SelectionPanel ? (
            <button
              key={item.id}
              type="button"
              title={item.label}
              aria-label={item.label}
              aria-haspopup="dialog"
              className={m3eIconButton({
                variant: 'standard',
                size: 'sm',
                className: 'size-7 p-1',
              })}
              onClick={event =>
                setPluginAction({ id: item.id, selection, anchor: event.currentTarget })
              }
            >
              <Sparkles aria-hidden="true" className="size-3.5" />
            </button>
          ) : null,
        )}

        {/* Close toolbar */}
        <button
          type="button"
          onClick={onClose}
          className={m3eIconButton({ variant: 'standard', size: 'sm', className: 'size-7 p-1' })}
          title="关闭"
          aria-label="关闭"
        >
          <X aria-hidden="true" className="size-3.5" />
        </button>
      </div>
      {SelectionPanel && pluginAction ? (
        <SelectionPanel
          key={selectionPanel?.generation}
          selection={selection}
          anchor={pluginAction.anchor}
          onClose={() => setPluginAction(undefined)}
          onSave={async note => {
            const success = await onAddHighlight('yellow', note, selection);
            if (success !== false) onClose();
            return success;
          }}
        />
      ) : null}

      {/* Note input popup */}
      {isNoteInputOpen && (
        <div className="m3e-popover mt-2 w-72 max-h-[60vh] overflow-y-auto rounded-m3e-lg border border-m3e-outline-variant/75 bg-m3e-container-high/95 p-3 text-m3e-on-surface shadow-m3e-3 backdrop-blur-md">
          <div className="flex items-center justify-between gap-2 mb-2 pb-2 border-b border-m3e-outline-variant/50">
            <span className="text-[11px] font-medium text-m3e-on-surface-variant">
              选择高亮颜色
            </span>
            <div className="flex items-center gap-1.5">
              {colors.map(c => (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={selectedColor === c.id}
                  onClick={() => setSelectedColor(c.id)}
                  className={cn(
                    'size-4 border border-black/25 transition-[border-radius,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-95 cursor-pointer',
                    c.bg,
                    selectedColor === c.id
                      ? 'rounded-[6px] scale-125 ring-2 ring-m3e-primary ring-offset-2 ring-offset-m3e-container-high'
                      : 'rounded-full active:rounded-[6px]',
                  )}
                  aria-label={`选择 ${c.id} 颜色`}
                />
              ))}
            </div>
          </div>
          <textarea
            value={noteText}
            onChange={e => setNoteText(e.target.value)}
            placeholder="输入阅读批注与灵感..."
            className="w-full h-16 rounded-m3e-md border border-m3e-outline-variant bg-m3e-container-low p-2 text-xs text-m3e-on-surface outline-none focus-visible:border-m3e-primary font-sans resize-none"
            autoFocus
          />
          <div className="flex justify-end gap-2 mt-2">
            <button
              type="button"
              onClick={() => setIsNoteInputOpen(false)}
              className={m3eButton({ variant: 'tonal', size: 'sm' })}
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleSaveNote}
              className={m3eButton({ variant: 'filled', size: 'sm' })}
            >
              保存高亮
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
