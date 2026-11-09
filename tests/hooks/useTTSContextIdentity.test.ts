import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { TTSContext, TTSProvider } from '../../src/contexts/TTSContext.tsx';
import type { TTSContextType } from '../../src/contexts/TTSContext.tsx';
import { UIContext } from '../../src/contexts/UIContext.tsx';
import type { UIContextType } from '../../src/contexts/UIContext.tsx';
import { ReaderContext } from '../../src/contexts/ReaderContext.tsx';
import type { ReaderContextType } from '../../src/contexts/ReaderContext.tsx';
import { DEFAULT_SETTINGS } from '../../src/services/storage.ts';
import type { BookMetadata } from '../../src/types/reader.ts';

const UI_STUB = {
  settings: DEFAULT_SETTINGS,
  updateSettings: () => undefined,
} as unknown as UIContextType;

function makeBook(overrides: Partial<BookMetadata> = {}): BookMetadata {
  return {
    id: 'book-c32',
    title: 'C-32 Book',
    format: 'markdown',
    fileSize: 100,
    addedAt: 1000,
    lastReadAt: 2000,
    readingProgress: 0,
    ...overrides,
  };
}

/**
 * C-32 regression: progress persistence rebuilds `currentBook` every ~1.5s.
 * toggleTts must depend on the scalar `currentBook?.format`, so a new book object
 * with the same id/format must not change the callback or the TTS context value.
 */
test('[C-32] 同一本书进度落库后 toggleTts 引用不变', async () => {
  const previousGlobals: Record<string, unknown> = {
    window: (globalThis as { window?: unknown }).window,
    document: (globalThis as { document?: unknown }).document,
    HTMLElement: (globalThis as { HTMLElement?: unknown }).HTMLElement,
    Node: (globalThis as { Node?: unknown }).Node,
    MutationObserver: (globalThis as { MutationObserver?: unknown }).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown })
      .IS_REACT_ACT_ENVIRONMENT,
  };

  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  (globalThis as { window?: unknown }).window = dom.window;
  (globalThis as { document?: unknown }).document = dom.window.document;
  (globalThis as { HTMLElement?: unknown }).HTMLElement = dom.window.HTMLElement;
  (globalThis as { Node?: unknown }).Node = dom.window.Node;
  (globalThis as { MutationObserver?: unknown }).MutationObserver = dom.window.MutationObserver;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT = true;

  let root: ReturnType<(typeof import('react-dom/client'))['createRoot']> | null = null;
  try {
    const { createRoot } = await import('react-dom/client');
    const act = React.act;
    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    root = createRoot(container);

    let currentContext: TTSContextType | null = null;
    const Consumer = () => {
      currentContext = React.useContext(TTSContext) as TTSContextType;
      return React.createElement('div');
    };

    const renderWithBook = async (book: BookMetadata): Promise<void> => {
      const readerValue = {
        currentBook: book,
        mdParseResult: null,
        epubParseResult: null,
        currentChapterIndex: 0,
      } as unknown as ReaderContextType;
      await act(async () => {
        root!.render(
          React.createElement(
            UIContext.Provider,
            { value: UI_STUB },
            React.createElement(
              ReaderContext.Provider,
              { value: readerValue },
              React.createElement(TTSProvider, null, React.createElement(Consumer)),
            ),
          ),
        );
      });
    };

    const bookA = makeBook({ readingProgress: 0 });
    await renderWithBook(bookA);
    const firstContext = currentContext as TTSContextType | null;
    assert.ok(firstContext, 'TTS context consumer must render');
    const firstToggleTts = firstContext.toggleTts;

    // Same book identity, but ReaderContext persists new progress → new object.
    const bookB = makeBook({ readingProgress: 42, lastReadAt: Date.now() + 1 });
    await renderWithBook(bookB);

    const secondContext = currentContext as unknown as TTSContextType;
    assert.equal(
      secondContext.toggleTts,
      firstToggleTts,
      '同一本书仅进度变化时 toggleTts 引用必须稳定',
    );
    assert.equal(
      secondContext,
      firstContext,
      'toggleTts 稳定后 TTS context value 也必须保持引用稳定（useMemo 不重建）',
    );
  } finally {
    try {
      if (root) {
        await React.act(async () => {
          root!.unmount();
        });
      }
    } catch {
      // ignore teardown failures
    }
    for (const [key, value] of Object.entries(previousGlobals)) {
      if (value === undefined) {
        delete (globalThis as Record<string, unknown>)[key];
      } else {
        (globalThis as Record<string, unknown>)[key] = value;
      }
    }
  }
});
