import type { HLJSApi, LanguageFn } from 'highlight.js';
import { escapeHtml } from '@/utils/htmlUtils';

const loaders = {
  javascript: () => import('highlight.js/lib/languages/javascript'),
  typescript: () => import('highlight.js/lib/languages/typescript'),
  python: () => import('highlight.js/lib/languages/python'),
  rust: () => import('highlight.js/lib/languages/rust'),
  go: () => import('highlight.js/lib/languages/go'),
  java: () => import('highlight.js/lib/languages/java'),
  c: () => import('highlight.js/lib/languages/c'),
  cpp: () => import('highlight.js/lib/languages/cpp'),
  csharp: () => import('highlight.js/lib/languages/csharp'),
  sql: () => import('highlight.js/lib/languages/sql'),
  bash: () => import('highlight.js/lib/languages/bash'),
  shell: () => import('highlight.js/lib/languages/shell'),
  json: () => import('highlight.js/lib/languages/json'),
  yaml: () => import('highlight.js/lib/languages/yaml'),
  xml: () => import('highlight.js/lib/languages/xml'),
  css: () => import('highlight.js/lib/languages/css'),
  markdown: () => import('highlight.js/lib/languages/markdown'),
  diff: () => import('highlight.js/lib/languages/diff'),
} satisfies Record<string, () => Promise<{ default: LanguageFn }>>;

type Language = keyof typeof loaders;

const aliases = new Map<string, Language>([
  ['js', 'javascript'],
  ['jsx', 'javascript'],
  ['mjs', 'javascript'],
  ['cjs', 'javascript'],
  ['ts', 'typescript'],
  ['tsx', 'typescript'],
  ['mts', 'typescript'],
  ['cts', 'typescript'],
  ['py', 'python'],
  ['gyp', 'python'],
  ['ipython', 'python'],
  ['rs', 'rust'],
  ['golang', 'go'],
  ['jsp', 'java'],
  ['h', 'c'],
  ['cc', 'cpp'],
  ['c++', 'cpp'],
  ['hh', 'cpp'],
  ['hpp', 'cpp'],
  ['h++', 'cpp'],
  ['cxx', 'cpp'],
  ['hxx', 'cpp'],
  ['cs', 'csharp'],
  ['c#', 'csharp'],
  ['sh', 'bash'],
  ['zsh', 'bash'],
  ['console', 'shell'],
  ['shellsession', 'shell'],
  ['jsonc', 'json'],
  ['json5', 'json'],
  ['yml', 'yaml'],
  ['html', 'xml'],
  ['xhtml', 'xml'],
  ['rss', 'xml'],
  ['atom', 'xml'],
  ['xjb', 'xml'],
  ['xsd', 'xml'],
  ['xsl', 'xml'],
  ['plist', 'xml'],
  ['wsf', 'xml'],
  ['svg', 'xml'],
  ['md', 'markdown'],
  ['mkdown', 'markdown'],
  ['mkd', 'markdown'],
  ['patch', 'diff'],
]);

let hljs: HLJSApi | undefined;
const pending = new Map<Language, Promise<void>>();

export function readCodeLanguage(info: string): string {
  return info.trim().split(/\s+/, 1)[0].toLowerCase();
}

function resolveLanguage(name: string): Language | undefined {
  return Object.hasOwn(loaders, name) ? (name as Language) : aliases.get(name);
}

export async function preloadCodeLanguages(fences: Iterable<string>): Promise<void> {
  const languages = new Set<Language>();
  for (const fence of fences) {
    const name = readCodeLanguage(fence);
    const language = resolveLanguage(name);
    if (language) languages.add(language);
    if (name === 'jsx' || name === 'tsx') languages.add('xml');
    if (language === 'shell') languages.add('bash');
  }
  if (languages.size === 0) return;
  const core = (hljs ??= (await import('highlight.js/lib/core')).default);
  await Promise.all(
    Array.from(languages, language => {
      if (core.getLanguage(language)) return;
      const existing = pending.get(language);
      if (existing) return existing;
      const task = loaders[language]()
        .then(module => core.registerLanguage(language, module.default))
        .finally(() => pending.delete(language));
      pending.set(language, task);
      return task;
    }),
  );
}

export function highlightCode(text: string, language: string): { language: string; html: string } {
  const resolved = resolveLanguage(language);
  return resolved && hljs?.getLanguage(resolved)
    ? { language, html: hljs.highlight(text, { language: resolved }).value }
    : { language: '', html: escapeHtml(text) };
}
