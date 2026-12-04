import path from 'node:path';
import { z } from 'zod';
import {
  BUILT_IN_PLUGIN_MANIFESTS,
  calculateDisclaimerHash,
  CURRENT_DISCLAIMER_VERSION,
  hashPluginContent,
  type PluginError,
  type PluginPermissionManifest,
} from '../../shared/pluginManifest';
import type {
  PluginConfig,
  PluginGrant,
  PluginPolicySnapshot,
} from '../../shared/pluginPolicyContract';
import { readPrivateFile, writePrivateFile } from './privateFile';

export const pluginIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
export const revisionSchema = z.int().nonnegative();
export const hashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const configSchema = z.strictObject({
  origin: z
    .string()
    .max(512)
    .refine(value => {
      const url = URL.parse(value);
      return url?.origin === value && (url.protocol === 'http:' || url.protocol === 'https:');
    })
    .optional(),
});
const capabilitySchema = z.enum([
  'selectionActions',
  'inspectorPanels',
  'commands',
  'headerMenu',
  'ttsBackends',
  'highlightPushTargets',
  'shelfImportActions',
  'remoteSources',
  'aboutActions',
]);
const grantSchema = z.strictObject({
  enabled: z.boolean(),
  config: configSchema,
  approval: z
    .strictObject({
      manifestHash: hashSchema,
      capabilities: z.array(capabilitySchema).max(capabilitySchema.options.length),
    })
    .optional(),
  pendingCleanup: z.literal(true).optional(),
});
const policySchema = z.strictObject({
  schemaVersion: z.literal(1),
  revision: revisionSchema,
  networkEnabled: z.boolean(),
  disclaimer: z
    .strictObject({ version: revisionSchema, hash: hashSchema, acceptedAt: z.iso.datetime() })
    .nullable(),
  plugins: z.record(pluginIdSchema, grantSchema),
});
type Policy = z.infer<typeof policySchema>;

export class PluginPolicyError extends Error {
  constructor(readonly code: PluginError) {
    super(code);
    this.name = 'PluginPolicyError';
  }
}

export function isManifestOrigin(manifest: PluginPermissionManifest, origin: string): boolean {
  try {
    const url = new URL(origin);
    if (url.origin !== origin) return false;
    switch (manifest.networkScope.tier) {
      case 'local-only':
        return false;
      case 'local-loopback':
        return (
          ['http:', 'https:'].includes(url.protocol) &&
          /^(127\.\d+\.\d+\.\d+|\[::1\])$/.test(url.hostname)
        );
      case 'fixed-remote':
        return url.protocol === 'https:' && manifest.networkScope.origins.includes(origin);
      case 'user-configured-remote':
        return url.protocol === 'https:';
    }
  } catch {
    return false;
  }
}

