import test from 'node:test';
import assert from 'node:assert/strict';
import { exportHighlightsToMarkdown, flushPendingObjectUrls } from '../../src/utils/exporter.ts';

interface ExportDomHarness {
  capturedBlobs: MockBlob[];
  revokeCount: () => number;
  lifecycle: { appendCalled: boolean; clickCalled: boolean; removeCalled: boolean };
  bodyChildren: () => number;
  restore: () => void;
}

/** Minimal Blob stand-in that keeps the exported Markdown readable in assertions. */
class MockBlob {
  readonly parts: string[];
  readonly type: string;

  constructor(parts: string[], options?: { type?: string }) {
    this.parts = parts;
    this.type = options?.type ?? '';
  }

  async text(): Promise<string> {
    return this.parts.join('');
  }
}

/**
 * Install the browser globals the exporter needs (document/Blob/URL) and spy on
 * the anchor mount/click/unmount lifecycle, mirroring the Electron renderer DOM.
 */
function setupExportDom(): ExportDomHarness {
  const origDoc = (globalThis as any).document;
  const origBlob = (globalThis as any).Blob;
  const origURL = (globalThis as any).URL;

  const capturedBlobs: MockBlob[] = [];
  let revokes = 0;
  (globalThis as any).Blob = MockBlob;
  (globalThis as any).URL = {
    createObjectURL: (blob: MockBlob) => {
      capturedBlobs.push(blob);
      return 'blob:http://localhost/mock-blob';
    },
    revokeObjectURL: () => {
      revokes += 1;
    },
  };

  const lifecycle = { appendCalled: false, clickCalled: false, removeCalled: false };
  const children: any[] = [];
  const anchor: any = {
    style: {},
    href: '',
    download: '',
    click: () => {
      lifecycle.clickCalled = true;
    },
  };
  const body = {
    appendChild: (node: any) => {
      lifecycle.appendCalled = true;
      children.push(node);
      return node;
    },
    removeChild: (node: any) => {
      lifecycle.removeCalled = true;
      const index = children.indexOf(node);
      if (index >= 0) children.splice(index, 1);
      return node;
    },
  };
  (globalThis as any).document = {
    createElement: () => anchor,
    body,
  };

  return {
    capturedBlobs,
    revokeCount: () => revokes,
    lifecycle,
    bodyChildren: () => children.length,
    restore: () => {
      (globalThis as any).document = origDoc;
      (globalThis as any).Blob = origBlob;
      (globalThis as any).URL = origURL;
    },
  };
}

const baseBook = () => ({
  id: 'test-exp-1',
  title: 'Export Test Book',
  format: 'epub' as const,
  fileSize: 1000,
  addedAt: Date.now(),
  lastReadAt: Date.now(),
  readingProgress: 0,
});

