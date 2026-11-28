import { useContext, useEffect, useEffectEvent } from 'react';
import { TTSContext, TTSStoreContext } from '@/contexts/TTSContext';
import { UIContext, UIStoreContext } from '@/contexts/UIContext';
import { useUISelector } from '@/hooks/useUI';

export const GAMEPAD_INITIAL_DELAY_MS = 220;
export const GAMEPAD_REPEAT_INTERVAL_MS = 140;
export const GAMEPAD_BUTTON_THRESHOLD = 0.5;
export const GAMEPAD_AXIS_THRESHOLD = 0.75;

export interface UseGamepadNavigationOptions {
  now?: () => number;
}

type GamepadAction = 'prev' | 'next' | 'tts' | 'zen';

interface HoldState {
  held: boolean;
  lastTriggeredAt: number;
  nextRepeatAt: number;
}

const ALL_ACTIONS: readonly GamepadAction[] = ['prev', 'next', 'tts', 'zen'];
const REPEATABLE_ACTIONS = new Set<GamepadAction>(['prev', 'next']);

function isButtonPressed(button?: GamepadButton): boolean {
  return Boolean(button && (button.pressed || button.value > GAMEPAD_BUTTON_THRESHOLD));
}

function readGamepads(): (Gamepad | null)[] {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
  try {
    return Array.from(navigator.getGamepads() ?? []);
  } catch {
    return [];
  }
}

function getConnectedGamepads(excludeIndex?: number): Gamepad[] {
  return readGamepads().filter(
    (pad): pad is Gamepad => pad !== null && pad.connected !== false && pad.index !== excludeIndex,
  );
}

function readPadActions(pads: readonly Gamepad[]): Record<GamepadAction, boolean> {
  const active: Record<GamepadAction, boolean> = {
    prev: false,
    next: false,
    tts: false,
    zen: false,
  };
  for (const pad of pads) {
    const buttons = pad.buttons ?? [];
    const axisX = pad.axes?.[0] ?? 0;
    if (
      isButtonPressed(buttons[14]) ||
      isButtonPressed(buttons[4]) ||
      axisX <= -GAMEPAD_AXIS_THRESHOLD
    ) {
      active.prev = true;
    }
    if (
      isButtonPressed(buttons[15]) ||
      isButtonPressed(buttons[0]) ||
      isButtonPressed(buttons[5]) ||
      axisX >= GAMEPAD_AXIS_THRESHOLD
    ) {
      active.next = true;
    }
    if (isButtonPressed(buttons[3])) {
      active.tts = true;
    }
    if (isButtonPressed(buttons[9])) {
      active.zen = true;
    }
  }
  return active;
}

export function useGamepadNavigation(options?: UseGamepadNavigationOptions): void {
  const ui = useContext(UIStoreContext);
  const tts = useContext(TTSStoreContext);
  const legacyUI = useContext(UIContext);
  const legacyTts = useContext(TTSContext);
  const enabled = useUISelector(state => state.settings.enableGamepad ?? true, undefined, true);

  const getNow = useEffectEvent(() => (options?.now ?? Date.now)());

  const canRespond = useEffectEvent((): boolean => {
    if (typeof document === 'undefined' || document.hidden || !document.hasFocus()) return false;
    const uiState = ui?.store.getState() ?? legacyUI;
    return Boolean(uiState && !uiState.isAnyModalOpen && !uiState.isBossVeilOpen);
  });

  const dispatchAction = useEffectEvent((action: GamepadAction) => {
    const uiActions = ui?.actions ?? legacyUI;
    if (!uiActions) return;
    if (action === 'prev' || action === 'next') {
      const viewport = uiActions.getViewport();
      if (!viewport) return;
      if (viewport.readingMode === 'paginated') {
        uiActions.navigatePage(action);
      } else {
        viewport.scrollByViewport(action, true);
      }
      return;
    }
    if (action === 'tts') {
      const ttsState = tts?.store.getState().ttsState ?? legacyTts?.ttsState;
      const ttsActions = tts?.actions ?? legacyTts;
      if (ttsState?.isPlaying) ttsActions?.togglePlayPause();
      else ttsActions?.toggleTts();
      return;
    }
    if (uiActions.toggleZenMode) uiActions.toggleZenMode();
    else uiActions.toggleFullscreen?.();
  });

  useEffect(() => {
    if (
      !enabled ||
      typeof window === 'undefined' ||
      typeof document === 'undefined' ||
      typeof navigator === 'undefined' ||
      typeof navigator.getGamepads !== 'function'
    ) {
      return;
    }

    const holdStates = new Map<GamepadAction, HoldState>();
    let rafId: number | null = null;
    let disposed = false;

    const processPads = (pads: readonly Gamepad[], timestamp: number) => {
      const active = readPadActions(pads);
      for (const action of ALL_ACTIONS) {
        const pressed = active[action];
        let state = holdStates.get(action);
        if (!state) {
          if (!pressed) continue;
          state = {
            held: false,
            lastTriggeredAt: timestamp - GAMEPAD_INITIAL_DELAY_MS,
            nextRepeatAt: timestamp,
          };
          holdStates.set(action, state);
        } else if (timestamp < state.lastTriggeredAt) {
          state.lastTriggeredAt = timestamp - GAMEPAD_INITIAL_DELAY_MS;
          state.nextRepeatAt = timestamp;
        }

        if (!pressed) {
          state.held = false;
          continue;
        }

        if (!state.held) {
          state.held = true;
          if (timestamp - state.lastTriggeredAt >= GAMEPAD_INITIAL_DELAY_MS) {
            dispatchAction(action);
            state.lastTriggeredAt = timestamp;
            state.nextRepeatAt = timestamp + GAMEPAD_INITIAL_DELAY_MS;
          } else {
            state.nextRepeatAt = state.lastTriggeredAt + GAMEPAD_INITIAL_DELAY_MS;
          }
        } else if (REPEATABLE_ACTIONS.has(action) && timestamp >= state.nextRepeatAt) {
          dispatchAction(action);
          state.lastTriggeredAt = timestamp;
          state.nextRepeatAt = timestamp + GAMEPAD_REPEAT_INTERVAL_MS;
        }
      }
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      holdStates.clear();
    };

    const tick = () => {
      rafId = null;
      if (disposed) return;
      const connected = getConnectedGamepads();
      if (connected.length === 0) {
        holdStates.clear();
        return;
      }
      if (!canRespond()) {
        holdStates.clear();
      } else {
        processPads(connected, getNow());
      }
      if (!disposed && !document.hidden) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const startLoop = () => {
      if (disposed || rafId !== null || document.hidden) return;
      rafId = window.requestAnimationFrame(tick);
    };

    const handleConnected = () => {
      startLoop();
    };

    const handleDisconnected = (event: Event) => {
      const disconnectedIndex = (event as Partial<GamepadEvent>).gamepad?.index;
      if (getConnectedGamepads(disconnectedIndex).length === 0) {
        stopLoop();
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) stopLoop();
      else if (getConnectedGamepads().length > 0) startLoop();
    };

    window.addEventListener('gamepadconnected', handleConnected);
    window.addEventListener('gamepaddisconnected', handleDisconnected);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    if (!document.hidden && getConnectedGamepads().length > 0) {
      startLoop();
    }

    return () => {
      disposed = true;
      window.removeEventListener('gamepadconnected', handleConnected);
      window.removeEventListener('gamepaddisconnected', handleDisconnected);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      stopLoop();
    };
  }, [enabled]);
}
