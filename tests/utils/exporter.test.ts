import test from 'node:test';
import assert from 'node:assert/strict';

test('24. 笔记导出 DOM 挂载与立即移除 (exportHighlightsToMarkdown DOM body lifecycle)', async () => {
  const origDoc = (globalThis as any).document;
  const origBlob = (globalThis as any).Blob;
  const origURL = (globalThis as any).URL;

  try {
    const { JSDOM } = await import('jsdom');
    const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
    (globalThis as any).document = dom.window.document;
    (globalThis as any).Blob = dom.window.Blob || Blob;
    (globalThis as any).URL = {
      ...(globalThis as any).URL,
      createObjectURL: () => 'blob:http://localhost/mock-blob',
      revokeObjectURL: () => {},
    };

    const { exportHighlightsToMarkdown } = await import('../../src/utils/exporter.ts');

    let appendCalled = false;
    let removeCalled = false;
    let clickCalled = false;

    const origAppendChild = dom.window.document.body.appendChild.bind(dom.window.document.body);
    const origRemoveChild = dom.window.document.body.removeChild.bind(dom.window.document.body);

    dom.window.document.body.appendChild = ((node: any) => {
      appendCalled = true;
      node.click = () => {
        clickCalled = true;
      };
      return origAppendChild(node);
    }) as any;

    dom.window.document.body.removeChild = ((node: any) => {
      removeCalled = true;
      return origRemoveChild(node);
    }) as any;

    const book = {
      id: 'test-exp-1',
      title: 'Export Test Book',
      format: 'epub' as const,
      fileSize: 1000,
      addedAt: Date.now(),
      lastReadAt: Date.now(),
      readingProgress: 0,
    };

    const highlights = [
      {
        id: 'hl-exp-1',
        text: 'Exported quote text',
        color: 'yellow' as const,
        createdAt: Date.now(),
      },
    ];

    const resSuccess = exportHighlightsToMarkdown(book, highlights);
    const resEmpty = exportHighlightsToMarkdown(book, []);
    const resNoBook = exportHighlightsToMarkdown(null as any, highlights);

    assert.equal(resSuccess, true, 'exportHighlightsToMarkdown must return true on success');
    assert.equal(
      resEmpty,
      false,
      'exportHighlightsToMarkdown must return false when highlights are empty',
    );
    assert.equal(
      resNoBook,
      false,
      'exportHighlightsToMarkdown must return false when book is null',
    );

    assert.equal(appendCalled, true, 'document.body.appendChild should be called');
    assert.equal(clickCalled, true, 'a.click() should be called');
    assert.equal(removeCalled, true, 'document.body.removeChild should be called');
    assert.equal(
      dom.window.document.body.children.length,
      0,
      'body should have no remaining children',
    );
  } finally {
    (globalThis as any).document = origDoc;
    (globalThis as any).Blob = origBlob;
    (globalThis as any).URL = origURL;
  }
});
