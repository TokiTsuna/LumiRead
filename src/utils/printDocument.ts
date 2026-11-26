import type { BookFormat } from '@/types/reader';
import type { ReaderViewportHandle } from '@/types/viewport';
import { waitForFontsReady } from '@/utils/fonts';
import { showToast } from '@/utils/toastBus';

const PREPARATION_TIMEOUT_MS = 5_000;
type HydrateDiagram = (diagram: HTMLElement) => Promise<void>;
const diagramHydrators = new WeakMap<HTMLElement, HydrateDiagram>();

export function registerPrintDiagramHydrator(
  content: HTMLElement,
  hydrate: HydrateDiagram,
): () => void {
  diagramHydrators.set(content, hydrate);
  return () => {
    if (diagramHydrators.get(content) === hydrate) diagramHydrators.delete(content);
  };
}

export async function prepareDocumentForPrint(content: HTMLElement): Promise<void> {
  const hydrate = diagramHydrators.get(content);
  const deadline = new AbortController();
  async function hydrateDiagrams(): Promise<void> {
    if (!hydrate) return;
    for (const diagram of content.querySelectorAll<HTMLElement>('.lumi-mermaid-container')) {
      if (deadline.signal.aborted || !content.isConnected) return;
      await hydrate(diagram);
    }
  }

  // Start loading all in-document images, including lazy images outside the viewport.
  const images = Array.from(content.querySelectorAll('img'), image => {
    if (image.loading === 'lazy') image.loading = 'eager';
    return image.decode?.().catch(() => undefined);
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.all([hydrateDiagrams(), ...images]),
      new Promise<void>(resolve => {
        timer = setTimeout(() => {
          deadline.abort();
          resolve();
        }, PREPARATION_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  await waitForFontsReady();
}

let printing = false;

export function pdfExportLabel(format: BookFormat): string {
  return format === 'epub' ? '导出当前章节为 PDF' : '导出 PDF';
}

/** Both chrome and commands prepare the mounted document before invoking the print backend. */
export async function printDocument(
  getViewport: () => ReaderViewportHandle | null,
  pdfFilename?: string,
): Promise<void> {
  if (printing) return;
  const content = getViewport()?.getContentElement();
  if (!content?.isConnected || content.hidden) {
    showToast('请在文档加载完成后重试');
    return;
  }

  printing = true;
  try {
    const firstElement = content.firstElementChild;
    await prepareDocumentForPrint(content);
    if (
      content !== getViewport()?.getContentElement() ||
      content.hidden ||
      !content.isConnected ||
      firstElement !== content.firstElementChild
    ) {
      showToast('阅读内容已切换，请重试');
      return;
    }
    if (pdfFilename !== undefined && window.electronAPI?.exportPdf) {
      const filename = await window.electronAPI.exportPdf(pdfFilename);
      if (filename) showToast(`已导出 ${filename}`);
    } else {
      window.print();
    }
  } catch (error) {
    console.warn('打印或导出文档失败', error);
    showToast('打印或导出文档失败，请重试');
  } finally {
    printing = false;
  }
}
