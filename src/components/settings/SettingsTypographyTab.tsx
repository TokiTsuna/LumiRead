import { useId } from 'react';
import { BookOpen, Check, ChevronDown, Columns } from 'lucide-react';
import { cn, m3eButton } from '@/components/ui/m3e';
import { M3ESwitch } from '@/components/ui/M3ESwitch';
import type { FontFamily, ReaderSettings } from '@/types/reader';
import { SettingSlider } from './SettingSlider';
import { TextRuleEditor } from './TextRuleEditor';

interface SettingsTypographyTabProps {
  settings: ReaderSettings;
  onUpdateSettings: (settings: Partial<ReaderSettings>) => void;
}

const FONT_FAMILIES = [
  { id: 'sans', name: '现代无衬线 · Inter' },
  { id: 'serif', name: '纸质经典衬线 · Source Serif 4' },
  { id: 'mono', name: '极客等宽字族 · Maple Mono NF CN' },
  { id: 'kaiti', name: '传统手写楷体 · STKaiti / KaiTi' },
] as const satisfies readonly { id: FontFamily; name: string }[];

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

const SELECT_FIELD_CLASS =
  'min-w-0 max-w-full cursor-pointer rounded-m3e-md border border-m3e-outline-variant/75 bg-m3e-container-lowest px-2.5 py-2 text-xs font-medium text-m3e-on-surface hover:border-m3e-outline focus-visible:outline-2 focus-visible:outline-m3e-primary [color-scheme:light_dark]';
const SELECT_ROW_CLASS =
  'flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-xs font-medium';
const SECTION_TITLE_CLASS = 'text-sm font-semibold text-m3e-on-surface';
const SECTION_CLASS = 'space-y-3.5 border-t border-m3e-outline-variant/60 pt-4';

