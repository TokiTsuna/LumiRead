import { useId, type CSSProperties } from 'react';
import { useScriptConverter } from '@/hooks/useScriptConverter';
import { cn } from '@/components/ui/m3e';
import { THEME_CONFIGS, type ReaderSettings } from '@/types/reader';
import { getFontFamilyClass } from '@/utils/typography';

interface SettingsPreviewProps {
  id: string;
  expanded: boolean;
  settings: ReaderSettings;
}

const SAMPLE_PARAGRAPHS = [
  '窗边的书翻到 Chapter 01。晨光照在纸上，字迹比昨夜清楚。',
  '街道渐渐有了声响。她读完这一段，才抬头看向窗外。',
];

export function SettingsPreview({ id, expanded, settings }: SettingsPreviewProps) {
  const titleId = useId();
  const convert = useScriptConverter(settings.scriptConversion);
  const theme = THEME_CONFIGS.find(theme => theme.id === settings.theme);
  const isVertical = settings.writingMode === 'vertical-rl';
  const showWidth = !isVertical && settings.readingMode === 'scroll';
  const fullWidth = settings.maxWidth >= 1400;
  const maxWidth = showWidth ? `${(settings.maxWidth / 1400) * 100}%` : undefined;
  const paragraphStyle: CSSProperties = {
    fontSize: `${settings.fontSize}px`,
    lineHeight: settings.lineHeight,
    letterSpacing: `${settings.letterSpacing}px`,
    textAlign: settings.textAlign,
  };
  const scriptLabel =
    settings.scriptConversion === 't2s'
      ? '转简体'
      : settings.scriptConversion === 's2t'
        ? '转繁体'
        : '';

  return (
    <section
      id={id}
      aria-labelledby={titleId}
      className={cn(
        'settings-preview min-h-0 min-w-0 flex-col gap-3 px-4 pb-4',
        expanded ? 'flex' : 'hidden',
      )}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h4 id={titleId} className="text-sm font-semibold">
          实时预览
        </h4>
        <span className="text-xs text-m3e-on-surface-variant">
          {isVertical ? '竖排' : '横排'}
          {scriptLabel ? ` · ${scriptLabel}` : ''}
        </span>
      </div>
      <div
        role="region"
        aria-label="样文"
        tabIndex={0}
        dir={isVertical ? 'rtl' : 'ltr'}
        className={cn(
          'settings-preview-page min-h-0 overflow-auto overscroll-contain rounded-m3e-lg border px-4 py-5 shadow-m3e-1',
          'focus-visible:outline-2 focus-visible:outline-m3e-primary',
          theme?.bg ?? 'bg-m3e-surface',
          theme?.text ?? 'text-m3e-on-surface',
          theme?.border ?? 'border-m3e-outline-variant',
        )}
      >
        <div
          data-settings-preview="body"
          data-writing-mode={isVertical ? 'vertical-rl' : undefined}
          dir="ltr"
          className={cn(
            getFontFamilyClass(settings.fontFamily),
            isVertical ? 'reader-content--vertical h-48 min-h-full' : 'mx-auto break-words',
          )}
          style={{ maxWidth }}
        >
          {SAMPLE_PARAGRAPHS.map((paragraph, index) => (
            <p
              key={paragraph}
              data-settings-preview="paragraph"
              style={
                index === 0
                  ? paragraphStyle
                  : { ...paragraphStyle, marginBlockStart: `${settings.paragraphSpacing}rem` }
              }
            >
              {convert(paragraph)}
            </p>
          ))}
        </div>
      </div>
      {showWidth ? (
        <p className="flex shrink-0 flex-wrap justify-between gap-x-3 text-xs text-m3e-on-surface-variant">
          <span>版宽按比例预览</span>
          <span className="font-mono tabular-nums">
            {fullWidth ? '100% 全宽' : `${settings.maxWidth} px`}
          </span>
        </p>
      ) : null}
    </section>
  );
}
