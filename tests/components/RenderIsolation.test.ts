import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { before, type TestContext } from 'node:test';
import { createElement, Profiler } from 'react';
import JSZip from 'jszip';
import { App } from '@/App';
import { ProgressStoreContext } from '@/contexts/ProgressContext';
import { ReaderStoreContext } from '@/contexts/ReaderContext';
import { TTSStoreContext } from '@/contexts/TTSContext';
import { UIStoreContext } from '@/contexts/UIContext';
import { vaultController } from '@/controllers/vaultController';
import { StorageService } from '@/services/storage';
import { TtsService, ttsService } from '@/services/tts';
import type { BookMetadata } from '@/types/reader';
import { libraryWriteQueue, settingsWriteQueue } from '@/utils/writeQueue';
import { createPurifier } from '@/utils/sanitizeFactory';
import { createClockedTest, flushAsyncWork } from '../helpers/async';
import { createAnimationFrames } from '../helpers/animationFrames';
import { createDomHarness } from '../helpers/jsdomHarness';

const { test, clock } = createClockedTest();
before(() => {
  createPurifier();
});

interface Fiber {
  type: unknown;
  flags: number;
  child: Fiber | null;
  sibling: Fiber | null;
  memoizedProps: { value?: unknown };
}

const WATCHED = [
  'MarkdownViewerComponent',
  'EpubViewerComponent',
  'ReaderLayout',
  'HeaderComponent',
  'TTSProvider',
];

// An ancestor Profiler fires for descendant-only commits. Count the watched fibers
// React actually worked on, excluding fibers carried over verbatim from the last commit.
function traceRenders(container: HTMLElement) {
  const counts = new Map<string, number>();
  let fibers: Fiber[] = [];
  function commit(): void {
    const rootKey = Object.keys(container).find(key => key.startsWith('__reactContainer$'));
    assert.ok(rootKey, 'React test root must expose its development Fiber');
    const root = Reflect.get(container, rootKey) as { stateNode: { current: Fiber } };
    const previous = new Set(fibers);
    fibers = [];
    function visit(fiber: Fiber | null): void {
      if (!fiber) return;
      fibers.push(fiber);
      const name = typeof fiber.type === 'function' ? fiber.type.name : '';
      if (WATCHED.includes(name) && !previous.has(fiber) && (fiber.flags & 1) !== 0) {
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
      visit(fiber.child);
      visit(fiber.sibling);
    }
    visit(root.stateNode.current);
  }
  function scope<T>(context: React.Context<T | undefined>): T {
    const value = fibers.find(fiber => fiber.type === context)?.memoizedProps.value;
    assert.ok(value, 'Provider scope must be mounted');
    return value as T;
  }
  return { commit, scope, renders: (name: string) => counts.get(name) ?? 0 };
}

class FakeUtterance {
  constructor(public text: string) {}
}

function mockPlayback(t: TestContext): TtsService {
  const playback = new TtsService({
    engine: {
      speaking: true,
      pending: false,
      getVoices: () => [
        {
          name: 'Offline',
          voiceURI: 'offline',
          lang: 'en-US',
          default: true,
          localService: true,
        },
      ],
      speak() {},
      cancel() {},
      pause() {},
      resume() {},
    },
  });
  t.mock.method(ttsService, 'subscribe', playback.subscribe.bind(playback));
  t.mock.method(ttsService, 'getState', playback.getState.bind(playback));
  t.mock.method(ttsService, 'startReading', playback.startReading.bind(playback));
  t.mock.method(ttsService, 'nextSentence', playback.nextSentence.bind(playback));
  t.mock.method(ttsService, 'stop', playback.stop.bind(playback));
  return playback;
}

async function createEpub(text: string): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    'META-INF/container.xml',
    '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>',
  );
  zip.file(
    'book.opf',
    '<package><manifest><item id="chapter" href="chapter.xhtml"/></manifest><spine><itemref idref="chapter"/></spine></package>',
  );
  zip.file('chapter.xhtml', `<p>${text}</p>`);
  return zip.generateAsync({ type: 'uint8array' });
}

