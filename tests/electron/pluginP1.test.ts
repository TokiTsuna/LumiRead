import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeObsidianHighlight } from '../../electron/network/obsidian';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAiAdapter, createAiStream } from '../../electron/network/aiAdapter';
import { createNetworkBridge } from '../../electron/network/bridge';
import { createPluginPolicyStore } from '../../electron/network/policyStore';
import { createClipAdapter, rasterMime } from '../../electron/network/clipAdapter';
import { createReleaseAdapter } from '../../electron/network/releaseAdapter';
import { createPushAdapter } from '../../electron/network/pushAdapter';
import { expandWebhook, packageManifest, parsePluginPackage } from '../../electron/network/typeB';

const encode = (text: string) => new TextEncoder().encode(text);

test('Obsidian updates a Highlight by its anchor without duplicating the entry', () => {
  const first = mergeObsidianHighlight('Personal notes\n', 'a1', 'First draft');
  const next = mergeObsidianHighlight(first, 'a1', 'Edited note');
  assert.ok(next.startsWith('Personal notes\n'));
  assert.ok(next.includes('Edited note'));
  assert.ok(!next.includes('First draft'));
  assert.equal(mergeObsidianHighlight(next, 'a1', 'Edited note'), next);
});

test('AnkiConnect, Readwise and flomo constrain their targets and payloads', () => {
  const fields = {
    highlightText: '<img onerror="bad">',
    annotationNote: 'note',
    bookTitle: 'Book',
  };
  const anki = createPushAdapter('highlight-push-anki', { origin: 'http://127.0.0.1:8765' });
  const ankiRequest = anki.prepare(fields, 'http://127.0.0.1:8765');
  assert.equal(ankiRequest.url.href, 'http://127.0.0.1:8765/');
  assert.equal(JSON.parse(ankiRequest.body!).params.note.fields.Front, '&lt;img onerror="bad"&gt;');
  assert.throws(() =>
    anki.decode(encode('{"result":null,"error":"duplicate"}'), 'application/json'),
  );
  const readwise = createPushAdapter('highlight-push-readwise', { origin: 'https://readwise.io' });
  assert.equal(readwise.prepare(fields, 'https://readwise.io').url.pathname, '/api/v2/highlights/');
  assert.equal(readwise.credential?.prefix, 'Token ');
  assert.equal(
    readwise.allowsUrl(new URL('https://readwise.io.evil.invalid/api/v2/highlights/')),
    false,
  );
  const flomo = createPushAdapter('highlight-push', {
    origin: 'https://flomoapp.com',
    webhookMode: 'flomo',
  });
  const url = 'https://flomoapp.com/iwh/abcd/efgh/';
  assert.match(flomo.prepare(fields, 'https://flomoapp.com', url).body!, /"content":/);
  assert.throws(() =>
    flomo.prepare(fields, 'https://flomoapp.com', 'https://example.com/iwh/abcd/efgh/'),
  );
});

test('AI SSE parses split UTF-8 and line endings across supported providers', () => {
  const openai = 'data: {"choices":[{"delta":{"content":"解释"}}]}\r\n\r\ndata: [DONE]\n\n';
  const cases = [
    ['openai', openai],
    ['ollama', openai],
    [
      'claude',
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"解释"}}\n\ndata: {"type":"message_stop"}\n\n',
    ],
    [
      'gemini',
      'data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"private"},{"text":"解释"}]},"finishReason":"STOP"}]}\n\n',
    ],
  ] as const;
  for (const [provider, body] of cases) {
    let result = '';
    const stream = createAiStream(provider, chunk => {
      result += chunk;
    });
    for (const byte of encode(body)) stream.push(Uint8Array.of(byte));
    stream.finish();
    assert.equal(result, '解释');
  }
  const incomplete = createAiStream('openai', () => {});
  incomplete.push(encode('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'));
  assert.throws(() => incomplete.finish(), /Incomplete/);
});

test('Disabling an AI plugin aborts its SSE connection and drops late tokens', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'lumiread-policy-p1-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const pluginId = 'ai-assistant-ollama';
  const config = {
    origin: 'http://127.0.0.1:11434',
    provider: 'ollama',
    model: 'fixture',
  } as const;
  let revoke = () => {};
  const policy = await createPluginPolicyStore(directory, undefined, () => revoke());
  const initial = policy.getState();
  const accepted = policy.accept(
    initial.revision,
    initial.currentDisclaimerVersion,
    initial.currentDisclaimerHash,
  );
  const enabled = policy.enable(accepted.revision, pluginId, config);
  const firstToken = Promise.withResolvers<void>();
  let cancelled = false;
  let closed = false;
  const bridge = createNetworkBridge({
    policy,
    getAdapter: () => createAiAdapter(config, 'explain'),
    readCredential: async () => undefined,
    makeTransport: () => ({
      async fetch() {
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(encode('data: {"choices":[{"delta":{"content":"first"}}]}\n\n'));
            },
            cancel() {
              cancelled = true;
            },
          }),
          { headers: { 'content-type': 'text/event-stream' } },
        );
      },
      async close() {
        closed = true;
      },
    }),
  });
  revoke = bridge.abortAll;
  const chunks: string[] = [];
  const result = bridge.request(
    {
      pluginId,
      revision: enabled.revision,
      isCurrent: () => true,
      onText(text) {
        chunks.push(text);
        firstToken.resolve();
      },
    },
    { operationId: 'explain', input: { selectionText: 'example' } },
  );
  await firstToken.promise;
  policy.setGrant(enabled.revision, pluginId, { enabled: false, config });
  assert.deepEqual(await result, { ok: false, code: 'aborted' });
  assert.deepEqual(chunks, ['first']);
  assert.equal(cancelled, true);
  assert.equal(closed, true);
});

