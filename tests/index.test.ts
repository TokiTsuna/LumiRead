import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe } from 'node:test';
import { captureGlobalState, cleanupDomEnvironments } from './helpers/jsdom.ts';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 测试文件注册表：顺序即执行顺序。新增测试文件必须在此登记，
// 否则下方注册守卫会直接失败（避免新测试被静默跳过）。
const registeredTestFiles = [
  'services/epubParser.test.ts',
  'services/epubSession.test.ts',
  'services/textParser.test.ts',
  'services/documentWorker.test.ts',
  'services/search.test.ts',
  'services/readingStats.test.ts',
  'services/storage.test.ts',
  'services/storageBackup.test.ts',
  'electron/pluginPolicyStore.test.ts',
  'electron/pluginSecrets.test.ts',
  'electron/pluginSsrfGuard.test.ts',
  'electron/pluginNetworkBridge.test.ts',
  'electron/pluginP1.test.ts',
  'electron/pluginIpcBoundary.test.ts',
  'services/pluginRegistry.test.ts',
  'services/pluginP1.test.ts',
  'components/SettingsExtensionsTab.test.ts',
  'services/bookSource.test.ts',
  'services/markdownParser.test.ts',
  'services/mermaidService.test.ts',
  'services/m3eDynamicTheme.test.ts',
  'services/tts.test.ts',
  'services/ambientAudio.test.ts',
  'services/electron.test.ts',
  'services/commandRegistry.test.ts',
  'components/CommandPaletteModal.test.ts',
  'components/ReaderCommandPalette.test.ts',
  'components/FocusRulerOverlay.test.ts',
  'utils/printDocument.test.ts',
  'utils/htmlUtils.test.ts',
  'utils/textMatches.test.ts',
  'utils/readingTime.test.ts',
  'utils/bookCoverStyle.test.ts',
  'utils/libraryMetrics.test.ts',
  'utils/readingQuota.test.ts',
  'utils/seriesGrouping.test.ts',
  'utils/readerNavigation.test.ts',
  'utils/documentAssets.test.ts',
  'utils/mermaidTemplates.test.ts',
  'utils/mermaidExport.test.ts',
  'utils/mermaidViewport.test.ts',
  'utils/textCleanupRules.test.ts',
  'utils/chineseScript.test.ts',
  'utils/readerScroll.test.ts',
  'controllers/navigationCoordinator.test.ts',
  'controllers/navigationHistory.test.ts',
  'utils/chapterTicks.test.ts',
  'utils/sanitizeFactory.test.ts',
  'components/VaultTab.test.ts',
  'services/htmlArchive.test.ts',
  'utils/documentStream.test.ts',
  'utils/domHighlights.test.ts',
  'utils/bionicHighlight.test.ts',
  'utils/highlightUpdates.test.ts',
  'utils/exporter.test.ts',
  'utils/exportFormatters.test.ts',
  'utils/withBookGuard.test.ts',
  'utils/writeQueue.test.ts',
  'utils/timers.test.ts',
  'shared/textEncoding.test.ts',
  'shared/channelSlug.test.ts',
  'shared/updateValidators.test.ts',
  'utils/bookMetadata.test.ts',
  'utils/libraryFilter.test.ts',
  'utils/codeTheme.test.ts',
  'utils/fileFingerprint.test.ts',
  'utils/linkUtils.test.ts',
  'utils/wikiLinks.test.ts',
  'utils/toastBus.test.ts',
  'utils/ttsPosition.test.ts',
  'utils/schemas.test.ts',
  'controllers/bookSessionController.test.ts',
  'controllers/ttsController.test.ts',
  'state/createStore.test.ts',
  'contexts/ReaderContext.test.ts',
  'contexts/ReaderEpubSession.test.ts',
  'contexts/UIContext.test.ts',
  'contexts/ProgressContext.test.ts',
  'contexts/TTSContext.test.ts',
  'contexts/AnnotationsContext.test.ts',
  'hooks/useMarkdownScrollProgress.test.ts',
  'hooks/useEpubNavigation.test.ts',
  'hooks/useTocNavigation.test.ts',
  'hooks/useEpubScrollProgress.test.ts',
  'hooks/useBookFileActions.test.ts',
  'hooks/useBookContentLoader.test.ts',
  'hooks/useElectronBridge.test.ts',
  'hooks/useMermaidModal.test.ts',
  'hooks/useMarkdownBookState.test.ts',
  'hooks/useSettingsReset.test.ts',
  'components/components.test.ts',
  'components/MermaidModal.test.ts',
  'components/MediaLightboxModal.test.ts',
  'components/RsvpReaderModal.test.ts',
  'components/SettingsModal.test.ts',
  'components/DropZone.test.ts',
  'components/BookMetadataModal.test.ts',
  'components/LibraryHome.test.ts',
  'components/Viewers.integration.test.ts',
  'components/RenderIsolation.test.ts',
  'components/BottomBar.test.ts',
  'components/Header.test.ts',
  'components/BossKeyVeil.test.ts',
  'components/ErrorBoundary.test.ts',
  'utils/sanitizeConfig.test.ts',
  'hooks/useMarkdownFolding.test.ts',
  'components/FrontmatterPropertiesCard.test.ts',
  'hooks/useSafeTimeout.test.ts',
  'hooks/useDocumentSearch.test.ts',
  'hooks/useReadingTimer.test.ts',
  'hooks/useMarkdownTaskList.test.ts',
  'hooks/useHighlights.test.ts',
  'hooks/useBookmarks.test.ts',
  'hooks/useMermaidHydration.test.ts',
  'components/MarkdownMermaidHydration.test.ts',
  'components/MarkdownCodeLineNumbers.test.ts',
  'components/MarkdownTableTools.test.ts',
  'hooks/usePresence.test.ts',
  'hooks/useModalFocusTrap.test.ts',
  'hooks/useHotkeys.test.ts',
  'hooks/useGamepadNavigation.test.ts',
  'hooks/useAutoScroll.test.ts',
  'hooks/usePageNavigation.test.ts',
  'components/Sidebar.test.ts',
  'components/AssetsTab.test.ts',
  'components/ToastHost.test.ts',
  'electron/filePayload.test.ts',
  'electron/diskEpubReader.test.ts',
  'electron/bookSessions.test.ts',
  'electron/vaultSessions.test.ts',
  'electron/windowState.test.ts',
  'electron/sourceFiles.test.ts',
  'electron/portableMode.test.ts',
  'electron/buildInfo.test.ts',
  'electron/updatePolicy.test.ts',
  'electron/updateStorage.test.ts',
  'electron/updateEngine.test.ts',
  'electron/updateIpc.test.ts',
  'controllers/updateController.test.ts',
  'contexts/UpdateContext.test.ts',
  'components/SettingsUpdatesTab.test.ts',
  'components/UpdateSnackbar.test.ts',
  'electron/desktopCraftIpc.test.ts',
  'electron/exportPdfIpc.test.ts',
  'electron/installerAssets.test.js',
  'hooks/useBookFileActions.integration.test.ts',
  'hooks/useMarkdownContentEvents.test.ts',
  'services/markdown/preprocessors.test.ts',
  'hooks/reader/useReaderTextSelection.test.ts',
  'hooks/useHighlightsGuards.test.ts',
  'components/modals.a11y.test.ts',
  'hooks/useTTSContextIdentity.test.ts',
  'hooks/useTtsSentenceHighlighter.test.ts',
  'contexts/ReaderContextQueueFailure.test.ts',
  'components/EpubChapterPagination.test.ts',
  'components/TextSelectionMenu.test.ts',
  'components/HighlightPopover.test.ts',
  'components/FootnotePopover.test.ts',
  'components/BottomBarScrubber.test.ts',
  'components/AutoScrollBar.test.ts',
  'components/themeInversion.test.ts',
  'components/TtsPlayerPresence.test.ts',
  'utils/fonts.test.ts',
  'components/sidebar/deleteFlows.test.ts',
  'components/sidebar/tocUtils.test.ts',
  'hooks/useTtsVoices.test.ts',
  'services/ttsText.test.ts',
  'services/rsvpEngine.test.ts',
  'contexts/StrictMode.test.ts',
  'components/MarkdownPagination.test.ts',
  'components/ViewerPageNavigation.test.ts',
  'components/MarkdownWikiLinks.test.ts',
  'components/ui/M3ESwitch.test.ts',
  'components/ui/M3ESlider.test.ts',
  'components/ui/M3ELoadingIndicator.test.ts',
  'components/ui/M3EWavyProgress.test.ts',
  'components/ui/M3ESplitButton.test.ts',
  'components/M3EMenuPopover.test.ts',
  'components/ThemeQuickPicker.test.ts',
  'utils/clipboard.test.ts',
  'helpers/infrastructure.test.ts',
  'electron/windowsArtifacts.test.js',
];

