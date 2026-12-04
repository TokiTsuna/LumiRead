import { dialog, safeStorage, session, type BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { PluginIpcChannel } from '../../shared/ipcContract';
import type { PluginRequest, PluginResponse, PluginResult } from '../../shared/pluginManifest';
import type { SecretTarget } from '../../shared/pluginPolicyContract';
import { AuditRingBuffer } from './auditRingBuffer';
import type { createNetworkBridge, PluginNetworkIntent } from './bridge';
import {
  configSchema,
  createPluginPolicyStore,
  hashSchema,
  isManifestOrigin,
  PluginPolicyError,
  pluginIdSchema,
  revisionSchema,
} from './policyStore';
import {
  createSecretStore,
  secretTargetSchema,
  type VerifiedSecretEncryption,
} from './secretStore';

const revision = z.strictObject({ revision: revisionSchema });
const instance = revision.extend({ pluginId: pluginIdSchema });
const credential = revision.extend({ target: secretTargetSchema });
const hasEnabled = { enabled: z.boolean() };

interface RuntimeOptions {
  readonly userData: string;
  // A future platform integration supplies proof of hardware protection alongside native input.
  readonly hasHardwareProtection?: () => Promise<boolean>;
  readonly readNativeSecret?: (
    window: BrowserWindow,
    target: SecretTarget,
  ) => Promise<string | null>;
}

function safeStorageEncryption(
  hasHardwareProtection: RuntimeOptions['hasHardwareProtection'],
): VerifiedSecretEncryption {
  return {
    async available() {
      return (
        (await hasHardwareProtection?.()) === true &&
        !(
          process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text'
        ) &&
        (await safeStorage.isAsyncEncryptionAvailable())
      );
    },
    encrypt: value => safeStorage.encryptStringAsync(value),
    async decrypt(ciphertext) {
      // Electron rejects with a generic error for both temporary and permanent platform failures.
      // The store preserves ciphertext on an ambiguous failure.
      const { result } = await safeStorage.decryptStringAsync(ciphertext);
      return { status: 'ok', value: result };
    },
  };
}

function clearCache(userData: string, pluginId: string): void {
  const root = fs.realpathSync(userData);
  const cache = path.join(root, 'plugin-cache');
  const ancestor = fs.lstatSync(cache, { throwIfNoEntry: false });
  if (!ancestor) return;
  if (
    !ancestor.isDirectory() ||
    ancestor.isSymbolicLink() ||
    path.relative(cache, fs.realpathSync(cache))
  ) {
    throw new PluginPolicyError('storage-error');
  }
  const directory = path.join(cache, pluginIdSchema.parse(pluginId));
  const entry = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (!entry) return;
  if (
    !entry.isDirectory() ||
    entry.isSymbolicLink() ||
    path.relative(directory, fs.realpathSync(directory))
  ) {
    throw new PluginPolicyError('storage-error');
  }
  fs.rmSync(directory, { recursive: true, force: true });
}

export async function createPluginRuntime(options: RuntimeOptions) {
  let bridge: ReturnType<typeof createNetworkBridge> | undefined;
  let loadingBridge: Promise<ReturnType<typeof createNetworkBridge>> | undefined;
  const abortAll = () => bridge?.abortAll();
  const { userData } = options;
  const policy = await createPluginPolicyStore(userData, undefined, abortAll);
  const audit = new AuditRingBuffer();

  function credentialNamespace(target: SecretTarget): string | undefined {
    const manifest = policy.findManifest(target.pluginId);
    const grant = policy.getState().plugins[target.pluginId];
    if (
      manifest?.status === 'available' &&
      grant?.config.origin === target.origin &&
      !grant.pendingCleanup &&
      isManifestOrigin(manifest, target.origin) &&
      manifest.credentialSlots?.includes(target.slot)
    )
      return manifest.credentialNamespace ?? undefined;
  }

  const secrets = createSecretStore(
    userData,
    credentialNamespace,
    safeStorageEncryption(options.hasHardwareProtection),
  );
  const cleanups = new Map<string, Promise<void>>();

  function finishCleanup(pluginId: string): Promise<void> {
    const running = cleanups.get(pluginId);
    if (running) return running;
    const job = (async () => {
      await secrets.clearPlugin(pluginId);
      clearCache(userData, pluginId);
      policy.finishCleanup(policy.getState().revision, pluginId);
    })().finally(() => {
      cleanups.delete(pluginId);
    });
    cleanups.set(pluginId, job);
    return job;
  }

  for (const [pluginId, grant] of Object.entries(policy.getState().plugins)) {
    if (grant?.pendingCleanup && policy.findManifest(pluginId)) {
      // Leave the marker in place if the disk is unavailable. The user can retry from settings.
      void finishCleanup(pluginId).catch(() => {});
    }
  }

  async function request(
    intent: PluginNetworkIntent,
    call: PluginRequest,
  ): Promise<PluginResult<PluginResponse>> {
    loadingBridge ??= Promise.all([import('./bridge'), import('./electronTransport')]).then(
      ([module, transport]) => {
        bridge = module.createNetworkBridge({
          policy,
          audit,
          getAdapter: () => undefined, // P0 has no registered business adapters.
          readCredential: (pluginId, origin, slot) => secrets.read({ pluginId, origin, slot }),
          makeTransport: assertCurrent =>
            transport.createElectronPluginTransport(
              session.fromPartition('lumiread-net-ephemeral', { cache: false }),
              assertCurrent,
            ),
        });
        return bridge;
      },
    );
    return (await loadingBridge).request(intent, call);
  }

  async function handle(
    channel: PluginIpcChannel,
    args: readonly unknown[],
    window: BrowserWindow,
    current: () => boolean,
  ): Promise<PluginResult<unknown>> {
    const isReadOnly = channel === 'plugins:getState' || channel === 'plugins:getAuditLog';
    try {
      if (!current()) throw new PluginPolicyError('denied');
      if (args.length !== (isReadOnly ? 0 : 1)) throw new PluginPolicyError('invalid-input');
      const raw = args[0];
      const value = await dispatch(channel, raw, window, current);
      return current() ? { ok: true, value } : { ok: false, code: 'aborted' };
    } catch (error) {
      return {
        ok: false,
        code:
          error instanceof PluginPolicyError
            ? error.code
            : error instanceof z.ZodError
              ? 'invalid-input'
              : 'storage-error',
      };
    }
  }

  async function dispatch(
    channel: PluginIpcChannel,
    raw: unknown,
    window: BrowserWindow,
    current: () => boolean,
  ): Promise<unknown> {
    switch (channel) {
      case 'plugins:getState':
        return policy.getState();
      case 'plugins:getAuditLog':
        return audit.snapshot();
      case 'plugins:acceptDisclaimerAndEnable': {
        const change = revision.extend({ version: revisionSchema, hash: hashSchema }).parse(raw);
        return policy.accept(change.revision, change.version, change.hash);
      }
      case 'plugins:setNetworkEnabled': {
        const change = revision.extend(hasEnabled).parse(raw);
        return policy.setNetworkEnabled(change.revision, change.enabled);
      }
      case 'plugins:revokeDisclaimer':
        return policy.revoke(revision.parse(raw).revision);
      case 'plugins:setPluginEnabled': {
        const change = instance.extend(hasEnabled).parse(raw);
        const grant = policy.getState().plugins[change.pluginId];
        if (!change.enabled) {
          return policy.setGrant(change.revision, change.pluginId, {
            ...grant,
            config: grant?.config ?? {},
            enabled: false,
          });
        }
        const manifest = policy.findManifest(change.pluginId);
        if (manifest?.status !== 'available' || grant?.pendingCleanup)
          throw new PluginPolicyError('unavailable');
        const config = grant?.config ?? {};
        policy.checkRevision(change.revision);
        if (manifest.networkScope.tier !== 'local-only') {
          if (!config.origin || !isManifestOrigin(manifest, config.origin))
            throw new PluginPolicyError('denied');
          await confirm(
            window,
            '启用联网插件',
            `${manifest.displayName}\n${config.origin}\n${manifest.dataEgress.join('、')}`,
          );
          if (!current()) throw new PluginPolicyError('aborted');
        }
        return policy.enable(change.revision, change.pluginId, config);
      }
      case 'plugins:updatePluginConfig': {
        const change = instance.extend({ config: configSchema }).parse(raw);
        const manifest = policy.findManifest(change.pluginId);
        const grant = policy.getState().plugins[change.pluginId];
        if (manifest?.status !== 'available' || grant?.pendingCleanup) {
          throw new PluginPolicyError('unavailable');
        }
        policy.checkRevision(change.revision);
        const origin = change.config.origin;
        if (!origin || !isManifestOrigin(manifest, origin))
          throw new PluginPolicyError('invalid-input');
        await confirm(window, '确认服务地址', `${manifest.displayName}\n${origin}`);
        if (!current()) throw new PluginPolicyError('aborted');
        let revision = change.revision;
        if (grant?.config.origin && grant.config.origin !== origin) {
          // Revoke the old Origin before removing its credentials. A failed cleanup leaves
          // the original configuration disabled and the newly requested Origin unapproved.
          const revoked = policy.setGrant(revision, change.pluginId, {
            enabled: false,
            config: grant.config,
          });
          revision = revoked.revision;
          await secrets.clearPlugin(change.pluginId);
          if (!current()) throw new PluginPolicyError('aborted');
        }
        return policy.setGrant(revision, change.pluginId, {
          enabled: false,
          config: { origin },
        });
      }
      case 'plugins:clearPluginData': {
        const change = instance.parse(raw);
        policy.setGrant(change.revision, change.pluginId, {
          enabled: false,
          config: {},
          pendingCleanup: true,
        });
        await finishCleanup(change.pluginId);
        return policy.getState();
      }
      case 'secrets:listMeta': {
        const pluginId = pluginIdSchema.parse(raw);
        const origin = policy.getState().plugins[pluginId]?.config.origin;
        if (!origin) return [];
        const slots = policy.findManifest(pluginId)?.credentialSlots ?? [];
        return secrets.listMeta(slots.map(slot => ({ pluginId, slot, origin })));
      }
      case 'secrets:has': {
        const status = (await secrets.meta(secretTargetSchema.parse(raw))).status;
        return status === 'stored' || status === 'session-only';
      }
      case 'secrets:delete': {
        const change = credential.parse(raw);
        policy.checkRevision(change.revision);
        return secrets.delete(
          change.target,
          () => current() && policy.getState().revision === change.revision,
        );
      }
      case 'secrets:set': {
        const change = credential.parse(raw);
        policy.checkRevision(change.revision);
        const { target } = change;
        const snapshot = policy.getState();
        if (
          !credentialNamespace(target) ||
          !snapshot.networkEnabled ||
          !snapshot.plugins[target.pluginId]?.enabled
        )
          throw new PluginPolicyError('denied');
        if (!options.readNativeSecret) throw new PluginPolicyError('unavailable');
        const value = await options.readNativeSecret(window, target);
        if (!value || !current()) throw new PluginPolicyError('aborted');
        return secrets.set(
          target,
          value,
          () => current() && policy.getState().revision === change.revision,
        );
      }
    }
  }

  return { handle, request, abortAll };
}

async function confirm(window: BrowserWindow, message: string, detail: string): Promise<void> {
  const result = await dialog.showMessageBox(window, {
    type: 'warning',
    message,
    detail,
    buttons: ['取消', '确认'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  if (result.response !== 1) throw new PluginPolicyError('aborted');
}