test('24. 笔记导出 DOM 挂载、Blob 内容与 120s revoke 定时器清理', async t => {
  const harness = setupExportDom();
  try {
    // The exporter clears the object URL via a 120s timer. Mock timers keep the
    // test process from being held alive and let us assert the teardown exactly.
    t.mock.timers.enable({ apis: ['setTimeout'] });

    const book = { ...baseBook(), author: 'Export Author' };
    const highlights = [
      {
        id: 'hl-exp-1',
        bookId: 'book-1',
        text: 'Exported quote text',
        note: 'Exported note line',
        color: 'purple' as const,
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

    assert.equal(
      harness.lifecycle.appendCalled,
      true,
      'document.body.appendChild should be called',
    );
    assert.equal(harness.lifecycle.clickCalled, true, 'a.click() should be called');
    assert.equal(
      harness.lifecycle.removeCalled,
      true,
      'document.body.removeChild should be called',
    );
    assert.equal(harness.bodyChildren(), 0, 'body should have no remaining children');
    assert.equal(
      harness.capturedBlobs.length,
      1,
      'only the successful export may create an object URL/Blob',
    );

    // The exported Markdown itself must carry title/author/highlight/note.
    const markdown = await harness.capturedBlobs[0].text();
    assert.ok(markdown.includes('# 《Export Test Book》'), 'export must contain the book title');
    assert.ok(markdown.includes('**作者**：Export Author'), 'export must contain the author');
    assert.ok(markdown.includes('> Exported quote text'), 'highlight text must be blockquoted');
    assert.ok(
      markdown.includes('> ✍️ Exported note line'),
      'highlight note must keep the note blockquote prefix',
    );

    // Revoke timer: nothing before 120s, exactly one revoke on the tick.
    assert.equal(harness.revokeCount(), 0, 'object URL must not be revoked before 120s');
    t.mock.timers.tick(119999);
    assert.equal(harness.revokeCount(), 0, 'object URL must not be revoked before 120s');
    t.mock.timers.tick(1);
    assert.equal(
      harness.revokeCount(),
      1,
      'URL.revokeObjectURL must be called exactly once at 120s',
    );
    t.mock.timers.tick(120000);
    assert.equal(harness.revokeCount(), 1, 'an already-fired revoke timer must not fire again');
    flushPendingObjectUrls();
    assert.equal(
      harness.revokeCount(),
      1,
      'pending revoke set must be empty after the timer fired',
    );

    // beforeunload cleanup path: revoke immediately and clear the pending timer.
    assert.equal(exportHighlightsToMarkdown(book, highlights), true);
    assert.equal(harness.revokeCount(), 1);
    flushPendingObjectUrls();
    assert.equal(
      harness.revokeCount(),
      2,
      'beforeunload cleanup must revoke the still-pending URL',
    );
    t.mock.timers.tick(120000);
    assert.equal(
      harness.revokeCount(),
      2,
      'beforeunload cleanup must clear the not-yet-fired revoke timer',
    );
  } finally {
    harness.restore();
  }
});

test('C-13 导出书名/作者转义、颜色白名单与非法标记时间兜底', async t => {
  const harness = setupExportDom();
  try {
    t.mock.timers.enable({ apis: ['setTimeout'] });

    // 1. EPUB <dc:creator> may contain newlines and Markdown punctuation.
    const book = {
      ...baseBook(),
      title: 'Escaped Title',
      author: 'Evil\n# Fake Heading\n**bold**',
    };
    const dirtyHighlights = [
      {
        id: 'hl-dirty',
        bookId: 'book-1',
        text: 'Quote',
        color: 'red' as any,
        createdAt: Infinity,
      },
    ];

    assert.equal(exportHighlightsToMarkdown(book, dirtyHighlights), true);
    const markdown = await harness.capturedBlobs[0].text();

    const headingLikeLines = markdown.split('\n').filter(line => line.startsWith('# '));
    assert.equal(headingLikeLines.length, 1, 'author must not forge an extra heading line');
    assert.equal(
      markdown.split('\n').some(line => line.trim() === '# Fake Heading'),
      false,
      'author newline must be escaped, not emitted as a real line break',
    );
    assert.ok(
      markdown.includes('Evil\\n\\# Fake Heading'),
      'author newline/# must be escaped as literal sequences',
    );
    assert.ok(
      markdown.includes('### 摘录 1 [YELLOW]'),
      'unknown highlight color must fall back to YELLOW',
    );
    assert.ok(markdown.includes('*标记时间：未知*'), 'invalid createdAt must render 未知');

    // 2. A title with CRLF/heading injection must not break the exported structure.
    const multilineTitle = 'Book\r\n# Injected\r\nTitle';
    assert.equal(
      exportHighlightsToMarkdown({ ...baseBook(), title: multilineTitle }, [
        { id: 'hl-2', bookId: 'book-1', text: 'Quote 2', color: 'blue', createdAt: Date.now() },
      ]),
      true,
    );
    const markdown2 = await harness.capturedBlobs[1].text();
    const titleHeadingLines = markdown2.split('\n').filter(line => line.startsWith('# '));
    assert.equal(titleHeadingLines.length, 1, 'title must not break the export heading structure');
    assert.ok(
      titleHeadingLines[0].includes('Book\\n\\# Injected\\nTitle'),
      'title CRLF must normalize to escaped newlines',
    );

    // 3. Markdown-significant characters are escaped as literal text.
    const specialTitle = 'A [B] *C* <D> |E| _F_ \\G #H';
    assert.equal(
      exportHighlightsToMarkdown({ ...baseBook(), title: specialTitle }, [
        { id: 'hl-3', bookId: 'book-1', text: 'Quote 3', color: 'green', createdAt: Date.now() },
      ]),
      true,
    );
    const markdown3 = await harness.capturedBlobs[2].text();
    for (const escaped of [
      '\\[B\\]',
      '\\*C\\*',
      '\\<D\\>',
      '\\|E\\|',
      '\\_F\\_',
      '\\\\G',
      '\\#H',
    ]) {
      assert.ok(markdown3.includes(escaped), `special title token must be escaped: ${escaped}`);
    }
  } finally {
    harness.restore();
  }
});
