import { Marked, type Tokens } from 'marked';
import type { Config } from 'dompurify';
import { TocItem } from '../types/reader';
import { decodeHtmlEntities, escapeHtml, HTML_TAG_REGEX } from '../utils/htmlUtils';
import { normalizeHeadingSlug } from '@/utils/wikiLinks';
import { sanitizeSafe } from '../utils/sanitizeFactory';
import { MARKDOWN_DOMPURIFY_CONFIG } from '../utils/sanitizeConfig';
import { RENDER_DECORATION_PATTERNS, buildMatchCorpus } from '../utils/documentStream';
import { makeProtectStart, makeProtectEnd, replaceProtectedBlocks } from '../utils/protectTokens';
import { KatexNotReadyError, preloadKatex, transformMathInProtected } from './markdown/math';
import { highlightCode, preloadCodeLanguages, readCodeLanguage } from './markdown/codeHighlight';
import { transformObsidianHighlightsInProtected } from './markdown/highlights';
import { transformWikiLinksInProtected } from './markdown/wikilinks';
import { transformFootnotesInProtected } from './markdown/footnotes';
import { protectCodeBlocks } from './markdown/protectCodeBlocks';
import { processObsidianCallouts } from './markdown/callouts';

// URI whitelist single source of truth lives in sanitizeConfig (M10);
// re-exported here for existing consumers/tests.
export { MARKDOWN_ALLOWED_URI_REGEXP, MARKDOWN_DOMPURIFY_CONFIG } from '../utils/sanitizeConfig';

export function sanitizeHtml(html: string, options?: Config): string {
  return sanitizeSafe(html, options);
}

