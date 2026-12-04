import type { PluginConfig } from '../../shared/pluginPolicyContract';
import type { PluginNetworkAdapter, PluginStreamDecoder } from './bridge';
import { PluginPolicyError } from './policyStore';

type Provider = NonNullable<PluginConfig['provider']>;

interface AiEvent {
  type?: string;
  error?: unknown;
  delta?: { type?: string; text?: unknown };
  choices?: { delta?: { content?: unknown }; finish_reason?: unknown }[];
  candidates?: {
    content?: { parts?: { text?: unknown; thought?: boolean }[] };
    finishReason?: unknown;
  }[];
}

export function createAiStream(
  provider: Provider,
  emit: (text: string) => void,
): PluginStreamDecoder {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '';
  let data: string[] = [];
  let eventSize = 0;
  let previousCr = false;
  let complete = false;
  let emitted = false;

  function send(value: unknown): void {
    if (typeof value !== 'string' || !value) return;
    emitted = true;
    emit(value);
  }

  function event(): void {
    if (!data.length || complete) return;
    const payload = data.join('\n');
    data = [];
    eventSize = 0;
    if (payload === '[DONE]' && (provider === 'openai' || provider === 'ollama')) {
      complete = true;
      return;
    }
    const value: AiEvent = JSON.parse(payload);
    if (!value || typeof value !== 'object' || value.error || value.type === 'error')
      throw new Error('AI error');
    if (provider === 'claude') {
      if (value.type === 'content_block_delta' && value.delta?.type === 'text_delta')
        send(value.delta.text);
      if (value.type === 'message_stop') complete = true;
    } else if (provider === 'gemini') {
      const candidate = value.candidates?.[0];
      for (const part of candidate?.content?.parts ?? []) {
        if (!part.thought) send(part.text);
      }
      if (candidate?.finishReason) complete = true;
    } else {
      const choice = value.choices?.[0];
      send(choice?.delta?.content);
      if (choice?.finish_reason) complete = true;
    }
  }

  function consume(text: string): void {
    if (!text) return;
    if (previousCr && text[0] === '\n') text = text.slice(1);
    if (!text) {
      previousCr = false;
      return;
    }
    previousCr = text.endsWith('\r');
    const lines = /\r\n?|\n/g;
    let offset = 0;
    for (const match of text.matchAll(lines)) {
      const index = match.index;
      const line = buffer + text.slice(offset, index);
      buffer = '';
      offset = index + match[0].length;
      if (line.length > 64 * 1024) throw new Error('SSE line exceeds limit');
      if (!line) event();
      else if (line.startsWith('data:')) {
        eventSize += line.length;
        if (eventSize > 64 * 1024) throw new Error('SSE event exceeds limit');
        data.push(line.slice(line[5] === ' ' ? 6 : 5));
      }
    }
    buffer += text.slice(offset);
    if (buffer.length > 64 * 1024) throw new Error('SSE line exceeds limit');
  }

  return {
    push(bytes) {
      consume(decoder.decode(bytes, { stream: true }));
    },
    finish() {
      consume(decoder.decode());
      consume('\n\n\n');
      if (!complete || !emitted) throw new Error('Incomplete AI response');
    },
  };
}

export function createAiAdapter(config: PluginConfig, operation: string): PluginNetworkAdapter {
  const { origin, model, provider } = config;
  if (!origin || !model || !provider) throw new PluginPolicyError('invalid-input');
  const route =
    provider === 'claude'
      ? '/v1/messages'
      : provider === 'gemini'
        ? `/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`
        : (config.path ?? '/v1/chat/completions');
  const url = new URL(route, origin);
  const credential =
    provider === 'ollama'
      ? undefined
      : provider === 'claude'
        ? { slot: 'api-key', header: 'x-api-key' as const }
        : provider === 'gemini'
          ? { slot: 'api-key', header: 'x-goog-api-key' as const }
          : { slot: 'api-key', header: 'authorization' as const, prefix: 'Bearer ' };
  return {
    credential,
    allowsUrl: candidate => candidate.href === url.href,
    prepare(input) {
      const text = operation === 'summarize' ? input.chapterText : input.selectionText;
      if (!text?.trim() || (input.selectionContext?.length ?? 0) > 1004) {
        throw new PluginPolicyError('invalid-input');
      }
      const task =
        operation === 'summarize'
          ? 'Summarize this chapter excerpt in its language. Use Markdown.'
          : 'Explain the selected text in its language using the supplied surrounding context. Use Markdown.';
      const content = `${task}\n\n${text}${input.selectionContext ? `\n\nContext:\n${input.selectionContext}` : ''}`;
      const messages = [{ role: 'user', content }];
      return {
        url,
        method: 'POST',
        accept: 'text/event-stream',
        headers: provider === 'claude' ? { 'anthropic-version': '2023-06-01' } : undefined,
        body: JSON.stringify(
          provider === 'gemini'
            ? {
                contents: [{ role: 'user', parts: [{ text: content }] }],
                generationConfig: { maxOutputTokens: 2048 },
              }
            : { model, messages, stream: true, max_tokens: 2048 },
        ),
      };
    },
    decode() {
      throw new Error('Expected event stream');
    },
    stream: emit => createAiStream(provider, emit),
  };
}
