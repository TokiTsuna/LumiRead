import { useCallback, useContext, useEffect, useState } from 'react';
import { UIContext } from '../contexts/UIContext';
import { ReaderSettings } from '../types/reader';
import { ttsService, TtsState } from '../services/tts';

export interface UseSettingsTtsOptions {
  settings: ReaderSettings;
  isOpen: boolean;
}

export interface UseSettingsTtsResult {
  voices: SpeechSynthesisVoice[];
  ttsState: TtsState;
  loadVoices(): void;
}

/**
 * useSettingsTts
 *
 * Owns the Settings modal TTS integration: system voice loading, live TTS
 * playback state subscription, and synchronizing the current reader settings
 * (voice/rate/pitch) into ttsService while the modal is open.
 *
 * When called without options it uses the UI context; callers that support
 * controlled props may pass explicit settings/isOpen values instead.
 */
export function useSettingsTts(options?: UseSettingsTtsOptions): UseSettingsTtsResult {
  const ui = useContext(UIContext);
  const isOpen = options?.isOpen ?? ui?.isSettingsOpen ?? false;
  const settings = options?.settings ?? ui?.settings;

  if (!settings) {
    throw new Error('useSettingsTts requires settings or a UIProvider');
  }

  const [systemVoices, setSystemVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [ttsState, setTtsState] = useState<TtsState>(ttsService.getState());

  // Subscribe to real-time TTS playback state
  useEffect(() => {
    return ttsService.subscribe(setTtsState);
  }, []);

  // Load available system TTS voices with listener cleanup
  const loadVoices = useCallback(() => {
    const voices = ttsService.getVoices();
    if (voices && voices.length > 0) {
      setSystemVoices(voices);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;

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
  }, [isOpen, loadVoices]);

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

  return {
    voices: systemVoices,
    ttsState,
    loadVoices,
  };
}
