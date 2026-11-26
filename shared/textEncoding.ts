/**
 * shared/textEncoding.ts — 单一来源的文本解码管线，Electron 主进程与渲染进程共用。
 *
 * 此前渲染进程（原 src/utils/encodingUtils.ts）与主进程（electron/main.ts 的
 * readFilePayload）各持一套解码逻辑，能力不对等：主进程缺少 Big5/Shift-JIS/
 * EUC-KR/GBK 严格回退链，且最终兜底为非严格 UTF-8，同一 GBK 文件经对话框打开
 * 与 Web 拖拽打开行为不一致，乱码不可检测。统一后两侧行为一致（第五轮审计第 4 项）。
 *
 * 回退链语义（B-03 / B-51）：jschardet 对「少量双字节字符」的 GBK 输入会给出
 * 低置信度的 GB2312，或直接误判为 KOI8-R/ISO-8859-2/windows-1252 等单字节编码；
 * 而单字节解码（windows-1252/ascii/koi8-r）对任意字节几乎必然 strict 成功，big5
 * 也能把典型 GBK 字节解成另一套汉字。因此不能再按「首个 strict 成功即返回」：
 * 检测不可靠时先对 CJK 候选做启发式选择，单字节编码只保留在候选链末尾。
 *
 * 依赖：jschardet + WHATWG TextDecoder（Electron 主进程的 Node 与渲染进程
 * 均原生支持所需编码标签，无需 iconv-lite）。
 */
type CharsetDetector = typeof import('jschardet').detect;

export interface DecodedTextResult {
  text: string;
  encoding: string;
  isNonUtf8: boolean;
  hasBom: boolean;
}

/** jschardet 最多采样的字节数：大文件不得整段送入探测（M8 / 用例 95）。 */
const DETECTION_SAMPLE_MAX_BYTES = 65_536;

/** jschardet 置信度低于该值时视为「无可靠检测」。 */
const MIN_DETECTION_CONFIDENCE = 0.5;

/**
 * 无可靠检测时按顺序尝试的双字节 CJK 候选。gbk/gb18030 必须最先：它们是常见的
 * 简体中文编码，且 GB18030 是 GB2312/GBK 的超集（B-03）。
 */
const CJK_CANDIDATES = ['gbk', 'gb18030', 'big5', 'shift-jis', 'euc-kr'];

/** 检测可靠时，检测结果之后追加的 CJK 回退（含 euc-jp）。 */
const CJK_FALLBACK_ENCODINGS = [...CJK_CANDIDATES, 'euc-jp'];

/**
 * 单字节遗留编码对合法字节几乎总能 strict 解码成功（windows-1252 尤其永不
 * fatal），只能放在候选链末尾，绝不允许抢在 CJK 候选之前（B-03/B-51）。
 */
const SINGLE_BYTE_FALLBACK_ENCODINGS = ['windows-1252'];

/** 启发式判定「像 CJK 文本」的门槛：非 ASCII 字符中 CJK 的占比。 */
const MIN_CJK_SHARE = 0.9;

/**
 * 高字节配对率门槛：真正的双字节 CJK 文本里每个非 ASCII 字节都与另一个非 ASCII
 * 字节相邻；windows-1252 欧洲文本的重音符通常夹在 ASCII 字母之间，配对率明显更低。
 */
const MIN_HIGH_BYTE_PAIRING = 0.85;

/**
 * jschardet 3.x accepts a Node Buffer or a binary string (one char per byte).
 * The renderer process has no Buffer, so build the binary string in chunks (M8).
 */
export function toBinaryString(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK_SIZE = 8192;
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK_SIZE));
  }
  return binary;
}

interface DetectedEncoding {
  encoding: string;
  confidence: number;
}

