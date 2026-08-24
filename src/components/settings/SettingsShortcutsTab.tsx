import React from 'react';

export const SettingsShortcutsTab: React.FC = () => {
  return (
            <div className="space-y-5 animate-fadeIn">
              <div className="space-y-2">
                <label className="text-[11px] font-mono font-bold text-current/90 uppercase tracking-wider block">
                  // 全局键盘快捷键 (KEYBOARD SHORTCUTS)
                </label>
                <div className="rounded-none border border-current/20 bg-current/10 overflow-hidden divide-y divide-current/5 text-xs font-mono">
                  <div className="flex items-center justify-between p-2.5">
                    <span className="text-current/90">向下平滑滚动 / 下一小节</span>
                    <div className="flex gap-1">
                      <kbd className="px-2 py-0.5 bg-current/10 border border-current/20 rounded-none text-[11px] text-current/80">J</kbd>
                      <kbd className="px-2 py-0.5 bg-current/10 border border-current/20 rounded-none text-[11px] text-current/80">↓</kbd>
                    </div>
                  </div>

                  <div className="flex items-center justify-between p-2.5">
                    <span className="text-current/90">向上平滑滚动 / 上一小节</span>
                    <div className="flex gap-1">
                      <kbd className="px-2 py-0.5 bg-current/10 border border-current/20 rounded-none text-[11px] text-current/80">K</kbd>
                      <kbd className="px-2 py-0.5 bg-current/10 border border-current/20 rounded-none text-[11px] text-current/80">↑</kbd>
                    </div>
                  </div>

                  <div className="flex items-center justify-between p-2.5">
                    <span className="text-current/90">展开 / 收起大纲与侧边栏</span>
                    <kbd className="px-2 py-0.5 bg-current/10 border border-current/20 rounded-none text-[11px] text-current/80">M</kbd>
                  </div>

                  <div className="flex items-center justify-between p-2.5">
                    <span className="text-current/90">快速循环切换 5 套阅读主题</span>
                    <kbd className="px-2 py-0.5 bg-current/10 border border-current/20 rounded-none text-[11px] text-current/80">T</kbd>
                  </div>

                  <div className="flex items-center justify-between p-2.5">
                    <span className="text-current/90">全书搜索 (聚焦搜索框)</span>
                    <kbd className="px-2 py-0.5 bg-current/10 border border-current/20 rounded-none text-[11px] text-current/80">Ctrl + F / ⌘ + F</kbd>
                  </div>

                  <div className="flex items-center justify-between p-2.5">
                    <span className="text-current/90">切换沉浸式全屏模式</span>
                    <kbd className="px-2 py-0.5 bg-current/10 border border-current/20 rounded-none text-[11px] text-current/80">F11</kbd>
                  </div>

                  <div className="flex items-center justify-between p-2.5">
                    <span className="text-current/90">关闭所有弹窗 / 取消划词选区</span>
                    <kbd className="px-2 py-0.5 bg-current/10 border border-current/20 rounded-none text-[11px] text-current/80">Escape</kbd>
                  </div>
                </div>
              </div>

              {/* About Box */}
              <div className="p-4 rounded-none bg-current/10 border border-current/20 space-y-2">
                <div className="flex items-center gap-2">
                  <div className="w-5 h-5 rounded-none bg-swiss-red flex items-center justify-center font-mono font-black text-[10px] text-white">
                    LM
                  </div>
                  <span className="font-bold text-current text-xs">LumiRead 1.1.0 “Lumen Mentis”</span>
                  <span className="text-[10px] text-current/80 font-mono">
                    Universal Edition
                  </span>
                </div>
                <p className="text-[11px] text-current/80 leading-relaxed font-sans">
                  基于 Electron + React 19 + TypeScript + Tailwind CSS 构建，集成了 KaTeX、Mermaid 11.4 与 EPUB 2/3 解析引擎的轻量级现代化桌面阅读器。
                </p>
              </div>
            </div>
  );
};
