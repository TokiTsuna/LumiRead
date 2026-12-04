import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { verifyVaultToken } from '../sourceFiles';
import {
  escapeMarkdownText,
  formatObsidianHighlight,
  type ObsidianHighlight,
} from '../../shared/exportMarkdown';
import { readPrivateFile, writePrivateFile } from './privateFile';
import { PluginPolicyError } from './policyStore';

const MAX_NOTE_BYTES = 8 * 1024 * 1024;
const anchor = (id: string) => createHash('sha256').update(id).digest('hex');

export function mergeObsidianHighlight(markdown: string, id: string, content: string): string {
  const key = anchor(id);
  const start = `<!-- lumiread:${key} -->`;
  const end = `<!-- /lumiread:${key} -->`;
  const entry = `${start}\n${content}\n${end}`;
  const index = markdown.indexOf(start);
  if (index < 0) return markdown + (markdown ? '\n\n' : '') + entry + '\n';
  const close = markdown.indexOf(end, index + start.length);
  if (close < 0 || markdown.indexOf(start, index + start.length) >= 0) {
    throw new PluginPolicyError('storage-error');
  }
  return markdown.slice(0, index) + entry + markdown.slice(close + end.length);
}

export function writeObsidianHighlight(
  vault: { path: string; token: string },
  sourceKey: Buffer | undefined,
  input: ObsidianHighlight & { bookId: string; highlightId: string; bookTitle: string },
): void {
  const root = fs.realpathSync(vault.path);
  if (
    !sourceKey ||
    !fs.statSync(root).isDirectory() ||
    !verifyVaultToken(root, vault.token, sourceKey)
  ) {
    throw new PluginPolicyError('denied');
  }
  // Use a fixed filename derived from the book ID. Book metadata never becomes a path.
  const filename = path.join(root, `LumiRead-${anchor(input.bookId)}.md`);
  const previous = readPrivateFile(filename, MAX_NOTE_BYTES)?.toString('utf8') ?? '';
  const markdown = `### ${escapeMarkdownText(input.bookTitle)}\n\n${formatObsidianHighlight(input)}`;
  const updated = mergeObsidianHighlight(previous, input.highlightId, markdown);
  if (Buffer.byteLength(updated) > MAX_NOTE_BYTES) throw new PluginPolicyError('budget-exceeded');
  if (updated !== previous) writePrivateFile(filename, updated);
}
