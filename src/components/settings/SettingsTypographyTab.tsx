import { useId, useState } from 'react';
import { BookOpen, Check, ChevronDown, Columns } from 'lucide-react';
import { SettingsCard } from '@/components/settings/SettingsCard';
import { SettingsChoices } from '@/components/settings/SettingsChoices';
import { SettingSlider } from '@/components/settings/SettingSlider';
import { TextRuleEditor } from '@/components/settings/TextRuleEditor';
import { cn, m3eButton } from '@/components/ui/m3e';
import { M3ESwitch } from '@/components/ui/M3ESwitch';
import { DEFAULT_SETTINGS } from '@/services/storage';
import type { ReaderSettings } from '@/types/reader';
import { getFontFamilyClass } from '@/utils/typography';

interface SettingsTypographyTabProps {
  settings: ReaderSettings;
  onUpdateSettings: (settings: Partial<ReaderSettings>) => void;
  searchTarget?: { target: string };
}

const FONT_FAMILIES = [
  { id: 'sans', name: '现代无衬线', family: 'Inter' },
  { id: 'serif', name: '纸质经典衬线', family: 'Source Serif 4' },
  { id: 'mono', name: '极客等宽字族', family: 'Maple Mono NF CN' },
  { id: 'kaiti', name: '传统手写楷体', family: 'STKaiti / KaiTi' },
] as const;

const PRESET_DETAILS = [
  '无衬线 · 18 px · 滚动',
  '衬线 · 19 px · 两端对齐',
  '衬线 · 21 px · 宽行距',
  '等宽 · 16 px · 920 px',
  '无衬线 · 15 px · 双栏分页',
];

const PRESET_FIELDS = [
  'fontFamily',
  'fontSize',
  'lineHeight',
  'letterSpacing',
  'maxWidth',
  'textAlign',
  'readingMode',
] as const;

