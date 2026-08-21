import React, { useState, useRef } from 'react';
import { Folder, CheckCircle, Sparkles, ArrowRight, Play, RefreshCcw } from 'lucide-react';

interface MacDmgViewProps {
  onComplete?: () => void;
}

export const MacDmgView: React.FC<MacDmgViewProps> = ({ onComplete }) => {
  const [isDragging, setIsDragging] = useState(false);
  const [dragOverTarget, setDragOverTarget] = useState(false);
  const [installStatus, setInstallStatus] = useState<'idle' | 'installing' | 'completed'>('idle');
  const [progress, setProgress] = useState(0);
  const [currentFile, setCurrentFile] = useState('');
  const [dragPosition, setDragPosition] = useState({ x: 0, y: 0 });

  const dropTargetRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef({ x: 0, y: 0 });

  const startInstallation = () => {
    setInstallStatus('installing');
    setProgress(0);

    const files = [
      '正在验证 LumiRead.app 签名...',
      '创建目标目录 /Applications/LumiRead.app...',
      '正在解压 Contents/MacOS/LumiRead 运行时 (Electron 43)...',
      '提取 Contents/Resources/app.asar (React 19 + Math/Mermaid/EPUB)...',
      '注册系统 URL Scheme lumiread://...',
      '配置 .md / .epub / .txt 关联图标...',
      '构建 QuickLook 预览插件...',
      '正在写入系统权限与偏好设置...',
      '优化 Mach-O 二进制与本地缓存...',
      '安装完成！准备就绪。',
    ];

    let currentStep = 0;
    const interval = setInterval(() => {
      currentStep++;
      const nextProgress = Math.min(100, Math.round((currentStep / files.length) * 100));
      setProgress(nextProgress);
      setCurrentFile(files[Math.min(currentStep, files.length - 1)]);

      if (currentStep >= files.length) {
        clearInterval(interval);
        setTimeout(() => {
          setInstallStatus('completed');
          onComplete?.();
        }, 400);
      }
    }, 280);
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (installStatus !== 'idle') return;
    setIsDragging(true);
    dragStartRef.current = { x: e.clientX - dragPosition.x, y: e.clientY - dragPosition.y };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDragging) return;
    const newX = e.clientX - dragStartRef.current.x;
    const newY = e.clientY - dragStartRef.current.y;
    setDragPosition({ x: newX, y: newY });

    if (dropTargetRef.current) {
      const rect = dropTargetRef.current.getBoundingClientRect();
      if (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom
      ) {
        setDragOverTarget(true);
      } else {
        setDragOverTarget(false);
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!isDragging) return;
    setIsDragging(false);
    (e.target as HTMLElement).releasePointerCapture(e.pointerId);

    if (dragOverTarget) {
      setDragPosition({ x: 0, y: 0 });
      setDragOverTarget(false);
      startInstallation();
    } else {
      // Spring bounce back to origin
      setDragPosition({ x: 0, y: 0 });
    }
  };

  return (
    <div className="flex-1 flex flex-col justify-between p-8 select-none relative overflow-hidden bg-gradient-to-b from-slate-900/60 via-slate-950/80 to-slate-950 text-slate-100 font-sans">
      {/* Background Subtle Grid & Ambient Glow */}
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_40%,rgba(59,130,246,0.08),transparent_60%)] pointer-events-none" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_80%,rgba(225,29,72,0.06),transparent_50%)] pointer-events-none" />

      {/* Top Banner Guide */}
      <div className="text-center z-10 space-y-1">
        <h2 className="text-lg font-semibold tracking-tight text-white/95 flex items-center justify-center gap-2">
          <span>拖拽 LumiRead 图标到 Applications 文件夹</span>
          <Sparkles className="w-4 h-4 text-amber-400 animate-pulse" />
        </h2>
        <p className="text-xs text-slate-400 font-normal">
          或点击下方一键安装按钮，快速将 LumiRead 安装至您的系统
        </p>
      </div>

      {/* Main Drag & Drop Canvas */}
      {installStatus === 'idle' && (
        <div className="flex-1 flex items-center justify-center gap-12 sm:gap-20 my-6 relative z-10">
          {/* App Icon Source (Draggable) */}
          <div
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            style={{
              transform: `translate(${dragPosition.x}px, ${dragPosition.y}px)`,
              transition: isDragging ? 'none' : 'transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1)',
            }}
            className={`flex flex-col items-center gap-2.5 cursor-grab active:cursor-grabbing group p-3 rounded-2xl transition-shadow ${
              isDragging ? 'shadow-2xl scale-105 z-50' : 'hover:scale-102'
            }`}
          >
            <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-[22px] bg-gradient-to-br from-zinc-800 to-zinc-950 p-0.5 shadow-2xl border border-white/20 relative group-hover:border-white/40 transition-colors">
              <div className="w-full h-full rounded-[20px] bg-gradient-to-b from-neutral-900 to-black flex flex-col items-center justify-center p-3 relative overflow-hidden">
                {/* Inner Icon Aesthetics */}
                <div className="w-10 h-10 rounded-lg bg-swiss-red flex items-center justify-center shadow-lg shadow-red-500/30">
                  <span className="text-white font-mono font-black text-sm tracking-tighter">LM</span>
                </div>
                <span className="text-[10px] font-mono font-bold tracking-widest text-neutral-300 mt-2">
                  LUMI//READ
                </span>
                <div className="absolute inset-0 bg-gradient-to-tr from-transparent via-white/5 to-transparent pointer-events-none" />
              </div>
            </div>
            <div className="text-center">
              <span className="text-xs font-medium text-white px-2 py-0.5 rounded-full bg-black/40 border border-white/10 shadow-sm backdrop-blur-sm">
                LumiRead.app
              </span>
            </div>
          </div>

          {/* Center Dynamic Arrow */}
          <div className="flex flex-col items-center gap-1.5 opacity-60">
            <div className="w-24 sm:w-32 h-0.5 bg-gradient-to-r from-red-500/40 via-blue-500/60 to-blue-500/80 relative">
              <div className="absolute right-0 -top-1 w-2.5 h-2.5 border-t-2 border-r-2 border-blue-400 rotate-45" />
            </div>
            <span className="text-[10px] font-mono tracking-wider text-slate-400 uppercase">
              DRAG & DROP
            </span>
          </div>

          {/* Applications Target Folder (Dropzone) */}
          <div
            ref={dropTargetRef}
            className={`flex flex-col items-center gap-2.5 p-3 rounded-2xl transition-all duration-200 ${
              dragOverTarget
                ? 'scale-110 ring-4 ring-blue-500/50 bg-blue-500/10 shadow-2xl shadow-blue-500/30'
                : 'hover:scale-102'
            }`}
          >
            <div
              className={`w-24 h-24 sm:w-28 sm:h-28 rounded-[22px] bg-gradient-to-br from-blue-500/20 to-blue-700/30 border p-0.5 shadow-2xl flex items-center justify-center transition-colors ${
                dragOverTarget ? 'border-blue-400 bg-blue-500/20' : 'border-blue-500/30'
              }`}
            >
              <div className="w-full h-full rounded-[20px] bg-gradient-to-b from-blue-600/30 to-blue-900/40 flex flex-col items-center justify-center p-3 relative backdrop-blur-sm">
                <Folder className="w-12 h-12 text-blue-400 drop-shadow-md" />
                <span className="text-[10px] font-medium text-blue-200 mt-1">Applications</span>
              </div>
            </div>
            <div className="text-center">
              <span className="text-xs font-medium text-white px-2 py-0.5 rounded-full bg-black/40 border border-white/10 shadow-sm backdrop-blur-sm">
                应用程序
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Installing Progress Screen */}
      {installStatus === 'installing' && (
        <div className="flex-1 flex flex-col items-center justify-center max-w-md mx-auto w-full space-y-4 z-10 animate-fadeIn">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-zinc-800 to-black p-0.5 border border-white/20 shadow-xl flex items-center justify-center">
            <div className="w-8 h-8 rounded bg-swiss-red flex items-center justify-center shadow">
              <span className="text-white font-mono font-bold text-xs">LM</span>
            </div>
          </div>

          <div className="w-full space-y-2">
            <div className="flex items-center justify-between text-xs font-mono text-slate-300">
              <span className="truncate max-w-[280px]">{currentFile}</span>
              <span className="font-bold text-blue-400">{progress}%</span>
            </div>

            {/* macOS Striped Animated Progress Bar */}
            <div className="w-full h-4 bg-slate-800/80 rounded-full overflow-hidden p-0.5 border border-white/10 shadow-inner">
              <div
                className="h-full bg-gradient-to-r from-blue-500 via-indigo-500 to-blue-400 rounded-full transition-all duration-200 relative overflow-hidden"
                style={{ width: `${progress}%` }}
              >
                <div
                  className="absolute inset-0 bg-[linear-gradient(45deg,rgba(255,255,255,0.2)_25%,transparent_25%,transparent_50%,rgba(255,255,255,0.2)_50%,rgba(255,255,255,0.2)_75%,transparent_75%,transparent)] bg-[length:16px_16px] animate-[move-stripes_1s_linear_infinite]"
                />
              </div>
            </div>
          </div>

          <p className="text-[11px] text-slate-400 font-mono">
            正在写入 macOS/Windows 应用程序沙盒...
          </p>
        </div>
      )}

      {/* Completed Screen */}
      {installStatus === 'completed' && (
        <div className="flex-1 flex flex-col items-center justify-center space-y-3 z-10 animate-fadeIn">
          <div className="w-16 h-16 rounded-full bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center shadow-lg shadow-emerald-500/20">
            <CheckCircle className="w-9 h-9 text-emerald-400" />
          </div>
          <h3 className="text-lg font-bold text-white tracking-tight">LumiRead 安装成功</h3>
          <p className="text-xs text-slate-300 text-center max-w-sm">
            已成功部署到系统应用程序目录，并已自动完成 Markdown 与 EPUB 双引擎组件配置。
          </p>
        </div>
      )}

      {/* Bottom Action Footer */}
      <div className="flex items-center justify-between pt-4 border-t border-white/10 z-10">
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block animate-pulse" />
          <span>macOS 14+ / Windows 11 Universal</span>
        </div>

        <div className="flex items-center gap-3">
          {installStatus === 'idle' && (
            <button
              onClick={startInstallation}
              className="flex items-center gap-2 px-5 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-blue-500 hover:from-blue-500 hover:to-blue-400 text-white font-medium text-xs shadow-lg shadow-blue-500/25 border border-blue-400/30 transition-all hover:scale-102 cursor-pointer active:scale-98"
            >
              <span>一键安装到系统</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}

          {installStatus === 'completed' && (
            <>
              <button
                onClick={() => {
                  setInstallStatus('idle');
                  setProgress(0);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs transition-colors cursor-pointer"
              >
                <RefreshCcw className="w-3 h-3" />
                <span>重新安装</span>
              </button>
              <button
                onClick={() => {
                  window.location.reload();
                }}
                className="flex items-center gap-2 px-5 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-white font-medium text-xs shadow-lg shadow-emerald-500/25 border border-emerald-400/30 transition-all hover:scale-102 cursor-pointer active:scale-98"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>立即启动 LumiRead</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