test('Web Clipper uses same-Origin images with a verified raster signature', async () => {
  const page = new URL('https://example.com/reading');
  const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10);
  assert.equal(rasterMime(png, 'image/png'), 'image/png');
  assert.equal(rasterMime(encode('<svg/>'), 'image/png'), undefined);
  const fetched: string[] = [];
  const result = await createClipAdapter().collect!(
    {
      mime: 'text/html',
      url: page,
      bytes: encode(
        '<img src="/pic.png"><img src="/fake.png"><img src="https://elsewhere.invalid/tracker.png">',
      ),
    },
    async url => {
      fetched.push(url.href);
      return { bytes: url.pathname === '/pic.png' ? png : encode('<svg/>'), mime: 'image/png' };
    },
  );
  assert.deepEqual(fetched, ['https://example.com/pic.png', 'https://example.com/fake.png']);
  assert.ok(result.kind === 'web-archive');
  assert.match(result.mhtml, /Content-Location: https:\/\/example\.com\/pic\.png/);
  assert.doesNotMatch(result.mhtml, /Content-Location: .*fake\.png/);
  assert.throws(() =>
    createClipAdapter().prepare({ pageUrl: 'https://elsewhere.invalid/' }, page.origin),
  );
});

test('Manual release check compares prerelease versions and constructs a repository download link', () => {
  const release = (tag_name: string, prerelease: boolean) => ({
    tag_name,
    prerelease,
    draft: false,
    body: 'changes',
    html_url: 'https://elsewhere.invalid/',
  });
  const body = encode(
    JSON.stringify([release('v1.4.0-beta.10', true), release('v1.4.0-beta.2', true)]),
  );
  assert.deepEqual(createReleaseAdapter('1.4.0-beta.7').decode(body, 'application/json'), {
    kind: 'release',
    tag: 'v1.4.0-beta.10',
    notes: 'changes',
    url: 'https://github.com/TokiTsuna/LumiRead/releases/tag/v1.4.0-beta.10',
  });
  assert.deepEqual(createReleaseAdapter('1.3.0').decode(body, 'application/json'), { kind: 'ack' });
});

const webhookPackage = {
  schemaVersion: 1,
  packageId: 'highlight-push',
  version: '1.0.0',
  displayName: 'Webhook',
  adapterId: 'webhook',
  origin: 'https://example.com',
  options: { path: '/webhook', fields: { content: '{{text}} ({{bookTitle}})' } },
};

test('Type B keeps interpolation single-pass and imports disabled with a host-assigned ID', async t => {
  const definition = await parsePluginPackage(JSON.stringify(webhookPackage));
  assert.equal(definition.adapterId, 'webhook');
  if (definition.adapterId !== 'webhook') return;
  assert.deepEqual(
    expandWebhook(definition.options.fields, {
      highlightText: '{{note}}',
      bookTitle: 'Book',
      annotationNote: 'private',
    }),
    { content: '{{note}} (Book)' },
  );
  const directory = mkdtempSync(join(tmpdir(), 'lumiread-type-b-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const id = 'import-' + 'a'.repeat(32);
  const policy = await createPluginPolicyStore(directory);
  const imported = await policy.importPackage(0, id, definition);
  assert.deepEqual(packageManifest(id, definition).dataEgress, ['highlightText', 'bookTitle']);
  assert.equal(imported.plugins[id]?.enabled, false);
  assert.equal(imported.plugins[id]?.approval, undefined);
  assert.equal(imported.plugins['highlight-push'], undefined);
  assert.equal((await createPluginPolicyStore(directory)).findManifest(id)?.pluginId, id);
});

test('Type B rejects executable templates, duplicate keys and credential-bearing Origins', async () => {
  for (const template of [
    '{{text.constructor}}',
    '{{text + note}}',
    '${text}',
    '{{{{text}}}}',
    '<script>bad()</script>',
    'javascript:alert(1)',
  ]) {
    await assert.rejects(
      parsePluginPackage(
        JSON.stringify({
          ...webhookPackage,
          options: { ...webhookPackage.options, fields: { body: template } },
        }),
      ),
    );
  }
  await assert.rejects(
    parsePluginPackage(JSON.stringify({ ...webhookPackage, origin: 'https://key@example.com' })),
  );
  await assert.rejects(parsePluginPackage(JSON.stringify({ ...webhookPackage, apiKey: 'secret' })));
  await assert.rejects(
    parsePluginPackage(
      JSON.stringify(webhookPackage).replace('"content":', '"content":"first","content":'),
    ),
  );
});