for (const format of ['markdown', 'epub'] as const) {
  test(`${format} 正文、ReaderLayout 和 Header 在划词、TOC、TTS 和专注设置更新时零渲染`, async t => {
    const onOpenFile = t.mock.fn(() => () => {});
    let vaultChanged: ((id: string) => void) | undefined;
    let addedFile = false;
    const playback = mockPlayback(t);
    const frames = createAnimationFrames();
    const cssHighlights = new Map<string, Set<Range>>();
    const dom = await createDomHarness({
      overrides: { ...frames.overrides, SpeechSynthesisUtterance: FakeUtterance },
      windowOverrides: {
        ...frames.overrides,
        CSS: { highlights: cssHighlights },
        Highlight: Set,
        electronAPI: {
          onOpenFile,
          rendererReady() {},
          isElectron: true,
          isAlwaysOnTop: async () => false,
          reopenVault: async () => null,
          openNativeFolderDialog: async () => ({
            id: 'render-vault',
            name: 'Notes',
            realPath: '/notes',
          }),
          listVaultTree: async () => ({
            entries: addedFile ? [{ kind: 'file', path: 'Added.md' }] : [],
            truncated: false,
            expandedWatchOnly: false,
          }),
          onVaultChanged: (listener: (id: string) => void) => {
            vaultChanged = listener;
            return () => {
              vaultChanged = undefined;
            };
          },
        },
      },
    });
    const trace = traceRenders(dom.container);
    const book: BookMetadata = {
      id: `p5-isolation-${format}`,
      title: 'P5 Render Isolation',
      format,
      fileSize: 40,
      addedAt: 1,
      lastReadAt: 1,
      readingProgress: 0,
    };
    const spoken = 'Alpha sentence. Beta sentence. Gamma sentence.';
    const text = `# Isolation\n\n${spoken}`;
    try {
      await dom.render(
        createElement(Profiler, { id: 'App', onRender: trace.commit }, createElement(App)),
      );
      const reader = trace.scope(ReaderStoreContext);
      const ui = trace.scope(UIStoreContext);
      const progress = trace.scope(ProgressStoreContext);
      const tts = trace.scope(TTSStoreContext);
      await dom.run(async () => {
        const epub = format === 'epub' ? await createEpub(spoken) : undefined;
        await StorageService.saveBook(book);
        if (epub) {
          assert.ok(await reader.actions.loadEpubBlob(epub, book));
        } else {
          const loading = reader.actions.loadMarkdownContent(text, book);
          frames.flush();
          frames.flush();
          assert.equal(await loading, true);
        }
        await flushAsyncWork();
      });

      const viewer = format === 'epub' ? 'EpubViewerComponent' : 'MarkdownViewerComponent';
      const watched = [viewer, 'ReaderLayout', 'HeaderComponent', 'TTSProvider'];
      for (const component of watched) assert.ok(trace.renders(component) > 0, component);

      async function expectIsolated(action: () => void | Promise<void>): Promise<void> {
        const before = watched.map(trace.renders);
        await dom.run(action);
        assert.deepEqual(watched.map(trace.renders), before, watched.join(', '));
      }

      const selection = { text: 'Alpha', rect: new dom.window.DOMRect(10, 10, 20, 20) };
      await expectIsolated(() => ui.actions.setTextSelection(selection));
      assert.equal(ui.store.getState().selection, selection);
      await expectIsolated(() => ui.actions.setIsSidebarOpen(false));
      assert.equal(
        dom.container.querySelector('[aria-label="Toggle sidebar"]')?.getAttribute('title'),
        '展开导航大纲 (M)',
      );
      await dom.run(() => ui.actions.setIsSidebarOpen(true));
      await expectIsolated(() => ui.actions.setSidebarTab('vault'));
      await expectIsolated(() => vaultController.choose());
      await expectIsolated(async () => {
        addedFile = true;
        assert.ok(vaultChanged);
        vaultChanged('render-vault');
        await flushAsyncWork();
      });
      assert.match(
        dom.container.querySelector('[aria-label="Vault 文件"]')?.textContent ?? '',
        /Added\.md/,
      );
      await expectIsolated(() => reader.actions.setActiveTocId('scroll-spy-heading'));

      const article = dom.container.querySelector<HTMLElement>('.reader-content')!;
      await expectIsolated(() =>
        ui.actions.updateSettings({ focusRulerEnabled: true, bionicEmphasisEnabled: true }),
      );
      const ruler = dom.container.querySelector<HTMLElement>('[data-focus-ruler]');
      assert.ok(ruler && !article.contains(ruler));
      assert.ok([...cssHighlights.get('lumi-bionic')!].some(range => range.toString() === 'Al'));
      await expectIsolated(() =>
        ui.actions.updateSettings({ focusRulerHeight: 80, focusRulerDimOpacity: 0.5 }),
      );
      assert.equal(ruler.style.getPropertyValue('--focus-ruler-height'), '80px');
      await dom.run(() => tts.actions.startReading(spoken, 0));
      await expectIsolated(() => tts.actions.nextSentence());
      assert.equal(playback.getState().currentSentenceIndex, 1);
      assert.ok(article.querySelector('[data-tts-active]'), '逐句更新仍应高亮正文');
      await expectIsolated(() =>
        ui.actions.updateSettings({ focusRulerEnabled: false, bionicEmphasisEnabled: false }),
      );
      assert.equal(ruler.isConnected, false);
      assert.equal(cssHighlights.has('lumi-bionic'), false);

      const originalBook = reader.getState().currentBook;
      assert.ok(originalBook);
      if (format === 'epub') {
        const viewport = dom.container.querySelector<HTMLElement>('#reader-scroll-container')!;
        Object.defineProperties(viewport, {
          clientHeight: { value: 500, configurable: true },
          scrollHeight: { value: 1500, configurable: true },
        });
        await expectIsolated(async () => {
          viewport.scrollTop = 600;
          viewport.dispatchEvent(new dom.window.Event('scroll'));
          frames.flush();
          await clock.advance(210);
          await libraryWriteQueue.flushBarrier();
        });
        assert.ok(progress.store.getState().currentPercent > 0);
        assert.ok(progress.store.getState().persistedByBookId[book.id]);
      } else {
        await expectIsolated(async () => {
          reader.actions.persistProgress(62, '62');
          await libraryWriteQueue.flushBarrier();
        });
      }
      assert.equal(reader.getState().currentBook, originalBook);

      await expectIsolated(() => ui.actions.updateSettings({ ttsRate: 1.25 }));
      const beforeSlider = trace.renders(viewer);
      const fontSize = ui.store.getState().settings.fontSize === 22 ? 23 : 22;
      await dom.run(() => ui.actions.updateSettings({ fontSize }));
      assert.equal(onOpenFile.mock.callCount(), 1, '滑块修改期间 IPC 监听只绑定一次');
      assert.ok(trace.renders(viewer) > beforeSlider, '排版设置改变应触发 Viewer 渲染');

      async function expectZenIsolation(resize?: () => void): Promise<void> {
        await dom.run(() => ui.actions.setIsSidebarOpen(true));
        const before = trace.renders(viewer);
        await dom.run(() => {
          ui.actions.toggleZenMode();
          resize?.();
        });
        assert.equal(ui.store.getState().isZenMode, true);
        assert.equal(ui.store.getState().isSidebarOpen, false);
        await dom.run(() => ui.actions.setIsZenMode(false));
        assert.equal(ui.store.getState().isSidebarOpen, true);
        assert.equal(trace.renders(viewer), before, '禅模式切换不应触发 Viewer 渲染');
      }
      await expectZenIsolation();
      const originalMode = ui.store.getState().settings.readingMode;
      await dom.run(() => ui.actions.updateSettings({ readingMode: 'paginated' }));
      await expectZenIsolation(() => {
        const viewport = dom.container.querySelector<HTMLElement>('[data-reader-viewport]')!;
        Object.defineProperties(viewport, {
          clientWidth: { value: 500, configurable: true },
          scrollWidth: { value: 1500, configurable: true },
        });
        dom.window.dispatchEvent(new dom.window.Event('resize'));
        frames.flush();
      });
      assert.match(
        dom.container.querySelector('[aria-label="分页导航"]')?.textContent ?? '',
        /1 \/ 3/,
      );
      await dom.run(() => ui.actions.updateSettings({ readingMode: originalMode }));
    } finally {
      try {
        await dom.run(() => vaultController.close());
        await dom.unmount();
        await Promise.all([libraryWriteQueue.flushBarrier(), settingsWriteQueue.flushBarrier()]);
      } finally {
        await dom.close();
      }
    }
  });
}