export interface MarkdownParseResult {
  html: string;
  toc: TocItem[];
  wordCount: number;
  readingTimeMinutes: number;
  plainText: string;
  /** Search-oriented plain text with non-whitespace protected-block separators. */
  searchText: string;
  frontmatter: Record<string, unknown> | null;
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
export async function parseMarkdown(
  markdownText: string,
  signal?: AbortSignal,
): Promise<MarkdownParseResult> {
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
        const titleWithMath = decodeHtmlEntities(plainTitle).replace(
          /%%KATEX_(?:BLOCK|INLINE)_[^%]+%%/g,
          token => mathTextMap.get(token) ?? token,
        );
        const id = `heading-${headingCounter++}`;
        flatHeadings.push({ id, title: titleWithMath || `Heading ${depth}`, level: depth });

        return `
          <h${depth} id="${id}" class="reader-heading scroll-mt-20 group relative flex items-center gap-2" data-heading-level="${depth}" data-heading-id="${id}" data-heading-slug="${escapeHtml(normalizeHeadingSlug(titleWithMath))}">
            <button type="button" class="heading-fold-btn -ml-6 w-5 h-5 flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity text-current/40 hover:text-current hover:bg-current/10 rounded cursor-pointer select-none" aria-expanded="true" data-heading-id="${id}" data-heading-level="${depth}" title="折叠/展开当前章节 (Fold/Unfold Section)">
              <svg class="w-3.5 h-3.5 fold-icon transform transition-transform duration-200" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            <span class="heading-anchor text-swiss-red/40 group-hover:text-swiss-red select-none text-[0.8em] font-mono">#</span>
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
              <input type="checkbox" ${checked ? 'checked' : ''} class="task-list-checkbox mt-1 w-4 h-4 rounded border border-current/30 accent-red-600 focus:ring-red-500 cursor-pointer" />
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
        const lang = 'lang' in token ? token.lang : '';
        const baseLang = readCodeLanguage(lang || '');

        if (baseLang === 'mermaid') {
          const cleanCode = text.trim();
          const encoded = encodeURIComponent(cleanCode);
          return `
            <!--LUMI_MERMAID_START-->${makeProtectStart('mermaid')}<div class="lumi-mermaid-container my-6 border border-current/15 bg-current/2 rounded-md overflow-hidden font-sans select-none" data-mermaid-code="${encoded}" data-mermaid-rendered="false">
              <div class="lumi-mermaid-header flex items-center justify-between px-3 py-1.5 bg-current/5 border-b border-current/10 text-xs font-mono select-none">
                <div class="flex items-center gap-1.5 font-bold tracking-wider opacity-80 text-[11px]">
                  <span class="w-2 h-2 bg-swiss-red inline-block"></span>
                  <span class="text-current">MERMAID DIAGRAM</span>
                </div>
                <div class="flex items-center gap-1.5">
                  <button type="button" class="lumi-mermaid-copy-btn flex items-center gap-1 px-2 py-0.5 border border-current/20 hover:border-current hover:bg-current/10 transition-colors text-[10px] cursor-pointer uppercase font-bold text-current" data-code="${encoded}" title="复制 Mermaid 源码">
                    <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                    <span>COPY</span>
                  </button>
                  <button type="button" class="lumi-mermaid-zoom-btn flex items-center gap-1 px-2 py-0.5 border border-current/20 hover:border-current hover:bg-current/10 transition-colors text-[10px] cursor-pointer uppercase font-bold text-current" data-code="${encoded}" title="全屏放大与漫游 (Zoom/Pan)">
                    <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" /></svg>
                    <span>ZOOM</span>
                  </button>
                </div>
              </div>
              <div class="lumi-mermaid-body p-4 sm:p-6 flex justify-center overflow-x-auto min-h-[100px] items-center">
                <div class="lumi-mermaid-loading flex items-center gap-2 opacity-50 font-mono text-xs">
                  <span class="inline-block w-2 h-2 bg-current rounded-full animate-ping"></span>
                  <span>RENDERING DIAGRAM...</span>
                </div>
              </div>
            </div>${makeProtectEnd('mermaid')}<!--LUMI_MERMAID_END-->
          `;
        }

        const { language: validLang, html: highlighted } = highlightCode(text, baseLang);

        const encodedCode = encodeURIComponent(text);

        return `
          <!--LUMI_CODE_START-->${makeProtectStart('code')}<div class="code-block-wrapper my-5 border border-current/15 bg-neutral-950 text-neutral-200 font-mono text-xs shadow-sm rounded-sm overflow-hidden">
            <div class="code-header flex items-center justify-between px-3.5 py-1.5 bg-neutral-900 border-b border-neutral-800 text-[11px] text-neutral-400 select-none font-mono">
              <span class="font-bold uppercase tracking-wider text-neutral-300">${validLang || 'CODE'}</span>
              <button
                type="button"
                class="copy-code-btn flex items-center gap-1 px-2 py-0.5 border border-white/20 hover:border-white text-neutral-300 hover:text-white transition-colors text-[10px] cursor-pointer uppercase font-bold"
                data-code="${encodedCode}"
              >
                <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                <span>COPY</span>
              </button>
            </div>
            <pre class="p-3.5 overflow-x-auto leading-relaxed"><code class="hljs ${validLang ? `language-${validLang}` : ''}">${highlighted}</code></pre>
          </div>${makeProtectEnd('code')}<!--LUMI_CODE_END-->
        `;
      },
      table(token) {
        const headerRows = token.header
          .map(
            (cell: Tokens.TableCell) =>
              `<th class="px-3 py-2 text-left">${this.parser.parseInline(cell.tokens)}</th>`,
          )
          .join('');
        const bodyRows = token.rows
          .map(
            (row: Tokens.TableCell[]) =>
              `<tr>${row.map((cell: Tokens.TableCell) => `<td class="px-3 py-2 border-t border-current/15">${this.parser.parseInline(cell.tokens)}</td>`).join('')}</tr>`,
          )
          .join('');

        return `
          <div class="table-wrapper my-6 overflow-x-auto border border-current/15 rounded-md">
            <table class="min-w-full text-xs">
              <thead class="bg-current/5 font-bold uppercase tracking-wider"><tr>${headerRows}</tr></thead>
              <tbody>${bodyRows}</tbody>
            </table>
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

  // 8. Sanitize HTML safely preserving all custom data attributes, interactive details/summary, and footnotes.
  // Config comes from sanitizeConfig single source of truth (M10), shared with documentStream.
  const cleanHtml = sanitizeHtml(rawHtml, MARKDOWN_DOMPURIFY_CONFIG);

  // L7: strip rendered-only decorations (heading anchors, footnote section
  // heading, back-reference arrows) before corpus extraction so decorative
  // characters never pollute plainText/searchText. The rendered HTML
  // (cleanHtml) keeps them; documentStream strips them symmetrically when
  // building its match corpus so search stays aligned.
  // M2：语料一律从净化后的 cleanHtml 派生（与 documentStream 的匹配语料同
  // 源）。旧实现从未净化的 rawHtml 派生 plainText/searchText，而注入侧在
  // cleanHtml 上匹配——两侧文本不同导致 searchDocument 的计数与
  // injectHighlightsSafely 的注入数必然偏差（生产中的 mismatch 告警根因）。
  let corpusHtml = cleanHtml;
  for (const pattern of RENDER_DECORATION_PATTERNS) {
    corpusHtml = corpusHtml.replace(pattern, '');
  }

  // Extract plain text from cleanHtml (stripping tags, protected blocks, mermaid containers, and decoding entities).
  // Decode entities exactly once: a sequential chain would turn "&amp;lt;" into
  // "<" instead of the rendered "&lt;", creating search results that cannot be highlighted.
  const plainText = decodeHtmlEntities(
    replaceProtectedBlocks(corpusHtml, 'markdown', () => ' ').replace(HTML_TAG_REGEX, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();

  // M2：searchText 必须与 injectHighlightsSafely 的注入语料字符级一致——
  // 直接复用同一个语料构造函数 buildMatchCorpus（注入侧内联等价逻辑），
  // 而非自己另写一套 tag→' ' 的剥离规则。旧规则对 inline 标签补空格、
  // 注入语料不补，hello<b>world</b> 这类相邻行内标签会让两侧计数漂移。
  // 保护块边界保留 \uE000 分隔符（跨块查询不可匹配），searchDocument 与
  // 注入侧按同一套规则消费它。
  const searchText = buildMatchCorpus(cleanHtml, 'markdown');

  // Calculate statistics
  const cjkCount = (plainText.match(/[\u4e00-\u9fa5]/g) || []).length;
  const englishWords = (plainText.replace(/[\u4e00-\u9fa5]/g, ' ').match(/[a-zA-Z0-9_-]+/g) || [])
    .length;
  const wordCount = cjkCount + englishWords;
  const readingTimeMinutes = Math.max(1, Math.ceil(wordCount / 300));

  const toc = buildHeadingTree(flatHeadings);

  return {
    html: cleanHtml,
    toc,
    wordCount,
    readingTimeMinutes,
    plainText,
    searchText,
    frontmatter,
  };
}
