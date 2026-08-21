import React, { useState, useRef } from 'react';
import { UploadCloud, ArrowRight } from 'lucide-react';
import { BookMetadata } from '../types/reader';

interface DropZoneProps {
  onFileLoaded: (file: File) => void;
  onOpenSampleMd: () => void;
  onOpenSampleEpub: () => void;
  recentBooks: BookMetadata[];
  onSelectBook: (id: string) => void;
}

export const DropZone: React.FC<DropZoneProps> = ({
  onFileLoaded,
  onOpenSampleMd,
  onOpenSampleEpub,
  recentBooks,
  onSelectBook,
}) => {
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = () => {
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onFileLoaded(e.dataTransfer.files[0]);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      onFileLoaded(e.target.files[0]);
    }
  };

  const features = [
    {
      index: '01',
      title: 'DUAL ENGINE',
      desc: '原生支持 Markdown (.md / .txt) 与 EPUB (.epub) 电子书图文解析',
    },
    {
      index: '02',
      title: 'HIERARCHICAL TOC',
      desc: '自动提取多级标题大纲树，带实时 ScrollSpy 滚动位置跟随',
    },
    {
      index: '03',
      title: 'KATEX & MERMAID',
      desc: 'LaTeX 复杂数学公式、多语言语法着色与 Mermaid 架构图绘制',
    },
    {
      index: '04',
      title: 'SPEECH TTS',
      desc: 'Web Speech API 智能分句朗读、倍速调节与悬浮音频控制',
    },
    {
      index: '05',
      title: 'LOCAL FIRST',
      desc: '基于 IndexedDB 本地持久化，零服务端依赖，保护隐私',
    },
    {
      index: '06',
      title: 'ANNOTATIONS',
      desc: '5 色划词荧光笔高亮、随笔批注与一键导出 Markdown 笔记',
    },
  ];

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-10 md:py-16 flex flex-col items-center select-none font-sans">
      <div className="w-full max-w-4xl space-y-10">
        {/* Swiss Poster Hero Header */}
        <div className="border-b-2 border-current pb-8 space-y-4">
          <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-widest opacity-70">
            <span>SWISS TYPOGRAPHIC SYSTEM // 01</span>
            <span>VER 2.0 // CLIENT-SIDE</span>
          </div>

          <div className="space-y-1">
            <h1 className="text-4xl sm:text-6xl md:text-7xl font-extrabold tracking-tighter uppercase leading-none">
              LUMI<span className="text-swiss-red">/</span>READ
            </h1>
            <p className="text-sm sm:text-base font-medium opacity-80 max-w-xl tracking-tight">
              极简瑞士平面风格 · Markdown & EPUB 双引擎深度阅读器
            </p>
          </div>
        </div>

        {/* Drop Box Zone */}
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`p-8 sm:p-14 border-2 transition-all duration-150 cursor-pointer flex flex-col items-center justify-center text-center group ${
            isDragOver
              ? 'border-swiss-red bg-current/5 scale-[1.005]'
              : 'border-current/25 hover:border-current bg-current/2'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.markdown,.epub,.txt"
            onChange={handleFileInputChange}
            className="hidden"
          />

          <div className="w-12 h-12 border-2 border-current flex items-center justify-center mb-4 group-hover:bg-current group-hover:text-theme-paper-bg transition-colors">
            <UploadCloud className="w-6 h-6" />
          </div>

          <h3 className="text-sm sm:text-base font-bold uppercase tracking-tight mb-1">
            拖拽文件至此处，或 <span className="underline decoration-swiss-red underline-offset-4">点击选取本地文件</span>
          </h3>
          <p className="text-xs font-mono opacity-60 tracking-wider">
            [ACCEPTED: .MD // .EPUB // .MARKDOWN // .TXT]
          </p>
        </div>

        {/* Quick Preloaded Launchers */}
        <div className="space-y-3">
          <div className="font-mono text-xs uppercase tracking-wider opacity-60 pb-1 border-b border-current/15">
            // PRELOADED CLASSIC ARCHIVES
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              onClick={onOpenSampleMd}
              className="p-5 border border-current/20 hover:border-current hover:bg-current/5 transition-all text-left group cursor-pointer flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between font-mono text-[10px] uppercase opacity-60 mb-2">
                  <span>FORMAT // MARKDOWN</span>
                  <span className="group-hover:text-swiss-red transition-colors font-bold">LOAD →</span>
                </div>
                <h4 className="text-sm font-bold tracking-tight mb-1">
                  LumiRead 极简阅读指南与全功能演示
                </h4>
                <p className="text-xs opacity-70 leading-relaxed font-serif">
                  包含多级标题大纲、LaTeX 复杂公式、Highlight.js 语法着色与 Mermaid 架构图。
                </p>
              </div>
            </button>

            <button
              onClick={onOpenSampleEpub}
              className="p-5 border border-current/20 hover:border-current hover:bg-current/5 transition-all text-left group cursor-pointer flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between font-mono text-[10px] uppercase opacity-60 mb-2">
                  <span>FORMAT // EPUB 3</span>
                  <span className="group-hover:text-swiss-red transition-colors font-bold">LOAD →</span>
                </div>
                <h4 className="text-sm font-bold tracking-tight mb-1">
                  《孙子兵法精读》经典珍藏版
                </h4>
                <p className="text-xs opacity-70 leading-relaxed font-serif">
                  标准多章节 EPUB 电子书，体验图文混排、章节树大纲导航与分页/连读切换。
                </p>
              </div>
            </button>
          </div>
        </div>

        {/* Recent Books If Any */}
        {recentBooks.length > 0 && (
          <div className="space-y-3">
            <div className="font-mono text-xs uppercase tracking-wider opacity-60 pb-1 border-b border-current/15">
              // RECENT ARCHIVES
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {recentBooks.slice(0, 4).map(b => (
                <div
                  key={b.id}
                  onClick={() => onSelectBook(b.id)}
                  className="p-3 border border-current/20 hover:border-current transition-all cursor-pointer flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <h5 className="font-bold truncate tracking-tight mb-0.5">{b.title}</h5>
                    <div className="flex items-center gap-2 font-mono text-[10px] opacity-60">
                      <span className="uppercase font-bold">[{b.format}]</span>
                      <span>{b.readingProgress || 0}% COMPLETED</span>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 opacity-50 shrink-0" />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Swiss Modular Feature Matrix */}
        <div className="pt-4 border-t border-current/15">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            {features.map(f => (
              <div key={f.index} className="p-4 border border-current/15 space-y-1.5">
                <span className="font-mono text-xs font-bold text-swiss-red block">
                  {f.index} //
                </span>
                <h5 className="text-xs font-bold uppercase tracking-tight">{f.title}</h5>
                <p className="text-[11px] opacity-70 leading-normal">{f.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
