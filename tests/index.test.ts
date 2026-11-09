import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 测试文件注册表：顺序即执行顺序。新增测试文件必须在此登记，
// 否则下方注册守卫会直接失败（避免新测试被静默跳过）。
const registeredTestFiles = [
  'services/epubParser.test.ts',
  'services/textParser.test.ts',
  'services/search.test.ts',
  'services/storage.test.ts',
  'services/markdownParser.test.ts',
  'services/mermaidService.test.ts',
  'services/tts.test.ts',
  'services/electron.test.ts',
  'utils/htmlUtils.test.ts',
  'utils/textMatches.test.ts',
  'utils/readerNavigation.test.ts',
  'utils/sanitizeFactory.test.ts',
  'utils/documentStream.test.ts',
  'utils/exporter.test.ts',
  'utils/withBookGuard.test.ts',
  'utils/writeQueue.test.ts',
  'shared/textEncoding.test.ts',
  'utils/bookMetadata.test.ts',
  'utils/codeTheme.test.ts',
  'utils/fileFingerprint.test.ts',
  'utils/linkUtils.test.ts',
  'utils/toastBus.test.ts',
  'utils/schemas.test.ts',
  'contexts/ReaderContext.test.ts',
  'contexts/UIContext.test.ts',
  'contexts/ProgressContext.test.ts',
  'hooks/useMarkdownScrollProgress.test.ts',
  'hooks/useEpubNavigation.test.ts',
  'hooks/useTocNavigation.test.ts',
  'hooks/useEpubScrollProgress.test.ts',
  'hooks/useBookFileActions.test.ts',
  'hooks/useBookContentLoader.test.ts',
  'components/components.test.ts',
  'components/ErrorBoundary.test.ts',
  'utils/sanitizeConfig.test.ts',
  'hooks/useMarkdownFolding.test.ts',
  'components/FrontmatterPropertiesCard.test.ts',
  'hooks/usePollCleanup.test.ts',
  'hooks/useSafeTimeout.test.ts',
  'hooks/useDocumentSearch.test.ts',
  'hooks/useMarkdownTaskList.test.ts',
  'hooks/useHighlights.test.ts',
  'hooks/useBookmarks.test.ts',
  'hooks/useMermaidHydration.test.ts',
  'hooks/usePresence.test.ts',
  'hooks/useHotkeys.test.ts',
];

const testsRoot = fileURLToPath(new URL('.', import.meta.url));
const selfFile = 'index.test.ts';

function collectTestFilesOnDisk(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === selfFile) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTestFilesOnDisk(full));
    } else if (entry.name.endsWith('.test.ts') || entry.name.endsWith('.test.js')) {
      files.push(relative(testsRoot, full).replace(/\\/g, '/'));
    }
  }
  return files;
}

// 注册守卫：磁盘测试文件与注册表必须一一对应，不一致即中断整个入口。
const onDisk = collectTestFilesOnDisk(testsRoot).sort();
const unregistered = onDisk.filter(f => !registeredTestFiles.includes(f));
const stale = registeredTestFiles.filter(f => !onDisk.includes(f));
if (unregistered.length > 0 || stale.length > 0) {
  const lines: string[] = [];
  if (unregistered.length > 0) {
    lines.push(
      `以下测试文件存在于 tests/ 但未登记到 ${selfFile} 的 registeredTestFiles，将被静默跳过：\n  ${unregistered.join('\n  ')}`,
    );
  }
  if (stale.length > 0) {
    lines.push(`以下登记项在磁盘上不存在（已被删除或移动）：\n  ${stale.join('\n  ')}`);
  }
  throw new Error(`测试注册守卫失败：\n${lines.join('\n')}`);
}

await describe('LumiRead regression suite', async () => {
  for (const file of registeredTestFiles) {
    await import(pathToFileURL(join(testsRoot, file)).href);
  }
});
