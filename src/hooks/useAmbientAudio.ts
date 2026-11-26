import { useEffect } from 'react';
import type { UIState } from '@/contexts/UIContext';
import { createAmbientAudio } from '@/services/ambientAudio';
import { DEFAULT_SETTINGS } from '@/services/storage';
import type { Store } from '@/state/createStore';

const DEFAULT_VOLUME = DEFAULT_SETTINGS.ambientSoundVolume ?? 0.25;

export function useAmbientAudio(store: Store<UIState>): void {
  useEffect(() => {
    if (typeof window.AudioContext !== 'function') return;
    const playback = createAmbientAudio();
    let activated = window.navigator.userActivation?.hasBeenActive ?? false;
    let settings = store.getState().settings;

    const sync = () => {
      const { ambientSoundType = 'off', ambientSoundVolume = DEFAULT_VOLUME } = settings;
      if (ambientSoundType === 'off' || activated || window.navigator.userActivation?.isActive) {
        playback.setSound(ambientSoundType, ambientSoundVolume);
      }
    };
    const unsubscribe = store.subscribe(() => {
      const next = store.getState().settings;
      const changed =
        next.ambientSoundType !== settings.ambientSoundType ||
        next.ambientSoundVolume !== settings.ambientSoundVolume;
      settings = next;
      if (changed) sync();
    });
    const activate = (event: Event) => {
      if (!event.isTrusted) return;
      activated = true;
      sync();
    };
    const closePage = () => {
      activated = false;
      playback.stop();
    };

    // Restored settings may arrive before Chromium permits playback.
    sync();
    window.addEventListener('pointerup', activate, true);
    window.addEventListener('keydown', activate, true);
    window.addEventListener('click', activate, true);
    window.addEventListener('beforeunload', closePage);
    window.addEventListener('pagehide', closePage);
    return () => {
      unsubscribe();
      window.removeEventListener('pointerup', activate, true);
      window.removeEventListener('keydown', activate, true);
      window.removeEventListener('click', activate, true);
      window.removeEventListener('beforeunload', closePage);
      window.removeEventListener('pagehide', closePage);
      playback.stop();
    };
  }, [store]);
}
