import { dialog, safeStorage, session, type BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { createVaultToken } from '../sourceFiles';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { PluginIpcChannel } from '../../shared/ipcContract';
import type {
  PluginError,
  PluginRequest,
  PluginResponse,
  PluginResult,
} from '../../shared/pluginManifest';
import type {
  PluginConfig,
  PluginDispatchResponse,
  PluginPackage,
  PluginPolicySnapshot,
  SecretTarget,
} from '../../shared/pluginPolicyContract';
import { AuditRingBuffer } from './auditRingBuffer';
import { readPrivateFile } from './privateFile';
import { packageConfig, packageManifest, parsePluginPackage } from './typeB';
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
const requestId = z.uuid();
const outbound = z.record(z.string().max(24), z.string().max(128 * 1024));
const execution = instance.extend({ requestId });
const executeCall = execution.extend({
  call: z.strictObject({ operationId: pluginIdSchema, input: outbound }),
});
const executePush = execution.extend({
  push: z
    .array(
      z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('remote'), input: outbound }),
        z.strictObject({
          kind: z.literal('local'),
          bookId: z.string().min(1).max(160),
          highlightId: z.string().min(1).max(160),
          bookTitle: z.string().max(4096),
          text: z.string().min(1).max(8192),
          note: z
            .string()
            .max(16 * 1024)
            .optional(),
          color: z.string().max(16),
          chapter: z.string().max(4096).optional(),
        }),
      ]),
    )
    .min(1)
    .max(50),
});
const usesReceipts = (id: string, definition?: PluginPackage) =>
  id === 'highlight-push' ||
  id.startsWith('highlight-push-') ||
  definition?.adapterId === 'webhook';

