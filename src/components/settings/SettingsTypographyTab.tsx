import React, { useId } from 'react';
import { AlignLeft, AlignJustify, Columns, BookOpen, Check } from 'lucide-react';
import { cn } from '@/components/ui/m3e';
import { M3ESwitch } from '@/components/ui/M3ESwitch';
import { ReaderSettings, FontFamily } from '../../types/reader';
import { TextRuleEditor } from './TextRuleEditor';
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

const SELECT_FIELD_CLASS =
  'w-full cursor-pointer rounded-m3e-md border border-m3e-outline-variant/75 bg-m3e-container-lowest px-3 py-2 text-xs font-medium text-m3e-on-surface outline-none transition-colors hover:border-m3e-outline focus-visible:border-m3e-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-m3e-primary [color-scheme:light_dark]';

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
  const fieldId = useId();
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
      <section className="p-4 rounded-m3e-lg bg-m3e-container-low border border-m3e-outline-variant/60 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-mono font-bold text-m3e-on-surface-variant uppercase tracking-wider">
            // 简繁转换与书写方向 (SCRIPT &amp; FLOW)
          </h3>
          <span className="text-[10px] text-m3e-on-surface-variant">实时生效</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label
              htmlFor={`${fieldId}-script`}
              className="block text-xs font-semibold text-m3e-on-surface"
            >
              繁简转换
            </label>
            <select
              id={`${fieldId}-script`}
              value={settings.scriptConversion ?? 'off'}
              className={SELECT_FIELD_CLASS}
              onChange={event => {
                const value = event.target.value;
                if (value === 'off' || value === 't2s' || value === 's2t')
                  onUpdateSettings({ scriptConversion: value });
              }}
            >
              <option value="off">保留原文</option>
              <option value="t2s">转为简体</option>
              <option value="s2t">转为繁体</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor={`${fieldId}-writing-mode`}
              className="block text-xs font-semibold text-m3e-on-surface"
            >
              书写方向
            </label>
            <select
              id={`${fieldId}-writing-mode`}
              value={settings.writingMode ?? 'horizontal-tb'}
              className={SELECT_FIELD_CLASS}
              onChange={event =>
                onUpdateSettings({
                  writingMode:
                    event.target.value === 'vertical-rl' ? 'vertical-rl' : 'horizontal-tb',
                })
              }
            >
              <option value="horizontal-tb">横排</option>
              <option value="vertical-rl">竖排（从右向左）</option>
            </select>
          </div>
        </div>
      </section>
      <TextRuleEditor
        rules={settings.textReplaceRules}
        onChange={textReplaceRules => onUpdateSettings({ textReplaceRules })}
      />
      {/* 1. Quick Presets */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] font-mono font-bold text-m3e-on-surface-variant uppercase tracking-wider">
            // 一键排版预设 (QUICK PRESETS)
          </h3>
          <span className="text-[10px] text-m3e-on-surface-variant">点击即刻应用推荐组合</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {presets.map(p => {
            const isApplied = isPresetApplied(p);
            return (
              <button
                key={p.name}
                type="button"
                aria-pressed={isApplied}
                onClick={() => handleApplyPreset(p)}
                className={cn(
                  'p-2.5 rounded-m3e-lg border text-left transition-[background-color,border-color,box-shadow,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-[0.98] cursor-pointer flex flex-col justify-between group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary',
                  isApplied
                    ? 'bg-m3e-primary-container text-m3e-on-primary-container border-m3e-primary shadow-m3e-1'
                    : 'bg-m3e-container-low text-m3e-on-surface border-m3e-outline-variant/65 hover:bg-m3e-container-default hover:border-m3e-outline',
                )}
              >
                <div className="flex items-center justify-between w-full mb-1">
                  <span aria-hidden="true" className="text-base">
                    {p.icon}
                  </span>
                  <span
                    className={cn(
                      'text-[10px] font-mono transition-opacity',
                      isApplied
                        ? 'text-m3e-on-primary-container opacity-100 font-semibold'
                        : 'text-m3e-on-surface-variant opacity-0 group-hover:opacity-100',
                    )}
                  >
                    {isApplied ? '已启用' : '应用 →'}
                  </span>
                </div>
                <div className="font-bold text-xs">{p.name}</div>
                <div
                  className={cn(
                    'text-[10px] truncate',
                    isApplied ? 'text-m3e-on-primary-container' : 'text-m3e-on-surface-variant',
                  )}
                >
                  {p.desc}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Font Family Selection */}
      <div className="space-y-2.5">
        <h3 className="text-[11px] font-mono font-bold text-m3e-on-surface-variant uppercase tracking-wider">
          // 字体系列 (FONT FAMILY)
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {fontFamilies.map(f => {
            const isSelected = settings.fontFamily === f.id;
            return (
              <button
                key={f.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onUpdateSettings({ fontFamily: f.id })}
                className={cn(
                  'p-3.5 rounded-m3e-lg border text-left transition-[background-color,border-color,box-shadow,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-[0.99] cursor-pointer relative overflow-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary',
                  isSelected
                    ? 'bg-m3e-primary-container text-m3e-on-primary-container border-m3e-primary ring-1 ring-m3e-primary shadow-m3e-1'
                    : 'bg-m3e-container-low text-m3e-on-surface border-m3e-outline-variant/65 hover:bg-m3e-container-default hover:border-m3e-outline',
                )}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div className="font-bold text-xs">{f.name}</div>
                  <span className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        'text-[10px] font-mono',
                        isSelected
                          ? 'text-m3e-on-primary-container'
                          : 'text-m3e-on-surface-variant',
                      )}
                    >
                      {f.enName}
                    </span>
                    {isSelected && (
                      <span
                        aria-hidden="true"
                        className="inline-flex size-4 items-center justify-center rounded-full bg-m3e-primary text-m3e-on-primary"
                      >
                        <Check className="size-2.5 stroke-[3]" />
                      </span>
                    )}
                  </span>
                </div>
                <div
                  className={cn(
                    'text-xs mb-1',
                    f.cssClass,
                    isSelected ? 'text-m3e-on-primary-container' : 'text-m3e-on-surface',
                  )}
                >
                  {f.sample}
                </div>
                <div
                  className={cn(
                    'text-[10px] font-sans',
                    isSelected ? 'text-m3e-on-primary-container' : 'text-m3e-on-surface-variant',
                  )}
                >
                  {f.desc}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Sliders Section */}
      <div className="p-4 rounded-m3e-lg bg-m3e-container-low border border-m3e-outline-variant/60 space-y-5">
        <h3 className="text-[11px] font-mono font-bold text-m3e-on-surface-variant uppercase tracking-wider">
          // 尺寸与微调参数 (TYPOGRAPHY METRICS)
        </h3>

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

      <div className="p-4 rounded-m3e-lg bg-m3e-container-low border border-m3e-outline-variant/60 space-y-3">
        <h3 className="text-[11px] font-mono font-bold text-m3e-on-surface-variant uppercase tracking-wider">
          TXT 排版净化
        </h3>
        {TXT_TYPOGRAPHY_OPTIONS.map(option => {
          const enabled = settings[option.key] ?? option.defaultValue;
          const labelId = `${txtToggleId}-${option.key}`;
          const descriptionId = `${labelId}-description`;
          return (
            <div key={option.key} className="flex items-center justify-between gap-4 py-1">
              <div>
                <div id={labelId} className="font-bold text-xs text-m3e-on-surface">
                  {option.label}
                </div>
                <div id={descriptionId} className="text-[10px] text-m3e-on-surface-variant">
                  {option.description}
                </div>
              </div>
              <M3ESwitch
                checked={enabled}
                onCheckedChange={next => onUpdateSettings({ [option.key]: next })}
                aria-labelledby={labelId}
                aria-describedby={descriptionId}
              />
            </div>
          );
        })}
      </div>

      {/* 4. Alignment & EPUB Mode */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {/* Text Alignment */}
        <div className="p-3.5 rounded-m3e-lg bg-m3e-container-low border border-m3e-outline-variant/60 space-y-2.5">
          <h3 className="text-[11px] font-mono font-bold text-m3e-on-surface-variant uppercase">
            文本对齐方式
          </h3>
          <div className="flex items-center gap-1 rounded-full border border-m3e-outline-variant/65 bg-m3e-container-default p-1">
            <button
              type="button"
              aria-pressed={settings.textAlign === 'left'}
              onClick={() => onUpdateSettings({ textAlign: 'left' })}
              className={cn(
                'flex-1 py-2 rounded-full text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-[background-color,color,box-shadow,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-[0.98]',
                settings.textAlign === 'left'
                  ? 'bg-m3e-primary-container text-m3e-on-primary-container font-semibold shadow-m3e-1'
                  : 'text-m3e-on-surface-variant font-medium hover:text-m3e-on-surface hover:bg-m3e-state-hover',
              )}
            >
              <AlignLeft aria-hidden="true" className="w-3.5 h-3.5" />
              <span>左对齐</span>
            </button>
            <button
              type="button"
              aria-pressed={settings.textAlign === 'justify'}
              onClick={() => onUpdateSettings({ textAlign: 'justify' })}
              className={cn(
                'flex-1 py-2 rounded-full text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-[background-color,color,box-shadow,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-[0.98]',
                settings.textAlign === 'justify'
                  ? 'bg-m3e-primary-container text-m3e-on-primary-container font-semibold shadow-m3e-1'
                  : 'text-m3e-on-surface-variant font-medium hover:text-m3e-on-surface hover:bg-m3e-state-hover',
              )}
            >
              <AlignJustify aria-hidden="true" className="w-3.5 h-3.5" />
              <span>两端对齐</span>
            </button>
          </div>
        </div>

        {/* Reading Mode */}
        <div className="p-3.5 rounded-m3e-lg bg-m3e-container-low border border-m3e-outline-variant/60 space-y-2.5">
          <h3 className="text-[11px] font-mono font-bold text-m3e-on-surface-variant uppercase">
            阅读模式
          </h3>
          <div className="flex items-center gap-1 rounded-full border border-m3e-outline-variant/65 bg-m3e-container-default p-1">
            <button
              type="button"
              aria-pressed={settings.readingMode === 'scroll'}
              onClick={() => onUpdateSettings({ readingMode: 'scroll' })}
              className={cn(
                'flex-1 py-2 rounded-full text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-[background-color,color,box-shadow,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-[0.98]',
                settings.readingMode === 'scroll'
                  ? 'bg-m3e-primary-container text-m3e-on-primary-container font-semibold shadow-m3e-1'
                  : 'text-m3e-on-surface-variant font-medium hover:text-m3e-on-surface hover:bg-m3e-state-hover',
              )}
            >
              <BookOpen aria-hidden="true" className="w-3.5 h-3.5" />
              <span>连续滚动</span>
            </button>
            <button
              type="button"
              aria-pressed={settings.readingMode === 'paginated'}
              onClick={() => onUpdateSettings({ readingMode: 'paginated' })}
              className={cn(
                'flex-1 py-2 rounded-full text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-[background-color,color,box-shadow,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-[0.98]',
                settings.readingMode === 'paginated'
                  ? 'bg-m3e-primary-container text-m3e-on-primary-container font-semibold shadow-m3e-1'
                  : 'text-m3e-on-surface-variant font-medium hover:text-m3e-on-surface hover:bg-m3e-state-hover',
              )}
            >
              <Columns aria-hidden="true" className="w-3.5 h-3.5" />
              <span>双栏分页</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
