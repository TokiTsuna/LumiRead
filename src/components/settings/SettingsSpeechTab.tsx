import { useContext, useId, type CSSProperties, type ReactNode } from 'react';
import { Play, Square } from 'lucide-react';
import { SettingsCard } from '@/components/settings/SettingsCard';
import { SettingSlider } from '@/components/settings/SettingSlider';
import { cn, m3eButton } from '@/components/ui/m3e';
import { TTSStoreContext, TTSProvider } from '@/contexts/TTSContext';
import { useTtsActions, useTtsSelector, useTtsVoices } from '@/hooks/useTTS';
import { DEFAULT_SETTINGS } from '@/services/storage';
import type { ReaderSettings } from '@/types/reader';

interface SettingsSpeechTabProps {
  settings: ReaderSettings;
  onUpdateSettings: (settings: Partial<ReaderSettings>) => void;
  isOpen: boolean;
  previewId: string;
  previewExpanded: boolean;
}

const SAMPLE_TEXT = '欢迎使用 LumiRead，现代化双引擎离线桌面阅读器。';
const SAMPLE_WORDS = Array.from(
  new Intl.Segmenter('zh', { granularity: 'word' }).segment(SAMPLE_TEXT),
);
const WAVE_HEIGHTS = [26, 42, 57, 73, 51, 38, 24];
const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const VOICE_GROUPS = [
  { label: '中文语音', match: (lang: string) => lang.startsWith('zh') },
  { label: '英文语音', match: (lang: string) => lang.startsWith('en') },
  {
    label: '其他语言语音',
    match: (lang: string) => !lang.startsWith('zh') && !lang.startsWith('en'),
  },
];

export function SettingsSpeechTab(props: SettingsSpeechTabProps): ReactNode {
  const scope = useContext(TTSStoreContext);
  const actions = useTtsActions();
  const tab = <SpeechControls {...props} />;
  return scope || actions ? tab : <TTSProvider>{tab}</TTSProvider>;
}

