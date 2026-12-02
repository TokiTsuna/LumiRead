import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import { AudioLines } from 'lucide-react';
import { cn, m3eButton } from '@/components/ui/m3e';
import { SOUND_LABELS } from '@/components/settings/settingsCatalog';
import { useScriptConverter } from '@/hooks/useScriptConverter';
import { convertCornerQuotes } from '@/services/engine/renderPlainText';
import { DEFAULT_SETTINGS } from '@/services/storage';
import type { ReaderSettings } from '@/types/reader';
import { wordPrefixes } from '@/utils/bionicHighlight';
import { applyTextRules } from '@/utils/textCleanupRules';
import { getFontFamilyClass } from '@/utils/typography';

interface SettingsPreviewProps {
  mode: 'typography' | 'appearance' | 'focus';
  settings: ReaderSettings;
}

const SAMPLE_PARAGRAPHS = [
  '窗边的书翻到 Chapter 01。晨光照在纸上，字迹比昨夜清楚。',
  '街道渐渐有了声响。她读完“窗边的那一页”，才抬头看向窗外。',
];
const FOCUS_SAMPLE =
  '她走进清晨的街道。空气里混合着纸页和雨水的气味。 A quiet morning gives every page room to breathe. 远处的灯光渐渐亮起，她放慢脚步，读完手中的最后一页。';
const CODE_SAMPLE = [
  'const reader = "LumiRead";',
  'const theme = getTheme();',
  'openBook(reader, theme);',
];
const PAPER_CLASS = 'workbench-preview-paper rounded-m3e-md border';

export function SettingsPreview({ mode, settings }: SettingsPreviewProps) {
  const titleId = useId();
  const title =
    mode === 'typography'
      ? '实时排印预览'
      : mode === 'appearance'
        ? '实时外观预览'
        : '实时专注预览';
  return (
    <section aria-labelledby={titleId} className="workbench-card space-y-3">
      <h4 id={titleId} className="text-sm font-semibold">
        {title}
      </h4>
      {mode === 'typography' ? (
        <TypographySample settings={settings} />
      ) : mode === 'appearance' ? (
        <AppearanceSample settings={settings} />
      ) : (
        <FocusSample settings={settings} />
      )}
    </section>
  );
}

function TypographySample({ settings }: Pick<SettingsPreviewProps, 'settings'>) {
  const convert = useScriptConverter(settings.scriptConversion);
  const isVertical = settings.writingMode === 'vertical-rl';
  const isPaginated = settings.readingMode === 'paginated';
  const showWidth = !isVertical && !isPaginated;
  const widthRatio = settings.maxWidth / 1400;
  const label =
    settings.scriptConversion === 't2s'
      ? '转简体'
      : settings.scriptConversion === 's2t'
        ? '转繁体'
        : '保留原文';
  const paragraphStyle: CSSProperties = {
    fontSize: `${settings.fontSize}px`,
    lineHeight: settings.lineHeight,
    letterSpacing: `${settings.letterSpacing}px`,
    textAlign: settings.textAlign,
  };

  return (
    <>
      <p className="text-xs text-m3e-on-surface-variant">
        {isVertical ? '竖排' : '横排'} · {label} · {isPaginated ? '双栏分页' : '连续滚动'}
      </p>
      <div
        role="region"
        aria-label="样文"
        tabIndex={0}
        dir={isVertical ? 'rtl' : 'ltr'}
        className={cn(
          PAPER_CLASS,
          `theme-${settings.theme}`,
          'overflow-auto overscroll-contain p-3 focus-visible:outline-2 focus-visible:outline-m3e-primary',
        )}
      >
        <div
          data-settings-preview="body"
          data-writing-mode={isVertical ? 'vertical-rl' : undefined}
          dir="ltr"
          className={cn(
            getFontFamilyClass(settings.fontFamily),
            isVertical ? 'reader-content--vertical h-48' : 'mx-auto break-words',
            isPaginated &&
              !isVertical &&
              'columns-2 gap-3 [column-rule:1px_solid_var(--theme-border)]',
          )}
          style={showWidth ? { maxWidth: `${widthRatio * 100}%` } : undefined}
        >
          <p className="mb-2 font-mono text-[11px] font-semibold text-m3e-on-surface-variant">
            Chapter 01
          </p>
          {SAMPLE_PARAGRAPHS.map((paragraph, index) => {
            const text = settings.cjkCornerQuotes ? convertCornerQuotes(paragraph) : paragraph;
            return (
              <p
                key={paragraph}
                data-settings-preview="paragraph"
                style={
                  index === 0
                    ? paragraphStyle
                    : { ...paragraphStyle, marginBlockStart: `${settings.paragraphSpacing}rem` }
                }
              >
                {convert(applyTextRules(text, settings.textReplaceRules))}
              </p>
            );
          })}
        </div>
      </div>
      {showWidth ? (
        <div className="space-y-1.5 text-xs text-m3e-on-surface-variant">
          <div aria-hidden="true" className="h-1 w-full rounded-full bg-m3e-container-highest">
            <div
              className="mx-auto h-full rounded-full bg-m3e-primary"
              style={{ width: `${widthRatio * 100}%` }}
            />
          </div>
          <p className="flex flex-wrap justify-between gap-1">
            <span>版宽按比例预览</span>
            <span className="font-mono tabular-nums">
              {settings.maxWidth >= 1400 ? '100% 全宽' : `${settings.maxWidth} px`}
            </span>
          </p>
        </div>
      ) : null}
    </>
  );
}

