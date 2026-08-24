import test from 'node:test';

import './services/epubParser.test.ts';
import './services/search.test.ts';
import './services/storage.test.ts';
import './services/markdownParser.test.ts';
import './services/mermaidService.test.ts';
import './services/tts.test.ts';
import './services/electron.test.ts';
import './utils/htmlUtils.test.ts';
import './utils/readerNavigation.test.ts';
import './utils/sanitizeFactory.test.ts';
import './utils/documentStream.test.ts';
import './utils/exporter.test.ts';
import './utils/withBookGuard.test.ts';
import './utils/writeQueue.test.ts';
import './utils/encodingUtils.test.ts';
import './utils/bookMetadata.test.ts';
import './utils/fileFingerprint.test.ts';
import './utils/linkUtils.test.ts';
import './utils/schemas.test.ts';
import './contexts/ReaderContext.test.ts';
import './hooks/useMarkdownScrollProgress.test.ts';
import './hooks/useEpubNavigation.test.ts';
import './hooks/useTocNavigation.test.ts';
import './hooks/useEpubScrollProgress.test.ts';
import './components/components.test.ts';
import './components/ErrorBoundary.test.ts';

test.after(() => {
  // Ensure clean process termination for test runners
  setTimeout(() => {
    process.exit(0);
  }, 100).unref();
});
