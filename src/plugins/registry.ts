import type { ComponentType } from 'react';
import { createStore, useStoreSelector, type Store } from '@/state/createStore';
import type {
  PluginCapability,
  PluginPermissionManifest,
  PluginRequest,
  PluginResponse,
  PluginResult,
} from '../../shared/pluginManifest';
import type {
  PluginConfig,
  PluginDispatchResponse,
  PluginPolicySnapshot,
  PluginPushItem,
  SecretMeta,
} from '../../shared/pluginPolicyContract';
import type { TextSelectionData } from '@/types/reader';

export type PluginDisposer = () => void | Promise<void>;
export type PluginAvailability =
  'disabled' | 'consent-required' | 'credential-required' | 'available' | 'unsupported';

export interface PluginSettingsPanelProps {
  readonly availability: PluginAvailability;
  readonly credentialStatus: SecretMeta['status'];
  readonly config: Readonly<Record<string, string | number | boolean>>;
  readonly openCredentialDialog: (slotId: string) => Promise<PluginResult<void>>;
}

export interface PluginAction {
  readonly id: string;
  readonly label: string;
  readonly operationId: string;
  readonly config?: PluginConfig;
  readonly SelectionPanel?: ComponentType<PluginSelectionProps>;
  readonly request?: (
    input: PluginRequest['input'],
    signal?: AbortSignal,
  ) => Promise<PluginResult<PluginResponse>>;
  readonly push?: (
    items: readonly PluginPushItem[],
  ) => Promise<PluginResult<PluginDispatchResponse>>;
}

export interface PluginSelectionProps {
  readonly selection: TextSelectionData;
  readonly anchor: HTMLElement;
  readonly onClose: () => void;
  readonly onSave: (note: string) => Promise<boolean | void> | boolean | void;
}

export interface PluginSlots {
  readonly selectionActions: PluginAction;
  readonly inspectorPanels: {
    readonly id: string;
    readonly label: string;
    readonly Panel: ComponentType<{ result: PluginResponse | null }>;
  };
  readonly commands: PluginAction;
  readonly headerMenu: PluginAction;
  readonly ttsBackends: PluginAction;
  readonly highlightPushTargets: PluginAction;
  readonly shelfImportActions: PluginAction;
  readonly remoteSources: PluginAction;
  readonly aboutActions: PluginAction;
}

export interface LumiPluginHost {
  readonly pluginId: string;
  readonly signal: AbortSignal;
  readonly config: PluginConfig;
  readonly disposables: { add(dispose: PluginDisposer): void };
  readonly network: {
    request(
      call: PluginRequest,
      signal?: AbortSignal,
      onText?: (text: string) => void,
    ): Promise<PluginResult<PluginResponse>>;
    push(items: readonly PluginPushItem[]): Promise<PluginResult<PluginDispatchResponse>>;
  };
  register<K extends PluginCapability>(slot: K, item: PluginSlots[K]): PluginDisposer;
}

export interface LumiPluginModule {
  readonly manifest: PluginPermissionManifest;
  readonly SettingsPanel?: ComponentType<PluginSettingsPanelProps>;
  activate(host: LumiPluginHost): void | Promise<void>;
  deactivate(): void | Promise<void>;
}

interface RegisteredPluginSlot<K extends PluginCapability> {
  readonly pluginId: string;
  readonly generation: number;
  readonly item: PluginSlots[K];
}

type Slots = { readonly [K in PluginCapability]: readonly RegisteredPluginSlot<K>[] };
type Phase = 'inactive' | 'activating' | 'active' | 'stopping' | 'failed';

interface PluginRegistryEntry {
  readonly manifest: PluginPermissionManifest;
  readonly availability: PluginAvailability;
  readonly phase: Phase;
  readonly generation: number;
}

interface PluginRegistryState {
  readonly policyRevision: number | null;
  readonly plugins: readonly PluginRegistryEntry[];
  readonly slots: Slots;
}

export interface PluginLoader {
  readonly manifest: PluginPermissionManifest;
  load(): Promise<LumiPluginModule>;
}

export interface RegistryOptions {
  readonly request?: (
    pluginId: string,
    generation: number,
    revision: number,
    call: PluginRequest,
    signal: AbortSignal,
    onText?: (text: string) => void,
  ) => Promise<PluginResult<PluginResponse>>;
  readonly push?: (
    pluginId: string,
    revision: number,
    items: readonly PluginPushItem[],
    signal: AbortSignal,
  ) => Promise<PluginResult<PluginDispatchResponse>>;
  readonly restoreFocus?: () => void;
  readonly reportError?: (pluginId: string, error: unknown) => void;
}

interface PluginRegistry {
  readonly store: Pick<Store<PluginRegistryState>, 'getState' | 'subscribe'>;
  sync(snapshot: PluginPolicySnapshot, loaders?: readonly PluginLoader[]): Promise<void>;
  stopAll(): Promise<void>;
}

