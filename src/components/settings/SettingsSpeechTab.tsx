import React, { useContext, useId } from 'react';
import { Play, Square } from 'lucide-react';
import { cn, m3eButton } from '@/components/ui/m3e';
import { ReaderSettings } from '../../types/reader';
import { TTSStoreContext, TTSProvider } from '@/contexts/TTSContext';
import { useTtsActions, useTtsSelector, useTtsVoices } from '@/hooks/useTTS';
import { SettingSlider } from './SettingSlider';

export interface SettingsSpeechTabProps {
  settings: ReaderSettings;
  onUpdateSettings: (settings: Partial<ReaderSettings>) => void;
  isOpen: boolean;
}

export function SettingsSpeechTab(props: SettingsSpeechTabProps): React.ReactNode {
  const scope = useContext(TTSStoreContext);
  const actions = useTtsActions();
  const tab = <SpeechControls {...props} />;
  return scope || actions ? tab : <TTSProvider>{tab}</TTSProvider>;
}

function SpeechControls({
  settings,
  onUpdateSettings,
  isOpen,
}: SettingsSpeechTabProps): React.ReactNode {
  const voiceSelectId = useId();
  const tts = useTtsActions();
  const systemVoices = useTtsVoices(isOpen);
  const isPlaying = useTtsSelector(state => state.ttsState.isPlaying, undefined, false);
  const onTestTts = () => {
    if (isPlaying) tts?.stop();
    else tts?.speakSample('欢迎使用 LumiRead，现代化双引擎离线桌面阅读器。', settings);
  };

  // Group voices by Chinese / English / Other
  const zhVoices = systemVoices.filter(v => v.lang.startsWith('zh'));
  const enVoices = systemVoices.filter(v => v.lang.startsWith('en'));
  const otherVoices = systemVoices.filter(
    v => !v.lang.startsWith('zh') && !v.lang.startsWith('en'),
  );

  return (
    <div className="space-y-5">
      {/* Voice Selector */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={voiceSelectId} className="text-sm font-semibold text-m3e-on-surface">
            系统发音人
          </label>
          <span className="text-xs text-m3e-on-surface-variant">
            检测到 {systemVoices.length} 个系统发音人
          </span>
        </div>

        <div className="relative">
          <select
            id={voiceSelectId}
            value={settings.ttsVoice || ''}
            onChange={e => onUpdateSettings({ ttsVoice: e.target.value })}
            className="w-full cursor-pointer rounded-m3e-md border border-m3e-outline-variant/75 bg-m3e-container-lowest px-3.5 py-2.5 text-xs text-m3e-on-surface focus-visible:outline-2 focus-visible:outline-m3e-primary [color-scheme:light_dark]"
          >
            <option value="">默认智能语音（优先中文和英文自然语音）</option>

            {zhVoices.length > 0 && (
              <optgroup label="中文语音">
                {zhVoices.map(v => (
                  <option key={v.name} value={v.name}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </optgroup>
            )}

            {enVoices.length > 0 && (
              <optgroup label="英文语音">
                {enVoices.map(v => (
                  <option key={v.name} value={v.name}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </optgroup>
            )}

            {otherVoices.length > 0 && (
              <optgroup label="其他语言语音">
                {otherVoices.map(v => (
                  <option key={v.name} value={v.name}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
      </div>

      {/* TTS Speed & Pitch */}
      <div className="space-y-4 border-t border-m3e-outline-variant/60 pt-4">
        <h4 className="text-sm font-semibold text-m3e-on-surface">速度与音调</h4>

        {/* Rate Slider */}
        <div className="space-y-3">
          <SettingSlider
            label="朗读语速"
            value={settings.ttsRate}
            min={0.5}
            max={2.5}
            step={0.1}
            onChange={value => onUpdateSettings({ ttsRate: value })}
            formatValue={value => `${value}x`}
          />

          {/* Quick Speed Pills */}
          <div className="flex items-center gap-1 rounded-full border border-m3e-outline-variant/60 bg-m3e-container-default p-1">
            {[0.75, 1.0, 1.25, 1.5, 2.0].map(r => (
              <button
                key={r}
                type="button"
                aria-pressed={settings.ttsRate === r}
                onClick={() => onUpdateSettings({ ttsRate: r })}
                className={cn(
                  'flex-1 py-1.5 rounded-full text-[10px] font-mono font-semibold transition-[background-color,color,box-shadow,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-95 cursor-pointer',
                  settings.ttsRate === r
                    ? 'bg-m3e-primary-container text-m3e-on-primary-container shadow-m3e-1'
                    : 'text-m3e-on-surface-variant hover:text-m3e-on-surface hover:bg-m3e-state-hover',
                )}
              >
                {r}x
              </button>
            ))}
          </div>
        </div>

        {/* Pitch Slider */}
        <div className="pt-4 border-t border-m3e-outline-variant/45">
          <SettingSlider
            label="声音音调"
            value={settings.ttsPitch}
            min={0.5}
            max={1.5}
            step={0.1}
            onChange={value => onUpdateSettings({ ttsPitch: value })}
            formatValue={value => `${value}x`}
          />
        </div>
      </div>

      {/* Interactive Audio Test Button */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-m3e-outline-variant/60 pt-4">
        <div>
          <div className="font-bold text-xs text-m3e-on-surface">试听发音效果</div>
          <div className="text-xs text-m3e-on-surface-variant">
            使用当前选择的发音人与语速播放一段测试文本
          </div>
        </div>

        <button
          type="button"
          onClick={onTestTts}
          className={m3eButton({ variant: isPlaying ? 'tonal' : 'filled', size: 'sm' })}
        >
          {isPlaying ? (
            <>
              <Square aria-hidden="true" className="w-3.5 h-3.5 fill-current" />
              <span>停止播放</span>
            </>
          ) : (
            <>
              <Play aria-hidden="true" className="w-3.5 h-3.5 fill-current" />
              <span>测试发音</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
