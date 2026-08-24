import jschardet from 'jschardet';

export interface DecodedTextResult {
  text: string;
  encoding: string;
  isNonUtf8: boolean;
  hasBom: boolean;
}

/**
 * Decodes a raw ArrayBuffer or Uint8Array to string with:
 * 1. BOM detection (UTF-8, UTF-16LE, UTF-16BE)
 * 2. Strict UTF-8 validation
 * 3. jschardet charset detection
 * 4. Fallback CJK decoders (GB18030, GBK, Big5, Shift-JIS, etc.)
 */
export function decodeTextBuffer(buffer: ArrayBuffer | Uint8Array): DecodedTextResult {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const len = bytes.length;

  if (len === 0) {
    return { text: '', encoding: 'utf-8', isNonUtf8: false, hasBom: false };
  }

  // 1. Detect BOM
  // UTF-8 BOM: EF BB BF
  if (len >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    try {
      const text = new TextDecoder('utf-8').decode(bytes.subarray(3));
      return { text, encoding: 'utf-8', isNonUtf8: false, hasBom: true };
    } catch {
      // Fallback
    }
  }

  // UTF-16 LE BOM: FF FE
  if (len >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    try {
      const text = new TextDecoder('utf-16le').decode(bytes.subarray(2));
      return { text, encoding: 'utf-16le', isNonUtf8: true, hasBom: true };
    } catch {
      // Fallback
    }
  }

  // UTF-16 BE BOM: FE FF
  if (len >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    try {
      const text = new TextDecoder('utf-16be').decode(bytes.subarray(2));
      return { text, encoding: 'utf-16be', isNonUtf8: true, hasBom: true };
    } catch {
      // Fallback
    }
  }

  // 2. No BOM: Strict UTF-8 validation (throws on invalid UTF-8 sequences, e.g. GBK/GB2312)
  try {
    const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
    const text = utf8Decoder.decode(bytes);
    return { text, encoding: 'utf-8', isNonUtf8: false, hasBom: false };
  } catch {
    // Invalid UTF-8 sequence detected; proceed to charset detection and CJK decoders
  }

  // 3. Charset detection with jschardet
  let detectedEncoding = '';
  try {
    if (typeof jschardet !== 'undefined' && jschardet.detect) {
      // Sample up to 64KB for faster detection
      const sample = bytes.length > 65536 ? bytes.subarray(0, 65536) : bytes;
      const detected = jschardet.detect(Buffer.from(sample));
      if (detected && detected.encoding && detected.confidence >= 0.5) {
        detectedEncoding = detected.encoding.toLowerCase();
      }
    }
  } catch {
    // Ignore detection errors
  }

  const candidateEncodings: string[] = [];
  if (detectedEncoding) {
    candidateEncodings.push(detectedEncoding);
  }
  // Standard non-UTF8 CJK fallbacks supported by modern TextDecoder
  candidateEncodings.push(
    'gb18030',
    'gbk',
    'big5',
    'shift-jis',
    'euc-jp',
    'euc-kr',
    'windows-1252',
  );

  for (const enc of candidateEncodings) {
    try {
      const decoder = new TextDecoder(enc, { fatal: true });
      const text = decoder.decode(bytes);
      return { text, encoding: enc, isNonUtf8: true, hasBom: false };
    } catch {
      // Try next candidate
    }
  }

  // Final fallback: non-fatal gb18030 then non-fatal utf-8
  try {
    const text = new TextDecoder('gb18030').decode(bytes);
    return { text, encoding: 'gb18030', isNonUtf8: true, hasBom: false };
  } catch {
    const text = new TextDecoder('utf-8').decode(bytes);
    return { text, encoding: 'utf-8', isNonUtf8: true, hasBom: false };
  }
}
