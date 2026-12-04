import type {
  PluginError,
  PluginInput,
  PluginRequest,
  PluginResponse,
  PluginResult,
} from '../../shared/pluginManifest';
import type { PluginAuditEntry } from '../../shared/pluginPolicyContract';
import { AuditRingBuffer } from './auditRingBuffer';
import { isManifestOrigin, PluginPolicyError, type PluginPolicyStore } from './policyStore';
import {
  followPluginRedirects,
  type PinnedDestination,
  type PluginDnsLookup,
  type PluginFetchInit,
} from './ssrfGuard';

const MAX_REQUEST_BYTES = 256 * 1024;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 20_000;

export interface PluginNetworkIntent {
  readonly pluginId: string;
  readonly revision: number;
  readonly isCurrent: () => boolean;
}

interface PreparedOperation {
  readonly url: URL;
  readonly method?: 'GET' | 'POST';
  readonly body?: string;
  readonly accept?: string;
}

export interface PluginNetworkAdapter {
  prepare(input: PluginInput, origin: string): PreparedOperation;
  allowsUrl(url: URL): boolean;
  decode(bytes: Uint8Array, mime: string): PluginResponse;
  readonly credential?: {
    readonly slot: string;
    readonly header: 'authorization' | 'x-api-key';
    readonly prefix?: string;
  };
  readonly publicRedirectOrigins?: readonly string[];
}

export interface PluginTransport {
  fetch(target: PinnedDestination, init: PluginFetchInit): Promise<Response>;
  close(): Promise<void>;
}

interface BridgeOptions {
  readonly policy: Pick<PluginPolicyStore, 'getState' | 'findManifest' | 'manifestHash'>;
  readonly getAdapter: (pluginId: string, operationId: string) => PluginNetworkAdapter | undefined;
  readonly readCredential: (
    pluginId: string,
    origin: string,
    slot: string,
  ) => Promise<string | undefined>;
  readonly makeTransport: (assertCurrent: () => void) => PluginTransport;
  readonly resolve?: PluginDnsLookup;
  readonly audit?: AuditRingBuffer;
}

function fail(code: PluginError): never {
  throw new PluginPolicyError(code);
}

