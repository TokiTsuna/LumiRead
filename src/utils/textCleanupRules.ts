import type { ReaderSettings } from '@/schemas/reader';

export type TextRules = ReaderSettings['textReplaceRules'];

/** Rules run in list order at each source position. Inserted text is never scanned again. */
export function applyTextRules(text: string, rules: TextRules): string {
  if (!rules?.length) return text;
  const active = rules.filter(rule => rule.enabled && rule.find.length > 0);
  if (!active.length) return text;
  let result = '';
  let start = 0;
  for (let i = 0; i < text.length;) {
    const match = active.find(rule => text.startsWith(rule.find, i));
    if (!match) {
      i++;
      continue;
    }
    result += text.slice(start, i) + match.replace;
    i += match.find.length;
    start = i;
  }
  return result + text.slice(start);
}
