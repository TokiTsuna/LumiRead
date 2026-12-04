import { Marked } from 'marked';
import { sanitizeSafe } from '@/utils/sanitizeFactory';
import { MARKDOWN_DOMPURIFY_CONFIG } from '@/utils/sanitizeConfig';

const markdown = new Marked({
  renderer: {
    html: () => '',
    image: () => '',
  },
});

export function sanitizeAiMarkdown(answer: string): string {
  return sanitizeSafe(markdown.parse(answer, { async: false }), MARKDOWN_DOMPURIFY_CONFIG);
}
