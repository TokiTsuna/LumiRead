import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/jsdom.ts';
import { createDomHarness } from '../helpers/jsdomHarness.ts';

function mockNavigator(value: unknown): () => void {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value,
    configurable: true,
    writable: true,
    enumerable: true,
  });
  return () => {
    if (originalDescriptor) {
      Object.defineProperty(globalThis, 'navigator', originalDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
  };
}

function captureConsoleError(): { calls: unknown[][]; restore(): void } {
  const original = console.error;
  const calls: unknown[][] = [];
  console.error = (...args: unknown[]) => {
    calls.push(args);
  };
  return {
    calls,
    restore() {
      console.error = original;
    },
  };
}

test('copyTextToClipboard：空文本直接返回 false 且不触发剪贴板写入', async () => {
  const domHandle = await installDomGlobals();
  let writeCalls = 0;
  let execCalls = 0;
  const restoreNavigator = mockNavigator({
    clipboard: {
      writeText: async () => {
        writeCalls += 1;
      },
    },
  });
  domHandle.document.execCommand = () => {
    execCalls += 1;
    return true;
  };

  try {
    const { copyTextToClipboard } = await import('../../src/utils/clipboard.ts');
    const result = await copyTextToClipboard('');
    assert.equal(result, false);
    assert.equal(writeCalls, 0);
    assert.equal(execCalls, 0);
  } finally {
    restoreNavigator();
    domHandle.restore();
  }
});

test('copyTextToClipboard：navigator.clipboard.writeText 成功时返回 true', async () => {
  const domHandle = await installDomGlobals();
  const written: string[] = [];
  let execCalls = 0;
  const restoreNavigator = mockNavigator({
    clipboard: {
      writeText: async (text: string) => {
        written.push(text);
      },
    },
  });
  domHandle.document.execCommand = () => {
    execCalls += 1;
    return true;
  };

  try {
    const { copyTextToClipboard } = await import('../../src/utils/clipboard.ts');
    const result = await copyTextToClipboard('const answer = 42;');
    assert.equal(result, true);
    assert.deepEqual(written, ['const answer = 42;']);
    assert.equal(execCalls, 0, '主路径成功时不应走 execCommand 兜底');
  } finally {
    restoreNavigator();
    domHandle.restore();
  }
});

test('copyTextToClipboard：writeText 被拒绝时自动回退到 execCommand("copy") 且不破坏原 DOM 选区与焦点', async () => {
  const domHandle = await installDomGlobals({
    html: '<!doctype html><html><body><p id="prose">Hello LumiRead World</p><button id="trigger">Copy</button></body></html>',
  });
  const doc = domHandle.document;
  const prose = doc.getElementById('prose');
  const trigger = doc.getElementById('trigger') as HTMLButtonElement | null;
  assert.ok(prose && prose.firstChild && trigger);

  // 将焦点放在触发按钮上并建立用户选区 "LumiRead"（先 focus 再 addRange，避免 JSDOM focus 清空选区）
  trigger.focus();
  const range = doc.createRange();
  range.setStart(prose.firstChild, 6);
  range.setEnd(prose.firstChild, 14);
  const selection = doc.getSelection();
  assert.ok(selection);
  selection.removeAllRanges();
  selection.addRange(range);
  assert.equal(selection.toString(), 'LumiRead');
  assert.equal(doc.activeElement === trigger, true);

  let copiedFromTextarea = '';
  let textareaWasReadOnly = false;
  let execCommandArg = '';

  const restoreNavigator = mockNavigator({
    clipboard: {
      writeText: async () => {
        throw new DOMException('Write permission denied', 'NotAllowedError');
      },
    },
  });

  doc.execCommand = (commandId: string) => {
    execCommandArg = commandId;
    const tempTextarea = doc.body.querySelector('textarea');
    assert.ok(tempTextarea, '执行 execCommand 时临时 textarea 必须已挂载到 document.body');
    textareaWasReadOnly = tempTextarea.readOnly;
    copiedFromTextarea = tempTextarea.value.slice(
      tempTextarea.selectionStart,
      tempTextarea.selectionEnd,
    );
    // 模拟浏览器在选中 textarea 文本时清空/覆盖原文档选区
    selection.removeAllRanges();
    return true;
  };

  try {
    const { copyTextToClipboard } = await import('../../src/utils/clipboard.ts');
    const result = await copyTextToClipboard('graph TD;\n  A-->B;');

    assert.equal(result, true);
    assert.equal(execCommandArg, 'copy');
    assert.equal(textareaWasReadOnly, true, '临时 textarea 必须设置 readOnly = true');
    assert.equal(copiedFromTextarea, 'graph TD;\n  A-->B;', '必须选中完整待复制文本');
    assert.equal(doc.body.querySelector('textarea'), null, '临时 textarea 必须在 finally 中移除');
    assert.equal(selection.rangeCount, 1, '原 DOM 选区 Range 必须完整恢复');
    assert.equal(selection.toString(), 'LumiRead', '原 DOM 选区文本内容不得被破坏');
    assert.equal(doc.activeElement === trigger, true, '原焦点元素必须恢复');
  } finally {
    restoreNavigator();
    domHandle.restore();
  }
});

test('copyTextToClipboard：主路径与兜底路径均失败时记录 console.error 并返回 false', async () => {
  const domHandle = await installDomGlobals();
  const errorCapture = captureConsoleError();
  const restoreNavigator = mockNavigator({
    clipboard: {
      writeText: async () => {
        throw new Error('Write permission denied');
      },
    },
  });
  domHandle.document.execCommand = () => false;

  try {
    const { copyTextToClipboard } = await import('../../src/utils/clipboard.ts');
    const result = await copyTextToClipboard('secret-code');
    assert.equal(result, false);
    assert.ok(errorCapture.calls.length > 0, '兜底失败必须记录 console.error');
    assert.equal(
      domHandle.document.body.querySelector('textarea'),
      null,
      '失败路径也必须在 finally 中清理临时 textarea',
    );
  } finally {
    errorCapture.restore();
    restoreNavigator();
    domHandle.restore();
  }
});

test('copyTextToClipboard：execCommand 抛出异常且无 clipboard API 时记录 console.error 并返回 false', async () => {
  const domHandle = await installDomGlobals();
  const errorCapture = captureConsoleError();
  const restoreNavigator = mockNavigator(undefined);
  domHandle.document.execCommand = () => {
    throw new Error('execCommand blocked');
  };

  try {
    const { copyTextToClipboard } = await import('../../src/utils/clipboard.ts');
    const result = await copyTextToClipboard('fallback-throws');
    assert.equal(result, false);
    assert.ok(errorCapture.calls.length > 0, '异常失败必须记录 console.error');
    assert.equal(domHandle.document.body.querySelector('textarea'), null);
  } finally {
    errorCapture.restore();
    restoreNavigator();
    domHandle.restore();
  }
});

test('代码块与 Mermaid 复制按钮：COPIED 状态在 1800ms 后恢复，失败触发 Toast', async t => {
  const harness = await createDomHarness();
  const errorCapture = captureConsoleError();
  let shouldSucceed = true;

  const restoreNavigator = mockNavigator({
    clipboard: {
      writeText: async () => {
        throw new DOMException('Write permission denied', 'NotAllowedError');
      },
    },
  });
  harness.document.execCommand = () => shouldSucceed;

  try {
    const React = (await import('react')).default;
    const { useMarkdownContentEvents } =
      await import('../../src/hooks/useMarkdownContentEvents.ts');

    const toasts: string[] = [];
    const codeSource = 'console.log("hi");';
    const mermaidEncoded = encodeURIComponent('graph TD;\nA-->B;');
    const contentHtml = `
      <div class="code-block-wrapper">
        <button type="button" class="copy-code-btn"><span>COPY</span></button>
        <pre><code>${codeSource}</code></pre>
      </div>
      <div class="lumi-mermaid-container" data-mermaid-code="${mermaidEncoded}">
        <button type="button" class="lumi-mermaid-copy-btn"><span>COPY</span></button>
      </div>
    `;

    function Harness() {
      const contentRef = React.useRef<HTMLElement | null>(null);
      useMarkdownContentEvents({
        contentRef,
        books: [],
        currentBook: null,
        onSelectBook: async () => {},
        setPendingAnchor: () => {},
        settings: { theme: 'paper', enableMermaid: false },
        hydrateMermaidContainers: async () => {},
        openMermaidModal: () => {},
        showToast: msg => {
          toasts.push(msg);
        },
        toggleFold: () => {},
        handleTaskChange: () => {},
      });
      return React.createElement('div', {
        ref: contentRef,
        className: 'reader-content',
        dangerouslySetInnerHTML: { __html: contentHtml },
      });
    }

    await harness.render(React.createElement(Harness));

    const codeBtn = harness.container.querySelector('.copy-code-btn') as HTMLButtonElement | null;
    const mermaidBtn = harness.container.querySelector(
      '.lumi-mermaid-copy-btn',
    ) as HTMLButtonElement | null;
    assert.ok(codeBtn && mermaidBtn);

    t.mock.timers.enable({ apis: ['setTimeout'] });
    await harness.run(async () => {
      codeBtn.click();
      mermaidBtn.click();
      await Promise.resolve();
    });
    assert.ok(codeBtn.textContent?.includes('COPIED'), '代码块复制成功后必须出现 COPIED 反馈');
    for (const button of [codeBtn, mermaidBtn]) {
      assert.equal(button.textContent, 'COPIED');
      assert.equal(button.getAttribute('data-copied'), 'true');
    }
    assert.deepEqual(toasts, []);

    t.mock.timers.tick(1799);
    assert.equal(codeBtn.getAttribute('data-copied'), 'true');
    t.mock.timers.tick(1);
    for (const button of [codeBtn, mermaidBtn]) {
      assert.equal(button.textContent, 'COPY');
      assert.equal(button.hasAttribute('data-copied'), false);
    }

    // Both clipboard APIs fail. Restore feedback must not reappear.
    shouldSucceed = false;
    await harness.run(async () => {
      mermaidBtn.click();
      await Promise.resolve();
    });
    assert.equal(
      mermaidBtn.textContent?.includes('COPIED'),
      false,
      '复制失败时不得伪造 COPIED 视觉反馈',
    );
    assert.equal(mermaidBtn.hasAttribute('data-copied'), false);
    assert.deepEqual(toasts, ['复制失败，请重试']);
  } finally {
    t.mock.timers.reset();
    errorCapture.restore();
    restoreNavigator();
    await harness.close();
  }
});

test('MermaidModal 与 TextSelectionMenu 复制成功与失败反馈：成功显示已复制/勾选态，失败触发 Toast 且不伪造成功状态', async () => {
  const harness = await createDomHarness();
  const errorCapture = captureConsoleError();
  let shouldSucceed = false;
  const restoreNavigator = mockNavigator({
    clipboard: {
      writeText: async () => {
        throw new DOMException('Write permission denied', 'NotAllowedError');
      },
    },
  });
  harness.document.execCommand = () => shouldSucceed;

  try {
    const React = (await import('react')).default;
    const { MermaidModal } = await import('../../src/components/MermaidModal.tsx');
    const { TextSelectionMenu } = await import('../../src/components/TextSelectionMenu.tsx');
    const { subscribeToast } = await import('../../src/utils/toastBus.ts');
    const { UIContext } = await import('../../src/contexts/UIContext.tsx');
    const { AnnotationsContext } = await import('../../src/contexts/AnnotationsContext.tsx');
    const { TTSContext } = await import('../../src/contexts/TTSContext.tsx');
    const { DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');
    type UIContextType = import('../../src/contexts/UIContext.tsx').UIContextType;
    type AnnotationsContextType =
      import('../../src/contexts/AnnotationsContext.tsx').AnnotationsContextType;
    type TTSContextType = import('../../src/contexts/TTSContext.tsx').TTSContextType;

    const uiValue: UIContextType = {
      settings: DEFAULT_SETTINGS,
      updateSettings: () => {},
      resetSettings: () => {},
      cycleTheme: () => {},
      sidebarTab: 'toc',
      setSidebarTab: () => {},
      sidebarWidth: 288,
      setSidebarWidth: () => {},
      isSidebarOpen: false,
      setIsSidebarOpen: () => {},
      isSettingsOpen: false,
      setIsSettingsOpen: () => {},
      isHelpOpen: false,
      setIsHelpOpen: () => {},
      isFullscreen: false,
      setIsFullscreen: () => {},
      toggleFullscreen: () => {},
      isZenMode: false,
      setIsZenMode: () => {},
      toggleZenMode: () => {},
      isBossVeilOpen: false,
      setIsBossVeilOpen: () => {},
      toggleBossVeil: () => {},
      isSkimMode: false,
      setIsSkimMode: () => {},
      toggleSkimMode: () => {},
      textSelection: null,
      setTextSelection: () => {},
      searchFocusRequest: 0,
      requestSearchFocus: () => {},
      registerModal: () => () => {},
      isTopModal: () => true,
      isAnyModalOpen: false,
      registerViewport: () => () => {},
      getViewport: () => null,
      navigatePage: () => {},
    };

    const annotationsValue: AnnotationsContextType = {
      highlights: [],
      bookmarks: [],
      searchQuery: '',
      setSearchQuery: () => {},
      searchResults: [],
      setSearchResults: () => {},
      searchTruncated: false,
      searchTotal: 0,
      handleAddHighlight: async () => true,
      handleUpdateHighlight: async () => true,
      handleDeleteHighlight: async () => {},
      handleSelectHighlight: () => {},
      handleAddBookmark: async () => {},
      handleDeleteBookmark: async () => {},
      handleSelectBookmark: () => {},
      handleSearch: () => [],
      handleSelectSearchResult: () => {},
      handleExportHighlights: () => {},
    };

    const ttsValue: TTSContextType = {
      ttsState: {
        isPlaying: false,
        isPaused: false,
        currentText: '',
        progress: 0,
        currentSentence: '',
        currentSentenceIndex: 0,
        totalSentences: 0,
      },
      isPreparingText: false,
      voices: [],
      startReading: () => {},
      startFromCurrentPosition: () => {},
      readingPosition: null,
      speakSample: () => {},
      toggleTts: () => {},
      togglePlayPause: () => {},
      pause: () => {},
      resume: () => {},
      stop: () => {},
      nextSentence: () => {},
      prevSentence: () => {},
      setRate: () => {},
      setPitch: () => {},
      setVoiceByName: () => {},
    };

    const toasts: string[] = [];
    const unsubscribe = subscribeToast(msg => {
      toasts.push(msg);
    });

    try {
      await harness.render(
        React.createElement(
          UIContext.Provider,
          { value: uiValue },
          React.createElement(
            AnnotationsContext.Provider,
            { value: annotationsValue },
            React.createElement(
              TTSContext.Provider,
              { value: ttsValue },
              React.createElement(MermaidModal, {
                isOpen: true,
                onClose: () => {},
                svgHtml: '<svg><rect width="10" height="10" /></svg>',
                code: 'graph TD; A-->B;',
              }),
              React.createElement(TextSelectionMenu, {
                selection: {
                  text: 'Selected reading passage',
                  rect: {
                    top: 40,
                    bottom: 60,
                    left: 80,
                    width: 120,
                    height: 20,
                    right: 200,
                    x: 80,
                    y: 40,
                    toJSON: () => ({}),
                  },
                },
                onClose: () => {},
                onAddHighlight: async () => true,
                onSpeakText: () => {},
              }),
            ),
          ),
        ),
      );

      const modalCopyBtn = harness.document.querySelector(
        'button[title="复制 Mermaid 原始代码"]',
      ) as HTMLButtonElement | null;
      assert.ok(modalCopyBtn, 'MermaidModal 复制按钮必须存在');

      await harness.run(async () => {
        modalCopyBtn.dispatchEvent(
          new harness.window.MouseEvent('click', { bubbles: true, cancelable: true }),
        );
        await Promise.resolve();
      });
      assert.equal(
        modalCopyBtn.textContent?.includes('已复制'),
        false,
        'MermaidModal 复制失败不得显示“已复制”',
      );

      const selectionCopyBtn = harness.container.querySelector(
        'button[aria-label="复制文本"]',
      ) as HTMLButtonElement | null;
      assert.ok(selectionCopyBtn, 'TextSelectionMenu 复制按钮必须存在');

      await harness.run(async () => {
        selectionCopyBtn.dispatchEvent(
          new harness.window.MouseEvent('click', { bubbles: true, cancelable: true }),
        );
        await Promise.resolve();
      });
      assert.equal(
        selectionCopyBtn.querySelector('.text-m3e-primary'),
        null,
        'TextSelectionMenu 复制失败不得显示成功勾选态',
      );

      assert.deepEqual(toasts, ['复制失败，请重试', '复制失败，请重试']);

      // 再验证兜底成功路径：两处按钮应切换为已复制 / 勾选视觉态，且不弹错误 Toast
      shouldSucceed = true;
      await harness.run(async () => {
        modalCopyBtn.dispatchEvent(
          new harness.window.MouseEvent('click', { bubbles: true, cancelable: true }),
        );
        await Promise.resolve();
      });
      assert.ok(
        modalCopyBtn.textContent?.includes('已复制'),
        'MermaidModal 复制成功必须显示“已复制”',
      );

      await harness.run(async () => {
        selectionCopyBtn.dispatchEvent(
          new harness.window.MouseEvent('click', { bubbles: true, cancelable: true }),
        );
        await Promise.resolve();
      });
      assert.ok(
        selectionCopyBtn.querySelector('.text-m3e-primary'),
        'TextSelectionMenu 复制成功必须显示成功勾选态',
      );

      assert.deepEqual(toasts, ['复制失败，请重试', '复制失败，请重试']);
    } finally {
      unsubscribe();
    }
  } finally {
    errorCapture.restore();
    restoreNavigator();
    await harness.close();
  }
});
