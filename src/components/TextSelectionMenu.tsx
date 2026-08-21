import React, { useState } from 'react';
import { Edit3, Copy, Volume2, X, Check } from 'lucide-react';
import { Highlight } from '../types/reader';

interface TextSelectionMenuProps {
  selection: { text: string; rect: DOMRect; targetId?: string; chapterHref?: string } | null;
  onClose: () => void;
  onAddHighlight: (color: Highlight['color'], note?: string) => void;
  onSpeakText: (text: string) => void;
}

export const TextSelectionMenu: React.FC<TextSelectionMenuProps> = ({
  selection,
  onClose,
  onAddHighlight,
  onSpeakText,
}) => {
  const [isNoteInputOpen, setIsNoteInputOpen] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [selectedColor, setSelectedColor] = useState<Highlight['color']>('yellow');
  const [isCopied, setIsCopied] = useState(false);

  if (!selection) return null;

  const { rect, text } = selection;

  // Calculate position centered above or below selection
  const top = Math.max(10, rect.top - 54 + window.scrollY);
  const left = Math.max(10, Math.min(window.innerWidth - 300, rect.left + rect.width / 2 - 140));

  const colors: { id: Highlight['color']; bg: string; border: string }[] = [
    { id: 'yellow', bg: 'bg-yellow-400', border: 'border-yellow-500' },
    { id: 'green', bg: 'bg-green-400', border: 'border-green-500' },
    { id: 'blue', bg: 'bg-blue-400', border: 'border-blue-500' },
    { id: 'pink', bg: 'bg-pink-400', border: 'border-pink-500' },
    { id: 'purple', bg: 'bg-purple-400', border: 'border-purple-500' },
  ];

  const handleColorClick = (color: Highlight['color']) => {
    onAddHighlight(color);
    onClose();
  };

  const handleSaveNote = () => {
    onAddHighlight(selectedColor, noteText.trim());
    onClose();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setIsCopied(true);
      setTimeout(() => {
        setIsCopied(false);
        onClose();
      }, 1000);
    } catch {
      // ignore
    }
  };

  return (
    <div
      className="fixed z-50 selection-toolbar select-none"
      style={{ top: `${top}px`, left: `${left}px` }}
      onClick={e => e.stopPropagation()}
    >
      <div className="bg-neutral-900/95 text-white backdrop-blur-md px-2.5 py-1.5 rounded-full shadow-2xl border border-white/15 flex items-center gap-1.5 text-xs">
        {/* Highlight Colors */}
        <div className="flex items-center gap-1.5 px-1 border-r border-white/20">
          {colors.map(c => (
            <button
              key={c.id}
              onClick={() => handleColorClick(c.id)}
              className={`w-5 h-5 rounded-full ${c.bg} ${c.border} border hover:scale-125 transition-transform cursor-pointer shadow-xs`}
              title={`用${c.id}色高亮`}
            />
          ))}
        </div>

        {/* Note button */}
        <button
          onClick={() => setIsNoteInputOpen(!isNoteInputOpen)}
          className={`p-1.5 rounded-full hover:bg-white/15 transition-colors cursor-pointer ${
            isNoteInputOpen ? 'bg-amber-500 text-white' : 'text-neutral-200'
          }`}
          title="写批注笔记"
        >
          <Edit3 className="w-3.5 h-3.5" />
        </button>

        {/* Speak button */}
        <button
          onClick={() => {
            onSpeakText(text);
            onClose();
          }}
          className="p-1.5 rounded-full hover:bg-white/15 text-neutral-200 transition-colors cursor-pointer"
          title="朗读选中文本"
        >
          <Volume2 className="w-3.5 h-3.5" />
        </button>

        {/* Copy button */}
        <button
          onClick={handleCopy}
          className="p-1.5 rounded-full hover:bg-white/15 text-neutral-200 transition-colors cursor-pointer"
          title="复制文本"
        >
          {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
        </button>

        {/* Close */}
        <button
          onClick={onClose}
          className="p-1.5 rounded-full hover:bg-white/15 text-neutral-400 hover:text-white transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Note input popover */}
      {isNoteInputOpen && (
        <div className="mt-2 w-72 p-3 bg-neutral-900/95 text-white backdrop-blur-md rounded-xl shadow-2xl border border-white/15 space-y-2 text-xs">
          <div className="flex items-center justify-between text-[11px] text-neutral-300">
            <span>添加笔记批注</span>
            <div className="flex gap-1">
              {colors.map(c => (
                <button
                  key={c.id}
                  onClick={() => setSelectedColor(c.id)}
                  className={`w-3.5 h-3.5 rounded-full ${c.bg} ${
                    selectedColor === c.id ? 'ring-2 ring-white' : 'opacity-60'
                  }`}
                />
              ))}
            </div>
          </div>
          <textarea
            autoFocus
            rows={3}
            placeholder="写下你对这段文字的想法..."
            value={noteText}
            onChange={e => setNoteText(e.target.value)}
            className="w-full p-2 bg-white/10 rounded-lg text-neutral-100 placeholder-neutral-400 border border-white/10 outline-none focus:border-amber-400 resize-none text-xs"
          />
          <div className="flex justify-end gap-1.5">
            <button
              onClick={() => setIsNoteInputOpen(false)}
              className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-neutral-300 transition-colors"
            >
              取消
            </button>
            <button
              onClick={handleSaveNote}
              className="px-3 py-1 rounded bg-amber-500 hover:bg-amber-600 font-semibold text-white transition-colors"
            >
              保存
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
