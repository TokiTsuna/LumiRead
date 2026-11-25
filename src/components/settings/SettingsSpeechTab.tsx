import React, { useContext, useId } from 'react';
import { Play, Square } from 'lucide-react';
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
    else tts?.speakSample('欢迎使用 LumiRead，瑞士极简风格双引擎桌面阅读器。', settings);
  };

  // Group voices by Chinese / English / Other
  const zhVoices = systemVoices.filter(v => v.lang.startsWith('zh'));
  const enVoices = systemVoices.filter(v => v.lang.startsWith('en'));
  const otherVoices = systemVoices.filter(
    v => !v.lang.startsWith('zh') && !v.lang.startsWith('en'),
  );

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Voice Selector */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label
            htmlFor={voiceSelectId}
            className="text-[11px] font-mono font-bold text-current/90 uppercase tracking-wider"
          >
            // 系统语音引擎选择 (VOICE ENGINE)
          </label>
          <span className="text-[10px] text-current/80">
            检测到 {systemVoices.length} 个系统发音人
          </span>
        </div>

        <div className="relative">
          <select
            id={voiceSelectId}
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
          <SettingSlider
            label="朗读语速 (Playback Rate)"
            value={settings.ttsRate}
            min={0.5}
            max={2.5}
            step={0.1}
            onChange={value => onUpdateSettings({ ttsRate: value })}
            formatValue={value => `${value}x`}
          />

          {/* Quick Speed Pills */}
          <div className="flex items-center gap-1.5 pt-1">
            {[0.75, 1.0, 1.25, 1.5, 2.0].map(r => (
              <button
                key={r}
                type="button"
                aria-pressed={settings.ttsRate === r}
                onClick={() => onUpdateSettings({ ttsRate: r })}
                className={`flex-1 py-1 rounded-none border text-[10px] font-mono font-bold transition-all cursor-pointer ${
                  settings.ttsRate === r
                    ? 'bg-swiss-red text-white border-swiss-red'
                    : 'bg-current/10 border-current/20 text-current/80 hover:text-current hover:bg-current/15'
                }`}
              >
                {r}x
              </button>
            ))}
          </div>
        </div>

        {/* Pitch Slider */}
        <div className="pt-2 border-t border-current/20">
          <SettingSlider
            label="声音音调 (Voice Pitch)"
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
      <div className="p-4 rounded-none bg-current/10 border border-current/20 flex items-center justify-between">
        <div>
          <div className="font-bold text-xs text-current">试听发音效果</div>
          <div className="text-[10px] text-current/90">
            使用当前选择的发音人与语速播放一段测试文本
          </div>
        </div>

        <button
          type="button"
          onClick={onTestTts}
          className="flex items-center gap-2 px-4 py-2 rounded-none bg-swiss-red hover:bg-swiss-red/90 text-white font-medium text-xs shadow-none transition-all cursor-pointer "
        >
          {isPlaying ? (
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
  );
}