function detectEncoding(sample: Uint8Array, detect: CharsetDetector): DetectedEncoding | null {
  try {
    const detected = detect(toBinaryString(sample));
    if (!detected || !detected.encoding) {
      return null;
    }
    return {
      encoding: detected.encoding.toLowerCase(),
      confidence: typeof detected.confidence === 'number' ? detected.confidence : 0,
    };
  } catch {
    return null;
  }
}

/**
 * 单字节遗留编码标签无法证明文本真是该编码（它们能解码任意字节），因此与
 * 低置信度、空检测一样交给 CJK 启发式（B-51）。ISO-8859-8/Thai 等非拉丁单字节
 * 编码同样在此列；检测结果本身仍保留在候选链首位，strict 解码成功时继续生效。
 */
function isSingleByteLegacyEncoding(encoding: string): boolean {
  return (
    encoding === 'ascii' ||
    encoding.startsWith('iso-8859') ||
    encoding.startsWith('windows-12') ||
    encoding === 'windows-874' ||
    encoding.startsWith('koi8') ||
    encoding.startsWith('tis-620') ||
    encoding.startsWith('x-mac') ||
    encoding === 'macroman' ||
    encoding === 'ibm866'
  );
}

function isReliableDetection(detection: DetectedEncoding | null): detection is DetectedEncoding {
  return (
    detection !== null &&
    detection.confidence >= MIN_DETECTION_CONFIDENCE &&
    !isSingleByteLegacyEncoding(detection.encoding)
  );
}

function decodeStrict(bytes: Uint8Array, encoding: string): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function isCjkIdeograph(codePoint: number): boolean {
  return (
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) || // CJK Extension A
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) || // CJK Unified Ideographs
    (codePoint >= 0xf900 && codePoint <= 0xfaff) // CJK Compatibility Ideographs
  );
}

function isCjkSyllable(codePoint: number): boolean {
  return codePoint >= 0xac00 && codePoint <= 0xd7af; // Hangul syllables
}

function isKana(codePoint: number): boolean {
  return codePoint >= 0x3040 && codePoint <= 0x30ff; // Hiragana / Katakana
}

/** 全角标点与 CJK 标点；半角片假名（U+FF61–U+FF9F）不计入，它是 Shift-JIS 乱码特征。 */
function isCjkPunctuation(codePoint: number): boolean {
  return (
    (codePoint >= 0x3000 && codePoint <= 0x303f) ||
    (codePoint >= 0xff01 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6)
  );
}

function isLatinExtended(codePoint: number): boolean {
  return (
    (codePoint >= 0x00a0 && codePoint <= 0x024f) || // Latin-1 Supplement / Extended A/B
    (codePoint >= 0x1e00 && codePoint <= 0x1eff) // Latin Extended Additional
  );
}

interface CjkSampleStats {
  cjk: number;
  weightedCjk: number;
  control: number;
  latin: number;
  otherNonAscii: number;
}

function collectCjkStats(text: string): CjkSampleStats {
  const stats: CjkSampleStats = {
    cjk: 0,
    weightedCjk: 0,
    control: 0,
    latin: 0,
    otherNonAscii: 0,
  };

  for (const char of text) {
    const codePoint = char.codePointAt(0) ?? 0;
    if (codePoint < 0x20) {
      if (codePoint !== 0x09 && codePoint !== 0x0a && codePoint !== 0x0d) {
        stats.control += 1;
      }
    } else if (codePoint === 0x7f || (codePoint >= 0x80 && codePoint <= 0x9f)) {
      stats.control += 1;
    } else if (isCjkIdeograph(codePoint) || isCjkSyllable(codePoint)) {
      stats.cjk += 1;
      stats.weightedCjk += 1;
    } else if (isKana(codePoint)) {
      stats.cjk += 1;
      stats.weightedCjk += 0.75;
    } else if (isCjkPunctuation(codePoint)) {
      stats.cjk += 1;
      stats.weightedCjk += 0.5;
    } else if (isLatinExtended(codePoint)) {
      stats.latin += 1;
    } else if (codePoint >= 0x80) {
      stats.otherNonAscii += 1;
    }
  }

  return stats;
}

