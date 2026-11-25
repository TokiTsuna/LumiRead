import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { before } from 'node:test';
import { JSDOM } from 'jsdom';
import { parseMarkdown, sanitizeHtml, MARKDOWN_DOMPURIFY_CONFIG } from '@/services/markdownParser';
import { parsePlainText, parsePlainTextAsync } from '@/services/textParser';
import { renderDocument } from '@/services/engine/renderDocument';
import type {
  DocumentWorkerRequest,
  DocumentWorkerResponse,
} from '@/services/engine/documentWorkerProtocol';
import { createPurifier } from '@/utils/sanitizeFactory';
import { buildMatchCorpus } from '@/utils/documentStream';

before(createPurifier);

test('文档 Worker 协议转移源字节，净化后保留 TXT 语料与 HTML', async t => {
  let transferred = false;
  let terminated = false;
  class TestWorker {
    onmessage?: (event: { data: DocumentWorkerResponse }) => void;
    postMessage(message: DocumentWorkerRequest, transfer: ArrayBuffer[]) {
      const cloned = structuredClone(message, { transfer });
      transferred = transfer.length === 1;
      void renderDocument(cloned).then(result => this.onmessage?.({ data: { result } }));
    }
    terminate() {
      terminated = true;
    }
  }
  const worker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: TestWorker });
  t.after(() => {
    if (worker) Object.defineProperty(globalThis, 'Worker', worker);
    else Reflect.deleteProperty(globalThis, 'Worker');
  });

  const input = '第一章\n春 & 夏 <img>😀\n\n秋冬';
  const buffer = new TextEncoder().encode(input).buffer;
  const parsed = await parsePlainTextAsync(buffer);
  const expected = parsePlainText(input);
  assert.ok(transferred && terminated);
  assert.equal(buffer.byteLength, 0);
  assert.equal(
    parsed.html.split('<section class="reader-section">').join('').split('</section>').join(''),
    expected.html,
  );
  assert.deepEqual(parsed.toc, expected.toc);
  assert.equal(parsed.searchText, expected.searchText);
});

test('Markdown 只在最低层级的顶层标题处分段，保留折叠范围、原始 HTML 和语料坐标', async () => {
  const source =
    '# 第一章\n\n> # 引用标题\n\n## 小节\n\n文本 &amp; <b>相邻</b>\n\n' +
    '正文章节内容。\n\n'.repeat(5000) +
    '# 第二章\n\n结尾';
  const raw = await renderDocument({ format: 'markdown', source });
  const parsed = await parseMarkdown(source);
  const expected = sanitizeHtml(raw.rawHtmlChunks.join(''), MARKDOWN_DOMPURIFY_CONFIG);
  const fragment = JSDOM.fragment(parsed.html);
  const topLevel = Array.from(fragment.children).filter(el => el.matches('section.reader-section'));
  assert.equal(topLevel.length, 2);
  assert.equal(
    topLevel[0].querySelector(':scope > h2')?.textContent?.trim().endsWith('小节'),
    true,
  );
  assert.equal(
    topLevel[1].querySelector(':scope > h1')?.textContent?.trim().endsWith('第二章'),
    true,
  );
  assert.equal(topLevel.map(section => section.innerHTML).join(''), expected);
  assert.equal(parsed.searchText, buildMatchCorpus(expected));
});

for (const format of ['markdown', 'txt'] as const) {
  test(`500 万字符 ${format} 可在主线程分片净化期间中止`, async () => {
    const source = '春夏秋冬。'.repeat(1_000_000);
    const controller = new AbortController();
    let requestedAbort = false;
    const purifier = createPurifier();
    const abortDuringSanitization = (node: Node) => {
      if (requestedAbort || node.nodeName !== 'P') return;
      requestedAbort = true;
      setTimeout(() => controller.abort(), 0);
    };
    purifier.addHook('beforeSanitizeElements', abortDuringSanitization);
    try {
      const result =
        format === 'markdown'
          ? parseMarkdown(source, controller.signal)
          : parsePlainTextAsync(source, undefined, controller.signal);
      await assert.rejects(result, { name: 'AbortError' });
      assert.equal(requestedAbort, true);
    } finally {
      purifier.removeHook('beforeSanitizeElements', abortDuringSanitization);
    }
  });
}
test('阅读分段 containment 只在滚动阅读模式启用', () => {
  const css = readFileSync(new URL('../../src/index.css', import.meta.url), 'utf8');
  const rules = Array.from(css.matchAll(/([^{}]+)\{[^{}]*content-visibility:\s*auto[^{}]*\}/g));
  assert.equal(rules.length, 1);
  assert.match(rules[0][1].trim(), /^\[data-reading-mode=['"]scroll['"]\].+\.reader-section$/);
  assert.match(rules[0][1], /:not\(\.epub-content\)/);
});

test('Markdown Worker 解析大量短段落时按块输出，耗时保持有界', async () => {
  const block = '# 长文档章节\n\n' + ('春夏秋冬。'.repeat(18) + '\n\n').repeat(256);
  const size = 2_000_000;
  const source = block.repeat(Math.ceil(size / block.length)).slice(0, size);
  const started = performance.now();
  const parsed = await renderDocument({ format: 'markdown', source });
  const elapsed = performance.now() - started;
  assert.equal(parsed.toc.length, Math.ceil(size / block.length));
  assert.ok(parsed.rawHtmlChunks.length >= parsed.toc.length);
  assert.ok(elapsed < 6_000, `解析耗时 ${Math.round(elapsed)} ms`);
});
