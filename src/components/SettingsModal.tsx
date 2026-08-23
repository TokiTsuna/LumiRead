import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Sliders,
  Palette,
  Type,
  Volume2,
  Keyboard,
  RotateCcw,
  Check,
  Play,
  Square,
  Sparkles,
  AlignLeft,
  AlignJustify,
  Columns,
  BookOpen,
} from 'lucide-react';
import {
  ReaderSettings,
  FontFamily,
  THEME_CONFIGS,
} from '../types/reader';
import { getFontFamilyClass } from '../utils/typography';
import { ttsService, TtsState } from '../services/tts';

import { useUI } from '../hooks/useUI';

interface SettingsModalProps {
  isOpen?: boolean;
  onClose?: () => void;
  settings?: ReaderSettings;
  onUpdateSettings?: (settings: Partial<ReaderSettings>) => void;
  onResetSettings?: () => void;
}

type TabType = 'appearance' | 'typography' | 'speech' | 'shortcuts';

interface PresetConfig {
  name: string;
  desc: string;
  icon: string;
  values: Partial<ReaderSettings>;
}

export const SettingsModal: React.FC<SettingsModalProps> = (props) => {
  const ui = useUI();
  const isOpen = props.isOpen !== undefined ? props.isOpen : ui.isSettingsOpen;
  const onClose = props.onClose || (() => ui.setIsSettingsOpen(false));
  const settings = props.settings || ui.settings;
  const onUpdateSettings = props.onUpdateSettings || ui.updateSettings;
  const onResetSettings = props.onResetSettings || ui.resetSettings;
  const isLightTheme = settings.theme === 'paper' || settings.theme === 'sepia';

  const [activeTab, setActiveTab] = useState<TabType>('typography');
  const [systemVoices, setSystemVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [ttsState, setTtsState] = useState<TtsState>(ttsService.getState());
  const [resetToast, setResetToast] = useState(false);

  // Subscribe to real-time TTS playback state
  useEffect(() => {
    return ttsService.subscribe(setTtsState);
  }, []);

  // Load available system TTS voices with listener cleanup
  useEffect(() => {
    if (!isOpen) return;

    const loadVoices = () => {
      const voices = ttsService.getVoices();
      if (voices && voices.length > 0) {
        setSystemVoices(voices);
      }
    };

    loadVoices();
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      if (window.speechSynthesis.addEventListener) {
        window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
        return () => {
          window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
        };
      } else {
        const prev = window.speechSynthesis.onvoiceschanged;
        window.speechSynthesis.onvoiceschanged = loadVoices;
        return () => {
          window.speechSynthesis.onvoiceschanged = prev;
        };
      }
    }
  }, [isOpen]);

  // Synchronize TTS settings to ttsService immediately whenever settings change
  useEffect(() => {
    if (!isOpen) return;
    ttsService.setVoiceByName(settings.ttsVoice || '');
    if (typeof settings.ttsRate === 'number') {
      ttsService.setRate(settings.ttsRate);
    }
    if (typeof settings.ttsPitch === 'number') {
      ttsService.setPitch(settings.ttsPitch);
    }
  }, [isOpen, settings.ttsVoice, settings.ttsRate, settings.ttsPitch]);

  const fontFamilies: { id: FontFamily; name: string; enName: string; sample: string; cssClass: string; desc: string }[] = [
    {
      id: 'sans',
      name: '现代无衬线',
      enName: 'Inter / System',
      sample: '清晰克制 · 极致现代',
      cssClass: 'font-sans',
      desc: '源自瑞士国际主义排版，适合技术文档与极简阅读',
    },
    {
      id: 'serif',
      name: '纸质经典衬线',
      enName: 'Source Serif 4',
      sample: '温润雅致 · 典雅墨香',
      cssClass: 'font-serif',
      desc: '经典书籍印刷质感，长文阅读双眼最舒适',
    },
    {
      id: 'mono',
      name: '极客等宽字族',
      enName: 'JetBrains Mono',
      sample: '0123 // CODE & TECH',
      cssClass: 'font-mono',
      desc: '连字清晰、严谨对齐，适合代码与技术书籍',
    },
    {
      id: 'kaiti',
      name: '传统手写楷体',
      enName: 'STKaiti / KaiTi',
      sample: '落笔生辉 · 行云流水',
      cssClass: 'font-kaiti',
      desc: '传统中式人文韵味，适合散文、古籍与诗歌',
    },
  ];

  const presets: PresetConfig[] = [
    {
      name: '瑞士极简',
      desc: '标准现代',
      icon: '🇨🇭',
      values: {
        fontFamily: 'sans',
        fontSize: 18,
        lineHeight: 1.75,
        letterSpacing: 0,
        maxWidth: 820,
        textAlign: 'left',
        readingMode: 'scroll',
      },
    },
    {
      name: '舒适长文',
      desc: '护眼衬线',
      icon: '📜',
      values: {
        fontFamily: 'serif',
        fontSize: 19,
        lineHeight: 1.85,
        letterSpacing: 0.5,
        maxWidth: 860,
        textAlign: 'justify',
        readingMode: 'scroll',
      },
    },
    {
      name: '典雅大字',
      desc: '沉浸品读',
      icon: '📖',
      values: {
        fontFamily: 'serif',
        fontSize: 21,
        lineHeight: 1.9,
        letterSpacing: 1,
        maxWidth: 780,
        textAlign: 'justify',
        readingMode: 'scroll',
      },
    },
    {
      name: '极客等宽',
      desc: '代码对齐',
      icon: '💻',
      values: {
        fontFamily: 'mono',
        fontSize: 16,
        lineHeight: 1.65,
        letterSpacing: 0,
        maxWidth: 920,
        textAlign: 'left',
        readingMode: 'scroll',
      },
    },
    {
      name: '紧凑高效',
      desc: '高信息密度',
      icon: '⚡',
      values: {
        fontFamily: 'sans',
        fontSize: 15,
        lineHeight: 1.55,
        letterSpacing: 0,
        maxWidth: 1050,
        textAlign: 'left',
        readingMode: 'paginated',
      },
    },
  ];

  const handleApplyPreset = (preset: PresetConfig) => {
    onUpdateSettings(preset.values);
  };

  const handleTestTts = () => {
    if (ttsState.isPlaying) {
      ttsService.stop();
    } else {
      ttsService.setVoiceByName(settings.ttsVoice || '');
      if (typeof settings.ttsRate === 'number') {
        ttsService.setRate(settings.ttsRate);
      }
      if (typeof settings.ttsPitch === 'number') {
        ttsService.setPitch(settings.ttsPitch);
      }
      ttsService.speakSample('欢迎使用 LumiRead，瑞士极简风格双引擎桌面阅读器。');
    }
  };

  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  if (!isOpen) return null;

  const handleReset = () => {
    onResetSettings();
    setResetToast(true);
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
    }
    resetTimerRef.current = setTimeout(() => setResetToast(false), 2000);
  };

  // Group voices by Chinese / English / Other
  const zhVoices = systemVoices.filter(v => v.lang.startsWith('zh'));
  const enVoices = systemVoices.filter(v => v.lang.startsWith('en'));
  const otherVoices = systemVoices.filter(v => !v.lang.startsWith('zh') && !v.lang.startsWith('en'));

  return (
    <div
      data-modal="settings"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/60  select-none font-sans animate-fadeIn"
      onClick={onClose}
    >
      <div
        className={`w-full max-w-2xl max-h-[92vh] ${isLightTheme ? 'bg-white' : 'bg-inherit'} text-current border-2 border-current shadow-2xl rounded-none overflow-hidden flex flex-col relative`}
        onClick={e => e.stopPropagation()}
      >
        {/* Modal Top Header */}
        <div className="px-5 py-4 border-b border-current/20 flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-none bg-swiss-red flex items-center justify-center">
              <Sliders className="w-4 h-4 text-white" />
            </div>
            <div>
              <h2 className="text-sm font-bold tracking-tight text-current flex items-center gap-2">
                <span>阅读器参数设置</span>
                {resetToast && (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-none bg-current/10 text-current border border-current/20 ">
                    ✓ 已恢复默认
                  </span>
                )}
              </h2>
              <p className="text-[11px] text-current/80 font-mono">
                LumiRead Preferences & Aesthetics
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="w-8 h-8 rounded-none border border-current/20 hover:border-current/30 hover:bg-current/10 flex items-center justify-center text-current/90 hover:text-current transition-all cursor-pointer"
            title="关闭 (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Swiss Underline Tab Navigation */}
        <div className="grid grid-cols-4 border-b border-current/25 font-mono text-[11px] flex-shrink-0">
          <button
            onClick={() => setActiveTab('typography')}
            className={`py-2.5 flex items-center justify-center gap-1.5 border-r last:border-r-0 border-current/25 transition-all cursor-pointer font-medium ${
              activeTab === 'typography'
                ? 'bg-current/10 text-current border-b-2 border-b-swiss-red font-bold'
                : 'text-current/80 hover:text-current hover:bg-current/10'
            }`}
          >
            <Type className="w-3.5 h-3.5" />
            <span>排版与版式</span>
          </button>

          <button
            onClick={() => setActiveTab('appearance')}
            className={`py-2.5 flex items-center justify-center gap-1.5 border-r last:border-r-0 border-current/25 transition-all cursor-pointer font-medium ${
              activeTab === 'appearance'
                ? 'bg-current/10 text-current border-b-2 border-b-swiss-red font-bold'
                : 'text-current/80 hover:text-current hover:bg-current/10'
            }`}
          >
            <Palette className="w-3.5 h-3.5" />
            <span>外观与主题</span>
          </button>

          <button
            onClick={() => setActiveTab('speech')}
            className={`py-2.5 flex items-center justify-center gap-1.5 border-r last:border-r-0 border-current/25 transition-all cursor-pointer font-medium ${
              activeTab === 'speech'
                ? 'bg-current/10 text-current border-b-2 border-b-swiss-red font-bold'
                : 'text-current/80 hover:text-current hover:bg-current/10'
            }`}
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span>语音与朗读</span>
          </button>

          <button
            onClick={() => setActiveTab('shortcuts')}
            className={`py-2.5 flex items-center justify-center gap-1.5 border-r last:border-r-0 border-current/25 transition-all cursor-pointer font-medium ${
              activeTab === 'shortcuts'
                ? 'bg-current/10 text-current border-b-2 border-b-swiss-red font-bold'
                : 'text-current/80 hover:text-current hover:bg-current/10'
            }`}
          >
            <Keyboard className="w-3.5 h-3.5" />
            <span>快捷键指南</span>
          </button>
        </div>

        {/* Live Typography Preview Card (Visible across typography and appearance tabs) */}
        {(activeTab === 'typography' || activeTab === 'appearance') && (
          <div className="px-5 pt-3 flex-shrink-0">
            <div
              className={`p-3.5 rounded-none border transition-all duration-200  relative overflow-hidden ${
                THEME_CONFIGS.find(t => t.id === settings.theme)?.bg || 'bg-inherit'
              } ${
                THEME_CONFIGS.find(t => t.id === settings.theme)?.text || 'text-current'
              } ${
                THEME_CONFIGS.find(t => t.id === settings.theme)?.border || 'border-current/20'
              }`}
            >
              <div className="flex items-center justify-between text-[10px] font-mono opacity-80 pb-1.5 mb-1.5 border-b border-current/25">
                <span className="flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-swiss-red" />
                  <span>实时排版效果预览 (LIVE PREVIEW)</span>
                </span>
                <span className="truncate max-w-[280px]">
                  {fontFamilies.find(f => f.id === settings.fontFamily)?.name} · {settings.fontSize}px · {settings.lineHeight}x · {settings.textAlign === 'justify' ? '两端对齐' : '左对齐'}
                </span>
              </div>

              <p
                className={`${getFontFamilyClass(settings.fontFamily)} leading-relaxed transition-all duration-150`}
                style={{
                  fontSize: `${Math.min(22, Math.max(13, settings.fontSize))}px`,
                  lineHeight: settings.lineHeight,
                  letterSpacing: `${settings.letterSpacing || 0}px`,
                  textAlign: settings.textAlign,
                }}
              >
                瑞士平面设计追求网格秩序与精简的排版节奏。LumiRead 融合现代 Markdown 与 EPUB 双引擎，为您呈现专注克制的沉浸阅读美学。
              </p>
            </div>
          </div>
        )}

        {/* Modal Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6 text-xs text-current/80">
          {/* ================= TAB 1: TYPOGRAPHY ================= */}
          {activeTab === 'typography' && (
            <div className="space-y-6 animate-fadeIn">
              {/* 1. Quick Presets */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-mono font-bold text-current/90 uppercase tracking-wider">
                    // 一键排版预设 (QUICK PRESETS)
                  </label>
                  <span className="text-[10px] text-current/80">点击即刻应用推荐组合</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {presets.map(p => (
                    <button
                      key={p.name}
                      onClick={() => handleApplyPreset(p)}
                      className="p-2 rounded-none bg-current/10 hover:bg-current/10 border border-current/20 hover:border-current/30 text-left transition-all  cursor-pointer flex flex-col justify-between group"
                    >
                      <div className="flex items-center justify-between w-full mb-1">
                        <span className="text-base">{p.icon}</span>
                        <span className="text-[10px] text-current/80 group-hover:text-current font-mono opacity-0 group-hover:opacity-100 transition-opacity">
                          应用 →
                        </span>
                      </div>
                      <div className="font-bold text-xs text-current">{p.name}</div>
                      <div className="text-[10px] text-current/80 truncate">{p.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* 2. Font Family Selection */}
              <div className="space-y-2">
                <label className="text-[11px] font-mono font-bold text-current/90 uppercase tracking-wider block">
                  // 字体系列 (FONT FAMILY)
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {fontFamilies.map(f => {
                    const isSelected = settings.fontFamily === f.id;
                    return (
                      <button
                        key={f.id}
                        onClick={() => onUpdateSettings({ fontFamily: f.id })}
                        className={`p-3 rounded-none border text-left transition-all cursor-pointer relative overflow-hidden ${
                          isSelected
                            ? 'bg-current/15 border-swiss-red ring-1 ring-swiss-red shadow-none'
                            : 'bg-current/10 border-current/20 hover:border-current/20 hover:bg-current/10'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1">
                          <div className="font-bold text-xs text-current">{f.name}</div>
                          <span className="text-[10px] font-mono text-current/80">{f.enName}</span>
                        </div>
                        <div className={`text-xs text-current/80 mb-1 ${f.cssClass}`}>
                          {f.sample}
                        </div>
                        <div className="text-[10px] text-current/80 font-sans">
                          {f.desc}
                        </div>
                        {isSelected && (
                          <div className="absolute top-2 right-2 w-2 h-2 rounded-none bg-swiss-red" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. Sliders Section */}
              <div className="p-4 rounded-none bg-current/10 border border-current/20 space-y-4">
                <label className="text-[11px] font-mono font-bold text-current/90 uppercase tracking-wider block">
                  // 尺寸与微调参数 (TYPOGRAPHY METRICS)
                </label>

                {/* Font Size */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-current/90 font-medium">正文字号大小</span>
                    <span className="font-mono text-swiss-red font-bold text-sm">
                      {settings.fontSize} px
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => onUpdateSettings({ fontSize: Math.max(12, settings.fontSize - 1) })}
                      className="w-7 h-7 rounded-none bg-current/10 hover:bg-current/20 border border-current/20 flex items-center justify-center font-bold text-sm cursor-pointer"
                    >
                      −
                    </button>
                    <input
                      type="range"
                      min="12"
                      max="36"
                      step="1"
                      value={settings.fontSize}
                      onChange={e => onUpdateSettings({ fontSize: Number(e.target.value) })}
                      className="flex-1 accent-swiss-red h-1.5 bg-current/30 rounded-none cursor-pointer"
                    />
                    <button
                      onClick={() => onUpdateSettings({ fontSize: Math.min(36, settings.fontSize + 1) })}
                      className="w-7 h-7 rounded-none bg-current/10 hover:bg-current/20 border border-current/20 flex items-center justify-center font-bold text-sm cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>

                {/* Line Height */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-current/90 font-medium">行间距 (Line Height)</span>
                    <span className="font-mono text-swiss-red font-bold text-sm">
                      {settings.lineHeight}x
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() =>
                        onUpdateSettings({ lineHeight: Number(Math.max(1.2, settings.lineHeight - 0.05).toFixed(2)) })
                      }
                      className="w-7 h-7 rounded-none bg-current/10 hover:bg-current/20 border border-current/20 flex items-center justify-center font-bold text-sm cursor-pointer"
                    >
                      −
                    </button>
                    <input
                      type="range"
                      min="1.2"
                      max="2.5"
                      step="0.05"
                      value={settings.lineHeight}
                      onChange={e => onUpdateSettings({ lineHeight: Number(e.target.value) })}
                      className="flex-1 accent-swiss-red h-1.5 bg-current/30 rounded-none cursor-pointer"
                    />
                    <button
                      onClick={() =>
                        onUpdateSettings({ lineHeight: Number(Math.min(2.5, settings.lineHeight + 0.05).toFixed(2)) })
                      }
                      className="w-7 h-7 rounded-none bg-current/10 hover:bg-current/20 border border-current/20 flex items-center justify-center font-bold text-sm cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>

                {/* Letter Spacing */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-current/90 font-medium">字间距 (Letter Spacing)</span>
                    <span className="font-mono text-swiss-red font-bold text-sm">
                      +{settings.letterSpacing || 0} px
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() =>
                        onUpdateSettings({ letterSpacing: Number(Math.max(0, (settings.letterSpacing || 0) - 0.5).toFixed(1)) })
                      }
                      className="w-7 h-7 rounded-none bg-current/10 hover:bg-current/20 border border-current/20 flex items-center justify-center font-bold text-sm cursor-pointer"
                    >
                      −
                    </button>
                    <input
                      type="range"
                      min="0"
                      max="4"
                      step="0.5"
                      value={settings.letterSpacing || 0}
                      onChange={e => onUpdateSettings({ letterSpacing: Number(e.target.value) })}
                      className="flex-1 accent-swiss-red h-1.5 bg-current/30 rounded-none cursor-pointer"
                    />
                    <button
                      onClick={() =>
                        onUpdateSettings({ letterSpacing: Number(Math.min(4, (settings.letterSpacing || 0) + 0.5).toFixed(1)) })
                      }
                      className="w-7 h-7 rounded-none bg-current/10 hover:bg-current/20 border border-current/20 flex items-center justify-center font-bold text-sm cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>

                {/* Paragraph Spacing */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-current/90 font-medium">段落间距 (Paragraph Spacing)</span>
                    <span className="font-mono text-swiss-red font-bold text-sm">
                      {settings.paragraphSpacing || 1.2} rem
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() =>
                        onUpdateSettings({
                          paragraphSpacing: Number(Math.max(0.5, (settings.paragraphSpacing || 1.2) - 0.1).toFixed(1)),
                        })
                      }
                      className="w-7 h-7 rounded-none bg-current/10 hover:bg-current/20 border border-current/20 flex items-center justify-center font-bold text-sm cursor-pointer"
                    >
                      −
                    </button>
                    <input
                      type="range"
                      min="0.5"
                      max="2.5"
                      step="0.1"
                      value={settings.paragraphSpacing || 1.2}
                      onChange={e => onUpdateSettings({ paragraphSpacing: Number(e.target.value) })}
                      className="flex-1 accent-swiss-red h-1.5 bg-current/30 rounded-none cursor-pointer"
                    />
                    <button
                      onClick={() =>
                        onUpdateSettings({
                          paragraphSpacing: Number(Math.min(2.5, (settings.paragraphSpacing || 1.2) + 0.1).toFixed(1)),
                        })
                      }
                      className="w-7 h-7 rounded-none bg-current/10 hover:bg-current/20 border border-current/20 flex items-center justify-center font-bold text-sm cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>

                {/* Max Width */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-current/90 font-medium">阅读正文版宽 (Max Width)</span>
                    <span className="font-mono text-swiss-red font-bold text-sm">
                      {settings.maxWidth >= 1400 ? '100% 全宽' : `${settings.maxWidth} px`}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => onUpdateSettings({ maxWidth: Math.max(600, settings.maxWidth - 50) })}
                      className="w-7 h-7 rounded-none bg-current/10 hover:bg-current/20 border border-current/20 flex items-center justify-center font-bold text-sm cursor-pointer"
                    >
                      −
                    </button>
                    <input
                      type="range"
                      min="600"
                      max="1400"
                      step="50"
                      value={settings.maxWidth}
                      onChange={e => onUpdateSettings({ maxWidth: Number(e.target.value) })}
                      className="flex-1 accent-swiss-red h-1.5 bg-current/30 rounded-none cursor-pointer"
                    />
                    <button
                      onClick={() => onUpdateSettings({ maxWidth: Math.min(1400, settings.maxWidth + 50) })}
                      className="w-7 h-7 rounded-none bg-current/10 hover:bg-current/20 border border-current/20 flex items-center justify-center font-bold text-sm cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              {/* 4. Alignment & EPUB Mode */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Text Alignment */}
                <div className="p-3.5 rounded-none bg-current/10 border border-current/20 space-y-2">
                  <label className="text-[11px] font-mono font-bold text-current/90 uppercase block">
                    文本对齐方式
                  </label>
                  <div className="flex bg-current/10 p-1 rounded-none border border-current/20 gap-1">
                    <button
                      onClick={() => onUpdateSettings({ textAlign: 'left' })}
                      className={`flex-1 py-2 rounded-none font-medium text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                        settings.textAlign === 'left'
                          ? 'bg-swiss-red text-white font-bold '
                          : 'text-current/80 hover:text-current'
                      }`}
                    >
                      <AlignLeft className="w-3.5 h-3.5" />
                      <span>左对齐</span>
                    </button>
                    <button
                      onClick={() => onUpdateSettings({ textAlign: 'justify' })}
                      className={`flex-1 py-2 rounded-none font-medium text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                        settings.textAlign === 'justify'
                          ? 'bg-swiss-red text-white font-bold '
                          : 'text-current/80 hover:text-current'
                      }`}
                    >
                      <AlignJustify className="w-3.5 h-3.5" />
                      <span>两端对齐</span>
                    </button>
                  </div>
                </div>

                {/* EPUB Reading Mode */}
                <div className="p-3.5 rounded-none bg-current/10 border border-current/20 space-y-2">
                  <label className="text-[11px] font-mono font-bold text-current/90 uppercase block">
                    EPUB 电子书阅读模式
                  </label>
                  <div className="flex bg-current/10 p-1 rounded-none border border-current/20 gap-1">
                    <button
                      onClick={() => onUpdateSettings({ readingMode: 'scroll' })}
                      className={`flex-1 py-2 rounded-none font-medium text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                        settings.readingMode === 'scroll'
                          ? 'bg-swiss-red text-white font-bold '
                          : 'text-current/80 hover:text-current'
                      }`}
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>连续滚动</span>
                    </button>
                    <button
                      onClick={() => onUpdateSettings({ readingMode: 'paginated' })}
                      className={`flex-1 py-2 rounded-none font-medium text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                        settings.readingMode === 'paginated'
                          ? 'bg-swiss-red text-white font-bold '
                          : 'text-current/80 hover:text-current'
                      }`}
                    >
                      <Columns className="w-3.5 h-3.5" />
                      <span>双栏分页</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ================= TAB 2: APPEARANCE ================= */}
          {activeTab === 'appearance' && (
            <div className="space-y-6 animate-fadeIn">
              {/* Theme Color Cards */}
              <div className="space-y-3">
                <label className="text-[11px] font-mono font-bold text-current/90 uppercase tracking-wider block">
                  // 主题配色方案 (COLOR THEMES)
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {THEME_CONFIGS.map(t => {
                    const isSelected = settings.theme === t.id;
                    return (
                      <button
                        key={t.id}
                        onClick={() => onUpdateSettings({ theme: t.id })}
                        className={`p-4 rounded-none border text-left transition-all cursor-pointer flex items-center justify-between group ${t.bg} ${t.text} ${
                          isSelected
                            ? 'ring-2 ring-swiss-red border-swiss-red shadow-none'
                            : 'border-current/20 hover:border-current/30 opacity-95 hover:opacity-100'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sm">{t.name}</span>
                            {isSelected && (
                              <span className="px-1.5 py-0.2 bg-swiss-red text-white font-mono text-[9px] font-bold rounded-none">
                                ACTIVE
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] opacity-75 font-sans">{t.desc}</p>
                        </div>

                        {/* Theme Swatch Dot */}
                        <div className="flex items-center gap-1.5">
                          <div
                            className={`w-6 h-6 rounded-none border border-current/20 shadow-none flex items-center justify-center ${
                              isSelected ? 'ring-2 ring-offset-2 ring-swiss-red' : ''
                            }`}
                          >
                            {isSelected && <Check className="w-3.5 h-3.5 text-swiss-red stroke-[3]" />}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Functional Toggles */}
              <div className="p-4 rounded-none bg-current/10 border border-current/20 space-y-3">
                <label className="text-[11px] font-mono font-bold text-current/90 uppercase tracking-wider block">
                  // 功能与扩展开关 (EXTENSIONS)
                </label>
                <div className="flex items-center justify-between py-1">
                  <div>
                    <div className="font-bold text-xs text-current">Mermaid 矢量图表引擎</div>
                    <div className="text-[10px] text-current/80">
                      自动将 Markdown 中的 Mermaid 代码块渲染为交互式矢量图表
                    </div>
                  </div>
                  <button
                    onClick={() => onUpdateSettings({ enableMermaid: !settings.enableMermaid })}
                    className={`w-12 h-6 rounded-none transition-colors cursor-pointer relative p-0.5 ${
                      settings.enableMermaid ? 'bg-swiss-red' : 'bg-current/30'
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-none bg-white transition-transform ${
                        settings.enableMermaid ? 'translate-x-6' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ================= TAB 3: SPEECH & TTS ================= */}
          {activeTab === 'speech' && (
            <div className="space-y-6 animate-fadeIn">
              {/* Voice Selector */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-mono font-bold text-current/90 uppercase tracking-wider">
                    // 系统语音引擎选择 (VOICE ENGINE)
                  </label>
                  <span className="text-[10px] text-current/80">
                    检测到 {systemVoices.length} 个系统发音人
                  </span>
                </div>

                <div className="relative">
                  <select
                    value={settings.ttsVoice || ''}
                    onChange={e => onUpdateSettings({ ttsVoice: e.target.value })}
                    className="w-full p-3 rounded-none bg-current/10 border border-current/20 text-current text-xs outline-none focus:border-swiss-red cursor-pointer font-sans"
                  >
                    <option value="" className="bg-inherit text-current/90">
                      默认智能语音 (优先中文/英文自然语音)
                    </option>

                    {zhVoices.length > 0 && (
                      <optgroup label="—— 中文语音 (Chinese) ——" className="bg-inherit text-current/80">
                        {zhVoices.map(v => (
                          <option key={v.name} value={v.name} className="bg-inherit text-current">
                            {v.name} ({v.lang})
                          </option>
                        ))}
                      </optgroup>
                    )}

                    {enVoices.length > 0 && (
                      <optgroup label="—— 英文语音 (English) ——" className="bg-inherit text-current/80">
                        {enVoices.map(v => (
                          <option key={v.name} value={v.name} className="bg-inherit text-current">
                            {v.name} ({v.lang})
                          </option>
                        ))}
                      </optgroup>
                    )}

                    {otherVoices.length > 0 && (
                      <optgroup label="—— 其他语言语音 ——" className="bg-inherit text-current/80">
                        {otherVoices.map(v => (
                          <option key={v.name} value={v.name} className="bg-inherit text-current/80">
                            {v.name} ({v.lang})
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>
              </div>

              {/* TTS Speed & Pitch */}
              <div className="p-4 rounded-none bg-current/10 border border-current/20 space-y-4">
                <label className="text-[11px] font-mono font-bold text-current/90 uppercase tracking-wider block">
                  // 朗读速度与声调 (PLAYBACK SPEED & PITCH)
                </label>

                {/* Rate Slider */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-current/90 font-medium">朗读语速 (Playback Rate)</span>
                    <span className="font-mono text-swiss-red font-bold text-sm">
                      {settings.ttsRate}x
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() =>
                        onUpdateSettings({ ttsRate: Number(Math.max(0.5, settings.ttsRate - 0.1).toFixed(1)) })
                      }
                      className="w-7 h-7 rounded-none bg-current/10 hover:bg-current/20 border border-current/20 flex items-center justify-center font-bold text-sm cursor-pointer"
                    >
                      −
                    </button>
                    <input
                      type="range"
                      min="0.5"
                      max="2.5"
                      step="0.1"
                      value={settings.ttsRate}
                      onChange={e => onUpdateSettings({ ttsRate: Number(e.target.value) })}
                      className="flex-1 accent-swiss-red h-1.5 bg-current/30 rounded-none cursor-pointer"
                    />
                    <button
                      onClick={() =>
                        onUpdateSettings({ ttsRate: Number(Math.min(2.5, settings.ttsRate + 0.1).toFixed(1)) })
                      }
                      className="w-7 h-7 rounded-none bg-current/10 hover:bg-current/20 border border-current/20 flex items-center justify-center font-bold text-sm cursor-pointer"
                    >
                      +
                    </button>
                  </div>

                  {/* Quick Speed Pills */}
                  <div className="flex items-center gap-1.5 pt-1">
                    {[0.75, 1.0, 1.25, 1.5, 2.0].map(r => (
                      <button
                        key={r}
                        onClick={() => onUpdateSettings({ ttsRate: r })}
                        className={`flex-1 py-1 rounded-none border text-[10px] font-mono font-bold transition-all cursor-pointer ${
                          settings.ttsRate === r
                            ? 'bg-swiss-red text-white border-swiss-red'
                            : 'bg-current/10 border-current/20 text-current/80 hover:text-current hover:bg-current/10'
                        }`}
                      >
                        {r}x
                      </button>
                    ))}
                  </div>
                </div>

                {/* Pitch Slider */}
                <div className="space-y-2 pt-2 border-t border-current/20">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-current/90 font-medium">声音音调 (Voice Pitch)</span>
                    <span className="font-mono text-swiss-red font-bold text-sm">
                      {settings.ttsPitch}x
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() =>
                        onUpdateSettings({ ttsPitch: Number(Math.max(0.5, settings.ttsPitch - 0.1).toFixed(1)) })
                      }
                      className="w-7 h-7 rounded-none bg-current/10 hover:bg-current/20 border border-current/20 flex items-center justify-center font-bold text-sm cursor-pointer"
                    >
                      −
                    </button>
                    <input
                      type="range"
                      min="0.5"
                      max="1.5"
                      step="0.1"
                      value={settings.ttsPitch}
                      onChange={e => onUpdateSettings({ ttsPitch: Number(e.target.value) })}
                      className="flex-1 accent-swiss-red h-1.5 bg-current/30 rounded-none cursor-pointer"
                    />
                    <button
                      onClick={() =>
                        onUpdateSettings({ ttsPitch: Number(Math.min(1.5, settings.ttsPitch + 0.1).toFixed(1)) })
                      }
                      className="w-7 h-7 rounded-none bg-current/10 hover:bg-current/20 border border-current/20 flex items-center justify-center font-bold text-sm cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              {/* Interactive Audio Test Button */}
              <div className="p-4 rounded-none bg-current/10 border border-current/20 flex items-center justify-between">
                <div>
                  <div className="font-bold text-xs text-current">试听发音效果</div>
                  <div className="text-[10px] text-current/90">
                    使用当前选择的发音人与语速播放一段测试文本
                  </div>
                </div>

                <button
                  onClick={handleTestTts}
                  className="flex items-center gap-2 px-4 py-2 rounded-none bg-swiss-red hover:bg-swiss-red/90 text-white font-medium text-xs shadow-none transition-all cursor-pointer "
                >
                  {ttsState.isPlaying ? (
                    <>
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>停止播放</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>测试发音</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* ================= TAB 4: SHORTCUTS & ABOUT ================= */}
          {activeTab === 'shortcuts' && (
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
          )}
        </div>

        {/* Modal Bottom Footer Actions */}
        <div className="px-5 py-3.5 border-t border-current/20 bg-current/10 flex items-center justify-between flex-shrink-0">
          <button
            onClick={handleReset}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-none border border-current/25 hover:border-current/30 bg-current/10 hover:bg-current/10 text-current/90 hover:text-current text-xs transition-all cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>恢复默认设置</span>
          </button>

          <button
            onClick={onClose}
            className="flex items-center gap-1.5 px-5 py-1.5 rounded-none bg-swiss-red hover:bg-swiss-red/90 text-white font-bold text-xs transition-all cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            <span>完成</span>
          </button>
        </div>
      </div>
    </div>
  );
};