async function readResponse(
  response: Response,
  limit: number,
  count: (bytes: number) => void,
  signal: AbortSignal,
): Promise<Uint8Array> {
  if (Number(response.headers.get('content-length')) > limit) {
    void response.body?.cancel().catch(() => {});
    fail('budget-exceeded');
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    fail('invalid-response');
  }
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  const chunks: Uint8Array[] = [];
  let total = 0;
  signal.addEventListener('abort', cancel, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      count(total);
      if (total > limit) fail('budget-exceeded');
      chunks.push(value);
    }
  } finally {
    cancel();
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

export function createNetworkBridge(options: BridgeOptions) {
  const audit = options.audit ?? new AuditRingBuffer();
  const usedIntents = new WeakSet<PluginNetworkIntent>();
  const active = new Set<AbortController>();
  const { policy } = options;

  async function request(
    intent: PluginNetworkIntent,
    call: PluginRequest,
  ): Promise<PluginResult<PluginResponse>> {
    const started = performance.now();
    let origin: string | undefined;
    let operationId = 'unknown';
    let pluginId = 'unknown';
    let result: PluginAuditEntry['result'] = 'denied';
    let sentBytes = 0;
    let receivedBytes = 0;
    let transport: PluginTransport | undefined;
    let controller: AbortController | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    function assertCurrent(): void {
      if (controller?.signal.aborted) fail('aborted');
      if (!intent.isCurrent()) fail('denied');
      const state = policy.getState();
      if (state.revision !== intent.revision) fail('stale-policy');
      if (
        !state.networkEnabled ||
        state.storageIssue ||
        state.disclaimer?.version !== state.currentDisclaimerVersion ||
        state.disclaimer.hash !== state.currentDisclaimerHash
      )
        fail('denied');
    }

    async function run(
      signal: AbortSignal,
      adapter: PluginNetworkAdapter,
      configuredOrigin: string,
      limit: number,
    ): Promise<PluginResponse> {
      const prepared = adapter.prepare(call.input, configuredOrigin);
      const bodyBytes = Buffer.byteLength(prepared.body ?? '');
      const operation = policy
        .findManifest(pluginId)
        ?.operations.find(item => item.id === operationId);
      if (!operation || bodyBytes > Math.min(MAX_REQUEST_BYTES, operation.maxRequestBytes))
        fail('budget-exceeded');
      const mayRedirect =
        !adapter.credential && prepared.body === undefined && Object.keys(call.input).length === 0;
      const approve = (url: URL, crossOrigin: boolean) =>
        adapter.allowsUrl(url) &&
        (crossOrigin
          ? mayRedirect &&
            url.protocol === 'https:' &&
            adapter.publicRedirectOrigins?.includes(url.origin) === true
          : url.origin === configuredOrigin);
      if (!approve(prepared.url, false)) fail('blocked-destination');
      origin = configuredOrigin;
      const headers = new Headers({ accept: prepared.accept ?? 'application/octet-stream' });
      if (prepared.body !== undefined) headers.set('content-type', 'application/json');
      const liveTransport = options.makeTransport(assertCurrent);
      transport = liveTransport;
      let secret: string | undefined;
      const manifest = policy.findManifest(pluginId);
      const response = await followPluginRedirects(
        prepared.url,
        {
          method: prepared.method ?? 'GET',
          body: prepared.body,
          headers,
          signal,
        },
        {
          resolve: options.resolve,
          approve,
          assertCurrent,
          maxRedirects: 3,
          confirmedLoopbackOrigin:
            manifest?.networkScope.tier === 'local-loopback' ? configuredOrigin : undefined,
          async fetch(target, init) {
            const outgoing = new Headers(init.headers);
            if (adapter.credential && target.url.origin === configuredOrigin) {
              const { header, prefix, slot } = adapter.credential;
              if (!manifest?.credentialNamespace || !manifest.credentialSlots?.includes(slot))
                fail('denied');
              secret = await options.readCredential(pluginId, configuredOrigin, slot);
              if (!secret) fail('credential-required');
              outgoing.set(header, (prefix ?? '') + secret);
            }
            assertCurrent();
            sentBytes += bodyBytes;
            return liveTransport.fetch(target, { ...init, headers: outgoing });
          },
        },
      );
      const bytes = await readResponse(
        response,
        limit,
        total => {
          receivedBytes = total;
        },
        signal,
      );
      assertCurrent();
      if (secret && Buffer.from(bytes).includes(secret)) fail('invalid-response');
      try {
        const responseValue = adapter.decode(bytes, response.headers.get('content-type') ?? '');
        if (secret && JSON.stringify(responseValue).includes(secret)) fail('invalid-response');
        return responseValue;
      } catch {
        fail('invalid-response');
      }
    }

    try {
      if (usedIntents.has(intent)) fail('denied');
      usedIntents.add(intent);
      assertCurrent();
      const manifest = policy.findManifest(intent.pluginId);
      if (
        !manifest ||
        manifest.status !== 'available' ||
        manifest.networkScope.tier === 'local-only'
      )
        fail('denied');
      pluginId = manifest.pluginId;
      const grant = policy.getState().plugins[pluginId];
      const operation = manifest.operations.find(item => item.id === call.operationId);
      if (
        !grant?.enabled ||
        grant.pendingCleanup ||
        !operation ||
        grant.approval?.manifestHash !== policy.manifestHash(pluginId) ||
        !grant.approval?.capabilities.includes(operation.capability) ||
        !manifest.requiredCapabilities.includes(operation.capability)
      )
        fail('denied');
      operationId = operation.id;
      const configuredOrigin = grant.config.origin;
      if (!configuredOrigin || !isManifestOrigin(manifest, configuredOrigin))
        fail('blocked-destination');
      if (!call.input || typeof call.input !== 'object' || Array.isArray(call.input))
        fail('invalid-input');
      const fields = Object.entries(call.input);
      if (
        fields.some(
          ([key, value]) =>
            typeof value !== 'string' ||
            !operation.dataEgress.some(
              field => field === key && manifest.dataEgress.includes(field),
            ),
        )
      )
        fail('invalid-input');
      if (
        fields.some(([, value]) => value.length > MAX_REQUEST_BYTES) ||
        Buffer.byteLength(JSON.stringify(call.input)) >
          Math.min(MAX_REQUEST_BYTES, operation.maxRequestBytes)
      )
        fail('budget-exceeded');
      const adapter = options.getAdapter(pluginId, operationId);
      if (!adapter || active.size >= 1) fail('unavailable');
      const limit = Math.min(
        MAX_RESPONSE_BYTES,
        manifest.maxResponseBytes,
        operation.maxResponseBytes,
      );
      if (!Number.isSafeInteger(limit) || limit <= 0) fail('budget-exceeded');
      controller = new AbortController();
      const { signal } = controller;
      active.add(controller);
      const aborted = new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => reject(new PluginPolicyError('aborted')), {
          once: true,
        });
      });
      timeout = setTimeout(() => controller?.abort(), TIMEOUT_MS);
      const value = await Promise.race([run(signal, adapter, configuredOrigin, limit), aborted]);
      if (transport) {
        const liveTransport = transport;
        transport = undefined;
        await liveTransport.close();
      }
      assertCurrent();
      result = 'ok';
      return { ok: true, value };
    } catch (error) {
      result = controller?.signal.aborted
        ? 'aborted'
        : error instanceof PluginPolicyError
          ? error.code
          : 'unavailable';
      return { ok: false, code: result };
    } finally {
      clearTimeout(timeout);
      controller?.abort();
      if (transport) {
        try {
          await transport.close();
        } catch {
          // The transport has already been revoked and its sockets closed.
        }
      }
      if (controller) active.delete(controller);
      audit.add({
        time: new Date().toISOString(),
        pluginId,
        operationId,
        origin,
        result,
        sentBytes,
        receivedBytes,
        durationMs: Math.round(performance.now() - started),
      });
    }
  }

  return {
    request,
    audit,
    abortAll(): void {
      for (const controller of active) controller.abort();
    },
  };
}