interface RuntimeOptions {
  readonly userData: string;
  readonly version?: string;
  readonly getSourceKey?: () => Buffer | undefined;
  readonly publish?: (snapshot: PluginPolicySnapshot) => void;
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
  const executions = new Map<string, AbortController>();
  const abortAll = () => {
    for (const controller of executions.values()) controller.abort();
    bridge?.abortAll();
  };
  const { userData } = options;
  const policy = await createPluginPolicyStore(userData, undefined, () => {
    abortAll();
    options.publish?.(policy.getState());
  });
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
      return target.slot === 'webhook-url' &&
        (!grant.config.webhookMode || grant.config.webhookMode === 'json')
        ? undefined
        : (manifest.credentialNamespace ?? undefined);
  }

  const secrets = createSecretStore(
    userData,
    credentialNamespace,
    safeStorageEncryption(options.hasHardwareProtection),
  );
  const cleanups = new Map<string, Promise<void>>();
  const pendingImports = new WeakMap<
    BrowserWindow,
    {
      token: string;
      id: string;
      revision: number;
      expires: number;
      current: () => boolean;
      definition: PluginPackage;
    }
  >();

  function finishCleanup(pluginId: string): Promise<void> {
    const running = cleanups.get(pluginId);
    if (running) return running;
    const job = (async () => {
      await secrets.clearPlugin(pluginId);
      clearCache(userData, pluginId);
    })().finally(() => {
      cleanups.delete(pluginId);
    });
    cleanups.set(pluginId, job);
    return job;
  }

  async function request(
    intent: PluginNetworkIntent,
    call: PluginRequest,
  ): Promise<PluginResult<PluginResponse>> {
    loadingBridge ??= Promise.all([
      import('./bridge'),
      import('./electronTransport'),
      import('./adapters'),
    ]).then(([module, transport, adapters]) => {
      bridge = module.createNetworkBridge({
        policy,
        audit,
        getAdapter: (id, operation) =>
          adapters.getNetworkAdapter(policy, id, operation, options.version ?? '0.0.0'),
        readCredential: (pluginId, origin, slot) => secrets.read({ pluginId, origin, slot }),
        makeTransport: assertCurrent =>
          transport.createElectronPluginTransport(
            session.fromPartition('lumiread-net-ephemeral', { cache: false }),
            assertCurrent,
          ),
      });
      return bridge;
    });
    return (await loadingBridge).request(intent, call);
  }

  async function handle(
    channel: PluginIpcChannel,
    args: readonly unknown[],
    window: BrowserWindow,
    current: () => boolean,
    onText: (requestId: string, text: string) => void = () => {},
  ): Promise<PluginResult<unknown>> {
    const isReadOnly = channel === 'plugins:getState' || channel === 'plugins:getAuditLog';
    try {
      if (!current()) throw new PluginPolicyError('denied');
      if (args.length !== (isReadOnly ? 0 : 1)) throw new PluginPolicyError('invalid-input');
      const raw = args[0];
      const value = await dispatch(channel, raw, window, current, onText);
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

  function approveConfig(pluginId: string, config: PluginConfig): PluginConfig {
    const manifest = policy.findManifest(pluginId);
    const { origin, path, deck, provider, model, webhookMode } = config;
    if (
      !manifest ||
      !origin ||
      !isManifestOrigin(manifest, origin) ||
      config.vaultPath ||
      config.vaultToken
    ) {
      throw new PluginPolicyError('invalid-input');
    }
    if (pluginId.startsWith('ai-assistant')) {
      const loopback = pluginId === 'ai-assistant-ollama';
      if (
        !model ||
        !provider ||
        (provider === 'ollama') !== loopback ||
        deck ||
        webhookMode ||
        (path && provider !== 'openai' && provider !== 'ollama') ||
        (provider === 'gemini' && !/^[A-Za-z0-9][\w.-]*$/.test(model))
      ) {
        throw new PluginPolicyError('invalid-input');
      }
      return { origin, path, provider, model };
    }
    if (
      provider ||
      model ||
      (deck && pluginId !== 'highlight-push-anki') ||
      ((path || webhookMode) && pluginId !== 'highlight-push') ||
      (webhookMode && webhookMode !== 'json' && path) ||
      (webhookMode === 'flomo' && origin !== 'https://flomoapp.com') ||
      (origin === 'https://flomoapp.com' && path?.startsWith('/iwh/'))
    )
      throw new PluginPolicyError('invalid-input');
    return { origin, path, deck, webhookMode };
  }

  async function execute(
    raw: unknown,
    current: () => boolean,
    onText: (id: string, text: string) => void,
  ): Promise<PluginDispatchResponse> {
    const input = z.union([executeCall, executePush]).parse(raw);
    policy.checkRevision(input.revision);
    const { pluginId } = input;
    const manifest = policy.findManifest(pluginId);
    const grant = policy.getGrant(pluginId);
    if (
      !grant?.enabled ||
      grant.pendingCleanup ||
      !manifest ||
      !grant.approval ||
      grant.approval.manifestHash !== policy.manifestHash(pluginId)
    )
      throw new PluginPolicyError('denied');
    if (executions.size > 0) throw new PluginPolicyError('unavailable');
    if (Buffer.byteLength(JSON.stringify(input)) > 512 * 1024)
      throw new PluginPolicyError('budget-exceeded');
    const controller = new AbortController();
    executions.set(input.requestId, controller);
    const timer = setTimeout(() => controller.abort(), 'push' in input ? 120_000 : 100_000);
    const intent = {
      pluginId,
      revision: input.revision,
      isCurrent: current,
      signal: controller.signal,
      onText: (text: string) => onText(input.requestId, text),
    };
    try {
      if ('call' in input) {
        if (usesReceipts(pluginId, grant.package)) throw new PluginPolicyError('denied');
        const result = await request(intent, input.call);
        if (!result.ok) throw new PluginPolicyError(result.code);
        return result.value;
      }
      if (
        !usesReceipts(pluginId, grant.package) ||
        !grant.approval.capabilities.includes('highlightPushTargets')
      )
        throw new PluginPolicyError('denied');
      let sent = 0;
      let failure: PluginError | undefined;
      for (const item of input.push) {
        try {
          if (!current() || controller.signal.aborted) throw new PluginPolicyError('aborted');
          if (pluginId === 'highlight-push-obsidian' && item.kind === 'local') {
            const { writeObsidianHighlight } = await import('./obsidian');
            policy.checkRevision(input.revision);
            if (!current() || controller.signal.aborted) throw new PluginPolicyError('aborted');
            const { vaultPath, vaultToken } = grant.config;
            if (!vaultPath || !vaultToken) throw new PluginPolicyError('denied');
            writeObsidianHighlight(
              { path: vaultPath, token: vaultToken },
              options.getSourceKey?.(),
              item,
            );
          } else if (pluginId !== 'highlight-push-obsidian' && item.kind === 'remote') {
            const result = await request({ ...intent }, { operationId: 'push', input: item.input });
            if (!result.ok) throw new PluginPolicyError(result.code);
          } else throw new PluginPolicyError('invalid-input');
          sent++;
        } catch (error) {
          failure = error instanceof PluginPolicyError ? error.code : 'storage-error';
          break;
        }
      }
      return { kind: 'push-results', sent, failure };
    } finally {
      clearTimeout(timer);
      executions.delete(input.requestId);
    }
  }

  async function dispatch(
    channel: PluginIpcChannel,
    raw: unknown,
    window: BrowserWindow,
    current: () => boolean,
    onText: (requestId: string, text: string) => void,
  ): Promise<unknown> {
    switch (channel) {
      case 'plugins:getState':
        return policy.getState();
      case 'plugins:getAuditLog':
        return audit.snapshot();
      case 'plugins:execute':
        return execute(raw, current, onText);
      case 'plugins:cancel':
        executions.get(requestId.parse(raw))?.abort();
        return;
      case 'plugins:chooseVault': {
        const change = instance.parse(raw);
        const key = options.getSourceKey?.();
        if (
          !key ||
          change.pluginId !== 'highlight-push-obsidian' ||
          policy.getGrant(change.pluginId)?.pendingCleanup
        )
          throw new PluginPolicyError('denied');
        policy.checkRevision(change.revision);
        const picked = await dialog.showOpenDialog(window, {
          title: '选择 Obsidian Vault',
          properties: ['openDirectory'],
        });
        if (picked.canceled || !picked.filePaths[0] || !current())
          throw new PluginPolicyError('aborted');
        const vaultPath = fs.realpathSync(picked.filePaths[0]);
        return policy.setGrant(change.revision, change.pluginId, {
          enabled: false,
          config: { vaultPath, vaultToken: createVaultToken(vaultPath, key) },
        });
      }
      case 'plugins:previewImport': {
        const change = revision.parse(raw);
        policy.checkRevision(change.revision);
        pendingImports.delete(window);
        const picked = await dialog.showOpenDialog(window, {
          title: '导入声明式配置包',
          properties: ['openFile'],
          filters: [{ name: 'JSON', extensions: ['json'] }],
        });
        if (picked.canceled || !picked.filePaths[0] || !current())
          throw new PluginPolicyError('aborted');
        let definition: PluginPackage;
        try {
          const bytes = readPrivateFile(picked.filePaths[0], 128 * 1024);
          if (!bytes) throw new PluginPolicyError('invalid-input');
          definition = await parsePluginPackage(
            new TextDecoder('utf-8', { fatal: true }).decode(bytes),
          );
        } catch {
          throw new PluginPolicyError('invalid-input');
        }
        policy.checkRevision(change.revision);
        if (!current()) throw new PluginPolicyError('aborted');
        const id = 'import-' + randomUUID().replace(/-/g, '');
        const token = randomUUID();
        pendingImports.set(window, {
          token,
          id,
          revision: change.revision,
          current,
          definition,
          expires: Date.now() + 120_000,
        });
        return {
          receipt: token,
          manifest: packageManifest(id, definition),
          config: packageConfig(definition),
          jsonFields:
            definition.adapterId === 'webhook' ? Object.keys(definition.options.fields) : undefined,
        };
      }
      case 'plugins:confirmImport': {
        const change = revision.extend({ receipt: requestId }).parse(raw);
        const receipt = pendingImports.get(window);
        if (!receipt || receipt.token !== change.receipt) throw new PluginPolicyError('denied');
        pendingImports.delete(window);
        if (
          !receipt.current() ||
          Date.now() > receipt.expires ||
          receipt.revision !== change.revision
        ) {
          throw new PluginPolicyError('stale-policy');
        }
        policy.checkRevision(change.revision);
        const manifest = packageManifest(receipt.id, receipt.definition);
        await confirm(
          window,
          '导入声明式配置包',
          `${manifest.displayName}\n${receipt.definition.origin}\n${manifest.dataEgress.join('、') || '无阅读数据'}`,
        );
        if (!current()) throw new PluginPolicyError('aborted');
        return policy.importPackage(change.revision, receipt.id, receipt.definition);
      }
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
        const grant = policy.getGrant(change.pluginId);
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
        const config =
          grant?.config ??
          (manifest.networkScope.tier === 'fixed-remote'
            ? { origin: manifest.networkScope.origins[0] }
            : 'origin' in manifest.networkScope
              ? { origin: manifest.networkScope.origin }
              : {});
        if (change.pluginId === 'highlight-push-obsidian' && !config.vaultToken)
          throw new PluginPolicyError('denied');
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
        const grant = policy.getGrant(change.pluginId);
        if (manifest?.status !== 'available' || grant?.pendingCleanup || grant?.package) {
          throw new PluginPolicyError('unavailable');
        }
        policy.checkRevision(change.revision);
        const config = approveConfig(change.pluginId, change.config);
        const { origin } = config;
        await confirm(
          window,
          '确认服务地址',
          `${manifest.displayName}\n${origin}${config.path ?? ''}`,
        );
        if (!current()) throw new PluginPolicyError('aborted');
        let revision = change.revision;
        if (
          grant?.config.origin &&
          (grant.config.origin !== origin || grant.config.webhookMode !== config.webhookMode)
        ) {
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
          config,
        });
      }
      case 'plugins:clearPluginData': {
        const change = instance.parse(raw);
        const definition = policy.getGrant(change.pluginId)?.package;
        policy.setGrant(change.revision, change.pluginId, {
          enabled: false,
          config: {},
          pendingCleanup: true,
        });
        await finishCleanup(change.pluginId);
        return usesReceipts(change.pluginId, definition)
          ? policy.getState()
          : policy.finishCleanup(policy.getState().revision, change.pluginId);
      }
      case 'plugins:finishCleanup': {
        const change = instance.parse(raw);
        policy.checkRevision(change.revision);
        if (!policy.getGrant(change.pluginId)?.pendingCleanup)
          throw new PluginPolicyError('denied');
        await finishCleanup(change.pluginId);
        if (!current()) throw new PluginPolicyError('aborted');
        return policy.finishCleanup(change.revision, change.pluginId);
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
        const value = options.readNativeSecret
          ? await options.readNativeSecret(window, target)
          : await (await import('./credentialDialog')).readCredentialDialog(window, target.slot);
        if (!value || !current()) throw new PluginPolicyError('aborted');
        if (target.slot === 'webhook-url') {
          const url = URL.parse(value);
          if (
            !url ||
            url.origin !== target.origin ||
            url.username ||
            url.password ||
            url.hash ||
            (snapshot.plugins[target.pluginId]?.config.webhookMode === 'flomo' &&
              (!/^\/iwh\/(?:[A-Za-z0-9_-]+\/)+$/.test(url.pathname) || url.search))
          ) {
            throw new PluginPolicyError('invalid-input');
          }
        }
        return secrets.set(
          target,
          value,
          () => current() && policy.getState().revision === change.revision,
        );
      }
    }
  }

  return { handle, request, abortAll, getState: policy.getState };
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