function isPlausiblyCjk(stats: CjkSampleStats): boolean {
  const nonAscii = stats.cjk + stats.latin + stats.control + stats.otherNonAscii;
  return stats.cjk > 0 && stats.control === 0 && stats.cjk / nonAscii >= MIN_CJK_SHARE;
}

/** CJK 字符占比（CJK 主导度）− C0/C1 控制符惩罚 − 拉丁扩展字符惩罚。 */
function cjkCandidateScore(stats: CjkSampleStats): number {
  return stats.weightedCjk - stats.latin - stats.control * 2;
}

function highBytePairingRatio(bytes: Uint8Array): number {
  let highBytes = 0;
  let pairedHighBytes = 0;

  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] < 0x80) {
      continue;
    }
    highBytes += 1;
    const previousIsHigh = i > 0 && bytes[i - 1] >= 0x80;
    const nextIsHigh = i + 1 < bytes.length && bytes[i + 1] >= 0x80;
    if (previousIsHigh || nextIsHigh) {
      pairedHighBytes += 1;
    }
  }

  return highBytes === 0 ? 0 : pairedHighBytes / highBytes;
}

/**
 * 启发式样本：优先沿用 jschardet 的 64KB 采样；若前 64KB 全是 ASCII（例如
 * ASCII 长前缀 + 少量 GBK 正文，用例 101），则从第一个非 ASCII 字节起重新取
 * 最多 64KB 的窗口，避免 CJK 证据完全落在采样之外。
 */
function buildHeuristicSample(bytes: Uint8Array, detectionSample: Uint8Array): Uint8Array {
  for (const byte of detectionSample) {
    if (byte >= 0x80) {
      return detectionSample;
    }
  }

  for (let i = detectionSample.length; i < bytes.length; i += 1) {
    if (bytes[i] < 0x80) {
      continue;
    }
    return bytes.subarray(i, Math.min(i + DETECTION_SAMPLE_MAX_BYTES, bytes.length));
  }

  return detectionSample;
}

/**
 * 窗口可能在多字节序列中间被截断，因此允许去掉末尾 1–3 字节后重试 strict 解码；
 * 窗口起点对齐到首个非 ASCII 字节（必为双字节编码的 lead byte），不会错位。
 */
function decodeSampleStrict(sample: Uint8Array, encoding: string): string | null {
  for (let trim = 0; trim <= 3 && trim < sample.length; trim += 1) {
    const candidate = trim === 0 ? sample : sample.subarray(0, sample.length - trim);
    const text = decodeStrict(candidate, encoding);
    if (text !== null) {
      return text;
    }
  }
  return null;
}

/**
 * 检测不可靠时，对 CJK 候选做启发式选择（B-03）：按 gbk → gb18030 → big5 →
 * shift-jis → euc-kr 顺序 strict 解码采样窗口，要求候选「明确像 CJK 文本」
 * （高字节配对、无控制符、非 ASCII 中九成以上是 CJK），再按评分取最优。
 * 没有候选达标时返回 null，交由正常候选链（此时不会再用 CJK 候选去吞
 * windows-1252 欧洲文本）。
 */
function pickCjkCandidate(bytes: Uint8Array, detectionSample: Uint8Array): string | null {
  const sample = buildHeuristicSample(bytes, detectionSample);
  if (highBytePairingRatio(sample) < MIN_HIGH_BYTE_PAIRING) {
    return null;
  }

  let bestEncoding: string | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const encoding of CJK_CANDIDATES) {
    const text = decodeSampleStrict(sample, encoding);
    if (text === null) {
      continue;
    }
    const stats = collectCjkStats(text);
    if (!isPlausiblyCjk(stats)) {
      continue;
    }
    const score = cjkCandidateScore(stats);
    if (score > bestScore) {
      bestScore = score;
      bestEncoding = encoding;
    }
  }

  return bestEncoding;
}

