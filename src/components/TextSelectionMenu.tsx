import React, { useState, useEffect } from 'react';
import { Edit3, Copy, Volume2, X, Check } from 'lucide-react';
import { Highlight, TextSelectionData } from '../types/reader';

interface TextSelectionMenuProps {
  selection: TextSelectionData | null;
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

  // Reset all internal state when selection changes or closes
  useEffect(() => {
    setIsNoteInputOpen(false);
    setNoteText('');
    setSelectedColor('yellow');
    setIsCopied(false);
  }, [selection]);

  if (!selection) return null;

  const { rect, text } = selection;

  // Viewport-relative positioning for position: fixed (no window.scrollY accumulation)
  // Smart vertical flipping: if selection is too close to top of viewport (< 60px), flip below selection
  const toolbarWidth = 260;
  const top = rect.top < 60 ? rect.bottom + 8 : Math.max(12, rect.top - 46);
  const left = Math.max(16, Math.min(window.innerWidth - toolbarWidth - 16, rect.left + rect.width / 2 - toolbarWidth / 2));

  const colors: { id: Highlight['color']; bg: string }[] = [
    { id: 'yellow', bg: 'bg-yellow-400' },
    { id: 'green', bg: 'bg-emerald-400' },
    { id: 'blue', bg: 'bg-blue-400' },
    { id: 'pink', bg: 'bg-pink-400' },
    { id: 'purple', bg: 'bg-purple-400' },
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
      className="fixed z-50 selection-toolbar select-none font-mono"
      style={{ top: `${top}px`, left: `${left}px` }}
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
        >
          <Edit3 className="w-3.5 h-3.5" />
        </button>

        {/* Speak button */}
        <button
          onClick={() => {
            onSpeakText(text);
            onClose();
          }}
          className="p-1 hover:bg-white/20 text-neutral-200 transition-colors cursor-pointer"
          title="朗读所选"
        >
          <Volume2 className="w-3.5 h-3.5" />
        </button>

        {/* Copy button */}
        <button
          onClick={handleCopy}
          className="p-1 hover:bg-white/20 text-neutral-200 transition-colors cursor-pointer"
          title="复制文本"
        >
          {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
        </button>

        {/* Close */}
        <button
          onClick={onClose}
          className="p-1 hover:bg-white/20 text-neutral-400 hover:text-white transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Note input popover */}
      {isNoteInputOpen && (
        <div className="mt-2 w-72 p-3 bg-neutral-950 text-white border-2 border-white shadow-2xl space-y-2 text-xs">
          <div className="flex items-center justify-between text-[10px] text-neutral-300 font-bold uppercase">
            <span>// ADD ANNOTATION</span>
            <div className="flex gap-1">
              {colors.map(c => (
                <button
                  key={c.id}
                  onClick={() => setSelectedColor(c.id)}
                  className={`w-3 h-3 ${c.bg} ${
                    selectedColor === c.id ? 'ring-2 ring-white scale-110' : 'opacity-50'
                  }`}
                />
              ))}
            </div>
          </div>
          <textarea
            autoFocus
            rows={3}
            placeholder="写下对这段文字的思考..."
            value={noteText}
            onChange={e => setNoteText(e.target.value)}
            className="w-full p-2 bg-neutral-900 text-neutral-100 placeholder-neutral-500 border border-white/20 outline-none focus:border-white resize-none text-xs font-sans"
          />
          <div className="flex justify-end gap-1.5">
            <button
              onClick={() => setIsNoteInputOpen(false)}
              className="px-2 py-1 border border-white/20 hover:bg-white/20 text-[10px] uppercase font-bold cursor-pointer"
            >
              CANCEL
            </button>
            <button
              onClick={handleSaveNote}
              className="px-3 py-1 bg-white text-black hover:bg-neutral-200 font-bold text-[10px] uppercase cursor-pointer"
            >
              SAVE NOTE
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
