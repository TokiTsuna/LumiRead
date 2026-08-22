import { Marked } from 'marked';
import { markedHighlight } from 'marked-highlight';
import hljs from 'highlight.js';
import katex from 'katex';
import DOMPurify from 'dompurify';
import { TocItem } from '../types/reader';

export interface MarkdownParseResult {
  html: string;
  toc: TocItem[];
  wordCount: number;
  readingTimeMinutes: number;
  plainText: string;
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

// Pre-process math expressions before Marked parser to avoid interference with Markdown syntax
function processMath(markdown: string): { processed: string; mathMap: Map<string, string> } {
  const mathMap = new Map<string, string>();
  const randPrefix = Math.random().toString(36).substring(2, 10);
  let placeholderCount = 0;

  // 0. Protect fenced code blocks (``` or ~~~) and inline code (`...`) from math regex
  const protectedCodeBlocks: string[] = [];
  let processed = markdown.replace(
    /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g,
    match => {
      const token = `%%LUMI_CODE_PROT_${randPrefix}_${protectedCodeBlocks.length}%%`;
      protectedCodeBlocks.push(match);
      return token;
    }
  );

  // 1. Display math: $$...$$
  processed = processed.replace(/\$\$([\s\S]+?)\$\$/g, (_, equation) => {
    const placeholder = `%%KATEX_BLOCK_${randPrefix}_${placeholderCount++}%%`;
    try {
      const rendered = katex.renderToString(equation.trim(), {
        displayMode: true,
        throwOnError: false,
      });
      mathMap.set(
        placeholder,
        `<!--LUMI_KATEX_START--><div class="katex-display-wrapper my-4 overflow-x-auto py-2 text-center">${rendered}</div><!--LUMI_KATEX_END-->`
      );
    } catch {
      mathMap.set(
        placeholder,
        `<!--LUMI_KATEX_START--><pre class="katex-error text-red-500 font-mono text-xs">${equation}</pre><!--LUMI_KATEX_END-->`
      );
    }
    return placeholder;
  });

  // 2. Inline math: $...$
  processed = processed.replace(/(?<!\\)\$((?!\$)[\s\S]+?)(?<!\\)\$/g, (_, equation) => {
    if (!equation.trim()) return '$' + equation + '$';
    const placeholder = `%%KATEX_INLINE_${randPrefix}_${placeholderCount++}%%`;
    try {
      const rendered = katex.renderToString(equation.trim(), {
        displayMode: false,
        throwOnError: false,
      });
      mathMap.set(
        placeholder,
        `<!--LUMI_KATEX_START--><span class="katex-inline-wrapper">${rendered}</span><!--LUMI_KATEX_END-->`
      );
    } catch {
      mathMap.set(
        placeholder,
        `<!--LUMI_KATEX_START--><code class="katex-error text-red-500 text-xs">${equation}</code><!--LUMI_KATEX_END-->`
      );
    }
    return placeholder;
  });

  // 3. Restore protected code blocks
  protectedCodeBlocks.forEach((codeBlock, idx) => {
    const token = `%%LUMI_CODE_PROT_${randPrefix}_${idx}%%`;
    processed = processed.replace(token, () => codeBlock);
  });

  return { processed, mathMap };
}

// Transform GitHub Alert Callouts (> [!NOTE], etc.)
function processAlerts(html: string): string {
  const alertRegex = /<blockquote>\s*<p>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(?:<br>)?([\s\S]*?)<\/p>\s*<\/blockquote>/gi;
  
  const alertStyles: Record<string, { title: string; border: string; bg: string; text: string; icon: string }> = {
    NOTE: {
      title: '提示 / NOTE',
      border: 'border-blue-500',
      bg: 'bg-blue-500/10',
      text: 'text-blue-600 dark:text-blue-400',
      icon: '<svg class="w-4 h-4 inline mr-1.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>',
    },
    TIP: {
      title: '技巧 / TIP',
      border: 'border-emerald-500',
      bg: 'bg-emerald-500/10',
      text: 'text-emerald-600 dark:text-emerald-400',
      icon: '<svg class="w-4 h-4 inline mr-1.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" /></svg>',
    },
    IMPORTANT: {
      title: '重要 / IMPORTANT',
      border: 'border-purple-500',
      bg: 'bg-purple-500/10',
      text: 'text-purple-600 dark:text-purple-400',
      icon: '<svg class="w-4 h-4 inline mr-1.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>',
    },
    WARNING: {
      title: '警告 / WARNING',
      border: 'border-amber-500',
      bg: 'bg-amber-500/10',
      text: 'text-amber-600 dark:text-amber-400',
      icon: '<svg class="w-4 h-4 inline mr-1.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>',
    },
    CAUTION: {
      title: '注意 / CAUTION',
      border: 'border-red-500',
      bg: 'bg-red-500/10',
      text: 'text-red-600 dark:text-red-400',
      icon: '<svg class="w-4 h-4 inline mr-1.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" /></svg>',
    },
  };

  return html.replace(alertRegex, (_, type, content) => {
    const key = type.toUpperCase();
    const style = alertStyles[key] || alertStyles.NOTE;
    return `
      <div class="my-5 border-l-3 p-3.5 ${style.border} ${style.bg} transition-all duration-150 font-sans">
        <div class="flex items-center font-bold text-xs mb-1 ${style.text}">
          ${style.icon}
          <span>${style.title}</span>
        </div>
        <div class="text-xs leading-relaxed opacity-90">
          ${content}
        </div>
      </div>
    `;
  });
}

export function parseMarkdown(markdownText: string): MarkdownParseResult {
  const flatHeadings: { id: string; title: string; level: number }[] = [];
  let headingCounter = 0;

  // 1. Math preprocessing
  const { processed: withMath, mathMap } = processMath(markdownText);

  // 2. Configure Marked
  const marked = new Marked(
    markedHighlight({
      emptyLangClass: 'hljs',
      langPrefix: 'hljs language-',
      highlight(code, lang) {
        if (lang === 'mermaid') {
          return code;
        }
        const language = hljs.getLanguage(lang) ? lang : 'plaintext';
        const highlighted = hljs.highlight(code, { language }).value;
        return highlighted;
      },
    })
  );

  // Custom renderer for headings with IDs and copyable code blocks
  marked.use({
    renderer: {
      heading({ tokens, depth }) {
        const text = this.parser.parseInline(tokens);
        const plainTitle = text.replace(/<[^>]+>/g, '').trim();
        const id = `heading-${headingCounter++}`;
        flatHeadings.push({ id, title: plainTitle || `Heading ${depth}`, level: depth });

        return `
          <h${depth} id="${id}" class="reader-heading scroll-mt-20 group relative">
            <span class="heading-anchor absolute -left-5 opacity-0 group-hover:opacity-100 transition-opacity text-swiss-red select-none">#</span>
            ${text}
          </h${depth}>
        `;
      },
      code(token) {
        // Marked v15 token
        const text = 'text' in token ? token.text : '';
        const lang = 'lang' in token ? token.lang : '';

        if (lang === 'mermaid') {
          const cleanCode = text.trim();
          const encoded = encodeURIComponent(cleanCode);
          return `
            <!--LUMI_MERMAID_START--><div class="lumi-mermaid-container my-6 border border-current/15 bg-current/2 rounded-md overflow-hidden font-sans select-none" data-mermaid-code="${encoded}" data-mermaid-rendered="false">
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
            </div><!--LUMI_MERMAID_END-->
          `;
        }

        const validLang = lang && hljs.getLanguage(lang) ? lang : '';
        const highlighted = validLang
          ? hljs.highlight(text, { language: validLang }).value
          : hljs.highlightAuto(text).value;

        const encodedCode = encodeURIComponent(text);

        return `
          <!--LUMI_CODE_START--><div class="code-block-wrapper my-5 border border-current/15 bg-neutral-950 text-neutral-200 font-mono text-xs shadow-sm">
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
          </div><!--LUMI_CODE_END-->
        `;
      },
      table(token) {
        // @ts-ignore - marked types don't fully expose v15 AST yet
        const headerRows = token.header.map((cell: any) => `<th class="px-3 py-2 text-left">${this.parser.parseInline(cell.tokens)}</th>`).join('');
        // @ts-ignore
        const bodyRows = token.rows.map((row: any) => `<tr>${row.map((cell: any) => `<td class="px-3 py-2 border-t border-current/15">${this.parser.parseInline(cell.tokens)}</td>`).join('')}</tr>`).join('');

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

  let rawHtml = marked.parse(withMath) as string;

  // Restore Math placeholders
  for (const [placeholder, katexHtml] of mathMap.entries()) {
    rawHtml = rawHtml.replace(placeholder, () => katexHtml);
  }

  // Process Alert Callouts
  rawHtml = processAlerts(rawHtml);

  // Sanitize HTML safely preserving all custom data attributes and comments
  const cleanHtml = DOMPurify.sanitize(rawHtml, {
    ADD_TAGS: ['svg', 'path', 'span', 'div', 'button', 'pre', 'code', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'math', 'annotation', 'mark'],
    ADD_ATTR: ['id', 'class', 'style', 'data-code', 'data-mermaid-code', 'data-mermaid-rendered', 'data-line', 'data-highlight-id', 'fill', 'viewBox', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'd', 'align', 'colspan', 'rowspan', 'title'],
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'formaction'],
    ALLOW_DATA_ATTR: true,
  });

  // Extract plain text from cleanHtml (stripping tags, protected blocks and decoding entities)
  const plainText = cleanHtml
    .replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<svg[\s\S]*?<\/svg>|<pre[\s\S]*?<\/pre>|<div class="code-block-wrapper[\s\S]*?<\/div>|<[^>]+>/gi, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      try {
        return !isNaN(code) ? String.fromCodePoint(code) : _;
      } catch {
        return _;
      }
    })
    .replace(/&#([0-9]+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      try {
        return !isNaN(code) ? String.fromCodePoint(code) : _;
      } catch {
        return _;
      }
    })
    .replace(/\s+/g, ' ')
    .trim();

  // Calculate statistics
  const cjkCount = (plainText.match(/[\u4e00-\u9fa5]/g) || []).length;
  const englishWords = (plainText.replace(/[\u4e00-\u9fa5]/g, ' ').match(/[a-zA-Z0-9_-]+/g) || []).length;
  const wordCount = cjkCount + englishWords;
  const readingTimeMinutes = Math.max(1, Math.ceil(wordCount / 300));

  const toc = buildHeadingTree(flatHeadings);

  return {
    html: cleanHtml,
    toc,
    wordCount,
    readingTimeMinutes,
    plainText,
  };
}