function AppearanceSample({ settings }: Pick<SettingsPreviewProps, 'settings'>) {
  return (
    <>
      <div className={cn(PAPER_CLASS, `theme-${settings.theme}`, 'space-y-3 p-3')}>
        <div>
          <p className="font-serif text-base">窗边的书 · Chapter 01</p>
          <p className="mt-1 text-xs text-m3e-on-surface-variant">晨光照在纸上，字迹比昨夜清楚。</p>
        </div>
        <pre
          aria-label="代码块预览"
          tabIndex={0}
          className="overflow-x-auto rounded-m3e-sm bg-[var(--theme-surface)] p-2 font-mono text-[11px] leading-6 focus-visible:outline-2 focus-visible:outline-m3e-primary"
        >
          <code>
            {CODE_SAMPLE.map((line, index) => (
              <span key={line} className="block">
                {settings.showCodeLineNumbers ? (
                  <span
                    aria-hidden="true"
                    data-preview-line-number
                    className="mr-2 inline-block w-3 text-m3e-on-surface-variant"
                  >
                    {index + 1}
                  </span>
                ) : null}
                {line}
              </span>
            ))}
          </code>
        </pre>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-m3e-sm bg-m3e-container-low px-3 py-2">
        <span className="text-xs text-m3e-on-surface-variant">界面强调色</span>
        <span
          className={m3eButton({ variant: 'filled', size: 'sm', className: 'pointer-events-none' })}
        >
          当前配色
        </span>
      </div>
    </>
  );
}

function FocusSample({ settings }: Pick<SettingsPreviewProps, 'settings'>) {
  const [position, setPosition] = useState(50);
  const rulerOn = settings.focusRulerEnabled ?? false;
  const sound = settings.ambientSoundType ?? 'off';
  const height = settings.focusRulerHeight ?? DEFAULT_SETTINGS.focusRulerHeight ?? 48;
  const opacity = settings.focusRulerDimOpacity ?? DEFAULT_SETTINGS.focusRulerDimOpacity ?? 0.35;
  const volume = settings.ambientSoundVolume ?? DEFAULT_SETTINGS.ambientSoundVolume ?? 0.25;
  const content: ReactNode[] = [];
  let last = 0;
  if (settings.bionicEmphasisEnabled) {
    for (const { start, end } of wordPrefixes(FOCUS_SAMPLE)) {
      content.push(
        FOCUS_SAMPLE.slice(last, start),
        <strong key={start}>{FOCUS_SAMPLE.slice(start, end)}</strong>,
      );
      last = end;
    }
  }
  content.push(FOCUS_SAMPLE.slice(last));

  return (
    <>
      <div
        className={cn(
          PAPER_CLASS,
          `theme-${settings.theme}`,
          'workbench-ruler relative overflow-hidden px-4 py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary',
        )}
        data-focus-preview
        role="region"
        aria-label="专注样文"
        tabIndex={rulerOn ? 0 : undefined}
        style={
          {
            '--focus-ruler-height': `${height}px`,
            '--focus-ruler-opacity': opacity,
            '--focus-ruler-position': `${position}%`,
          } as CSSProperties
        }
        onPointerMove={event => {
          if (!rulerOn) return;
          const { top, height } = event.currentTarget.getBoundingClientRect();
          if (height > 0)
            setPosition(Math.max(0, Math.min(100, ((event.clientY - top) / height) * 100)));
        }}
        onKeyDown={event => {
          if (!rulerOn || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
          event.preventDefault();
          setPosition(value =>
            Math.max(0, Math.min(100, value + (event.key === 'ArrowUp' ? -8 : 8))),
          );
        }}
      >
        <p className="font-serif text-base leading-loose">{content}</p>
        {rulerOn ? (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <div className="focus-ruler-mask focus-ruler-mask-top" />
            <div className="focus-ruler-mask focus-ruler-mask-bottom" />
          </div>
        ) : null}
      </div>
      {sound !== 'off' ? (
        <p className="inline-flex items-center gap-1.5 rounded-full bg-m3e-secondary-container px-2.5 py-1 text-xs tabular-nums text-m3e-on-secondary-container">
          <AudioLines aria-hidden="true" className="size-3.5" />
          {SOUND_LABELS[sound]} · {Math.round(volume * 100)}%
        </p>
      ) : null}
    </>
  );
}