function SpeechControls({
  settings,
  onUpdateSettings,
  isOpen,
  previewId,
  previewExpanded,
}: SettingsSpeechTabProps): ReactNode {
  const voiceSelectId = useId();
  const headingId = useId();
  const tts = useTtsActions();
  const systemVoices = useTtsVoices(isOpen);
  const playback = useTtsSelector(state => state.ttsState);
  const isSample = playback.currentText === SAMPLE_TEXT && playback.sampleOffset !== undefined;
  const active = isSample && (playback.isPlaying || playback.isPaused);
  const playing = active && !playback.isPaused;
  const spokenOffset = playback.sampleOffset ?? 0;
  const voice = systemVoices.find(item => item.name === settings.ttsVoice);
  const rate = settings.ttsRate;
  return (
    <>
      <div className="workbench-fields min-w-0 space-y-5">
        <SettingsCard
          title="系统发音人"
          headingAside={
            <span className="rounded-full bg-m3e-secondary-container px-2 py-1 text-[11px] tabular-nums text-m3e-on-secondary-container">
              检测到 {systemVoices.length} 个系统发音人
            </span>
          }
        >
          <div data-setting="ttsVoice" className="space-y-2">
            <label htmlFor={voiceSelectId} className="text-sm font-medium">
              系统发音人
            </label>
            <select
              id={voiceSelectId}
              value={voice?.name ?? ''}
              onChange={event =>
                onUpdateSettings({ ttsVoice: event.currentTarget.value || undefined })
              }
              className="workbench-voice-select w-full min-w-0 cursor-pointer rounded-m3e-sm border border-m3e-outline-variant bg-m3e-container-low px-3 py-2.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary"
            >
              <option value="">默认智能语音（优先中文和英文自然语音）</option>
              {VOICE_GROUPS.map(group => {
                const voices = systemVoices.filter(item => group.match(item.lang));
                return voices.length ? (
                  <optgroup key={group.label} label={group.label}>
                    {voices.map(item => (
                      <option key={item.voiceURI || item.name} value={item.name}>
                        {item.name} ({item.lang})
                      </option>
                    ))}
                  </optgroup>
                ) : null;
              })}
            </select>
          </div>
        </SettingsCard>
        <SettingsCard title="速度与音调">
          <div className="space-y-2">
            <SettingSlider
              target="ttsRate"
              label="朗读语速"
              value={rate}
              defaultValue={DEFAULT_SETTINGS.ttsRate}
              min={0.5}
              max={2.5}
              step={0.05}
              unit="x"
              onChange={ttsRate => onUpdateSettings({ ttsRate })}
            />
            <div role="group" aria-label="语速预设" className="flex flex-wrap items-center gap-1.5">
              {SPEEDS.map(speed => (
                <button
                  type="button"
                  key={speed}
                  aria-pressed={rate === speed}
                  onClick={() => onUpdateSettings({ ttsRate: speed })}
                  className={m3eButton({
                    variant: rate === speed ? 'tonal' : 'outlined',
                    size: 'sm',
                    className: 'h-[26px] min-h-0 px-2.5 font-mono tabular-nums',
                  })}
                >
                  {speed}x
                </button>
              ))}
            </div>
          </div>
          <div className="workbench-setting-divider">
            <SettingSlider
              target="ttsPitch"
              label="声音音调"
              value={settings.ttsPitch}
              defaultValue={DEFAULT_SETTINGS.ttsPitch}
              min={0.5}
              max={1.5}
              step={0.1}
              unit="x"
              ticks={['低沉 0.5x', '自然 1.0x', '清亮 1.5x']}
              onChange={ttsPitch => onUpdateSettings({ ttsPitch })}
            />
          </div>
        </SettingsCard>
      </div>
      <div
        id={previewId}
        className={cn('workbench-preview', !previewExpanded && 'workbench-preview-collapsed')}
      >
        <section aria-labelledby={headingId} className="workbench-card space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 id={headingId} className="text-sm font-semibold">
              实时试听台
            </h4>
            <span
              role="status"
              className="rounded-full bg-m3e-secondary-container px-2 py-1 text-[11px] tabular-nums text-m3e-on-secondary-container"
            >
              {playing ? `正在朗读 · ${rate}x` : active ? '已暂停' : '就绪'}
            </span>
          </div>
          <div className="rounded-m3e-md bg-m3e-container-low p-3">
            <div
              aria-hidden="true"
              className={cn(
                'flex h-14 items-center justify-center gap-2',
                playing && 'workbench-wave-playing',
              )}
            >
              {WAVE_HEIGHTS.map((height, index) => (
                <span
                  key={height}
                  className="workbench-wave-bar"
                  style={
                    {
                      height: `${height}%`,
                      '--wave-duration': `${(440 + index * 40) / rate}ms`,
                    } as CSSProperties
                  }
                />
              ))}
            </div>
            <p className="mt-2 text-center text-sm leading-relaxed">
              <span className="sr-only">{SAMPLE_TEXT}</span>
              <span aria-hidden="true">
                {SAMPLE_WORDS.map(word => (
                  <span
                    key={word.index}
                    data-sample-spoken={active && word.index <= spokenOffset ? '' : undefined}
                    className={cn(
                      active &&
                        word.index <= spokenOffset &&
                        'rounded-sm bg-m3e-primary-container text-m3e-on-primary-container',
                    )}
                  >
                    {word.segment}
                  </span>
                ))}
              </span>
            </p>
          </div>
          <p className="break-words text-xs text-m3e-on-surface-variant">
            {voice?.name || '默认智能语音'}
            <span className="block font-mono tabular-nums">
              语速 {rate}x · 音调 {settings.ttsPitch}x
            </span>
          </p>
          <button
            data-setting="speechPreview"
            type="button"
            onClick={() => {
              if (active) tts?.stop();
              else tts?.speakSample(SAMPLE_TEXT, settings);
            }}
            className={m3eButton({
              variant: active ? 'tonal' : 'filled',
              size: 'sm',
              className: 'w-full',
            })}
          >
            {active ? (
              <Square aria-hidden="true" className="size-3.5 fill-current" />
            ) : (
              <Play aria-hidden="true" className="size-3.5 fill-current" />
            )}
            {active ? '停止播放' : '测试发音'}
          </button>
          <p className="text-center text-xs text-m3e-on-surface-variant">
            使用当前选择的发音人与语速播放一段测试文本
          </p>
        </section>
      </div>
    </>
  );
}
