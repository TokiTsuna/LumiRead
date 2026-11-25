import { decodeTextBufferAsync } from '@/utils/textEncoding';

/**
 * C-09：提取编码提示。XML 声明只认可文档开头（允许 BOM），<meta charset> 只认可
 * <body> 之前的 head 区域；正文里出现的 encoding="..." 示例不再能劫持整章解码。
 */
function extractXmlEncodingHint(bytes: Uint8Array): string | null {
  const headLen = Math.min(bytes.length, 1024);
  let head = '';
  for (let i = 0; i < headLen; i++) {
    head += String.fromCharCode(bytes[i]);
  }

  // 允许 UTF-8 BOM（原始字节 EF BB BF，按 Latin-1 扫描为 U+00EF U+00BB U+00BF）。
  const withoutBom =
    head.startsWith('\u00ef\u00bb\u00bf') || head.startsWith('\uFEFF') ? head.slice(3) : head;
  const xmlDecl = withoutBom.match(/^<\?xml\s[^>]*?\bencoding\s*=\s*["']([a-zA-Z0-9_.\-]+)["']/);
  if (xmlDecl) return xmlDecl[1];

  const bodyIdx = head.search(/<body\b/i);
  const headOnly = bodyIdx === -1 ? head : head.slice(0, bodyIdx);
  const metaCharset = headOnly.match(/<meta\b[^>]*?\bcharset\s*=\s*["']?([a-zA-Z0-9_.\-]+)/i);
  return metaCharset ? metaCharset[1] : null;
}

export async function decodeEpubText(bytes: Uint8Array, label: string): Promise<string> {
  // C-09：严格 UTF-8 优先。XML 声明/meta charset 的编码提示只在 UTF-8 解码失败
  // 后才使用，避免正文示例里的 encoding="windows-1252" 之类文本让整章乱码。
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Not valid UTF-8 — fall through to the declared hint / detection pipeline.
  }

  const hint = extractXmlEncodingHint(bytes);
  if (hint) {
    try {
      return new TextDecoder(hint, { fatal: true }).decode(bytes);
    } catch {
      // Invalid/lying hint or not a TextDecoder label — fall through to detection
    }
  }

  const { text } = await decodeTextBufferAsync(bytes);
  const replacementCount = (text.match(/\uFFFD/g) || []).length;
  if (replacementCount > 10) {
    console.warn(`EPUB ${label} 解码出现 ${replacementCount} 个替换字符（U+FFFD），内容可能乱码`);
  }
  return text;
}
