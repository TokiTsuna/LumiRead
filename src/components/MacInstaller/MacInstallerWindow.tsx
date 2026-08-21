import React, { useState } from 'react';
import { X, Minus, Plus, HardDrive, PackageCheck } from 'lucide-react';
import { InstallerMode } from './types';
import { MacDmgView } from './MacDmgView';
import { MacPkgWizardView } from './MacPkgWizardView';

interface MacInstallerWindowProps {
  isOpen: boolean;
  onClose: () => void;
}

export const MacInstallerWindow: React.FC<MacInstallerWindowProps> = ({ isOpen, onClose }) => {
  const [mode, setMode] = useState<InstallerMode>('dmg');
  const [isMaximized, setIsMaximized] = useState(false);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/75 backdrop-blur-md select-none font-sans animate-fadeIn"
      onClick={onClose}
    >
      {/* Main macOS Window Frame */}
      <div
        onClick={e => e.stopPropagation()}
        className={`w-full ${
          isMaximized ? 'max-w-5xl h-[92vh]' : 'max-w-3xl h-[560px]'
        } bg-slate-950/90 text-slate-100 rounded-2xl border border-white/20 shadow-[0_30px_90px_rgba(0,0,0,0.7)] backdrop-blur-2xl flex flex-col overflow-hidden transition-all duration-300 relative`}
      >
        {/* macOS Titlebar */}
        <div className="h-11 px-4 bg-slate-900/90 border-b border-white/10 flex items-center justify-between z-20 shrink-0 select-none">
          {/* Left macOS Traffic Lights */}
          <div className="flex items-center gap-2 group">
            <button
              onClick={onClose}
              className="w-3 h-3 rounded-full bg-[#ff5f56] border border-[#e0443e] hover:bg-[#e0443e] flex items-center justify-center text-black/60 opacity-90 transition-all cursor-pointer"
              title="关闭 (Close)"
            >
              <X className="w-2 h-2 opacity-0 group-hover:opacity-100 transition-opacity" />
            </button>
            <button
              onClick={() => {}}
              className="w-3 h-3 rounded-full bg-[#ffbd2e] border border-[#dea123] hover:bg-[#dea123] flex items-center justify-center text-black/60 opacity-90 transition-all cursor-pointer"
              title="最小化 (Minimize)"
            >
              <Minus className="w-2 h-2 opacity-0 group-hover:opacity-100 transition-opacity" />
            </button>
            <button
              onClick={() => setIsMaximized(!isMaximized)}
              className="w-3 h-3 rounded-full bg-[#27c93f] border border-[#1aab29] hover:bg-[#1aab29] flex items-center justify-center text-black/60 opacity-90 transition-all cursor-pointer"
              title="最大化 / 还原 (Zoom)"
            >
              <Plus className="w-2 h-2 opacity-0 group-hover:opacity-100 transition-opacity" />
            </button>
          </div>

          {/* Center Window Title */}
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <span className="w-2 h-2 rounded bg-swiss-red inline-block" />
            <span>LumiRead 安装程序 — {mode === 'dmg' ? 'DMG 镜像' : 'macOS 安装助理'}</span>
          </div>

          {/* Right Mode Segmented Control */}
          <div className="flex items-center bg-black/40 p-0.5 rounded-lg border border-white/10 text-[11px] font-medium">
            <button
              onClick={() => setMode('dmg')}
              className={`flex items-center gap-1 px-2.5 py-0.5 rounded-md transition-all cursor-pointer ${
                mode === 'dmg'
                  ? 'bg-blue-600 text-white shadow-sm font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <HardDrive className="w-3 h-3" />
              <span>DMG 拖拽</span>
            </button>
            <button
              onClick={() => setMode('pkg')}
              className={`flex items-center gap-1 px-2.5 py-0.5 rounded-md transition-all cursor-pointer ${
                mode === 'pkg'
                  ? 'bg-blue-600 text-white shadow-sm font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <PackageCheck className="w-3 h-3" />
              <span>向导模式</span>
            </button>
          </div>
        </div>

        {/* View Switcher */}
        {mode === 'dmg' ? (
          <MacDmgView onComplete={() => {}} />
        ) : (
          <MacPkgWizardView onClose={onClose} />
        )}
      </div>
    </div>
  );
};
