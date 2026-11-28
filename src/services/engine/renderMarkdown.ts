import { applyTextRules, type TextRules } from '@/utils/textCleanupRules';
import type { DefaultTreeAdapterTypes } from 'parse5';
import { Marked, Parser, type Tokens } from 'marked';
import {
  formatCodeLanguageLabel,
  highlightCode,
  preloadCodeLanguages,
  readCodeLanguage,
} from '@/services/markdown/codeHighlight';
import type { TocItem } from '@/types/reader';
import { countCodeLines } from '@/utils/codeLines';
import { decodeHtmlEntities, escapeHtml, HTML_TAG_REGEX } from '@/utils/htmlUtils';
import { normalizeHeadingSlug } from '@/utils/wikiLinks';
import { makeProtectStart, makeProtectEnd } from '@/utils/protectTokens';
import { chunkDocumentHtml, type RawDocument } from './documentWorkerProtocol';
import { KatexNotReadyError, preloadKatex, transformMathInProtected } from '../markdown/math';
import { transformObsidianHighlightsInProtected } from '../markdown/highlights';
import { transformWikiLinksInProtected } from '../markdown/wikilinks';
import { transformFootnotesInProtected } from '../markdown/footnotes';
import { protectCodeBlocks } from '../markdown/protectCodeBlocks';
import { processObsidianCallouts } from '../markdown/callouts';

type TableColumnClass = 'lumi-col--narrow' | 'lumi-col--label' | 'lumi-col--wide';

const TABLE_TOOLBAR = `<div class="table-toolbar select-none font-sans" data-lumi-decoration="true" aria-hidden="true">
  <button type="button" class="table-tool-btn select-none" data-lumi-decoration="true" aria-hidden="true" data-table-action="markdown" title="复制为 Markdown">MD</button>
  <button type="button" class="table-tool-btn select-none" data-lumi-decoration="true" aria-hidden="true" data-table-action="tsv" title="复制为 TSV">TSV</button>
  <button type="button" class="table-tool-btn select-none" data-lumi-decoration="true" aria-hidden="true" data-table-action="expand" title="全屏宽表" aria-haspopup="dialog">全屏</button>
</div>`;

const WIDE_TABLE_CHARACTER =
  /[\p{Script=Han}\u3000-\u312f\u31a0-\u31bf\uac00-\ud7a3\ufe10-\ufe19\ufe30-\ufe6b\uff01-\uff60\uffe0-\uffe6]/u;

function classifyTableColumns(
  token: Tokens.Table,
  mathText: ReadonlyMap<string, string>,
): (TableColumnClass | undefined)[] {
  if (token.header.length < 3) return [];

  const parser = new Parser({});
  const rows = [token.header, ...token.rows];
  return token.header.map((_, column) => {
    const lengths = rows.map(row => {
      const html = parser.parseInline(row[column].tokens);
      const text = decodeHtmlEntities(html.replace(HTML_TAG_REGEX, ''))
        .replace(
          /%%KATEX_(?:BLOCK|INLINE)_[^%]+%%/g,
          placeholder => mathText.get(placeholder) ?? placeholder,
        )
        .replace(/[ \t\r\n\f]+/g, ' ')
        .trim();
      let length = 0;
      for (const character of text) {
        length += WIDE_TABLE_CHARACTER.test(character) ? 2 : 1;
      }
      return length;
    });
    lengths.sort((a, b) => a - b);
    const p80 = lengths[Math.ceil(lengths.length * 0.8) - 1];
    const maxLen = lengths[lengths.length - 1];

    if (p80 <= 6 && maxLen <= 10) return 'lumi-col--narrow';
    if (p80 > 20) return 'lumi-col--wide';
    if (p80 >= 7) return 'lumi-col--label';
    return undefined;
  });
}

// Convert flat headings list to hierarchical tree
function buildHeadingTree(flatHeadings: { id: string; title: string; level: number }[]): TocItem[] {
  const root: TocItem[] = [];
  const stack: { item: TocItem; level: number }[] = [];

  for (const h of flatHeadings) {
    const node: TocItem = {
      id: h.id,
      title: h.title,
      level: h.level,
      targetId: h.id,
      children: [],
    };

    while (stack.length > 0 && stack[stack.length - 1].level >= h.level) {
      stack.pop();
    }

    if (stack.length === 0) {
      root.push(node);
    } else {
      const parent = stack[stack.length - 1].item;
      if (!parent.children) parent.children = [];
      parent.children.push(node);
    }

    stack.push({ item: node, level: h.level });
  }

  return root;
}

/**
 * 1. YAML Frontmatter parser & cleaner
 * Extracts metadata block from top of document (--- ... ---)
 */
