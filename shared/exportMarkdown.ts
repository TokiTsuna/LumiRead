/** Keep free-form metadata on one line and escape Markdown syntax. */
export function escapeMarkdownText(text: string): string {
  if (!text) return '';
  return text
    .replace(/\s*[\r\n\u2028\u2029]+\s*/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/[\\\x60*_[\]{}()<>#+\-.!|~=]/g, '\\$&');
}

export function quoteMarkdownText(text: string, prefix = ''): string {
  return text
    .split(/\r\n?|\n|\u2028|\u2029/)
    .map(line => `> ${prefix}${escapeMarkdownText(line)}`)
    .join('\n');
}

export interface ObsidianHighlight {
  readonly text: string;
  readonly note?: string;
  readonly color: string;
  readonly chapter?: string;
}

export function formatObsidianHighlight(highlight: ObsidianHighlight): string {
  const color = /^(?:yellow|green|blue|pink|purple)$/.test(highlight.color)
    ? highlight.color
    : 'yellow';
  return [
    '> [!quote]',
    quoteMarkdownText(highlight.text),
    ...(highlight.note ? ['>', quoteMarkdownText(highlight.note, '✍️ ')] : []),
    '',
    [highlight.chapter && escapeMarkdownText(highlight.chapter), '#highlight/' + color]
      .filter(Boolean)
      .join(' · '),
  ].join('\n');
}