export function SettingsTypographyTab({ settings, onUpdateSettings }: SettingsTypographyTabProps) {
  const txtToggleId = useId();
  const selectId = useId();

  return (
    <div className="space-y-5">
      <div className="space-y-3.5">
        <fieldset className="min-w-0 space-y-2">
          <legend className="text-xs font-semibold">排版预设</legend>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map(({ name, values }) => {
              const selected = PRESET_FIELDS.every(field => settings[field] === values[field]);
              return (
                <button
                  key={name}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onUpdateSettings(values)}
                  className={m3eButton({
                    variant: 'outlined',
                    size: 'sm',
                    className: cn(
                      'px-2.5 py-1.5',
                      selected &&
                        'border-transparent bg-m3e-primary-container font-semibold text-m3e-on-primary-container hover:bg-m3e-primary-container',
                    ),
                  })}
                >
                  {selected ? <Check aria-hidden="true" className="size-3" /> : null}
                  {name}
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className={SELECT_ROW_CLASS}>
          <label htmlFor={`${selectId}-font`}>字体</label>
          <select
            id={`${selectId}-font`}
            value={settings.fontFamily}
            className={SELECT_FIELD_CLASS}
            onChange={event => {
              const font = FONT_FAMILIES.find(option => option.id === event.currentTarget.value);
              if (font) onUpdateSettings({ fontFamily: font.id });
            }}
          >
            {FONT_FAMILIES.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </div>

        <SettingSlider
          label="字号"
          value={settings.fontSize}
          min={12}
          max={36}
          step={1}
          onChange={fontSize => onUpdateSettings({ fontSize })}
          unit=" px"
        />
        <SettingSlider
          label="行距"
          value={settings.lineHeight}
          min={1.2}
          max={2.5}
          step={0.05}
          onChange={lineHeight => onUpdateSettings({ lineHeight })}
          unit="×"
        />
      </div>

      <section className={SECTION_CLASS}>
        <h4 className={SECTION_TITLE_CLASS}>版式</h4>
        <SettingSlider
          label="版宽"
          value={settings.maxWidth}
          min={600}
          max={1400}
          step={10}
          onChange={maxWidth => onUpdateSettings({ maxWidth })}
          formatValue={value => (value >= 1400 ? '100% 全宽' : `${value} px`)}
        />
        <SettingSlider
          label="字距"
          value={settings.letterSpacing}
          min={0}
          max={4}
          step={0.5}
          onChange={letterSpacing => onUpdateSettings({ letterSpacing })}
          unit=" px"
        />
        <SettingSlider
          label="段距"
          value={settings.paragraphSpacing}
          min={0.5}
          max={2.5}
          step={0.1}
          onChange={paragraphSpacing => onUpdateSettings({ paragraphSpacing })}
          unit=" rem"
        />

        <div className={SELECT_ROW_CLASS}>
          <label htmlFor={`${selectId}-align`}>文本对齐</label>
          <select
            id={`${selectId}-align`}
            value={settings.textAlign}
            className={SELECT_FIELD_CLASS}
            onChange={event =>
              onUpdateSettings({
                textAlign: event.currentTarget.value === 'justify' ? 'justify' : 'left',
              })
            }
          >
            <option value="left">左对齐</option>
            <option value="justify">两端对齐</option>
          </select>
        </div>
        <div className={SELECT_ROW_CLASS}>
          <label htmlFor={`${selectId}-direction`}>书写方向</label>
          <select
            id={`${selectId}-direction`}
            value={settings.writingMode ?? 'horizontal-tb'}
            className={SELECT_FIELD_CLASS}
            onChange={event =>
              onUpdateSettings({
                writingMode:
                  event.currentTarget.value === 'vertical-rl' ? 'vertical-rl' : 'horizontal-tb',
              })
            }
          >
            <option value="horizontal-tb">横排</option>
            <option value="vertical-rl">竖排（从右向左）</option>
          </select>
        </div>
        <div className={SELECT_ROW_CLASS}>
          <label htmlFor={`${selectId}-conversion`}>繁简转换</label>
          <select
            id={`${selectId}-conversion`}
            value={settings.scriptConversion ?? 'off'}
            className={SELECT_FIELD_CLASS}
            onChange={event => {
              const value = event.currentTarget.value;
              if (value === 'off' || value === 't2s' || value === 's2t') {
                onUpdateSettings({ scriptConversion: value });
              }
            }}
          >
            <option value="off">保留原文</option>
            <option value="t2s">转为简体</option>
            <option value="s2t">转为繁体</option>
          </select>
        </div>
      </section>

      <section className={SECTION_CLASS}>
        <h4 className={SECTION_TITLE_CLASS}>阅读方式</h4>
        <div
          role="group"
          aria-label="阅读模式"
          className="flex flex-wrap gap-1 rounded-m3e-md bg-m3e-container-default p-1"
        >
          {(
            [
              { mode: 'scroll', label: '连续滚动', Icon: BookOpen },
              { mode: 'paginated', label: '双栏分页', Icon: Columns },
            ] as const
          ).map(({ mode, label, Icon }) => (
            <button
              key={mode}
              type="button"
              aria-pressed={settings.readingMode === mode}
              onClick={() => onUpdateSettings({ readingMode: mode })}
              className={m3eButton({
                variant: settings.readingMode === mode ? 'tonal' : 'text',
                size: 'sm',
                className: 'flex-1 whitespace-nowrap text-m3e-on-surface',
              })}
            >
              <Icon aria-hidden="true" className="size-3.5" />
              {label}
            </button>
          ))}
        </div>
        <SettingSlider
          label="阅读速度"
          value={settings.readingSpeedCpm}
          min={100}
          max={1000}
          step={10}
          onChange={readingSpeedCpm => onUpdateSettings({ readingSpeedCpm })}
          unit=" 字/分钟"
        />
      </section>

      <details className="group border-t border-m3e-outline-variant/60">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-m3e-sm py-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-m3e-primary [&::-webkit-details-marker]:hidden">
          文本处理
          <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
        </summary>
        <TextRuleEditor
          rules={settings.textReplaceRules}
          onChange={textReplaceRules => onUpdateSettings({ textReplaceRules })}
        />
        <section className="mt-4 space-y-3">
          <h4 className={SECTION_TITLE_CLASS}>TXT 排版净化</h4>
          {TXT_TYPOGRAPHY_OPTIONS.map(option => {
            const labelId = `${txtToggleId}-${option.key}`;
            const descriptionId = `${labelId}-description`;
            return (
              <div key={option.key} className="flex items-center justify-between gap-3">
                <div>
                  <div id={labelId} className="text-xs font-semibold">
                    {option.label}
                  </div>
                  <p id={descriptionId} className="text-xs text-m3e-on-surface-variant">
                    {option.description}
                  </p>
                </div>
                <M3ESwitch
                  checked={settings[option.key] ?? option.defaultValue}
                  onCheckedChange={next => onUpdateSettings({ [option.key]: next })}
                  aria-labelledby={labelId}
                  aria-describedby={descriptionId}
                />
              </div>
            );
          })}
        </section>
      </details>
    </div>
  );
}