/**
 * Decodes a raw ArrayBuffer or Uint8Array to string with:
 * 1. BOM detection (UTF-8, UTF-16LE, UTF-16BE)
 * 2. Strict UTF-8 validation
 * 3. jschardet charset detection (64KB sample — never feeds the full buffer
 *    to the detector, so 50MB files do not stall the Electron main process)
 * 4. CJK heuristic when detection is unreliable, then strict CJK fallbacks and
 *    single-byte windows-1252 only at the end of the chain.
 */
function decodeUnicode(bytes: Uint8Array): DecodedTextResult | undefined {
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
  const utf8Text = decodeStrict(bytes, 'utf-8');
  if (utf8Text !== null) {
    return { text: utf8Text, encoding: 'utf-8', isNonUtf8: false, hasBom: false };
  }
}

function decodeLegacyText(bytes: Uint8Array, detect: CharsetDetector): DecodedTextResult {
  // 3. Charset detection with jschardet (binary string input — works in the
  //    renderer process where global Buffer is unavailable, M8). Sample at
  //    most 64KB so large text files do not stall charset detection.
  const detectionSample = bytes.subarray(0, DETECTION_SAMPLE_MAX_BYTES);
  const detection = detectEncoding(detectionSample, detect);
  const detectionReliable = isReliableDetection(detection);

  // 4. Unreliable detection (empty / low confidence / single-byte legacy): let the
  //    CJK heuristic decide before any single-byte decoder gets a chance (B-03/B-51).
  const heuristicEncoding = detectionReliable ? null : pickCjkCandidate(bytes, detectionSample);
  if (heuristicEncoding !== null) {
    const text = decodeStrict(bytes, heuristicEncoding);
    if (text !== null) {
      return { text, encoding: heuristicEncoding, isNonUtf8: true, hasBom: false };
    }
  }

  // 5. Strict fallback chain: detected encoding first (it is the only evidence
  //    available), then CJK candidates — unless the heuristic already rejected
  //    them, in which case they must not swallow European windows-1252 text —
  //    and only then single-byte windows-1252.
  const candidateEncodings: string[] = [];
  const addCandidate = (encoding: string): void => {
    if (!candidateEncodings.includes(encoding)) {
      candidateEncodings.push(encoding);
    }
  };

  if (detection !== null && detection.confidence >= MIN_DETECTION_CONFIDENCE) {
    addCandidate(detection.encoding);
  }
  if (detectionReliable || heuristicEncoding !== null) {
    for (const encoding of CJK_FALLBACK_ENCODINGS) {
      addCandidate(encoding);
    }
  }
  for (const encoding of SINGLE_BYTE_FALLBACK_ENCODINGS) {
    addCandidate(encoding);
  }

  for (const encoding of candidateEncodings) {
    const text = decodeStrict(bytes, encoding);
    if (text !== null) {
      return { text, encoding, isNonUtf8: true, hasBom: false };
    }
  }

  // 6. Final fallback: non-fatal gb18030 then non-fatal utf-8
  try {
    const text = new TextDecoder('gb18030').decode(bytes);
    return { text, encoding: 'gb18030', isNonUtf8: true, hasBom: false };
  } catch {
    const text = new TextDecoder('utf-8').decode(bytes);
    return { text, encoding: 'utf-8', isNonUtf8: true, hasBom: false };
  }
}

export function decodeTextBuffer(
  buffer: ArrayBuffer | Uint8Array,
  detect: CharsetDetector,
): DecodedTextResult {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  return decodeUnicode(bytes) ?? decodeLegacyText(bytes, detect);
}

export async function decodeTextBufferWithLazyDetector(
  buffer: ArrayBuffer | Uint8Array,
  loadDetector: () => Promise<CharsetDetector>,
): Promise<DecodedTextResult> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  return decodeUnicode(bytes) ?? decodeLegacyText(bytes, await loadDetector());
}
