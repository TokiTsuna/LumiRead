import type { PluginCapability, PluginError, PluginId } from './pluginManifest';

export interface PluginConfig {
  readonly origin?: string;
}

export interface PluginGrant {
  readonly enabled: boolean;
  readonly config: PluginConfig;
  readonly approval?: {
    readonly manifestHash: string;
    readonly capabilities: readonly PluginCapability[];
  };
  readonly pendingCleanup?: true;
}

export interface DisclaimerAcceptance {
  readonly version: number;
  readonly hash: string;
  readonly acceptedAt: string;
}

export interface PluginPolicySnapshot {
  readonly revision: number;
  readonly networkEnabled: boolean;
  readonly disclaimer: DisclaimerAcceptance | null;
  readonly disclaimerCurrent: boolean;
  readonly currentDisclaimerVersion: number;
  readonly currentDisclaimerHash: string;
  readonly plugins: Readonly<Partial<Record<PluginId, PluginGrant>>>;
  readonly storageIssue: boolean;
}

export interface SecretTarget {
  readonly pluginId: PluginId;
  readonly origin: string;
  readonly slot: string;
}

export interface SecretMeta extends SecretTarget {
  readonly status: 'missing' | 'session-only' | 'stored' | 'locked' | 'needs-reentry';
}

export interface PluginAuditEntry {
  readonly time: string;
  readonly pluginId: PluginId;
  readonly operationId: string;
  readonly origin?: string;
  readonly result: 'ok' | PluginError;
  readonly durationMs: number;
  readonly sentBytes: number;
  readonly receivedBytes: number;
}