interface Instance {
  readonly generation: number;
  readonly config: PluginConfig;
  readonly controller: AbortController;
  readonly disposers: PluginDisposer[];
  slots: Slots;
  module?: LumiPluginModule;
  cleanup?: Promise<void>;
  published: boolean;
}

const EMPTY_SLOTS: Slots = {
  selectionActions: [],
  inspectorPanels: [],
  commands: [],
  headerMenu: [],
  ttsBackends: [],
  highlightPushTargets: [],
  shelfImportActions: [],
  remoteSources: [],
  aboutActions: [],
};
const SLOT_NAMES = Object.keys(EMPTY_SLOTS) as PluginCapability[];
const CALLBACK_TIMEOUT_MS = 3_000;

function bounded(callback: PluginDisposer): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expiry = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('Plugin lifecycle callback timed out')),
      CALLBACK_TIMEOUT_MS,
    );
  });
  return Promise.race([Promise.resolve().then(callback), expiry]).finally(() =>
    clearTimeout(timer),
  );
}

function availability(loader: PluginLoader, snapshot: PluginPolicySnapshot): PluginAvailability {
  const { manifest } = loader;
  if (manifest.status !== 'available') return 'unsupported';
  const grant = snapshot.plugins[manifest.pluginId];
  if (!grant?.enabled || grant.pendingCleanup || !grant.approval) return 'disabled';
  if (
    manifest.networkScope.tier !== 'local-only' &&
    (!snapshot.networkEnabled ||
      !snapshot.disclaimerCurrent ||
      snapshot.storageIssue ||
      !grant.config.origin)
  ) {
    return 'consent-required';
  }
  return 'available';
}

