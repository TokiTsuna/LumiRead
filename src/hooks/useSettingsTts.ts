import { useCallback, useState, useSyncExternalStore } from 'react';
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

function createVoiceStore() {
  let voices: SpeechSynthesisVoice[] = [];
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => voices,
    loadVoices: () => {
      const available = ttsService.getVoices();
      if (available.length === 0) return;
      voices = available;
      listeners.forEach(notify => notify());
    },
    subscribe: (notify: () => void) => {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
  };
}

const subscribePlayback = (notify: () => void) => ttsService.subscribe(notify);
const getPlaybackSnapshot = () => ttsService.getState();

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

  const [voiceStore] = useState(createVoiceStore);
  const subscribeVoices = useCallback(
    (notify: () => void) => {
      if (!isOpen) return () => {};
      const unsubscribe = voiceStore.subscribe(notify);
      const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
      const loadVoices = voiceStore.loadVoices;
      let removeListener = () => {};
      if (synth?.addEventListener) {
        synth.addEventListener('voiceschanged', loadVoices);
        removeListener = () => synth.removeEventListener('voiceschanged', loadVoices);
      } else if (synth) {
        const previous = synth.onvoiceschanged;
        synth.onvoiceschanged = loadVoices;
        removeListener = () => {
          synth.onvoiceschanged = previous;
        };
      }
      // Read after subscribing so a voice change between mounting and subscription is not lost.
      loadVoices();
      return () => {
        removeListener();
        unsubscribe();
      };
    },
    [isOpen, voiceStore],
  );
  const systemVoices = useSyncExternalStore(
    subscribeVoices,
    voiceStore.getSnapshot,
    voiceStore.getSnapshot,
  );
  const ttsState = useSyncExternalStore(
    subscribePlayback,
    getPlaybackSnapshot,
    getPlaybackSnapshot,
  );

  return {
    voices: systemVoices,
    ttsState,
    loadVoices: voiceStore.loadVoices,
  };
}
