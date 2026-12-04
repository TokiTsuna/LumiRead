import type {
  PluginCapability,
  PluginError,
  PluginId,
  PluginInput,
  PluginPermissionManifest,
  PluginRequest,
  PluginResponse,
} from './pluginManifest';
import type { ObsidianHighlight } from './exportMarkdown';

export type PluginPushItem =
  | (ObsidianHighlight & {
      readonly kind: 'local';
      readonly bookId: string;
      readonly highlightId: string;
      readonly bookTitle: string;
    })
  | { readonly kind: 'remote'; readonly input: PluginInput };

export type PluginDispatch = {
  readonly revision: number;
  readonly pluginId: string;
  readonly requestId: string;
} & ({ readonly call: PluginRequest } | { readonly push: readonly PluginPushItem[] });

export type PluginDispatchResponse =
  | PluginResponse
  | {
      readonly kind: 'push-results';
      readonly sent: number;
      readonly failure?: PluginError;
    };

interface PluginPackageMetadata {
  readonly schemaVersion: 1;
  readonly packageId: string;
  readonly version: string;
  readonly displayName: string;
  readonly origin: string;
}

export type PluginPackage = PluginPackageMetadata &
  (
    | {
        readonly adapterId: 'ai';
        readonly options: {
          readonly provider: 'openai' | 'claude' | 'gemini' | 'ollama';
          readonly model: string;
          readonly path?: string;
        };
      }
    | {
        readonly adapterId: 'webhook';
        readonly options: { readonly path: string; readonly fields: Record<string, string> };
      }
  );

export interface PluginImportPreview {
  readonly receipt: string;
  readonly manifest: PluginPermissionManifest;
  readonly config: PluginConfig;
  readonly jsonFields?: readonly string[];
}

export interface PluginConfig {
  readonly origin?: string;
  readonly path?: string;
  readonly model?: string;
  readonly provider?: 'openai' | 'claude' | 'gemini' | 'ollama';
  readonly deck?: string;
  readonly webhookMode?: 'json' | 'private-json' | 'flomo';
  readonly vaultPath?: string;
  readonly vaultToken?: string;
}

export interface PluginGrant {
  readonly enabled: boolean;
  readonly config: PluginConfig;
  readonly approval?: {
    readonly manifestHash: string;
    readonly capabilities: readonly PluginCapability[];
  };
  readonly pendingCleanup?: true;
  readonly package?: PluginPackage;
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
  readonly importedManifests?: readonly PluginPermissionManifest[];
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