export function createPluginRegistry(
  initialLoaders: readonly PluginLoader[] = [],
  options: RegistryOptions = {},
): PluginRegistry {
  const store = createStore<PluginRegistryState>({
    policyRevision: null,
    plugins: [],
    slots: EMPTY_SLOTS,
  });
  const instances = new Map<string, Instance>();
  const staleCleanups = new Map<string, Promise<void>>();
  let loaders = initialLoaders;
  let generation = 0;

  function mergedSlots(): Slots {
    let slots = EMPTY_SLOTS;
    for (const loader of loaders) {
      const instance = instances.get(loader.manifest.pluginId);
      if (!instance?.published) continue;
      for (const slot of SLOT_NAMES)
        slots = { ...slots, [slot]: [...slots[slot], ...instance.slots[slot]] };
    }
    return slots;
  }

  function setPhase(id: string, instance: Instance, phase: Phase): void {
    store.setState(state => ({
      ...state,
      plugins: state.plugins.map(entry =>
        entry.manifest.pluginId === id
          ? { ...entry, phase, generation: instance.generation }
          : entry,
      ),
      slots: mergedSlots(),
    }));
  }

  async function clean(id: string, dispose: PluginDisposer): Promise<void> {
    try {
      await bounded(dispose);
    } catch (error) {
      options.reportError?.(id, error);
    }
  }

  function stop(id: string, instance: Instance, failed = false): Promise<void> {
    if (instance.cleanup) return instance.cleanup;
    instances.delete(id);
    setPhase(id, instance, failed ? 'failed' : 'stopping');
    if (instance.published) options.restoreFocus?.();
    instance.controller.abort();
    const pending = (async () => {
      if (instance.module) await clean(id, () => instance.module?.deactivate());
      for (const dispose of instance.disposers.splice(0).reverse()) await clean(id, dispose);
      if (!failed && !instances.has(id)) setPhase(id, instance, 'inactive');
    })().finally(() => {
      staleCleanups.delete(id);
    });
    instance.cleanup = pending;
    staleCleanups.set(id, pending);
    return pending;
  }

  function hostFor(manifest: PluginPermissionManifest, instance: Instance): LumiPluginHost {
    const { pluginId } = manifest;
    const { signal } = instance.controller;
    const current = () => !signal.aborted && instances.get(pluginId) === instance;
    return {
      pluginId,
      signal,
      config: instance.config,
      disposables: {
        add(dispose) {
          if (current()) instance.disposers.push(dispose);
          else void clean(pluginId, dispose);
        },
      },
      network: {
        async request(call, callerSignal, onText) {
          if (!current() || callerSignal?.aborted) return { ok: false, code: 'aborted' };
          const revision = store.getState().policyRevision;
          if (
            !instance.published ||
            revision === null ||
            !options.request ||
            !manifest.operations.some(operation => operation.id === call.operationId)
          ) {
            return { ok: false, code: 'unavailable' };
          }
          const combined = callerSignal ? AbortSignal.any([signal, callerSignal]) : signal;
          const result = await options.request(
            pluginId,
            instance.generation,
            revision,
            call,
            combined,
            onText,
          );
          return combined.aborted || revision !== store.getState().policyRevision
            ? { ok: false, code: 'aborted' }
            : result;
        },
        async push(items) {
          const revision = store.getState().policyRevision;
          if (
            !current() ||
            !instance.published ||
            revision === null ||
            !options.push ||
            !manifest.requiredCapabilities.includes('highlightPushTargets')
          ) {
            return { ok: false, code: 'aborted' };
          }
          // Keep partial receipts even if a disable cancels the remaining batch.
          return options.push(pluginId, revision, items, signal);
        },
      },
      register(slot, item) {
        if (!current() || !manifest.requiredCapabilities.includes(slot))
          throw new Error('Plugin slot is unavailable');
        if (instance.slots[slot].some(entry => entry.item.id === item.id))
          throw new Error('Duplicate plugin slot item');
        const record = { pluginId, generation: instance.generation, item };
        instance.slots = { ...instance.slots, [slot]: [...instance.slots[slot], record] };
        const publish = () => {
          if (instance.published && current()) setPhase(pluginId, instance, 'active');
        };
        publish();
        return () => {
          instance.slots = {
            ...instance.slots,
            [slot]: instance.slots[slot].filter(entry => entry !== record),
          };
          publish();
        };
      },
    };
  }

  async function activate(
    loader: PluginLoader,
    revision: number,
    config: PluginConfig,
  ): Promise<void> {
    const { manifest } = loader;
    const { pluginId } = manifest;
    const teardown = staleCleanups.get(pluginId);
    if (teardown) await teardown;
    if (store.getState().policyRevision !== revision || instances.has(pluginId)) return;
    const instance: Instance = {
      generation: ++generation,
      config,
      controller: new AbortController(),
      disposers: [],
      slots: EMPTY_SLOTS,
      published: false,
    };
    instances.set(pluginId, instance);
    setPhase(pluginId, instance, 'activating');
    try {
      const module = await loader.load();
      if (instance.controller.signal.aborted) return;
      if (JSON.stringify(module.manifest) !== JSON.stringify(manifest))
        throw new Error('Plugin manifest mismatch');
      instance.module = module;
      await bounded(() => module.activate(hostFor(manifest, instance)));
      if (instance.controller.signal.aborted) return;
      instance.published = true;
      setPhase(pluginId, instance, 'active');
    } catch (error) {
      if (instances.get(pluginId) !== instance) return;
      options.reportError?.(pluginId, error);
      await stop(pluginId, instance, true);
    }
  }

  return {
    store: { getState: store.getState, subscribe: store.subscribe },
    async sync(snapshot, nextLoaders): Promise<void> {
      const previous = store.getState();
      if (previous.policyRevision !== null && snapshot.revision <= previous.policyRevision) return;
      if (nextLoaders) loaders = nextLoaders;
      const plugins = loaders.map((loader): PluginRegistryEntry => {
        const entry = previous.plugins.find(
          item => item.manifest.pluginId === loader.manifest.pluginId,
        );
        return {
          manifest: loader.manifest,
          availability: availability(loader, snapshot),
          phase: entry?.phase ?? 'inactive',
          generation: entry?.generation ?? 0,
        };
      });
      store.setState(state => ({ ...state, policyRevision: snapshot.revision, plugins }));
      for (const [id, running] of instances) {
        if (!loaders.some(loader => loader.manifest.pluginId === id)) void stop(id, running);
      }
      await Promise.all(
        loaders.map(async (loader, index) => {
          const id = loader.manifest.pluginId;
          let instance = instances.get(id);
          const config = snapshot.plugins[id]?.config ?? {};
          if (plugins[index].availability === 'available') {
            if (instance && JSON.stringify(instance.config) !== JSON.stringify(config)) {
              const previous = instance;
              instance = undefined;
              await stop(id, previous);
            }
            if (!instance) await activate(loader, snapshot.revision, config);
          } else if (instance) await stop(id, instance);
        }),
      );
    },
    async stopAll(): Promise<void> {
      await Promise.all([...instances].map(([id, instance]) => stop(id, instance)));
      store.setState(state => ({ ...state, policyRevision: null }));
    },
  };
}

let desktopOptions: RegistryOptions = {};

export function configureDesktopPlugins(options: RegistryOptions): void {
  desktopOptions = options;
}

export const pluginRegistry = createPluginRegistry([], {
  request: (...args) =>
    desktopOptions.request?.(...args) ?? Promise.resolve({ ok: false, code: 'unavailable' }),
  push: (...args) =>
    desktopOptions.push?.(...args) ?? Promise.resolve({ ok: false, code: 'unavailable' }),
  restoreFocus: () => {
    const focused = document.activeElement;
    requestAnimationFrame(() => {
      if (focused && !focused.isConnected && document.activeElement === document.body) {
        document.querySelector<HTMLElement>('[data-library-home-focus], main button')?.focus();
      }
    });
  },
});

export function usePluginSlot<K extends PluginCapability>(
  slot: K,
): readonly RegisteredPluginSlot<K>[] {
  return useStoreSelector(pluginRegistry.store, state => state.slots[slot]);
}
