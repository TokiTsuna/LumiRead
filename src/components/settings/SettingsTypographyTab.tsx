import React, { useId } from 'react';
import { AlignLeft, AlignJustify, Columns, BookOpen } from 'lucide-react';
import { ReaderSettings, FontFamily } from '../../types/reader';
import { SettingSlider } from './SettingSlider';

interface PresetConfig {
  name: string;
  desc: string;
  icon: string;
  values: Partial<ReaderSettings>;
}

const TXT_TYPOGRAPHY_OPTIONS = [
  {
    key: 'txtHeuristicUnwrap',
    label: 'TXT 智能合并断行',
    description: '自动拼接定宽硬回车造成的断行，保留句末换行与空行分段',
    defaultValue: true,
  },
  {
    key: 'cjkCornerQuotes',
    label: 'TXT 中文直角引号',
    description: '将成对的中文弯引号转换为「」与『』',
    defaultValue: false,
  },
] as const;

export interface SettingsTypographyTabProps {
  settings: ReaderSettings;
  onUpdateSettings: (settings: Partial<ReaderSettings>) => void;
}

export const fontFamilies: {
  id: FontFamily;
  name: string;
  enName: string;
  sample: string;
  cssClass: string;
  desc: string;
}[] = [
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

export const SettingsTypographyTab: React.FC<SettingsTypographyTabProps> = ({
  settings,
  onUpdateSettings,
}) => {
  const txtToggleId = useId();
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

  const isPresetApplied = (preset: PresetConfig): boolean =>
    Object.entries(preset.values).every(
      ([key, value]) => (settings as unknown as Record<string, unknown>)[key] === value,
    );
  return (
    <div className="space-y-6 animate-fade-in">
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
              type="button"
              aria-pressed={isPresetApplied(p)}
              onClick={() => handleApplyPreset(p)}
              className="p-2 rounded-none bg-current/10 hover:bg-current/15 border border-current/20 hover:border-current/30 text-left transition-all  cursor-pointer flex flex-col justify-between group"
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
                type="button"
                aria-pressed={isSelected}
                onClick={() => onUpdateSettings({ fontFamily: f.id })}
                className={`p-3 rounded-none border text-left transition-all cursor-pointer relative overflow-hidden ${
                  isSelected
                    ? 'bg-current/15 border-swiss-red ring-1 ring-swiss-red shadow-none'
                    : 'bg-current/10 border-current/20 hover:border-current/30 hover:bg-current/15'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <div className="font-bold text-xs text-current">{f.name}</div>
                  <span className="text-[10px] font-mono text-current/80">{f.enName}</span>
                </div>
                <div className={`text-xs text-current/80 mb-1 ${f.cssClass}`}>{f.sample}</div>
                <div className="text-[10px] text-current/80 font-sans">{f.desc}</div>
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

        {/* 5 份 Slider 统一由 SettingSlider 渲染（label htmlFor / aria-valuetext / ± aria-label） */}
        <SettingSlider
          label="正文字号大小"
          value={settings.fontSize}
          min={12}
          max={36}
          step={1}
          onChange={value => onUpdateSettings({ fontSize: value })}
          formatValue={value => `${value} px`}
        />

        <SettingSlider
          label="行间距 (Line Height)"
          value={settings.lineHeight}
          min={1.2}
          max={2.5}
          step={0.05}
          onChange={value => onUpdateSettings({ lineHeight: value })}
          formatValue={value => `${value}x`}
        />

        <SettingSlider
          label="字间距 (Letter Spacing)"
          value={settings.letterSpacing || 0}
          min={0}
          max={4}
          step={0.5}
          onChange={value => onUpdateSettings({ letterSpacing: value })}
          formatValue={value => `+${value} px`}
        />

        <SettingSlider
          label="段落间距 (Paragraph Spacing)"
          value={settings.paragraphSpacing || 1.2}
          min={0.5}
          max={2.5}
          step={0.1}
          onChange={value => onUpdateSettings({ paragraphSpacing: value })}
          formatValue={value => `${value} rem`}
        />

        <SettingSlider
          label="阅读正文版宽 (Max Width)"
          value={settings.maxWidth}
          min={600}
          max={1400}
          step={10}
          onChange={value => onUpdateSettings({ maxWidth: value })}
          formatValue={value => (value >= 1400 ? '100% 全宽' : `${value} px`)}
        />

        <SettingSlider
          label="阅读速度"
          value={settings.readingSpeedCpm}
          min={100}
          max={1000}
          step={10}
          onChange={value => onUpdateSettings({ readingSpeedCpm: value })}
          formatValue={value => `${value} 字/分钟`}
        />
      </div>

      <div className="p-4 rounded-none bg-current/10 border border-current/20 space-y-3">
        <h3 className="text-[11px] font-mono font-bold text-current/90 uppercase tracking-wider">
          TXT 排版净化
        </h3>
        {TXT_TYPOGRAPHY_OPTIONS.map(option => {
          const enabled = settings[option.key] ?? option.defaultValue;
          const labelId = `${txtToggleId}-${option.key}`;
          const descriptionId = `${labelId}-description`;
          return (
            <div key={option.key} className="flex items-center justify-between gap-4 py-1">
              <div>
                <div id={labelId} className="font-bold text-xs text-current">
                  {option.label}
                </div>
                <div id={descriptionId} className="text-[10px] text-current/80">
                  {option.description}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={enabled}
                aria-labelledby={labelId}
                aria-describedby={descriptionId}
                onClick={() => onUpdateSettings({ [option.key]: !enabled })}
                className={`w-12 h-6 shrink-0 rounded-none transition-colors cursor-pointer relative p-0.5 ${
                  enabled ? 'bg-swiss-red' : 'bg-current/30'
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-none bg-white transition-transform ${
                    enabled ? 'translate-x-6' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          );
        })}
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
              type="button"
              aria-pressed={settings.textAlign === 'left'}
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
              type="button"
              aria-pressed={settings.textAlign === 'justify'}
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

        {/* Reading Mode */}
        <div className="p-3.5 rounded-none bg-current/10 border border-current/20 space-y-2">
          <label className="text-[11px] font-mono font-bold text-current/90 uppercase block">
            阅读模式
          </label>
          <div className="flex bg-current/10 p-1 rounded-none border border-current/20 gap-1">
            <button
              type="button"
              aria-pressed={settings.readingMode === 'scroll'}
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
              type="button"
              aria-pressed={settings.readingMode === 'paginated'}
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
  );
};