const testsRoot = fileURLToPath(new URL('.', import.meta.url));
// 自身判定用相对路径：只排除 tests/ 根目录下的 index.test.ts，
// 子目录里同名的 index.test.ts 仍会像其他文件一样被扫描与登记。
const selfFile = 'index.test.ts';
const TEST_FILE_PATTERN = /\.test\.(ts|tsx|js|jsx)$/;
// Playwright Electron E2E 与静态夹具不归 Node Test Runner 管理，在顶层显式隔离。
const EXCLUDED_TOP_LEVEL_DIRS = new Set(['e2e', 'fixtures']);

function collectTestFilesOnDisk(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (dir === testsRoot && EXCLUDED_TOP_LEVEL_DIRS.has(entry.name)) continue;
      files.push(...collectTestFilesOnDisk(full));
      continue;
    }
    if (!TEST_FILE_PATTERN.test(entry.name)) continue;
    const relativePath = relative(testsRoot, full).replace(/\\/g, '/');
    if (relativePath === selfFile) continue;
    files.push(relativePath);
  }
  return files;
}

function describeRegistrationProblems(): string[] {
  const problems: string[] = [];
  const onDisk = collectTestFilesOnDisk(testsRoot).sort();
  const unregistered = onDisk.filter(f => !registeredTestFiles.includes(f));
  const stale = registeredTestFiles.filter(f => !onDisk.includes(f));

  if (unregistered.length > 0) {
    problems.push(
      `以下测试文件存在于 tests/ 但未登记到 ${selfFile} 的 registeredTestFiles，将被静默跳过：\n  ${unregistered.join('\n  ')}`,
    );
  }
  if (stale.length > 0) {
    problems.push(
      `以下登记项在磁盘上不存在（已被删除或移动）：\n  ${[...new Set(stale)].join('\n  ')}`,
    );
  }

  // 注册表去重与格式检查：重复登记会重复执行；非规范化路径会在 Windows
  // 上产生比较歧义；登记顺序即执行顺序，因此不改写顺序，只校验一致性。
  const duplicates = [
    ...new Set(registeredTestFiles.filter((f, i) => registeredTestFiles.indexOf(f) !== i)),
  ];
  if (duplicates.length > 0) {
    problems.push(
      `registeredTestFiles 存在重复登记项（会重复执行）：\n  ${duplicates.join('\n  ')}`,
    );
  }
  const malformed = registeredTestFiles.filter(
    f => f.includes('\\') || f.startsWith('./') || f.startsWith('/') || f !== f.trim(),
  );
  if (malformed.length > 0) {
    problems.push(
      `registeredTestFiles 存在未规范化的相对路径（应为 POSIX 风格，如 hooks/useHotkeys.test.ts）：\n  ${[...new Set(malformed)].join('\n  ')}`,
    );
  }

  // 每个登记文件必须真的包含用例：文件被清空/整体注释掉/全部 skip 时
  // 仅仅是“文件存在”并不足以证明有回归保护。
  for (const file of [...new Set(registeredTestFiles)]) {
    const absolutePath = join(testsRoot, file);
    if (!onDisk.includes(file)) continue; // 已由 stale 报告覆盖
    let source: string;
    try {
      source = readFileSync(absolutePath, 'utf8');
    } catch (error) {
      problems.push(`测试文件 ${file} 无法读取：${String(error)}`);
      continue;
    }
    const reasons: string[] = [];
    const hasCase = /(^|[^.\w])test\s*\(/m.test(source) || /(^|[^.\w])it\s*\(/m.test(source);
    if (!hasCase) {
      reasons.push('没有任何 test(...) / it(...) 用例（文件可能被清空或整体注释）');
    }
    if (
      /\b(?:test|it|describe)\.skip\s*\(/.test(source) ||
      /\{\s*(?:[^{}]*,\s*)?skip\s*:\s*(?:true|['"`])/.test(source)
    ) {
      reasons.push('包含 test.skip( / describe.skip( 或 { skip: true }（禁用用例不被允许）');
    }
    if (
      /\b(?:test|it|describe)\.only\s*\(/.test(source) ||
      /\{\s*(?:[^{}]*,\s*)?only\s*:\s*true\b/.test(source)
    ) {
      reasons.push('包含 test.only( / describe.only( 或 { only: true }（只跑部分用例不被允许）');
    }
    if (reasons.length > 0) {
      problems.push(`测试文件 ${file}：\n    - ${reasons.join('\n    - ')}`);
    }
  }

  return problems;
}

function normalizeRequestedTestFile(input: string): string {
  return input
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^tests\//, '');
}

function resolveFilesToRun(): string[] {
  const requested = process.env.LUMIREAD_TEST_FILE?.trim();
  if (!requested) return registeredTestFiles;
  const targets = requested.split(',').map(normalizeRequestedTestFile).filter(Boolean);
  if (targets.length === 0) return registeredTestFiles;
  const unknown = targets.filter(file => !registeredTestFiles.includes(file));
  if (unknown.length > 0) {
    throw new Error(
      `LUMIREAD_TEST_FILE 包含未在 ${selfFile} 登记的测试文件：\n  ${unknown.join('\n  ')}`,
    );
  }
  return [...new Set(targets)];
}

// 注册守卫：磁盘测试文件与注册表必须一一对应、无重复、无非规范化路径，
// 且每个登记文件必须确实包含可执行用例；任何一条不满足即中断整个入口。
const registrationProblems = describeRegistrationProblems();
if (registrationProblems.length > 0) {
  throw new Error(`测试注册守卫失败：\n${registrationProblems.join('\n\n')}`);
}

const filesToRun = resolveFilesToRun();
// 入口输出一条注册规模日志，方便 CI 定位“文件被悄悄移除”类回归。
if (filesToRun.length === registeredTestFiles.length) {
  console.log(
    `[tests] 注册 ${registeredTestFiles.length} 个测试文件（tests/ 根目录：${testsRoot}）`,
  );
} else {
  console.log(
    `[tests] 已通过全量注册守卫（${registeredTestFiles.length} 个文件），定向执行 ${filesToRun.length} 个文件：${filesToRun.join(', ')}`,
  );
}

await describe('LumiRead regression suite', async () => {
  const globalRestorations: Array<() => void> = [];
  beforeEach(() => {
    globalRestorations.push(captureGlobalState());
  });
  afterEach(async () => {
    try {
      await cleanupDomEnvironments();
    } finally {
      globalRestorations.pop()?.();
    }
  });
  for (const file of filesToRun) {
    await import(pathToFileURL(join(testsRoot, file)).href);
  }
});
