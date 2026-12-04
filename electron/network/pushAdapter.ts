import type { PluginConfig, PluginPackage } from '../../shared/pluginPolicyContract';
import type { PluginNetworkAdapter } from './bridge';
import { PluginPolicyError } from './policyStore';
import { expandWebhook } from './typeB';

function escapeAnki(value: string): string {
  return value
    .replace(
      /[&<>]/g,
      character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character] ?? character,
    )
    .replace(/\r\n?|\n/g, '<br>');
}

export function createPushAdapter(
  id: string,
  config: PluginConfig,
  definition?: PluginPackage,
): PluginNetworkAdapter {
  const anki = id === 'highlight-push-anki';
  const readwise = id === 'highlight-push-readwise';
  const flomo = config.webhookMode === 'flomo';
  const privateUrl = flomo || config.webhookMode === 'private-json';
  const path = anki ? '/' : readwise ? '/api/v2/highlights/' : (config.path ?? '/');
  const url = new URL(path, config.origin);
  return {
    credential: readwise
      ? { slot: 'token', header: 'authorization', prefix: 'Token ' }
      : privateUrl
        ? { slot: 'webhook-url', header: 'private-url' }
        : undefined,
    allowsUrl: candidate =>
      privateUrl ? candidate.origin === url.origin : candidate.href === url.href,
    prepare(input, origin, secret) {
      const { highlightText = '', annotationNote = '', bookTitle = '', author = '' } = input;
      if (!definition && !highlightText.trim()) throw new PluginPolicyError('invalid-input');
      const body = anki
        ? {
            action: 'addNote',
            version: 6,
            params: {
              note: {
                deckName: config.deck ?? 'Default',
                modelName: 'Basic',
                fields: {
                  Front: escapeAnki(highlightText),
                  Back: escapeAnki(annotationNote || bookTitle),
                },
                options: { allowDuplicate: false },
                tags: ['LumiRead'],
              },
            },
          }
        : readwise
          ? {
              highlights: [
                {
                  text: highlightText,
                  note: annotationNote,
                  title: bookTitle,
                  author,
                  source_type: 'lumiread',
                },
              ],
            }
          : flomo
            ? {
                content: [bookTitle && `《${bookTitle}》`, author, highlightText, annotationNote]
                  .filter(Boolean)
                  .join('\n\n'),
              }
            : definition && 'fields' in definition.options
              ? expandWebhook(definition.options.fields, input)
              : { text: highlightText, note: annotationNote, bookTitle, author };
      if (
        readwise &&
        (highlightText.length > 8191 || bookTitle.length > 511 || author.length > 1024)
      ) {
        throw new PluginPolicyError('invalid-input');
      }
      const endpoint = privateUrl ? URL.parse(secret ?? '') : url;
      if (
        !endpoint ||
        endpoint.origin !== origin ||
        endpoint.username ||
        endpoint.password ||
        endpoint.hash ||
        (flomo &&
          (endpoint.origin !== 'https://flomoapp.com' ||
            !/^\/iwh\/(?:[A-Za-z0-9_-]+\/)+$/.test(endpoint.pathname) ||
            endpoint.search))
      ) {
        throw new PluginPolicyError('blocked-destination');
      }
      return {
        url: endpoint,
        method: 'POST',
        body: JSON.stringify(body),
        accept: 'application/json',
      };
    },
    decode(bytes) {
      if (flomo) {
        const value = JSON.parse(new TextDecoder().decode(bytes));
        if (value?.code !== 0) throw new Error('Flomo rejected the note');
      }
      if (anki) {
        const value = JSON.parse(new TextDecoder().decode(bytes));
        if (value.error !== null || !Number.isSafeInteger(value.result)) {
          throw new Error('AnkiConnect rejected the note');
        }
      }
      if (readwise) {
        const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
        if (
          !Array.isArray(value) ||
          !value.length ||
          !value.every(book => Number.isSafeInteger(book?.id))
        ) {
          throw new Error('Invalid Readwise result');
        }
      }
      return { kind: 'ack' };
    },
  };
}
