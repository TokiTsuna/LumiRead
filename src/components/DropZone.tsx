import React, { useState, useRef } from 'react';
import {
  UploadCloud,
  FileText,
  BookOpen,
  Sparkles,
  Zap,
  ListTree,
  Palette,
  Volume2,
  ShieldCheck,
  FolderOpen,
} from 'lucide-react';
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
      icon: <ListTree className="w-5 h-5 text-amber-500" />,
      title: '多级智能大纲',
      desc: '自动提取层级 TOC，带滚动追踪与快速跳转',
    },
    {
      icon: <Zap className="w-5 h-5 text-emerald-500" />,
      title: 'KaTeX 与代码高亮',
      desc: '原生支持 LaTeX 数学公式、多语言代码着色与 Mermaid',
    },
    {
      icon: <BookOpen className="w-5 h-5 text-sky-500" />,
      title: 'EPUB & MD 双引擎',
      desc: '原生解析图文混排电子书与 Markdown 技术文档',
    },
    {
      icon: <Palette className="w-5 h-5 text-purple-500" />,
      title: '5 大护眼排版主题',
      desc: '纸白、羊皮纸、暗夜、森林墨绿与暮光琥珀',
    },
    {
      icon: <Volume2 className="w-5 h-5 text-rose-500" />,
      title: 'TTS 语音朗读',
      desc: '分句朗读与多档调速，解放双眼轻松听书',
    },
    {
      icon: <ShieldCheck className="w-5 h-5 text-indigo-500" />,
      title: '100% 离线本地存储',
      desc: 'IndexedDB 安全持久化，无服务器上传，数据归你所有',
    },
  ];

  return (
    <div className="flex-1 overflow-y-auto px-4 py-8 md:py-12 flex flex-col items-center justify-center select-none">
      <div className="w-full max-w-3xl space-y-8">
        {/* Title Header */}
        <div className="text-center space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-300 text-xs font-semibold">
            <Sparkles className="w-3.5 h-3.5" />
            <span>轻量级 · 极速 · 双引擎 · 专注深度阅读</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight font-serif">
            LumiRead 极简多维阅读器
          </h1>
          <p className="text-xs sm:text-sm opacity-70 max-w-lg mx-auto leading-relaxed">
            支持 Markdown (.md / .txt) 与 EPUB (.epub) 电子书，带自动多级大纲、公式渲染与划词笔记
          </p>
        </div>

        {/* Drop Zone Box */}
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`p-8 sm:p-12 rounded-3xl border-2 border-dashed transition-all duration-200 cursor-pointer flex flex-col items-center justify-center text-center group ${
            isDragOver
              ? 'border-amber-500 bg-amber-500/10 scale-[1.01]'
              : 'border-current/20 hover:border-amber-500/50 hover:bg-current/5 bg-current/2'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.markdown,.epub,.txt"
            onChange={handleFileInputChange}
            className="hidden"
          />

          <div className="w-16 h-16 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center mb-4 group-hover:scale-110 transition-transform">
            <UploadCloud className="w-8 h-8" />
          </div>

          <h3 className="text-base font-bold mb-1">
            拖拽文件至此处，或 <span className="text-amber-600 dark:text-amber-400 underline">点击选择文件</span>
          </h3>
          <p className="text-xs opacity-60">
            支持 <span className="font-mono font-semibold">.md</span>、
            <span className="font-mono font-semibold">.epub</span>、
            <span className="font-mono font-semibold">.markdown</span>、
            <span className="font-mono font-semibold">.txt</span> 格式
          </p>
        </div>

        {/* Quick Sample Launchers */}
        <div className="space-y-3">
          <div className="text-xs font-semibold opacity-70 text-center">
            —— 或直接体验预置示例书籍 ——
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              onClick={onOpenSampleMd}
              className="p-4 rounded-2xl border border-current/15 hover:border-amber-500/50 bg-current/5 hover:bg-amber-500/10 transition-all text-left flex items-start gap-3.5 group cursor-pointer"
            >
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                <FileText className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 mb-0.5">
                  <span className="text-[10px] uppercase font-mono px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-700 dark:text-amber-300 font-bold">
                    MD
                  </span>
                  <h4 className="text-xs font-bold truncate">LumiRead 阅读指南与功能演示</h4>
                </div>
                <p className="text-[11px] opacity-65 line-clamp-2 leading-relaxed">
                  涵盖多级大纲、LaTeX 数学公式、Highlight.js 语法着色、Mermaid 架构图与 Callouts 提示块。
                </p>
              </div>
            </button>

            <button
              onClick={onOpenSampleEpub}
              className="p-4 rounded-2xl border border-current/15 hover:border-amber-500/50 bg-current/5 hover:bg-amber-500/10 transition-all text-left flex items-start gap-3.5 group cursor-pointer"
            >
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                <BookOpen className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 mb-0.5">
                  <span className="text-[10px] uppercase font-mono px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-bold">
                    EPUB
                  </span>
                  <h4 className="text-xs font-bold truncate">《孙子兵法精读》经典珍藏版</h4>
                </div>
                <p className="text-[11px] opacity-65 line-clamp-2 leading-relaxed">
                  标准 EPUB3 / NCX 多章节电子书结构，体验平滑翻章、样式渲染与章节树目录导航。
                </p>
              </div>
            </button>
          </div>
        </div>

        {/* Recent Books List if any */}
        {recentBooks.length > 0 && (
          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between text-xs opacity-75">
              <span className="font-semibold flex items-center gap-1">
                <FolderOpen className="w-3.5 h-3.5 text-amber-500" />
                <span>最近阅读记录</span>
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {recentBooks.slice(0, 4).map(b => (
                <div
                  key={b.id}
                  onClick={() => onSelectBook(b.id)}
                  className="p-3 rounded-xl border border-current/10 hover:border-amber-500/40 bg-current/5 hover:bg-current/10 transition-all cursor-pointer flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <h5 className="font-semibold truncate mb-0.5">{b.title}</h5>
                    <div className="flex items-center gap-2 text-[10px] opacity-60">
                      <span className="uppercase font-mono">{b.format}</span>
                      <span>进度 {b.readingProgress || 0}%</span>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-amber-600 dark:text-amber-400 font-semibold">
                    继续阅读 →
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Feature Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-4 border-t border-current/10">
          {features.map((f, i) => (
            <div key={i} className="p-3 rounded-xl bg-current/5 space-y-1">
              <div className="mb-1.5">{f.icon}</div>
              <h5 className="text-xs font-bold">{f.title}</h5>
              <p className="text-[11px] opacity-65 leading-normal">{f.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
