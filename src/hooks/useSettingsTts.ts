import { useCallback, useEffect, useState } from 'react';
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
 * Owns the Settings modal TTS integration: system voice loading and live TTS
 * playback state subscription while the modal is open.
 *
 * C-38: options are required. The old optional-options signature read the UI
 * context and threw *after* no hooks had run yet, leaving a conditional-hook
 * call site, and it also duplicated the settings→ttsService sync that
 * TTSProvider already performs globally. Settings → TTS synchronization is
 * owned by TTSContext; this hook stays focused on the modal-local UI data.
 */
export function useSettingsTts(options: UseSettingsTtsOptions): UseSettingsTtsResult {
  // `settings` remains part of the call contract (the modal owns the values and
  // TTSProvider applies them globally); only the open/closed gate is local.
  const { isOpen } = options;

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

  return {
    voices: systemVoices,
    ttsState,
    loadVoices,
  };
}
