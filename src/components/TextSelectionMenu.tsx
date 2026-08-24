import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Edit3, Copy, Volume2, X, Check } from 'lucide-react';
import { Highlight, TextSelectionData } from '../types/reader';
import { useUI } from '../hooks/useUI';
import { useAnnotations } from '../hooks/useAnnotations';
import { useTTS } from '../hooks/useTTS';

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

export const TextSelectionMenu: React.FC<TextSelectionMenuProps> = props => {
  const ui = useUI();
  const annotations = useAnnotations();
  const tts = useTTS();

  const selection = props.selection !== undefined ? props.selection : ui.textSelection;
  const defaultOnClose = useCallback(() => ui.setTextSelection(null), [ui]);
  const onClose = props.onClose || defaultOnClose;
  const onAddHighlight = props.onAddHighlight || annotations.handleAddHighlight;
  const onSpeakText = props.onSpeakText || tts.startReading;

  const [isNoteInputOpen, setIsNoteInputOpen] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [selectedColor, setSelectedColor] = useState<Highlight['color']>('yellow');
  const [isCopied, setIsCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Reset all internal state when selection changes or closes
  useEffect(() => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setIsNoteInputOpen(false);
    setNoteText('');
    setSelectedColor('yellow');
    setIsCopied(false);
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

  // Viewport-relative positioning for position: fixed (no window.scrollY accumulation)
  // Smart vertical flipping: if selection is too close to top of viewport (< 60px), flip below selection
  const toolbarWidth = 260;
  const top = rect.top < 60 ? rect.bottom + 8 : Math.max(12, rect.top - 46);
  const left = Math.max(
    16,
    Math.min(window.innerWidth - toolbarWidth - 16, rect.left + rect.width / 2 - toolbarWidth / 2),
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
    try {
      await navigator.clipboard.writeText(text);
      setIsCopied(true);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setIsCopied(false);
        onClose();
      }, 1000);
    } catch {
      // ignore
    }
  };

  return (
    <div
      ref={menuRef}
      className="fixed z-50 selection-toolbar select-none font-mono"
      style={{ top: `${top}px`, left: `${left}px` }}
      onMouseDown={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()}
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
        <div className="mt-1 bg-neutral-950 text-white border-2 border-white p-2 shadow-2xl w-64">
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
