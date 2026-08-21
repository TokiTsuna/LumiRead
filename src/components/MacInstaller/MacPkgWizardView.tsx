import React, { useState } from 'react';
import {
  Check,
  HardDrive,
  CheckCircle2,
  FileCode,
  BookOpen,
  FileText,
  Shield,
  Layers,
  Sparkles,
  Play,
  ArrowLeft,
  ArrowRight,
} from 'lucide-react';
import { PkgStep, InstallerOptions } from './types';

interface MacPkgWizardViewProps {
  onClose?: () => void;
}

export const MacPkgWizardView: React.FC<MacPkgWizardViewProps> = ({ onClose }) => {
  const [currentStep, setCurrentStep] = useState<PkgStep>('intro');
  const [options, setOptions] = useState<InstallerOptions>({
    installPath: '/Applications/LumiRead.app (C:\\Program Files\\LumiRead)',
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    associateMarkdown: true,
    associateEpub: true,
    associateTxt: true,
    launchAfterInstall: true,
  });

  const [installProgress, setInstallProgress] = useState(0);
  const [installLog, setInstallLog] = useState<string[]>([]);
  const [currentStatusText, setCurrentStatusText] = useState('');

  const steps: { id: PkgStep; title: string }[] = [
    { id: 'intro', title: '介绍' },
    { id: 'license', title: '软件许可协议' },
    { id: 'destination', title: '目标驱动器选择' },
    { id: 'options', title: '安装选项与关联' },
    { id: 'installing', title: '安装' },
    { id: 'complete', title: '摘要' },
  ];

  const getStepIndex = (s: PkgStep) => steps.findIndex(x => x.id === s);

  const handleStartInstall = () => {
    setCurrentStep('installing');
    setInstallProgress(0);
    setInstallLog([]);

    const logs = [
      '正在准备安装环境并校验安装包完整性...',
      '正在创建目录结构与应用程序沙盒...',
      '提取核心引擎: Electron 43.4.1 (x64 / arm64)...',
      '提取 UI 模块: React 19 + Tailwind CSS + Lucide Icons...',
      '提取解析引擎: Marked + KaTeX 0.16 + Mermaid 11.4...',
      '提取电子书引擎: JSZip + EPUB 2/3 Dual Engine...',
      '写入系统文件关联: .md, .markdown, .epub, .txt...',
      '注册快捷菜单: "使用 LumiRead 阅读"...',
      '创建桌面与应用程序启动项...',
      '配置 IndexedDB 本地沙盒持久化空间...',
      '正在执行安装后验证与签名确认...',
      '安装已成功完成！',
    ];

    let i = 0;
    const interval = setInterval(() => {
      if (i < logs.length) {
        const text = logs[i];
        setInstallLog(prev => [...prev, text]);
        setCurrentStatusText(text);
        const percent = Math.min(100, Math.round(((i + 1) / logs.length) * 100));
        setInstallProgress(percent);
        i++;
      } else {
        clearInterval(interval);
        setTimeout(() => {
          setCurrentStep('complete');
        }, 500);
      }
    }, 240);
  };

  return (
    <div className="flex-1 flex overflow-hidden select-none font-sans text-slate-100">
      {/* macOS Setup Assistant Left Sidebar */}
      <div className="w-56 bg-slate-950/70 border-r border-white/10 p-5 flex flex-col justify-between shrink-0">
        <div>
          {/* Brand Header */}
          <div className="flex items-center gap-2.5 mb-6 px-1">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-zinc-800 to-black border border-white/20 flex items-center justify-center shadow">
              <div className="w-4 h-4 rounded bg-swiss-red flex items-center justify-center">
                <span className="text-white font-mono font-bold text-[9px]">LM</span>
              </div>
            </div>
            <div>
              <div className="text-xs font-bold text-white tracking-tight">LumiRead</div>
              <div className="text-[10px] font-mono text-slate-400">安装助理 1.0</div>
            </div>
          </div>

          {/* Steps List */}
          <nav className="space-y-1">
            {steps.map((step, idx) => {
              const curIdx = getStepIndex(currentStep);
              const isPast = idx < curIdx;
              const isCurrent = idx === curIdx;

              return (
                <div
                  key={step.id}
                  className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                    isCurrent
                      ? 'bg-blue-600/30 text-blue-300 font-semibold border border-blue-500/30'
                      : isPast
                      ? 'text-slate-300 font-medium'
                      : 'text-slate-400/60 font-normal'
                  }`}
                >
                  <div
                    className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] shrink-0 ${
                      isPast
                        ? 'bg-emerald-500 text-white'
                        : isCurrent
                        ? 'bg-blue-500 text-white shadow-sm shadow-blue-500/50'
                        : 'bg-white/10 text-slate-400'
                    }`}
                  >
                    {isPast ? <Check className="w-2.5 h-2.5" /> : idx + 1}
                  </div>
                  <span className="truncate">{step.title}</span>
                </div>
              );
            })}
          </nav>
        </div>

        {/* Sidebar Footer Info */}
        <div className="pt-4 border-t border-white/10 text-[10px] text-slate-400/80 font-mono space-y-1">
          <div>架构: Universal (x64/arm64)</div>
          <div>体积: ~128 MB (压缩)</div>
        </div>
      </div>

      {/* Main Content Pane */}
      <div className="flex-1 flex flex-col justify-between p-7 bg-slate-900/40 relative">
        {/* Step 1: Intro */}
        {currentStep === 'intro' && (
          <div className="space-y-4 animate-fadeIn">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-swiss-red flex items-center justify-center shadow-lg shadow-red-500/30">
                <Sparkles className="w-6 h-6 text-white" />
              </div>
              <div>
                <h3 className="text-xl font-bold text-white tracking-tight">欢迎使用 LumiRead 安装助理</h3>
                <p className="text-xs text-slate-400">轻量级现代化 Markdown & EPUB 双引擎桌面阅读器</p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-black/30 border border-white/10 text-xs text-slate-300 space-y-2.5 leading-relaxed">
              <p>您将指导完成 LumiRead 1.0.0 的安装过程。LumiRead 专为极致排版美学与沉浸式阅读而生：</p>
              <ul className="list-disc list-inside space-y-1.5 text-slate-300 pl-1">
                <li><strong className="text-white">双引擎解析</strong>：原生支持 Markdown（含 KaTeX 与 Mermaid）及标准 EPUB。</li>
                <li><strong className="text-white">瑞士平面美学</strong>：5 套高对比护眼配色、多字体与排版定制。</li>
                <li><strong className="text-white">划词批注与 TTS 朗读</strong>：5 色高亮、段落随想、自然语音朗读。</li>
                <li><strong className="text-white">全离线存储</strong>：IndexedDB 本地持久化，安全私密零网络依赖。</li>
              </ul>
            </div>
          </div>
        )}

        {/* Step 2: License */}
        {currentStep === 'license' && (
          <div className="space-y-3 animate-fadeIn">
            <div className="flex items-center gap-2 text-white">
              <Shield className="w-5 h-5 text-blue-400" />
              <h3 className="text-base font-bold tracking-tight">软件许可与开源协议 (MIT License)</h3>
            </div>

            <div className="h-52 overflow-y-auto p-3.5 bg-black/40 rounded-xl border border-white/10 font-mono text-[11px] text-slate-300 leading-relaxed space-y-2 select-text">
              <p>Copyright (c) 2026 LumiRead Project Team.</p>
              <p>
                Permission is hereby granted, free of charge, to any person obtaining a copy of this
                software and associated documentation files (the &quot;Software&quot;), to deal in the Software
                without restriction, including without limitation the rights to use, copy, modify,
                merge, publish, distribute, sublicense, and/or sell copies of the Software...
              </p>
              <p>
                THE SOFTWARE IS PROVIDED &quot;AS IS&quot;, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
                INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
                PARTICULAR PURPOSE AND NONINFRINGEMENT.
              </p>
            </div>
            <p className="text-[11px] text-slate-400">
              继续安装即表示您已阅读并同意上述 MIT 开源许可条款。
            </p>
          </div>
        )}

        {/* Step 3: Destination */}
        {currentStep === 'destination' && (
          <div className="space-y-4 animate-fadeIn">
            <div>
              <h3 className="text-base font-bold text-white tracking-tight">选择目标安装磁盘</h3>
              <p className="text-xs text-slate-400">选择要将 LumiRead 应用程序安装到的宗卷</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-4 rounded-xl bg-blue-500/10 border-2 border-blue-500 flex items-center gap-3.5 shadow-lg shadow-blue-500/10 cursor-pointer">
                <HardDrive className="w-9 h-9 text-blue-400 shrink-0" />
                <div>
                  <div className="text-xs font-bold text-white">Macintosh HD / 系统盘</div>
                  <div className="text-[11px] text-slate-400">可用空间: 256.8 GB</div>
                  <div className="text-[10px] text-blue-400 font-semibold mt-0.5">默认安装位置 (/Applications)</div>
                </div>
              </div>
            </div>

            <div className="p-3 bg-black/20 border border-white/10 rounded-lg text-xs text-slate-300 flex items-center justify-between">
              <span>安装路径：</span>
              <span className="font-mono text-blue-300 font-medium">{options.installPath}</span>
            </div>
          </div>
        )}

        {/* Step 4: Options */}
        {currentStep === 'options' && (
          <div className="space-y-3.5 animate-fadeIn">
            <div>
              <h3 className="text-base font-bold text-white tracking-tight">系统级文件关联与扩展选项</h3>
              <p className="text-xs text-slate-400">配置 LumiRead 默认关联的文件格式与桌面快捷方式</p>
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-3 p-3 bg-black/30 border border-white/10 rounded-xl hover:border-white/20 transition-colors cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.associateMarkdown}
                  onChange={e => setOptions({ ...options, associateMarkdown: e.target.checked })}
                  className="w-4 h-4 text-blue-500 rounded bg-slate-800 border-slate-700"
                />
                <FileCode className="w-4 h-4 text-emerald-400" />
                <div className="flex-1">
                  <div className="text-xs font-semibold text-white">关联 Markdown 文档 (.md, .markdown)</div>
                  <div className="text-[10px] text-slate-400">双击即以瑞士极简排版打开 Markdown 文件</div>
                </div>
              </label>

              <label className="flex items-center gap-3 p-3 bg-black/30 border border-white/10 rounded-xl hover:border-white/20 transition-colors cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.associateEpub}
                  onChange={e => setOptions({ ...options, associateEpub: e.target.checked })}
                  className="w-4 h-4 text-blue-500 rounded bg-slate-800 border-slate-700"
                />
                <BookOpen className="w-4 h-4 text-amber-400" />
                <div className="flex-1">
                  <div className="text-xs font-semibold text-white">关联 EPUB 电子书 (.epub)</div>
                  <div className="text-[10px] text-slate-400">自动解析目录、插图与章节排版</div>
                </div>
              </label>

              <label className="flex items-center gap-3 p-3 bg-black/30 border border-white/10 rounded-xl hover:border-white/20 transition-colors cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.associateTxt}
                  onChange={e => setOptions({ ...options, associateTxt: e.target.checked })}
                  className="w-4 h-4 text-blue-500 rounded bg-slate-800 border-slate-700"
                />
                <FileText className="w-4 h-4 text-blue-400" />
                <div className="flex-1">
                  <div className="text-xs font-semibold text-white">关联纯文本文件 (.txt)</div>
                  <div className="text-[10px] text-slate-400">右键快捷菜单提供「使用 LumiRead 阅读」</div>
                </div>
              </label>
            </div>
          </div>
        )}

        {/* Step 5: Installing */}
        {currentStep === 'installing' && (
          <div className="space-y-4 my-auto animate-fadeIn">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-500/20 border border-blue-500/40 flex items-center justify-center">
                <Layers className="w-5 h-5 text-blue-400 animate-spin" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white tracking-tight">正在安装 LumiRead...</h3>
                <p className="text-xs text-slate-400 font-mono truncate max-w-sm">{currentStatusText}</p>
              </div>
            </div>

            {/* macOS Striped Progress Bar */}
            <div className="w-full h-4 bg-slate-950 rounded-full overflow-hidden p-0.5 border border-white/10 shadow-inner">
              <div
                className="h-full bg-gradient-to-r from-blue-600 via-indigo-500 to-blue-400 rounded-full transition-all duration-200 relative overflow-hidden"
                style={{ width: `${installProgress}%` }}
              >
                <div
                  className="absolute inset-0 bg-[linear-gradient(45deg,rgba(255,255,255,0.25)_25%,transparent_25%,transparent_50%,rgba(255,255,255,0.25)_50%,rgba(255,255,255,0.25)_75%,transparent_75%,transparent)] bg-[length:16px_16px] animate-[move-stripes_1s_linear_infinite]"
                />
              </div>
            </div>

            {/* Terminal Console Logs */}
            <div className="h-32 overflow-y-auto p-3 bg-black/60 rounded-xl border border-white/10 font-mono text-[10px] text-slate-400 leading-relaxed space-y-1 select-text">
              {installLog.map((log, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <span className="text-blue-400 font-bold">›</span>
                  <span className="text-slate-300">{log}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Step 6: Complete */}
        {currentStep === 'complete' && (
          <div className="text-center my-auto space-y-3.5 animate-fadeIn">
            <div className="w-16 h-16 rounded-full bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center mx-auto shadow-lg shadow-emerald-500/20">
              <CheckCircle2 className="w-10 h-10 text-emerald-400" />
            </div>
            <div>
              <h3 className="text-xl font-bold text-white tracking-tight">安装成功</h3>
              <p className="text-xs text-slate-300 mt-1 max-w-sm mx-auto">
                LumiRead 已成功安装至您的系统。您可以立即开始享受极简优雅的双引擎阅读体验。
              </p>
            </div>
          </div>
        )}

        {/* Bottom Button Bar */}
        <div className="flex items-center justify-between pt-4 border-t border-white/10 mt-4">
          <div>
            {currentStep !== 'installing' && currentStep !== 'complete' && (
              <button
                onClick={onClose}
                className="px-3.5 py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 text-xs font-medium transition-colors cursor-pointer"
              >
                取消
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Back button */}
            {currentStep !== 'intro' && currentStep !== 'installing' && currentStep !== 'complete' && (
              <button
                onClick={() => {
                  if (currentStep === 'license') setCurrentStep('intro');
                  else if (currentStep === 'destination') setCurrentStep('license');
                  else if (currentStep === 'options') setCurrentStep('destination');
                }}
                className="flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>返回</span>
              </button>
            )}

            {/* Next / Action Buttons */}
            {currentStep === 'intro' && (
              <button
                onClick={() => setCurrentStep('license')}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow transition-all cursor-pointer"
              >
                <span>继续</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}

            {currentStep === 'license' && (
              <button
                onClick={() => setCurrentStep('destination')}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow transition-all cursor-pointer"
              >
                <span>同意并继续</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}

            {currentStep === 'destination' && (
              <button
                onClick={() => setCurrentStep('options')}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow transition-all cursor-pointer"
              >
                <span>继续</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}

            {currentStep === 'options' && (
              <button
                onClick={handleStartInstall}
                className="flex items-center gap-1.5 px-5 py-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-xs font-semibold shadow-lg shadow-blue-500/25 transition-all cursor-pointer"
              >
                <span>开始安装</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}

            {currentStep === 'complete' && (
              <button
                onClick={() => {
                  window.location.reload();
                }}
                className="flex items-center gap-2 px-5 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-white text-xs font-semibold shadow-lg shadow-emerald-500/25 transition-all cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>启动 LumiRead</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
