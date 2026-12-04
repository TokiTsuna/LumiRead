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
  readonly signal?: AbortSignal;
  readonly onText?: (text: string) => void;
}

interface PreparedOperation {
  readonly url: URL;
  readonly method?: 'GET' | 'POST';
  readonly body?: string;
  readonly accept?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface PluginStreamDecoder {
  push(bytes: Uint8Array): void;
  finish(): void;
}

export interface PluginNetworkAdapter {
  prepare(input: PluginInput, origin: string, credential?: string): PreparedOperation;
  allowsUrl(url: URL): boolean;
  decode(bytes: Uint8Array, mime: string): PluginResponse;
  stream?(emit: (text: string) => void): PluginStreamDecoder;
  collect?(
    page: { bytes: Uint8Array; mime: string; url: URL },
    fetchImage: (url: URL) => Promise<{ bytes: Uint8Array; mime: string }>,
  ): Promise<PluginResponse>;
  readonly credential?: {
    readonly slot: string;
    readonly header: 'authorization' | 'x-api-key' | 'x-goog-api-key' | 'private-url';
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
  readonly getAdapter: (
    pluginId: string,
    operationId: string,
  ) => PluginNetworkAdapter | undefined | Promise<PluginNetworkAdapter | undefined>;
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
  onChunk?: (bytes: Uint8Array) => void,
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
      if (onChunk) onChunk(value);
      else chunks.push(value);
    }
  } finally {
    cancel();
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
  const result = new Uint8Array(onChunk ? 0 : total);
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
    const abort = () => controller?.abort();

    function assertCurrent(): void {
      if (controller?.signal.aborted || intent.signal?.aborted) fail('aborted');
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
      const manifest = policy.findManifest(pluginId);
      const credential = adapter.credential;
      let secret: string | undefined;
      if (credential) {
        if (!manifest?.credentialNamespace || !manifest.credentialSlots?.includes(credential.slot))
          fail('denied');
        secret = await options.readCredential(pluginId, configuredOrigin, credential.slot);
        if (!secret) fail('credential-required');
        assertCurrent();
      }
      const prepared = adapter.prepare(
        call.input,
        configuredOrigin,
        credential?.header === 'private-url' ? secret : undefined,
      );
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
        (credential?.header !== 'private-url' || url.href === prepared.url.href) &&
        (crossOrigin
          ? mayRedirect &&
            url.protocol === 'https:' &&
            adapter.publicRedirectOrigins?.includes(url.origin) === true
          : url.origin === configuredOrigin);
      if (!approve(prepared.url, false)) fail('blocked-destination');
      origin = configuredOrigin;
      const headers = new Headers(prepared.headers);
      headers.set('accept', prepared.accept ?? 'application/octet-stream');
      if (prepared.body !== undefined) headers.set('content-type', 'application/json');
      const liveTransport = options.makeTransport(assertCurrent);
      transport = liveTransport;
      let finalUrl = prepared.url;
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
            finalUrl = target.url;
            const outgoing = new Headers(init.headers);
            if (
              credential &&
              credential.header !== 'private-url' &&
              target.url.origin === configuredOrigin
            ) {
              outgoing.set(credential.header, (credential.prefix ?? '') + secret);
            }
            assertCurrent();
            sentBytes += bodyBytes;
            return liveTransport.fetch(target, { ...init, headers: outgoing });
          },
        },
      );
      const mime = response.headers.get('content-type') ?? '';
      if (adapter.stream) {
        if (!/^text\/event-stream(?:\s*;|$)/i.test(mime) || !intent.onText) {
          void response.body?.cancel().catch(() => {});
          fail('invalid-response');
        }
        let pending = '';
        const emit = (text: string) => {
          assertCurrent();
          if (text) intent.onText?.(text);
        };
        const decoder = adapter.stream(text => {
          pending += text;
          if (secret && pending.includes(secret)) fail('invalid-response');
          // Retain only suffixes which might be the start of a split credential.
          let keep = Math.min(pending.length, (secret?.length ?? 1) - 1);
          while (keep > 0 && !secret?.startsWith(pending.slice(-keep))) keep--;
          emit(pending.slice(0, pending.length - keep));
          pending = pending.slice(pending.length - keep);
        });
        try {
          await readResponse(
            response,
            limit,
            total => {
              receivedBytes = total;
            },
            signal,
            bytes => decoder.push(bytes),
          );
          assertCurrent();
          decoder.finish();
          emit(pending);
        } catch (error) {
          if (error instanceof PluginPolicyError || signal.aborted) throw error;
          fail('invalid-response');
        }
        return { kind: 'ack' };
      }
      const bytes = await readResponse(
        response,
        adapter.collect ? Math.min(limit, 1536 * 1024) : limit,
        total => {
          receivedBytes = total;
        },
        signal,
      );
      assertCurrent();
      if (secret && Buffer.from(bytes).includes(secret)) fail('invalid-response');
      if (adapter.collect) {
        let imageBytes = 0;
        return adapter.collect({ bytes, mime, url: finalUrl }, async url => {
          const available = Math.min(limit - receivedBytes, 4 * 1024 * 1024 - imageBytes);
          if (available <= 0) fail('budget-exceeded');
          const image = await followPluginRedirects(
            url,
            {
              signal,
              headers: { accept: 'image/png,image/jpeg,image/gif,image/webp,image/avif' },
            },
            {
              resolve: options.resolve,
              approve: candidate => candidate.origin === configuredOrigin,
              assertCurrent,
              maxRedirects: 2,
              fetch: (target, init) => liveTransport.fetch(target, init),
            },
          );
          let counted = 0;
          const content = await readResponse(
            image,
            Math.min(available, 1024 * 1024),
            count => {
              receivedBytes += count - counted;
              imageBytes += count - counted;
              counted = count;
            },
            signal,
          );
          assertCurrent();
          return { bytes: content, mime: image.headers.get('content-type') ?? '' };
        });
      }
      try {
        const responseValue = adapter.decode(bytes, mime);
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
      const adapter = await options.getAdapter(pluginId, operationId);
      assertCurrent();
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
      intent.signal?.addEventListener('abort', abort, { once: true });
      const aborted = new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => reject(new PluginPolicyError('aborted')), {
          once: true,
        });
      });
      timeout = setTimeout(() => controller?.abort(), adapter.stream ? 90_000 : TIMEOUT_MS);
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
      intent.signal?.removeEventListener('abort', abort);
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
