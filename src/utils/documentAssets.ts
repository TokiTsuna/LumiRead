export const LUMI_ASSET_ATTR = 'data-lumi-asset-id';

export type DocumentAssetKind = 'code' | 'figure' | 'math' | 'table';
export type DocumentAssetFilter = 'all' | DocumentAssetKind;

export interface DocumentAsset {
  id: string;
  kind: DocumentAssetKind;
  ordinal: number;
  title: string;
  meta: string;
  assetId: string;
}

const ASSET_SELECTOR = [
  '.code-block-wrapper',
  'pre',
  '.lumi-mermaid-container',
  'figure',
  'img',
  '.katex-display-wrapper',
  '.katex-display',
  'math[display="block"]',
  '.table-wrapper',
  'table',
].join(', ');

const MERMAID_KEYWORDS = new Set([
  'flowchart',
  'graph',
  'sequencediagram',
  'classdiagram',
  'statediagram',
  'statediagram-v2',
  'erdiagram',
  'gantt',
  'pie',
  'mindmap',
  'journey',
  'gitgraph',
  'timeline',
  'quadrantchart',
  'xychart-beta',
  'block-beta',
  'c4context',
  'c4container',
  'c4component',
  'c4dynamic',
  'c4deployment',
  'sankey-beta',
  'requirementdiagram',
  'kanban',
]);

