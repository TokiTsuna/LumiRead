import React from 'react';
import { READER_SHORTCUTS } from '@/constants/shortcuts';
import { codename, version } from '../../../package.json';

export const SettingsShortcutsTab: React.FC = () => {
  return (
    <div className="space-y-5 animate-fade-in">
      <div className="space-y-2.5">
        <h3 className="text-[11px] font-mono font-bold text-m3e-on-surface-variant uppercase tracking-wider">
          全局键盘快捷键
        </h3>
        <dl className="rounded-m3e-lg border border-m3e-outline-variant/60 bg-m3e-container-low divide-y divide-m3e-outline-variant/40 text-xs font-mono">
          {READER_SHORTCUTS.map(({ keys, label }) => (
            <div
              key={label}
              className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
            >
              <dt className="font-sans font-medium text-m3e-on-surface">{label}</dt>
              <dd className="flex gap-1.5">
                {keys.map(key => (
                  <kbd
                    key={key}
                    className="rounded-m3e-xs border border-m3e-outline-variant/65 bg-m3e-container-high px-2 py-0.5 text-[11px] font-semibold text-m3e-on-surface"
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
      <div className="p-4 rounded-m3e-lg bg-m3e-container-low border border-m3e-outline-variant/60 space-y-2">
        <div className="flex items-center gap-2">
          <div className="size-6 rounded-m3e-xs bg-m3e-primary text-m3e-on-primary flex items-center justify-center font-mono font-black text-[10px]">
            LM
          </div>
          <span className="font-bold text-m3e-on-surface text-xs">
            LumiRead {version} “{codename}”
          </span>
          <span className="rounded-full bg-m3e-container-high px-2 py-0.5 text-[10px] text-m3e-on-surface-variant font-mono">
            Universal Edition
          </span>
        </div>
        <p className="text-[11px] text-m3e-on-surface-variant leading-relaxed font-sans">
          基于 Electron + React 19 + TypeScript + Tailwind CSS 构建，集成了 KaTeX、Mermaid 11.4 与
          EPUB 2/3 解析引擎的轻量级现代化桌面阅读器。
        </p>
      </div>
    </div>
  );
};