export async function extractFrontmatter(markdown: string): Promise<{
  content: string;
  frontmatter: Record<string, unknown> | null;
}> {
  const frontmatterRegex = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
  const match = markdown.match(frontmatterRegex);

  if (!match) {
    return { content: markdown, frontmatter: null };
  }

  const { parse } = await import('yaml');

  let parsed: unknown;
  try {
    parsed = parse(match[1]);
  } catch {
    // YAML 解析失败：不剥离区块，原文整体保留（M6）
    return { content: markdown, frontmatter: null };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    // 非 mapping（标量/数组）：原文整体保留，避免静默吞掉区块文本（M6）
    return { content: markdown, frontmatter: null };
  }

  const record = parsed as Record<string, unknown>;
  return {
    content: markdown.slice(match[0].length),
    frontmatter: Object.keys(record).length > 0 ? record : null,
  };
}

/**
 * Main Markdown Parser Pipeline
 */
export async function renderMarkdown(
  markdownText: string,
  signal?: AbortSignal,
  rules?: TextRules,
): Promise<RawDocument> {
  signal?.throwIfAborted();
  const flatHeadings: { id: string; title: string; level: number }[] = [];
  let headingCounter = 0;

  // 1. Extract YAML Frontmatter
  const { content: cleanMarkdown, frontmatter } = await extractFrontmatter(markdownText);
  signal?.throwIfAborted();

  // Share code protection across the ordered transforms; footnotes restore their own definitions.
  const { processed, restore, fenceLanguages } = protectCodeBlocks(cleanMarkdown, 'MD_CODE');

  // 2. Preprocess Math (Katex)
  let math: ReturnType<typeof transformMathInProtected>;
  try {
    math = transformMathInProtected(processed);
  } catch (error) {
    if (!(error instanceof KatexNotReadyError)) throw error;
    await preloadKatex();
    signal?.throwIfAborted();
    math = transformMathInProtected(processed);
  }
  const { processed: withMath, mathMap, mathTextMap } = math;

  // 3. Preprocess Obsidian Highlights (==...==)
  const withHighlights = transformObsidianHighlightsInProtected(withMath);

  // 4. Preprocess Obsidian WikiLinks ([[...]])
  const withWikiLinks = transformWikiLinksInProtected(withHighlights);

  // 5. Preprocess Footnotes ([^1])
  const withFootnotes = transformFootnotesInProtected(withWikiLinks, restore);

  // 6. Configure Marked with custom renderers
  const marked = new Marked();

  // Custom renderer for headings with IDs, section folding buttons, task lists, and mermaid
  marked.use({
    renderer: {
      heading({ tokens, depth }) {
        const text = this.parser.parseInline(tokens);
        const plainTitle = text.replace(/<(?:"[^"]*"|'[^']*'|[^'">])*>/g, '').trim();
        // Sidebar TOC title must be human-readable plain text (F-D06-05):
        // marked escapes inline HTML entities (& -> &amp;) and math was replaced
        // by %%KATEX_*%% placeholders, so decode entities and backfill the raw
        // equation text (never the KaTeX HTML) before pushing the heading node.
        // Rendered body HTML (`text`) keeps the KaTeX placeholders untouched.
        const decodedTitle = decodeHtmlEntities(plainTitle);
        const hasRules = Boolean(rules?.some(rule => rule.enabled));
        const cleanedTitle = hasRules
          ? decodedTitle
              .split(/(%%KATEX_(?:BLOCK|INLINE)_[^%]+%%)/g)
              .map((part, idx) => (idx % 2 === 1 ? part : applyTextRules(part, rules)))
              .join('')
          : decodedTitle;
        const titleWithMath = cleanedTitle.replace(
          /%%KATEX_(?:BLOCK|INLINE)_[^%]+%%/g,
          token => mathTextMap.get(token) ?? token,
        );
        const id = `heading-${headingCounter++}`;
        flatHeadings.push({ id, title: titleWithMath || `Heading ${depth}`, level: depth });

        return `
          <h${depth} id="${id}" class="reader-heading scroll-mt-20 group relative flex items-center gap-2" data-heading-level="${depth}" data-heading-id="${id}" data-heading-slug="${escapeHtml(normalizeHeadingSlug(titleWithMath))}">
            <button type="button" class="heading-fold-btn -ml-6 w-5 h-5 flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity text-m3e-on-surface-variant hover:text-m3e-on-surface hover:bg-m3e-state-hover rounded-full cursor-pointer select-none" aria-expanded="true" data-heading-id="${id}" data-heading-level="${depth}" title="折叠/展开当前章节 (Fold/Unfold Section)">
              <svg aria-hidden="true" class="w-3.5 h-3.5 fold-icon transform transition-transform duration-200" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            <span aria-hidden="true" class="heading-anchor text-m3e-primary/50 group-hover:text-m3e-primary select-none text-[0.8em] font-mono">#</span>
            <span class="heading-text flex-1">${text}</span>
          </h${depth}>
        `;
      },
      listitem(item) {
        const inner = this.parser.parse(item.tokens, !!item.loose);
        if (item.task) {
          const checked = !!item.checked;
          return `
            <li class="task-list-item flex items-start gap-2.5 my-1.5 list-none -ml-4">
              <input type="checkbox" ${checked ? 'checked' : ''} class="task-list-checkbox mt-1 w-4 h-4 rounded border border-m3e-outline accent-m3e-primary focus-visible:outline-m3e-primary cursor-pointer" />
              <div class="task-content flex-1 text-xs ${checked ? 'line-through opacity-60' : ''}">
                ${inner}
              </div>
            </li>
          `;
        }
        return `<li>${inner}</li>`;
      },
      code(token) {
        const text = 'text' in token ? token.text : '';
        const lang = token.lang ?? '';
        const baseLang = readCodeLanguage(lang);

        if (baseLang === 'mermaid') {
          const cleanCode = text.trim();
          const encoded = encodeURIComponent(cleanCode);
          return `
            <!--LUMI_MERMAID_START-->${makeProtectStart('mermaid')}<div class="lumi-mermaid-container my-6 border border-m3e-outline-variant/65 bg-m3e-container-low rounded-m3e-md overflow-hidden font-sans select-none shadow-m3e-1" data-mermaid-code="${encoded}" data-mermaid-rendered="false">
              <div class="lumi-mermaid-header flex items-center justify-between px-3.5 py-2 bg-m3e-container-default border-b border-m3e-outline-variant/50 text-xs font-mono select-none text-m3e-on-surface">
                <div class="flex items-center gap-2 font-bold tracking-wider text-[11px]">
                  <span aria-hidden="true" class="size-2 rounded-full bg-m3e-primary inline-block"></span>
                  <span class="text-m3e-on-surface">MERMAID DIAGRAM</span>
                </div>
                <div class="flex items-center gap-1.5">
                  <button type="button" class="lumi-mermaid-copy-btn" title="复制 Mermaid 源码">
                    <svg aria-hidden="true" class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                    <span>COPY</span>
                  </button>
                  <button type="button" class="lumi-mermaid-zoom-btn" title="全屏放大与漫游 (Zoom/Pan)">
                    <svg aria-hidden="true" class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" /></svg>
                    <span>ZOOM</span>
                  </button>
                </div>
              </div>
              <div class="lumi-mermaid-body p-4 sm:p-6 flex justify-center overflow-x-auto min-h-[100px] items-center">
                <div class="lumi-mermaid-loading flex items-center gap-2 text-m3e-on-surface-variant font-mono text-xs">
                  <span aria-hidden="true" class="inline-block size-2 bg-m3e-primary rounded-full animate-ping"></span>
                  <span>RENDERING DIAGRAM...</span>
                </div>
              </div>
              <pre class="hidden mermaid-print-source">${escapeHtml(cleanCode)}</pre>
            </div>${makeProtectEnd('mermaid')}<!--LUMI_MERMAID_END-->
          `;
        }

        const { language: validLang, html: highlighted } = highlightCode(text, baseLang);
        const languageLabel = escapeHtml(formatCodeLanguageLabel(lang));
        const lineCount = countCodeLines(text);
        const foldable = lineCount > 40;

        return `
          <!--LUMI_CODE_START-->${makeProtectStart('code')}<div class="code-block-wrapper my-6 rounded-m3e-md border border-m3e-outline-variant/65 bg-m3e-container-low text-m3e-on-surface shadow-m3e-1 overflow-hidden"${foldable ? ` data-code-line-count="${lineCount}"` : ''}>
            <div class="code-header flex items-center justify-between gap-2 px-3.5 py-2 bg-m3e-container-default border-b border-m3e-outline-variant/55 text-m3e-on-surface-variant select-none font-mono">
              <span class="text-[11px] font-medium tracking-wide text-m3e-on-surface-variant">${languageLabel}</span>
              <div class="code-actions flex items-center gap-1.5">
                <button type="button" class="code-wrap-btn min-h-6 justify-center" aria-pressed="false" title="切换自动换行" aria-label="切换自动换行">
                  <svg aria-hidden="true" class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 6h18M3 12h15a3 3 0 1 1 0 6h-4m2-3-3 3 3 3M3 18h6" /></svg>
                </button>
                <button type="button" class="copy-code-btn">
                  <svg aria-hidden="true" class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                  <span>COPY</span>
                </button>
              </div>
            </div>
            <div class="code-body relative">
              <pre class="code-pre overflow-x-auto"><code class="hljs${validLang ? ` language-${validLang}` : ''}">${highlighted}</code></pre>
            </div>
            ${
              foldable
                ? `<div class="code-fold-footer" data-print-hide>
              <button type="button" class="code-fold-btn select-none cursor-pointer rounded-full border border-m3e-outline-variant/75 bg-m3e-container-low px-3 py-1 text-xs font-medium text-m3e-on-surface hover:bg-m3e-state-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary" data-lumi-decoration="true" aria-hidden="true" aria-expanded="false">展开全部 ${lineCount} 行</button>
            </div>`
                : ''
            }
          </div>${makeProtectEnd('code')}<!--LUMI_CODE_END-->
        `;
      },
      table(token) {
        const colCount = token.header.length;
        const columnClasses = classifyTableColumns(token, mathTextMap);
        const renderCell = (cell: Tokens.TableCell, column: number): string => {
          const tag = cell.header ? 'th' : 'td';
          const scope = cell.header ? ' scope="col"' : '';
          const columnClass = columnClasses[column];
          const classAttr = columnClass ? ` class="${columnClass}"` : '';
          return `<${tag}${scope} data-align="${cell.align ?? 'left'}"${classAttr}>${this.parser.parseInline(cell.tokens)}</${tag}>`;
        };
        const headerCells = token.header.map(renderCell).join('');
        const bodyRows = token.rows.map(row => `<tr>${row.map(renderCell).join('')}</tr>`).join('');

        // Adjoin the toolbar and scroll wrapper so removing the decoration adds no text.
        return `
          <div class="table-wrapper my-6 rounded-m3e-md border border-m3e-outline-variant/65 bg-m3e-container-low text-m3e-on-surface shadow-m3e-1 overflow-hidden" tabindex="0">
            ${TABLE_TOOLBAR}<div class="table-scroll${token.rows.length > 25 ? ' table-scroll--tall' : ''}"><table class="lumi-table" data-cols="${colCount}">
              <thead><tr>${headerCells}</tr></thead>
              <tbody>${bodyRows}</tbody>
            </table></div>
          </div>
        `;
      },
    },
  });

  const tokens = marked.lexer(restore(withFootnotes));
  const languages = new Set(fenceLanguages);
  // Marked also recognizes fences starting on the same line as a list marker.
  marked.walkTokens(tokens, token => {
    if (token.type === 'code' && typeof token.lang === 'string') languages.add(token.lang);
    // Marked concatenates visitor results. An empty batch avoids copying a
    // growing array of undefined values for documents with many short blocks.
    return [];
  });
  await preloadCodeLanguages(languages);
  signal?.throwIfAborted();
  let rawHtml = marked.parser(tokens);

  // Restore Math placeholders
  rawHtml = rawHtml.replace(
    /%%KATEX_(?:BLOCK|INLINE)_[^%]+%%/g,
    token => mathMap.get(token) ?? token,
  );

  // 7. Process Obsidian Callouts
  // M34：callout 处理异常（极端畸形嵌套）不得让整篇解析失败——降级为
  // 原文渲染，文档仍可打开阅读。
  try {
    rawHtml = processObsidianCallouts(rawHtml);
  } catch (err) {
    console.warn('Callout 处理失败，按原文渲染:', err);
  }

  if (rules?.some(rule => rule.enabled)) {
    const { parseFragment, serialize } = await import('parse5');
    const fragment = parseFragment(rawHtml);
    const protectedTags = new Set([
      'code',
      'pre',
      'math',
      'svg',
      'script',
      'style',
      'textarea',
      'button',
    ]);
    const pending: DefaultTreeAdapterTypes.ChildNode[] = [...fragment.childNodes];
    while (pending.length) {
      const node = pending.pop()!;
      if ('value' in node) node.value = applyTextRules(node.value, rules);
      if (!('tagName' in node) || protectedTags.has(node.tagName)) continue;
      const classes = node.attrs.find(attr => attr.name === 'class')?.value.split(/\s+/) ?? [];
      if (
        classes.some(name =>
          ['katex', 'code-block-wrapper', 'lumi-mermaid-container', 'heading-anchor'].includes(
            name,
          ),
        )
      )
        continue;
      for (const child of node.childNodes) pending.push(child);
    }
    rawHtml = serialize(fragment);
  }

  const toc = buildHeadingTree(flatHeadings);
  return { ...chunkDocumentHtml(rawHtml, 'markdown'), toc, frontmatter, hasMath: mathMap.size > 0 };
}
