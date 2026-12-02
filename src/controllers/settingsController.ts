import { isEqualSettings, readerSettingsSchema } from '@/schemas/reader';
import { DEFAULT_SETTINGS, StorageService } from '@/services/storage';
import type { ReaderSettings, ThemeMode } from '@/types/reader';
import { showToast } from '@/utils/toastBus';
import { settingsWriteQueue } from '@/utils/writeQueue';

const THEME_CYCLE_ORDER = readerSettingsSchema.shape.theme.options;
const SETTINGS_SAVE_DEBOUNCE_MS = 250;

export function nextThemeInCycle(current: ThemeMode): ThemeMode {
  return THEME_CYCLE_ORDER[(THEME_CYCLE_ORDER.indexOf(current) + 1) % THEME_CYCLE_ORDER.length];
}

interface SettingsController {
  load(signal: AbortSignal): Promise<void>;
  flush(): void;
  prepareForBackupRestore(): () => void;
  refreshAfterBackupRestore(): Promise<void>;
  updateSettings(partial: Partial<ReaderSettings>): void;
  resetSettings(): void;
  cycleTheme(): void;
}

export function createSettingsController(
  getSettings: () => ReaderSettings,
  setSettings: (settings: ReaderSettings) => void,
  onSaved?: () => void,
): SettingsController {
  let loadStatus: 'pending' | 'ok' | 'error' = 'pending';
  let pendingPatch: Partial<ReaderSettings> | undefined;
  let pendingSettings: ReaderSettings | undefined;
  let lastPersisted = DEFAULT_SETTINGS;
  let lastSubmitted = DEFAULT_SETTINGS;
  let settingsWriteVersion = 0;
  let loadRevision = 0;
  let restoringBackup = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function clearTimer(): void {
    clearTimeout(timer);
    timer = undefined;
  }

  function submit(snapshot: ReaderSettings): void {
    const version = ++settingsWriteVersion;
    lastSubmitted = snapshot;
    const staged = StorageService.stagePendingSettings(snapshot);
    void settingsWriteQueue
      .run(signal => StorageService.saveSettings(snapshot, signal))
      .then(() => {
        lastPersisted = snapshot;
        if (version !== settingsWriteVersion) return;
        if (staged) StorageService.clearPendingSettings(snapshot, staged);
        if (pendingSettings && isEqualSettings(pendingSettings, snapshot)) {
          pendingSettings = undefined;
        }
        if (isEqualSettings(snapshot, getSettings())) onSaved?.();
      })
      .catch(error => {
        if (version === settingsWriteVersion) {
          lastSubmitted = lastPersisted;
          showToast('设置保存失败，请稍后重试');
        }
        console.error('Failed to save settings:', error);
      });
  }

  function schedule(next: ReaderSettings): void {
    clearTimer();
    pendingSettings =
      isEqualSettings(next, lastSubmitted) && isEqualSettings(next, lastPersisted)
        ? undefined
        : next;
    if (!restoringBackup && !isEqualSettings(next, lastSubmitted)) {
      timer = setTimeout(() => submit(next), SETTINGS_SAVE_DEBOUNCE_MS);
    }
  }

  function applySettings(next: ReaderSettings, partial: Partial<ReaderSettings>): void {
    if (loadStatus === 'pending') pendingPatch = { ...pendingPatch, ...partial };
    if (loadStatus === 'ok') schedule(next);
    if (!isEqualSettings(getSettings(), next)) setSettings(next);
  }

  function updateSettings(partial: Partial<ReaderSettings>): void {
    applySettings({ ...getSettings(), ...partial }, partial);
  }

  function reportReadFailure(): void {
    loadStatus = 'error';
    showToast('设置读取失败，本次修改可能不会保存');
  }

  function flush(): void {
    if (restoringBackup) return;
    clearTimer();
    if (loadStatus === 'pending' && pendingPatch) {
      StorageService.stagePendingSettings({
        ...StorageService.getPendingSettings(),
        ...pendingPatch,
      });
    }
    if (pendingSettings && !isEqualSettings(pendingSettings, lastSubmitted))
      submit(pendingSettings);
  }

  return {
    async load(signal) {
      const revision = ++loadRevision;
      try {
        const result = await StorageService.getSettingsResult();
        if (signal.aborted || revision !== loadRevision) return;
        if (result.status === 'error') {
          reportReadFailure();
          return;
        }
        const loaded = result.status === 'ok' ? result.settings : DEFAULT_SETTINGS;
        const recovered = StorageService.getPendingSettings();
        const merged = { ...loaded, ...recovered, ...pendingPatch };
        pendingPatch = undefined;
        lastPersisted = lastSubmitted = loaded;
        loadStatus = 'ok';
        schedule(merged);
        if (recovered) {
          const staged = StorageService.stagePendingSettings(merged);
          if (!pendingSettings && staged) StorageService.clearPendingSettings(merged, staged);
        }
        if (!isEqualSettings(getSettings(), merged)) setSettings(merged);
      } catch (error) {
        if (signal.aborted || revision !== loadRevision) return;
        console.error('Failed to load settings:', error);
        reportReadFailure();
      }
    },
    flush,
    prepareForBackupRestore() {
      flush();
      restoringBackup = true;
      return () => {
        restoringBackup = false;
        if (loadStatus === 'ok' && pendingSettings) schedule(pendingSettings);
      };
    },
    async refreshAfterBackupRestore() {
      loadRevision++;
      clearTimer();
      pendingPatch = undefined;
      pendingSettings = undefined;
      StorageService.discardPendingSettings();
      const result = await StorageService.getSettingsResult();
      if (result.status === 'error') {
        reportReadFailure();
        throw result.error;
      }
      loadStatus = 'ok';
      lastPersisted = lastSubmitted = result.settings;
      if (!isEqualSettings(getSettings(), result.settings)) setSettings(result.settings);
    },
    updateSettings,
    resetSettings: () =>
      applySettings(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, ttsVoice: undefined }),
    cycleTheme: () => updateSettings({ theme: nextThemeInCycle(getSettings().theme) }),
  };
}