export async function createPluginPolicyStore(
  userData: string,
  manifests: readonly PluginPermissionManifest[] = BUILT_IN_PLUGIN_MANIFESTS,
  onChanged: () => void = () => {},
) {
  const filename = path.join(userData, 'plugins-policy.json');
  const maxBytes = 64 * 1024;
  const currentHash = await calculateDisclaimerHash();
  const manifestHashes = new Map(
    await Promise.all(
      manifests.map(
        async manifest =>
          [manifest.pluginId, await hashPluginContent(JSON.stringify(manifest))] as const,
      ),
    ),
  );
  let policy: Policy = {
    schemaVersion: 1,
    revision: 0,
    networkEnabled: false,
    disclaimer: null,
    plugins: {},
  };
  let storageIssue = false;
  try {
    const data = readPrivateFile(filename, maxBytes);
    if (data) policy = policySchema.parse(JSON.parse(data.toString('utf8')));
  } catch {
    storageIssue = true;
  }

  function getState(): PluginPolicySnapshot {
    const disclaimerCurrent =
      policy.disclaimer?.version === CURRENT_DISCLAIMER_VERSION &&
      policy.disclaimer.hash === currentHash;
    const plugins = structuredClone(policy.plugins);
    for (const [id, grant] of Object.entries(plugins)) {
      if (
        grant.enabled &&
        (findManifest(id)?.status !== 'available' ||
          grant.approval?.manifestHash !== manifestHashes.get(id))
      )
        grant.enabled = false;
    }
    return {
      revision: policy.revision,
      networkEnabled: policy.networkEnabled && disclaimerCurrent && !storageIssue,
      disclaimer: policy.disclaimer && { ...policy.disclaimer },
      disclaimerCurrent,
      currentDisclaimerVersion: CURRENT_DISCLAIMER_VERSION,
      currentDisclaimerHash: currentHash,
      plugins,
      storageIssue,
    };
  }

  function checkRevision(expected: number): void {
    if (policy.revision !== expected) throw new PluginPolicyError('stale-policy');
  }

  function commit(next: Policy, restrictive = false): PluginPolicySnapshot {
    next.revision++;
    try {
      const json = JSON.stringify(policySchema.parse(next));
      if (Buffer.byteLength(json) > maxBytes) throw new PluginPolicyError('storage-error');
      writePrivateFile(filename, json);
    } catch {
      if (restrictive) {
        policy = next;
        storageIssue = true;
        onChanged();
      }
      throw new PluginPolicyError('storage-error');
    }
    policy = next;
    storageIssue = false;
    onChanged();
    return getState();
  }

  function findManifest(pluginId: string): PluginPermissionManifest | undefined {
    return manifests.find(manifest => manifest.pluginId === pluginId);
  }

  function setGrant(expected: number, pluginId: string, grant: PluginGrant): PluginPolicySnapshot {
    checkRevision(expected);
    const manifest = findManifest(pluginId);
    if (!manifest || (grant.enabled && manifest.status !== 'available')) {
      throw new PluginPolicyError('unavailable');
    }
    return commit(
      {
        ...policy,
        plugins: {
          ...policy.plugins,
          [pluginId]: {
            ...grant,
            approval: grant.approval && {
              ...grant.approval,
              capabilities: [...grant.approval.capabilities],
            },
          },
        },
      },
      !grant.enabled,
    );
  }

  function enable(expected: number, pluginId: string, config: PluginConfig): PluginPolicySnapshot {
    checkRevision(expected);
    const manifest = findManifest(pluginId);
    if (!manifest || manifest.status !== 'available' || policy.plugins[pluginId]?.pendingCleanup) {
      throw new PluginPolicyError('unavailable');
    }
    if (
      manifest.networkScope.tier === 'local-only'
        ? config.origin !== undefined
        : !getState().networkEnabled || !config.origin || !isManifestOrigin(manifest, config.origin)
    ) {
      throw new PluginPolicyError('denied');
    }
    const manifestHash = manifestHashes.get(pluginId);
    if (!manifestHash) throw new PluginPolicyError('unavailable');
    return setGrant(expected, pluginId, {
      enabled: true,
      config,
      approval: { manifestHash, capabilities: manifest.requiredCapabilities },
    });
  }

  return {
    getState,
    checkRevision,
    findManifest,
    manifestHash: (pluginId: string) => manifestHashes.get(pluginId),
    enable,
    setGrant,
    accept(expected: number, version: number, hash: string): PluginPolicySnapshot {
      checkRevision(expected);
      if (version !== CURRENT_DISCLAIMER_VERSION || hash !== currentHash) {
        throw new PluginPolicyError('stale-policy');
      }
      return commit({
        ...policy,
        networkEnabled: true,
        disclaimer: { version, hash, acceptedAt: new Date().toISOString() },
      });
    },
    setNetworkEnabled(expected: number, enabled: boolean): PluginPolicySnapshot {
      checkRevision(expected);
      if (enabled && !getState().disclaimerCurrent) throw new PluginPolicyError('denied');
      return commit({ ...policy, networkEnabled: enabled }, !enabled);
    },
    revoke(expected: number): PluginPolicySnapshot {
      checkRevision(expected);
      return commit({ ...policy, networkEnabled: false, disclaimer: null }, true);
    },
    finishCleanup(expected: number, pluginId: string): PluginPolicySnapshot {
      checkRevision(expected);
      if (!policy.plugins[pluginId]?.pendingCleanup) throw new PluginPolicyError('denied');
      const plugins = { ...policy.plugins };
      delete plugins[pluginId];
      return commit({ ...policy, plugins }, true);
    },
  };
}

export type PluginPolicyStore = Awaited<ReturnType<typeof createPluginPolicyStore>>;