function truncateText(text: string, maxLength: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized || normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function extractImageFilename(src: string | null): string {
  if (!src) return '';
  const trimmed = src.trim();
  if (!trimmed || /^(?:data|blob):/i.test(trimmed)) return '';
  const withoutQuery = trimmed.split(/[?#]/)[0] ?? '';
  const segment = withoutQuery.split('/').pop() ?? '';
  return truncateText(safeDecode(segment), 64);
}

function extractCodeAsset(
  target: Element,
  ordinal: number,
  claimed: Set<Element>,
): { title: string; meta: string } | null {
  if (claimed.has(target)) return null;
  const isWrapper = target.classList.contains('code-block-wrapper');
  if (!isWrapper) {
    if (
      target.closest('.code-block-wrapper, .lumi-mermaid-container') ||
      target.classList.contains('mermaid-print-source') ||
      target.classList.contains('katex-error')
    ) {
      return null;
    }
  }

  const pre = isWrapper ? (target.querySelector('pre') ?? target) : target;
  claimed.add(target);
  claimed.add(pre);

  const codeEl = pre.querySelector('code');
  const classText = `${codeEl?.className ?? ''} ${pre.className ?? ''}`;
  const langMatch = classText.match(/\b(?:language|lang)-([a-z0-9+#._-]+)\b/i);
  let lang = langMatch?.[1]?.toLowerCase() ?? '';
  if (!lang && isWrapper) {
    const headerLang =
      target.querySelector('.code-header > span')?.textContent?.trim().toLowerCase() ?? '';
    if (!/^(?:code|text|plain\s+text)$/.test(headerLang)) {
      lang = headerLang;
    }
  }

  const rawCode = (codeEl?.textContent ?? pre.textContent ?? '').replace(/\s+$/, '');
  const lines = rawCode ? rawCode.split(/\r?\n/) : [];
  const lineCount = Math.max(1, lines.length);
  const firstLine = truncateText(lines.find(line => line.trim().length > 0) ?? '', 64);

  const title =
    lang && firstLine
      ? `${lang} · ${firstLine}`
      : firstLine
        ? firstLine
        : lang
          ? `${lang} 代码块 #${ordinal}`
          : `代码块 #${ordinal}`;
  const meta = `${(lang || 'code').toUpperCase()} · ${lineCount} 行`;
  return { title, meta };
}

function parseMermaidSummary(source: string): { title: string; diagramType: string } {
  const lines = source.split(/\r?\n/);
  let index = 0;
  let explicitTitle = '';
  let diagramType = '';
  let firstContentLine = '';

  if (lines[0]?.trim() === '---') {
    index = 1;
    while (index < lines.length && lines[index].trim() !== '---') {
      const fmTitle = lines[index].trim().match(/^title\s*:\s*(.+)$/i);
      if (fmTitle && !explicitTitle) explicitTitle = fmTitle[1].replace(/^['"]|['"]$/g, '').trim();
      index++;
    }
    if (index < lines.length && lines[index].trim() === '---') index++;
  }

  for (; index < lines.length; index++) {
    const trimmed = lines[index].trim();
    if (!trimmed || trimmed.startsWith('%%')) continue;

    if (!firstContentLine) firstContentLine = trimmed;

    const accTitleMatch = trimmed.match(/^accTitle\s*:\s*(.+)$/i);
    if (accTitleMatch && !explicitTitle) {
      explicitTitle = accTitleMatch[1].trim();
      continue;
    }

    const titleMatch = trimmed.match(/^title\s+(.+)$/i);
    if (titleMatch && !explicitTitle) {
      explicitTitle = titleMatch[1].trim();
      continue;
    }

    if (!diagramType) {
      const firstWord = trimmed.split(/[\s({[]/, 1)[0] ?? '';
      if (MERMAID_KEYWORDS.has(firstWord.toLowerCase())) {
        diagramType = firstWord;
      }
    }
  }

  return {
    title: truncateText(explicitTitle || firstContentLine, 64),
    diagramType,
  };
}

function extractFigureAsset(
  target: Element,
  ordinal: number,
  claimed: Set<Element>,
): { title: string; meta: string } | null {
  if (claimed.has(target)) return null;

  if (target.classList.contains('lumi-mermaid-container')) {
    claimed.add(target);
    const encoded = target.getAttribute('data-mermaid-code');
    const source = encoded
      ? safeDecode(encoded)
      : (target.querySelector('.mermaid-print-source')?.textContent ?? '');
    const { title, diagramType } = parseMermaidSummary(source);
    return {
      title: title || `Mermaid 图表 #${ordinal}`,
      meta: diagramType ? `MERMAID · ${diagramType}` : 'MERMAID',
    };
  }

  if (target.tagName === 'FIGURE') {
    if (target.closest('.lumi-mermaid-container')) return null;
    const img = target.querySelector('img');
    if (!img && target.querySelector('table, pre, .code-block-wrapper, .lumi-mermaid-container')) {
      return null;
    }
    claimed.add(target);
    target.querySelectorAll('img').forEach(node => claimed.add(node));
    const caption = truncateText(target.querySelector('figcaption')?.textContent ?? '', 64);
    const alt = truncateText(img?.getAttribute('alt') ?? img?.getAttribute('title') ?? '', 64);
    const filename = extractImageFilename(img?.getAttribute('src') ?? null);
    return {
      title: caption || alt || filename || `插图 #${ordinal}`,
      meta: `图 #${ordinal}`,
    };
  }

  if (target.tagName === 'IMG') {
    if (
      target.closest('figure, .lumi-mermaid-container') ||
      target.getAttribute('aria-hidden') === 'true'
    ) {
      return null;
    }
    claimed.add(target);
    const alt = truncateText(target.getAttribute('alt') ?? target.getAttribute('title') ?? '', 64);
    const filename = extractImageFilename(target.getAttribute('src'));
    return {
      title: alt || filename || `插图 #${ordinal}`,
      meta: `图 #${ordinal}`,
    };
  }

  return null;
}

function extractMathAsset(
  target: Element,
  ordinal: number,
  claimed: Set<Element>,
): { title: string; meta: string } | null {
  if (claimed.has(target)) return null;
  const isWrapper = target.classList.contains('katex-display-wrapper');
  const isKatexDisplay = target.classList.contains('katex-display');
  if (isKatexDisplay && target.closest('.katex-display-wrapper')) return null;
  if (!isWrapper && !isKatexDisplay && target.closest('.katex-display-wrapper, .katex-display')) {
    return null;
  }

  claimed.add(target);
  target
    .querySelectorAll('.katex-display, math[display="block"]')
    .forEach(node => claimed.add(node));

  const texAnnotation = truncateText(
    target.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? '',
    60,
  );
  const mathmlText = truncateText(target.querySelector('.katex-mathml')?.textContent ?? '', 60);
  const fallbackText = truncateText(target.textContent ?? '', 60);
  const title = texAnnotation || mathmlText || fallbackText || `公式 #${ordinal}`;

  return {
    title,
    meta: `公式 #${ordinal}`,
  };
}

function countRowColumns(row: Element): number {
  const cells = Array.from(row.querySelectorAll('th, td')).filter(
    cell => cell.closest('tr') === row,
  );
  return cells.reduce((total, cell) => {
    const span = Number.parseInt(cell.getAttribute('colspan') ?? '1', 10);
    return total + (Number.isFinite(span) && span > 0 ? span : 1);
  }, 0);
}

function extractTableAsset(
  target: Element,
  ordinal: number,
  claimed: Set<Element>,
): { title: string; meta: string } | null {
  if (claimed.has(target)) return null;
  const isWrapper = target.classList.contains('table-wrapper');
  if (isWrapper) {
    if (target.closest('table')) return null;
  } else if (target.closest('.table-wrapper') || target.parentElement?.closest('table')) {
    return null;
  }

  const tableEl = isWrapper ? target.querySelector('table') : target;
  if (!tableEl) return null;

  claimed.add(target);
  claimed.add(tableEl);

  const rows = Array.from(tableEl.querySelectorAll('tr')).filter(
    row => row.closest('table') === tableEl,
  );
  const theadRow = Array.from(tableEl.querySelectorAll('thead tr')).find(
    row => row.closest('table') === tableEl,
  );
  const headerRow = theadRow ?? rows[0] ?? null;
  const headerTexts = headerRow
    ? Array.from(headerRow.querySelectorAll('th, td'))
        .filter(cell => cell.closest('tr') === headerRow)
        .map(cell => truncateText(cell.textContent ?? '', 24))
        .filter(Boolean)
    : [];

  const summaryRaw =
    headerTexts.length > 0
      ? `${headerTexts.slice(0, 4).join(' / ')}${headerTexts.length > 4 ? ' …' : ''}`
      : '';
  const title = truncateText(summaryRaw, 60) || `表格 #${ordinal}`;
  const rowCount = rows.length;
  const colCount = rows.reduce((max, row) => Math.max(max, countRowColumns(row)), 0);

  return {
    title,
    meta: `${rowCount} 行 × ${colCount} 列`,
  };
}

function attachAssetId(element: Element, assetId: string): void {
  if (element.getAttribute(LUMI_ASSET_ATTR) !== assetId) {
    element.setAttribute(LUMI_ASSET_ATTR, assetId);
  }
}

/**
 * Scan a rendered reader container once in document order to index technical assets
 * (code blocks, figures/Mermaid diagrams, display math, and tables) without altering text nodes.
 */
export function extractDocumentAssets(root: ParentNode | null): DocumentAsset[] {
  if (!root || typeof root.querySelectorAll !== 'function') return [];

  const candidates = Array.from(root.querySelectorAll(ASSET_SELECTOR));
  const claimed = new Set<Element>();
  const counts: Record<DocumentAssetKind, number> = {
    code: 0,
    figure: 0,
    math: 0,
    table: 0,
  };
  const assets: DocumentAsset[] = [];

  for (const candidate of candidates) {
    if (claimed.has(candidate)) continue;

    let kind: DocumentAssetKind | null = null;
    let extracted: { title: string; meta: string } | null = null;

    if (candidate.classList.contains('code-block-wrapper') || candidate.tagName === 'PRE') {
      kind = 'code';
      extracted = extractCodeAsset(candidate, counts.code + 1, claimed);
    } else if (
      candidate.classList.contains('lumi-mermaid-container') ||
      candidate.tagName === 'FIGURE' ||
      candidate.tagName === 'IMG'
    ) {
      kind = 'figure';
      extracted = extractFigureAsset(candidate, counts.figure + 1, claimed);
    } else if (
      candidate.classList.contains('katex-display-wrapper') ||
      candidate.classList.contains('katex-display') ||
      candidate.tagName === 'MATH' ||
      candidate.tagName === 'math'
    ) {
      kind = 'math';
      extracted = extractMathAsset(candidate, counts.math + 1, claimed);
    } else if (candidate.classList.contains('table-wrapper') || candidate.tagName === 'TABLE') {
      kind = 'table';
      extracted = extractTableAsset(candidate, counts.table + 1, claimed);
    }

    if (!kind || !extracted) continue;
    const ordinal = ++counts[kind];
    const assetId = `lumi-asset-${kind}-${ordinal}`;
    attachAssetId(candidate, assetId);
    assets.push({
      id: assetId,
      kind,
      ordinal,
      title: extracted.title,
      meta: extracted.meta,
      assetId,
    });
  }

  return assets;
}

function findAssetElementByAttr(content: ParentNode, assetId: string): HTMLElement | null {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return content.querySelector<HTMLElement>(`[${LUMI_ASSET_ATTR}="${CSS.escape(assetId)}"]`);
  }
  return (
    Array.from(content.querySelectorAll<HTMLElement>(`[${LUMI_ASSET_ATTR}]`)).find(
      element => element.getAttribute(LUMI_ASSET_ATTR) === assetId,
    ) ?? null
  );
}

/**
 * Locate a previously indexed asset element inside the reader body, lazily re-indexing
 * if the DOM was committed before a sidebar scan assigned `data-lumi-asset-id`.
 */
export function queryDocumentAssetElement(
  content: ParentNode | null,
  assetId: string,
): HTMLElement | null {
  if (!content || !assetId) return null;
  const direct = findAssetElementByAttr(content, assetId);
  if (direct) return direct;
  extractDocumentAssets(content);
  return findAssetElementByAttr(content, assetId);
}
