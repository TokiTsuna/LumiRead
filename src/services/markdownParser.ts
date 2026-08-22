import { Marked } from 'marked';
import { markedHighlight } from 'marked-highlight';
import hljs from 'highlight.js';
import katex from 'katex';
import { TocItem } from '../types/reader';
import { sanitizeSafe } from '../utils/sanitizeFactory';

export function sanitizeHtml(html: string, options?: any): string {
  return sanitizeSafe(html, options);
}

export interface MarkdownParseResult {
  html: string;
  toc: TocItem[];
  wordCount: number;
  readingTimeMinutes: number;
  plainText: string;
  frontmatter: Record<string, any> | null;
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
export function extractFrontmatter(markdown: string): { content: string; frontmatter: Record<string, any> | null } {
  const frontmatterRegex = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
  const match = markdown.match(frontmatterRegex);

  if (!match) {
    return { content: markdown, frontmatter: null };
  }

  const rawYaml = match[1];
  const content = markdown.slice(match[0].length);
  const frontmatter: Record<string, any> = {};

  const lines = rawYaml.split(/\r?\n/);
  let currentKey = '';
  let inArray = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    // Multiline array item (- value)
    if (trimmed.startsWith('- ') && currentKey && inArray) {
      const itemVal = trimmed.substring(2).trim().replace(/^["']|["']$/g, '');
      if (Array.isArray(frontmatter[currentKey])) {
        frontmatter[currentKey].push(itemVal);
      }
      continue;
    }

    const colonIdx = line.indexOf(':');
    if (colonIdx !== -1) {
      const key = line.substring(0, colonIdx).trim();
      const rawVal = line.substring(colonIdx + 1).trim();

      if (!rawVal) {
        // Could be start of multiline array
        currentKey = key;
        inArray = true;
        frontmatter[key] = [];
      } else {
        currentKey = key;
        inArray = false;

        // Inline array: [a, b, c]
        if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
          frontmatter[key] = rawVal
            .slice(1, -1)
            .split(',')
            .map(s => s.trim().replace(/^["']|["']$/g, ''))
            .filter(Boolean);
        } else if (rawVal === 'true' || rawVal === 'false') {
          frontmatter[key] = rawVal === 'true';
        } else if (!isNaN(Number(rawVal)) && rawVal !== '') {
          frontmatter[key] = Number(rawVal);
        } else {
          frontmatter[key] = rawVal.replace(/^["']|["']$/g, '');
        }
      }
    }
  }

  return {
    content,
    frontmatter: Object.keys(frontmatter).length > 0 ? frontmatter : null,
  };
}

/**
 * 2. Pre-process math expressions before Marked parser to avoid interference with Markdown syntax
 */
function processMath(markdown: string): { processed: string; mathMap: Map<string, string> } {
  const mathMap = new Map<string, string>();
  const randPrefix = Math.random().toString(36).substring(2, 10);
  let placeholderCount = 0;

  // Protect fenced code blocks (``` or ~~~) and inline code (`...`) from math regex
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
        `<!--LUMI_KATEX_START--><span class="lumi-protect-start" data-lumi-protect-start="katex" style="display:none"></span><div class="katex-display-wrapper my-4 overflow-x-auto py-2 text-center">${rendered}</div><span class="lumi-protect-end" data-lumi-protect-end="katex" style="display:none"></span><!--LUMI_KATEX_END-->`
      );
    } catch {
      mathMap.set(
        placeholder,
        `<!--LUMI_KATEX_START--><span class="lumi-protect-start" data-lumi-protect-start="katex" style="display:none"></span><pre class="katex-error text-red-500 font-mono text-xs">${equation}</pre><span class="lumi-protect-end" data-lumi-protect-end="katex" style="display:none"></span><!--LUMI_KATEX_END-->`
      );
    }
    return placeholder;
  });

  // 2. Inline math: $...$ (strictly single line, no cross-paragraph matching)
  processed = processed.replace(/(?<!\\)\$((?!\$)[^\n$]+?)(?<!\\)\$/g, (_, equation) => {
    if (!equation.trim()) return '$' + equation + '$';
    const placeholder = `%%KATEX_INLINE_${randPrefix}_${placeholderCount++}%%`;
    try {
      const rendered = katex.renderToString(equation.trim(), {
        displayMode: false,
        throwOnError: false,
      });
      mathMap.set(
        placeholder,
        `<!--LUMI_KATEX_START--><span class="lumi-protect-start" data-lumi-protect-start="katex" style="display:none"></span><span class="katex-inline-wrapper">${rendered}</span><span class="lumi-protect-end" data-lumi-protect-end="katex" style="display:none"></span><!--LUMI_KATEX_END-->`
      );
    } catch {
      mathMap.set(
        placeholder,
        `<!--LUMI_KATEX_START--><span class="lumi-protect-start" data-lumi-protect-start="katex" style="display:none"></span><code class="katex-error text-red-500 text-xs">${equation}</code><span class="lumi-protect-end" data-lumi-protect-end="katex" style="display:none"></span><!--LUMI_KATEX_END-->`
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

/**
 * 3. Obsidian Highlights (==text==)
 */
function processObsidianHighlights(markdown: string): string {
  // Protect fenced code and inline code
  const codeBlocks: string[] = [];
  let temp = markdown.replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g, match => {
    codeBlocks.push(match);
    return `%%LUMI_HL_CODE_${codeBlocks.length - 1}%%`;
  });

  temp = temp.replace(/==([^=\n\r]+?)==/g, (_, text) => {
    return `<mark class="obsidian-highlight bg-amber-400/25 dark:bg-amber-500/30 border-b-2 border-amber-500 text-inherit px-1 py-0.5 rounded-sm mx-0.5 font-medium transition-colors">${text}</mark>`;
  });

  codeBlocks.forEach((code, idx) => {
    temp = temp.replace(`%%LUMI_HL_CODE_${idx}%%`, () => code);
  });

  return temp;
}

/**
 * 4. Obsidian WikiLinks [[doc#heading|alias]]
 */
function processWikiLinks(markdown: string): string {
  // Protect fenced code and inline code
  const codeBlocks: string[] = [];
  let temp = markdown.replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g, match => {
    codeBlocks.push(match);
    return `%%LUMI_WL_CODE_${codeBlocks.length - 1}%%`;
  });

  // Regex matching [[targetDoc#heading|alias]], [[targetDoc|alias]], [[#heading]], [[targetDoc]]
  temp = temp.replace(/\[\[([^\]|#\r\n]+)?(?:#([^\]|\r\n]+))?(?:\|([^\]\r\n]+))?\]\]/g, (_, doc, heading, alias) => {
    const targetDoc = (doc || '').trim();
    const targetHeading = (heading || '').trim();
    const targetAlias = (alias || '').trim();

    let displayLabel = targetAlias;
    if (!displayLabel) {
      if (targetDoc && targetHeading) {
        displayLabel = `${targetDoc} > ${targetHeading}`;
      } else if (targetDoc) {
        displayLabel = targetDoc;
      } else {
        displayLabel = `#${targetHeading}`;
      }
    }

    const titleAttr = targetDoc ? (targetHeading ? `${targetDoc} #${targetHeading}` : targetDoc) : `#${targetHeading}`;

    return `<a class="obsidian-wikilink text-blue-600 dark:text-blue-400 hover:text-blue-500 dark:hover:text-blue-300 underline decoration-dotted underline-offset-4 cursor-pointer font-medium inline-flex items-center gap-0.5 group/wikilink" data-wikilink-doc="${encodeURIComponent(targetDoc)}" data-wikilink-heading="${encodeURIComponent(targetHeading)}" title="${titleAttr}"><span class="opacity-40 text-[10px] select-none font-mono group-hover/wikilink:opacity-80">[[</span><span>${displayLabel}</span><span class="opacity-40 text-[10px] select-none font-mono group-hover/wikilink:opacity-80">]]</span></a>`;
  });

  codeBlocks.forEach((code, idx) => {
    temp = temp.replace(`%%LUMI_WL_CODE_${idx}%%`, () => code);
  });

  return temp;
}

/**
 * 5. Footnotes Parser ([^1] and [^1]: Footnote text)
 */
function processFootnotes(markdown: string): string {
  const footnoteDefs = new Map<string, string>();
  let noteIndex = 1;
  const noteIndexMap = new Map<string, number>();

  // Extract footnote definitions: [^1]: definition text
  let cleaned = markdown.replace(/(?:\r?\n|^)\[\^([a-zA-Z0-9_-]+)\]:\s*([^\r\n]+(?:\r?\n[ \t]+[^\r\n]+)*)/g, (_, id, text) => {
    footnoteDefs.set(id, text.trim());
    return '';
  });

  if (footnoteDefs.size === 0) {
    return markdown;
  }

  // Replace inline footnote references: [^1]
  cleaned = cleaned.replace(/(?<!\[)\[\^([a-zA-Z0-9_-]+)\](?!:)/g, (_, id) => {
    if (!footnoteDefs.has(id)) return `[^${id}]`;
    if (!noteIndexMap.has(id)) {
      noteIndexMap.set(id, noteIndex++);
    }
    const idx = noteIndexMap.get(id)!;
    return `<sup><a href="#fn-${id}" id="fnref-${id}" class="footnote-ref text-swiss-red hover:underline font-mono text-[10px] font-bold px-0.5" data-footnote-ref="${id}">[${idx}]</a></sup>`;
  });

  // Append footnotes section at the bottom
  const notesHtml = Array.from(footnoteDefs.entries())
    .map(([id, text]) => {
      const idx = noteIndexMap.get(id) || 1;
      return `<li id="fn-${id}" class="footnote-item group flex items-start gap-1.5 py-0.5"><span class="font-bold opacity-60 min-w-[20px]">${idx}.</span><div class="flex-1">${text}<a href="#fnref-${id}" class="footnote-backref text-swiss-red ml-1.5 opacity-60 group-hover:opacity-100 hover:underline inline-block" data-footnote-backref="${id}" title="返回正文引用处">↩</a></div></li>`;
    })
    .join('');

  cleaned += `\n\n<div class="obsidian-footnotes mt-12 pt-6 border-t border-current/15 text-xs text-current/80 font-sans"><h4 class="text-xs uppercase font-bold tracking-wider mb-3 opacity-60">脚注 / Footnotes</h4><ol class="list-none space-y-1">${notesHtml}</ol></div>`;

  return cleaned;
}

/**
 * 6. Comprehensive 13+ Obsidian Callouts with Collapsible (+ / -) syntax & custom title
 */
interface CalloutStyle {
  title: string;
  border: string;
  bg: string;
  text: string;
  badge: string;
  icon: string;
}

const OBSIDIAN_CALLOUT_STYLES: Record<string, CalloutStyle> = {
  NOTE: {
    title: '笔记 / NOTE',
    border: 'border-blue-500',
    bg: 'bg-blue-500/10',
    text: 'text-blue-600 dark:text-blue-400',
    badge: 'bg-blue-500/20 text-blue-700 dark:text-blue-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>',
  },
  ABSTRACT: {
    title: '摘要 / ABSTRACT',
    border: 'border-teal-500',
    bg: 'bg-teal-500/10',
    text: 'text-teal-600 dark:text-teal-400',
    badge: 'bg-teal-500/20 text-teal-700 dark:text-teal-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 10h16M4 14h16M4 18h16" /></svg>',
  },
  SUMMARY: {
    title: '总结 / SUMMARY',
    border: 'border-teal-500',
    bg: 'bg-teal-500/10',
    text: 'text-teal-600 dark:text-teal-400',
    badge: 'bg-teal-500/20 text-teal-700 dark:text-teal-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>',
  },
  TLDR: {
    title: '速览 / TL;DR',
    border: 'border-teal-500',
    bg: 'bg-teal-500/10',
    text: 'text-teal-600 dark:text-teal-400',
    badge: 'bg-teal-500/20 text-teal-700 dark:text-teal-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>',
  },
  INFO: {
    title: '信息 / INFO',
    border: 'border-sky-500',
    bg: 'bg-sky-500/10',
    text: 'text-sky-600 dark:text-sky-400',
    badge: 'bg-sky-500/20 text-sky-700 dark:text-sky-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>',
  },
  TODO: {
    title: '待办 / TODO',
    border: 'border-cyan-500',
    bg: 'bg-cyan-500/10',
    text: 'text-cyan-600 dark:text-cyan-400',
    badge: 'bg-cyan-500/20 text-cyan-700 dark:text-cyan-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" /></svg>',
  },
  TIP: {
    title: '技巧 / TIP',
    border: 'border-emerald-500',
    bg: 'bg-emerald-500/10',
    text: 'text-emerald-600 dark:text-emerald-400',
    badge: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" /></svg>',
  },
  HINT: {
    title: '提示 / HINT',
    border: 'border-emerald-500',
    bg: 'bg-emerald-500/10',
    text: 'text-emerald-600 dark:text-emerald-400',
    badge: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" /></svg>',
  },
  IMPORTANT: {
    title: '重要 / IMPORTANT',
    border: 'border-purple-500',
    bg: 'bg-purple-500/10',
    text: 'text-purple-600 dark:text-purple-400',
    badge: 'bg-purple-500/20 text-purple-700 dark:text-purple-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>',
  },
  SUCCESS: {
    title: '成功 / SUCCESS',
    border: 'border-green-500',
    bg: 'bg-green-500/10',
    text: 'text-green-600 dark:text-green-400',
    badge: 'bg-green-500/20 text-green-700 dark:text-green-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" /></svg>',
  },
  CHECK: {
    title: '完成 / CHECK',
    border: 'border-green-500',
    bg: 'bg-green-500/10',
    text: 'text-green-600 dark:text-green-400',
    badge: 'bg-green-500/20 text-green-700 dark:text-green-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>',
  },
  DONE: {
    title: '完成 / DONE',
    border: 'border-green-500',
    bg: 'bg-green-500/10',
    text: 'text-green-600 dark:text-green-400',
    badge: 'bg-green-500/20 text-green-700 dark:text-green-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" /></svg>',
  },
  QUESTION: {
    title: '问题 / QUESTION',
    border: 'border-yellow-500',
    bg: 'bg-yellow-500/10',
    text: 'text-yellow-600 dark:text-yellow-500',
    badge: 'bg-yellow-500/20 text-yellow-700 dark:text-yellow-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>',
  },
  HELP: {
    title: '帮助 / HELP',
    border: 'border-yellow-500',
    bg: 'bg-yellow-500/10',
    text: 'text-yellow-600 dark:text-yellow-500',
    badge: 'bg-yellow-500/20 text-yellow-700 dark:text-yellow-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18.364 5.636l-3.536 3.536m0 5.656l3.536 3.536M9.172 9.172L5.636 5.636m3.536 9.192l-3.536 3.536M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-5 0a4 4 0 11-8 0 4 4 0 018 0z" /></svg>',
  },
  FAQ: {
    title: '常见疑问 / FAQ',
    border: 'border-yellow-500',
    bg: 'bg-yellow-500/10',
    text: 'text-yellow-600 dark:text-yellow-500',
    badge: 'bg-yellow-500/20 text-yellow-700 dark:text-yellow-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>',
  },
  WARNING: {
    title: '警告 / WARNING',
    border: 'border-amber-500',
    bg: 'bg-amber-500/10',
    text: 'text-amber-600 dark:text-amber-400',
    badge: 'bg-amber-500/20 text-amber-700 dark:text-amber-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>',
  },
  CAUTION: {
    title: '注意 / CAUTION',
    border: 'border-orange-500',
    bg: 'bg-orange-500/10',
    text: 'text-orange-600 dark:text-orange-400',
    badge: 'bg-orange-500/20 text-orange-700 dark:text-orange-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>',
  },
  ATTENTION: {
    title: '注意 / ATTENTION',
    border: 'border-orange-500',
    bg: 'bg-orange-500/10',
    text: 'text-orange-600 dark:text-orange-400',
    badge: 'bg-orange-500/20 text-orange-700 dark:text-orange-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>',
  },
  FAILURE: {
    title: '失败 / FAILURE',
    border: 'border-rose-500',
    bg: 'bg-rose-500/10',
    text: 'text-rose-600 dark:text-rose-400',
    badge: 'bg-rose-500/20 text-rose-700 dark:text-rose-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>',
  },
  FAIL: {
    title: '失败 / FAIL',
    border: 'border-rose-500',
    bg: 'bg-rose-500/10',
    text: 'text-rose-600 dark:text-rose-400',
    badge: 'bg-rose-500/20 text-rose-700 dark:text-rose-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>',
  },
  MISSING: {
    title: '缺失 / MISSING',
    border: 'border-rose-500',
    bg: 'bg-rose-500/10',
    text: 'text-rose-600 dark:text-rose-400',
    badge: 'bg-rose-500/20 text-rose-700 dark:text-rose-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>',
  },
  DANGER: {
    title: '危险 / DANGER',
    border: 'border-red-600',
    bg: 'bg-red-600/10',
    text: 'text-red-600 dark:text-red-400',
    badge: 'bg-red-600/20 text-red-700 dark:text-red-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" /></svg>',
  },
  ERROR: {
    title: '错误 / ERROR',
    border: 'border-red-600',
    bg: 'bg-red-600/10',
    text: 'text-red-600 dark:text-red-400',
    badge: 'bg-red-600/20 text-red-700 dark:text-red-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>',
  },
  BUG: {
    title: '缺陷 / BUG',
    border: 'border-rose-600',
    bg: 'bg-rose-600/10',
    text: 'text-rose-600 dark:text-rose-400',
    badge: 'bg-rose-600/20 text-rose-700 dark:text-rose-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" /></svg>',
  },
  EXAMPLE: {
    title: '示例 / EXAMPLE',
    border: 'border-purple-500',
    bg: 'bg-purple-500/10',
    text: 'text-purple-600 dark:text-purple-400',
    badge: 'bg-purple-500/20 text-purple-700 dark:text-purple-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" /></svg>',
  },
  QUOTE: {
    title: '引用 / QUOTE',
    border: 'border-neutral-500',
    bg: 'bg-neutral-500/10',
    text: 'text-neutral-600 dark:text-neutral-400',
    badge: 'bg-neutral-500/20 text-neutral-700 dark:text-neutral-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 8h10M7 12h4m1 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-3l-4 4z" /></svg>',
  },
  CITE: {
    title: '引述 / CITE',
    border: 'border-neutral-500',
    bg: 'bg-neutral-500/10',
    text: 'text-neutral-600 dark:text-neutral-400',
    badge: 'bg-neutral-500/20 text-neutral-700 dark:text-neutral-300',
    icon: '<svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 8h10M7 12h4m1 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-3l-4 4z" /></svg>',
  },
};

function processObsidianCallouts(html: string): string {
  // Regex matching <blockquote><p>[!TYPE](+|-)? (Custom Title)?\n content</p></blockquote>
  const calloutRegex = /<blockquote>\s*<p>\s*\[!([a-zA-Z0-9_-]+)\]([+-])?(?:[ \t]+([^\r\n<]+))?(?:<br\s*\/?>|\r?\n)?([\s\S]*?)<\/p>\s*<\/blockquote>/gi;

  return html.replace(calloutRegex, (_, type, foldSign, customTitle, content) => {
    const key = type.toUpperCase();
    const style = OBSIDIAN_CALLOUT_STYLES[key] || OBSIDIAN_CALLOUT_STYLES.NOTE;
    const isFoldable = foldSign === '+' || foldSign === '-';
    const isDefaultOpen = foldSign !== '-';
    const displayTitle = customTitle?.trim() || style.title;

    if (isFoldable) {
      return `
        <details class="obsidian-callout my-5 border-l-4 rounded-r-md overflow-hidden ${style.border} ${style.bg} font-sans shadow-xs transition-all" ${isDefaultOpen ? 'open' : ''}>
          <summary class="callout-header flex items-center justify-between px-3.5 py-2 cursor-pointer select-none font-bold text-xs ${style.text} hover:opacity-90">
            <div class="flex items-center gap-2">
              ${style.icon}
              <span class="callout-title-text font-bold">${displayTitle}</span>
            </div>
            <span class="callout-fold-indicator text-[10px] opacity-60 font-mono transition-transform duration-200">
              <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" /></svg>
            </span>
          </summary>
          <div class="callout-content px-4 pb-3.5 pt-1 text-xs leading-relaxed opacity-90 border-t border-current/10">
            ${content}
          </div>
        </details>
      `;
    }

    return `
      <div class="obsidian-callout my-5 border-l-4 rounded-r-md p-3.5 ${style.border} ${style.bg} font-sans shadow-xs transition-all">
        <div class="flex items-center gap-2 font-bold text-xs mb-1.5 ${style.text}">
          ${style.icon}
          <span class="callout-title-text font-bold">${displayTitle}</span>
        </div>
        <div class="callout-content text-xs leading-relaxed opacity-90">
          ${content}
        </div>
      </div>
    `;
  });
}

/**
 * Main Markdown Parser Pipeline
 */
export function parseMarkdown(markdownText: string): MarkdownParseResult {
  const flatHeadings: { id: string; title: string; level: number }[] = [];
  let headingCounter = 0;

  // 1. Extract YAML Frontmatter
  const { content: cleanMarkdown, frontmatter } = extractFrontmatter(markdownText);

  // 2. Preprocess Math (Katex)
  const { processed: withMath, mathMap } = processMath(cleanMarkdown);

  // 3. Preprocess Obsidian Highlights (==...==)
  const withHighlights = processObsidianHighlights(withMath);

  // 4. Preprocess Obsidian WikiLinks ([[...]])
  const withWikiLinks = processWikiLinks(withHighlights);

  // 5. Preprocess Footnotes ([^1])
  const withFootnotes = processFootnotes(withWikiLinks);

  // 6. Configure Marked with highlight & custom renderers
  const marked = new Marked(
    markedHighlight({
      emptyLangClass: 'hljs',
      langPrefix: 'hljs language-',
      highlight(code, lang) {
        const baseLang = (lang || '').trim().split(/\s+/)[0].toLowerCase();
        if (baseLang === 'mermaid') {
          return code;
        }
        const language = hljs.getLanguage(baseLang) ? baseLang : 'plaintext';
        const highlighted = hljs.highlight(code, { language }).value;
        return highlighted;
      },
    })
  );

  // Custom renderer for headings with IDs, section folding buttons, task lists, and mermaid
  marked.use({
    renderer: {
      heading({ tokens, depth }) {
        const text = this.parser.parseInline(tokens);
        const plainTitle = text.replace(/<[^>]+>/g, '').trim();
        const id = `heading-${headingCounter++}`;
        flatHeadings.push({ id, title: plainTitle || `Heading ${depth}`, level: depth });

        return `
          <h${depth} id="${id}" class="reader-heading scroll-mt-20 group relative flex items-center gap-2" data-heading-level="${depth}" data-heading-id="${id}">
            <button type="button" class="heading-fold-btn -ml-6 w-5 h-5 flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity text-current/40 hover:text-current hover:bg-current/10 rounded cursor-pointer select-none" data-heading-id="${id}" data-heading-level="${depth}" title="折叠/展开当前章节 (Fold/Unfold Section)">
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
        // @ts-ignore - marked task list tokens
        if (item.task) {
          // @ts-ignore
          const checked = !!item.checked;
          return `
            <li class="task-list-item flex items-start gap-2.5 my-1.5 list-none -ml-4">
              <input type="checkbox" ${checked ? 'checked' : ''} class="task-list-checkbox mt-1 w-4 h-4 rounded border border-current/30 accent-red-600 focus:ring-red-500 cursor-pointer" />
              <div class="task-content flex-1 text-xs ${checked ? 'line-through opacity-60' : ''}">
                ${this.parser.parseInline(item.tokens)}
              </div>
            </li>
          `;
        }
        return `<li>${this.parser.parse(item.tokens)}</li>`;
      },
      code(token) {
        const text = 'text' in token ? token.text : '';
        const lang = 'lang' in token ? token.lang : '';
        const baseLang = (lang || '').trim().split(/\s+/)[0].toLowerCase();

        if (baseLang === 'mermaid') {
          const cleanCode = text.trim();
          const encoded = encodeURIComponent(cleanCode);
          return `
            <!--LUMI_MERMAID_START--><span class="lumi-protect-start" data-lumi-protect-start="mermaid" style="display:none"></span><div class="lumi-mermaid-container my-6 border border-current/15 bg-current/2 rounded-md overflow-hidden font-sans select-none" data-mermaid-code="${encoded}" data-mermaid-rendered="false">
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
            </div><span class="lumi-protect-end" data-lumi-protect-end="mermaid" style="display:none"></span><!--LUMI_MERMAID_END-->
          `;
        }

        const validLang = baseLang && hljs.getLanguage(baseLang) ? baseLang : '';
        const highlighted = validLang
          ? hljs.highlight(text, { language: validLang }).value
          : hljs.highlightAuto(text).value;

        const encodedCode = encodeURIComponent(text);

        return `
          <!--LUMI_CODE_START--><span class="lumi-protect-start" data-lumi-protect-start="code" style="display:none"></span><div class="code-block-wrapper my-5 border border-current/15 bg-neutral-950 text-neutral-200 font-mono text-xs shadow-sm rounded-sm overflow-hidden">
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
          </div><span class="lumi-protect-end" data-lumi-protect-end="code" style="display:none"></span><!--LUMI_CODE_END-->
        `;
      },
      table(token) {
        // @ts-ignore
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

  let rawHtml = marked.parse(withFootnotes) as string;

  // Restore Math placeholders
  for (const [placeholder, katexHtml] of mathMap.entries()) {
    rawHtml = rawHtml.replace(placeholder, () => katexHtml);
  }

  // 7. Process Obsidian Callouts
  rawHtml = processObsidianCallouts(rawHtml);

  // 8. Sanitize HTML safely preserving all custom data attributes, interactive details/summary, and footnotes
  const cleanHtml = sanitizeHtml(rawHtml, {
    ADD_TAGS: [
      'svg', 'path', 'span', 'div', 'button', 'pre', 'code', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
      'math', 'annotation', 'mark', 'details', 'summary', 'sup', 'input', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'
    ],
    ADD_ATTR: [
      'id', 'class', 'style', 'data-code', 'data-mermaid-code', 'data-mermaid-rendered', 'data-line', 'data-highlight-id',
      'data-lumi-protect', 'data-lumi-protect-start', 'data-lumi-protect-end',
      'fill', 'viewBox', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'd', 'align', 'colspan', 'rowspan',
      'title', 'open', 'type', 'checked', 'data-wikilink-doc', 'data-wikilink-heading', 'data-heading-level', 'data-heading-id',
      'data-footnote-ref', 'data-footnote-backref'
    ],
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'formaction'],
    ALLOW_DATA_ATTR: true,
  });

  // Extract plain text from rawHtml (stripping tags, protected blocks, mermaid containers, and decoding entities)
  const plainText = rawHtml
    .replace(/(<!--LUMI_(?:MERMAID|CODE|KATEX)_START-->[\s\S]*?<!--LUMI_(?:MERMAID|CODE|KATEX)_END-->|<span[^>]*data-lumi-protect-start="[^"]+"[^>]*>[\s\S]*?<span[^>]*data-lumi-protect-end="[^"]+"[^>]*><\/span>|<div class="lumi-mermaid-container[\s\S]*?<\/div>\s*<\/div>\s*<\/div>|<div class="code-block-wrapper[\s\S]*?<\/div>|<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<svg[\s\S]*?<\/svg>|<pre[\s\S]*?<\/pre>|<[^>]+>)/gi, ' ')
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
    frontmatter,
  };
}
