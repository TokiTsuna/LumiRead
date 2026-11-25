import React from 'react';
import { READER_SHORTCUTS } from '@/constants/shortcuts';

export const SettingsShortcutsTab: React.FC = () => {
  return (
    <div className="space-y-5 animate-fade-in">
      <div className="space-y-2">
        <h3 className="text-[11px] font-mono font-bold text-current/90">全局键盘快捷键</h3>
        <dl className="border border-current/20 bg-current/10 divide-y divide-current/5 text-xs font-mono">
          {READER_SHORTCUTS.map(({ keys, label }) => (
            <div key={label} className="flex flex-wrap items-center justify-between gap-2 p-2.5">
              <dt className="text-current/90">{label}</dt>
              <dd className="flex gap-1">
                {keys.map(key => (
                  <kbd
                    key={key}
                    className="px-2 py-0.5 bg-current/10 border border-current/20 text-[11px] text-current/80"
                  >
                    {key}
                  </kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {/* About Box */}
      <div className="p-4 rounded-none bg-current/10 border border-current/20 space-y-2">
        <div className="flex items-center gap-2">
          <div className="w-5 h-5 rounded-none bg-swiss-red flex items-center justify-center font-mono font-black text-[10px] text-white">
            LM
          </div>
          <span className="font-bold text-current text-xs">LumiRead 1.2.0 “Lumen Mentis”</span>
          <span className="text-[10px] text-current/80 font-mono">Universal Edition</span>
        </div>
        <p className="text-[11px] text-current/80 leading-relaxed font-sans">
          基于 Electron + React 19 + TypeScript + Tailwind CSS 构建，集成了 KaTeX、Mermaid 11.4 与
          EPUB 2/3 解析引擎的轻量级现代化桌面阅读器。
        </p>
      </div>
    </div>
  );
};