const PRESETS: { name: string; values: Pick<ReaderSettings, (typeof PRESET_FIELDS)[number]> }[] = [
  {
    name: '瑞士极简',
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

export function SettingsTypographyTab({
  settings,
  onUpdateSettings,
  searchTarget,
}: SettingsTypographyTabProps) {
  const id = useId();
  const [disclosure, setDisclosure] = useState({
    target: searchTarget,
    open: Boolean(
      searchTarget &&
      ['textReplaceRules', 'txtHeuristicUnwrap', 'cjkCornerQuotes'].includes(searchTarget.target),
    ),
  });
  const autoOpen = Boolean(
    searchTarget &&
    ['textReplaceRules', 'txtHeuristicUnwrap', 'cjkCornerQuotes'].includes(searchTarget.target),
  );
  const expanded = disclosure.target === searchTarget ? disclosure.open : autoOpen;
  const enabledTxtOptions = TXT_TYPOGRAPHY_OPTIONS.filter(
    option => settings[option.key] ?? option.defaultValue,
  ).length;
  const ruleCount = settings.textReplaceRules?.length ?? 0;

  return (
    <div className="space-y-5">
      <SettingsCard title="快速排版预设" target="presets">
        <div role="group" aria-label="排版预设" className="flex flex-wrap gap-1.5">
          {PRESETS.map(({ name, values }, index) => {
            const selected = PRESET_FIELDS.every(field => settings[field] === values[field]);
            return (
              <button
                type="button"
                key={name}
                aria-pressed={selected}
                onClick={() => onUpdateSettings(values)}
                className={m3eButton({
                  variant: selected ? 'tonal' : 'outlined',
                  size: 'sm',
                  className:
                    'h-auto flex-col items-start gap-0 rounded-m3e-md px-2.5 py-2 text-left',
                })}
              >
                <span className="inline-flex items-center gap-1.5">
                  {selected ? <Check aria-hidden="true" className="size-3" /> : null}
                  {name}
                </span>
                <span className="text-[11px] font-normal tabular-nums">
                  {PRESET_DETAILS[index]}
                </span>
              </button>
            );
          })}
        </div>
      </SettingsCard>

      <SettingsCard title="字体与字号">
        <div
          role="group"
          aria-label="字体"
          data-setting="fontFamily"
          className="grid grid-cols-2 gap-2"
        >
          {FONT_FAMILIES.map(font => (
            <button
              key={font.id}
              type="button"
              aria-pressed={settings.fontFamily === font.id}
              onClick={() => onUpdateSettings({ fontFamily: font.id })}
              className={cn(
                'min-w-0 rounded-m3e-md border p-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary',
                settings.fontFamily === font.id
                  ? 'border-m3e-primary bg-m3e-primary-container text-m3e-on-primary-container'
                  : 'border-m3e-outline-variant bg-m3e-container-low hover:bg-m3e-state-hover',
              )}
            >
              <span aria-hidden="true" className={cn('block text-xl', getFontFamilyClass(font.id))}>
                永 Aa
              </span>
              <span className="block text-xs font-semibold">{font.name}</span>
              <span className="block break-words text-[11px]">{font.family}</span>
            </button>
          ))}
        </div>
        <div className="workbench-setting-divider">
          <SettingSlider
            target="fontSize"
            label="字号"
            value={settings.fontSize}
            defaultValue={DEFAULT_SETTINGS.fontSize}
            min={12}
            max={36}
            step={1}
            onChange={fontSize => onUpdateSettings({ fontSize })}
            unit=" px"
          />
        </div>
        <div className="workbench-setting-divider">
          <SettingSlider
            target="lineHeight"
            label="行距"
            value={settings.lineHeight}
            defaultValue={DEFAULT_SETTINGS.lineHeight}
            min={1.2}
            max={2.5}
            step={0.05}
            onChange={lineHeight => onUpdateSettings({ lineHeight })}
            unit="×"
          />
        </div>
      </SettingsCard>

      <SettingsCard title="页面版式" className="divide-y divide-m3e-outline-variant/50">
        <SettingSlider
          target="maxWidth"
          label="版宽"
          value={settings.maxWidth}
          defaultValue={DEFAULT_SETTINGS.maxWidth}
          min={600}
          max={1400}
          step={10}
          onChange={maxWidth => onUpdateSettings({ maxWidth })}
          formatValue={value => (value >= 1400 ? '100% 全宽' : `${value} px`)}
        />
        <div className="pt-3">
          <SettingSlider
            target="letterSpacing"
            label="字距"
            value={settings.letterSpacing}
            defaultValue={DEFAULT_SETTINGS.letterSpacing}
            min={0}
            max={4}
            step={0.5}
            unit=" px"
            ticks={['0 px', '2 px', '4 px']}
            onChange={letterSpacing => onUpdateSettings({ letterSpacing })}
          />
        </div>
        <div className="pt-3">
          <SettingSlider
            target="paragraphSpacing"
            label="段距"
            value={settings.paragraphSpacing}
            defaultValue={DEFAULT_SETTINGS.paragraphSpacing}
            min={0.5}
            max={2.5}
            step={0.1}
            unit=" rem"
            onChange={paragraphSpacing => onUpdateSettings({ paragraphSpacing })}
          />
        </div>
        <div className="pt-3">
          <SettingsChoices
            target="textAlign"
            label="文本对齐"
            value={settings.textAlign}
            options={[
              { value: 'left', label: '左对齐' },
              { value: 'justify', label: '两端对齐' },
            ]}
            onChange={textAlign => onUpdateSettings({ textAlign })}
          />
        </div>
        <div className="pt-3">
          <SettingsChoices
            target="writingMode"
            label="书写方向"
            value={settings.writingMode ?? 'horizontal-tb'}
            options={[
              { value: 'horizontal-tb', label: '横排' },
              { value: 'vertical-rl', label: '竖排（从右向左）' },
            ]}
            onChange={writingMode => onUpdateSettings({ writingMode })}
          />
        </div>
        <div className="pt-3">
          <SettingsChoices
            target="scriptConversion"
            label="繁简转换"
            value={settings.scriptConversion ?? 'off'}
            options={[
              { value: 'off', label: '保留原文' },
              { value: 't2s', label: '转为简体' },
              { value: 's2t', label: '转为繁体' },
            ]}
            onChange={scriptConversion => onUpdateSettings({ scriptConversion })}
          />
        </div>
      </SettingsCard>

      <SettingsCard title="阅读方式与时长估算">
        <SettingsChoices
          target="readingMode"
          label="阅读模式"
          value={settings.readingMode}
          options={[
            {
              value: 'scroll',
              label: '连续滚动',
              icon: <BookOpen aria-hidden="true" className="size-3.5" />,
            },
            {
              value: 'paginated',
              label: '双栏分页',
              icon: <Columns aria-hidden="true" className="size-3.5" />,
            },
          ]}
          onChange={readingMode => onUpdateSettings({ readingMode })}
        />
        <div className="workbench-setting-divider">
          <SettingSlider
            target="readingSpeedCpm"
            label="阅读速度"
            value={settings.readingSpeedCpm}
            defaultValue={DEFAULT_SETTINGS.readingSpeedCpm}
            min={100}
            max={1000}
            step={10}
            unit=" 字/分钟"
            description="用于估算章节与全书剩余阅读时长"
            onChange={readingSpeedCpm => onUpdateSettings({ readingSpeedCpm })}
          />
        </div>
      </SettingsCard>
      <section className="workbench-card">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={`${id}-txt`}
          onClick={() => setDisclosure({ target: searchTarget, open: !expanded })}
          className="flex w-full cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 rounded-m3e-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary"
        >
          <span className="text-sm font-semibold">文本处理与 TXT 净化</span>
          <span className="ml-auto rounded-full bg-m3e-secondary-container px-2 py-1 text-[11px] tabular-nums text-m3e-on-secondary-container">
            已开启 {enabledTxtOptions} 项 · {ruleCount} 条清洗规则
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'size-4 transition-transform duration-m3e-spatial-fast ease-m3e-spatial-fast',
              expanded && 'rotate-180',
            )}
          />
        </button>
        <div
          id={`${id}-txt`}
          className="workbench-disclosure"
          data-expanded={expanded}
          inert={!expanded}
        >
          <div className="min-h-0 overflow-hidden">
            <div className="space-y-3 pb-1 pt-4">
              {TXT_TYPOGRAPHY_OPTIONS.map(option => (
                <div
                  data-setting={option.key}
                  key={option.key}
                  className="flex items-center justify-between gap-3"
                >
                  <div>
                    <div id={`${id}-${option.key}`} className="text-sm font-medium">
                      {option.label}
                    </div>
                    <p
                      id={`${id}-${option.key}-hint`}
                      className="text-xs text-m3e-on-surface-variant"
                    >
                      {option.description}
                    </p>
                  </div>
                  <M3ESwitch
                    checked={settings[option.key] ?? option.defaultValue}
                    onCheckedChange={next => onUpdateSettings({ [option.key]: next })}
                    aria-labelledby={`${id}-${option.key}`}
                    aria-describedby={`${id}-${option.key}-hint`}
                  />
                </div>
              ))}
              <div data-setting="textReplaceRules">
                <TextRuleEditor
                  rules={settings.textReplaceRules}
                  onChange={textReplaceRules => onUpdateSettings({ textReplaceRules })}
                />
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
