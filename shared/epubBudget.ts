// S4：Worker 与 Electron 磁盘会话共享解压预算和错误语义。
// 关键：中央目录声明的 uncompressedSize 不可信 —— 伪造或置小值后，JSZip 3.10.1
// 仍会先把条目完整解压，直到 DataLengthProbe 的 end 才校验长度并抛
// “Bug : uncompressed data size mismatch”。因此预算必须按“实际解压字节”记账：
// 逐 chunk 累计 internalStream('uint8array') 的 data 事件，超过单条目或总量
// 剩余额度时 pause()（JSZip 没有 abort API）并抛出具名 EpubBudgetExceededError。
// 声明值仅用于解压前的快速失败提示，绝不参与记账。
export const EPUB_MAX_SINGLE_ENTRY_BYTES = 64 * 1024 * 1024; // 64 MB
export const EPUB_MAX_TOTAL_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024; // 1 GB

const BYTES_PER_MB = 1024 * 1024;

export type EpubBudgetScope = 'single-entry' | 'total';

export interface EpubBudgetExceededErrorDetails {
  scope: EpubBudgetScope;
  /** 触发超限的条目路径。 */
  entryLabel: string;
  /** 触发时已统计的实际字节数；声明值快速失败时为中央目录声明值。 */
  bytes: number;
  limitBytes: number;
  /** actual-bytes：按实际解压 chunk 累计触发；declared-hint：声明值快速失败。 */
  trigger: 'actual-bytes' | 'declared-hint';
}

function formatBytesForBudget(bytes: number): string {
  if (bytes < BYTES_PER_MB) {
    const kb = bytes / 1024;
    return `${kb >= 10 ? kb.toFixed(0) : kb.toFixed(1)}KB`;
  }
  const mb = bytes / BYTES_PER_MB;
  return `${mb >= 10 ? mb.toFixed(0) : mb.toFixed(1)}MB`;
}

function formatEpubBudgetMessage(details: EpubBudgetExceededErrorDetails): string {
  const sizeText = formatBytesForBudget(details.bytes);
  const limitText = formatBytesForBudget(details.limitBytes);
  if (details.scope === 'single-entry') {
    const source = details.trigger === 'declared-hint' ? '声明' : '实际';
    return `EPUB 条目 "${details.entryLabel}" ${source}解压后约 ${sizeText}，超过单文件 ${limitText} 上限，已中止解析`;
  }
  return `EPUB 解压后总体积超过 ${limitText} 上限（读取 "${details.entryLabel}" 时实际已累计约 ${sizeText}），已中止解析`;
}

/**
 * S4：解压预算超限（安全中止），必须与“条目损坏”区分开。
 * 调用方不得把它当普通坏条目静默跳过：它会中止整本书，并需要提示用户。
 */
export class EpubBudgetExceededError extends Error {
  readonly scope: EpubBudgetScope;
  readonly entryLabel: string;
  readonly bytes: number;
  readonly limitBytes: number;
  readonly trigger: 'actual-bytes' | 'declared-hint';

  constructor(details: EpubBudgetExceededErrorDetails) {
    super(formatEpubBudgetMessage(details));
    this.name = 'EpubBudgetExceededError';
    this.scope = details.scope;
    this.entryLabel = details.entryLabel;
    this.bytes = details.bytes;
    this.limitBytes = details.limitBytes;
    this.trigger = details.trigger;
  }
}

export interface EpubDecompressionLimits {
  /** 单个 zip 条目解压后大小上限（默认 64MB）。 */
  maxSingleEntryBytes?: number;
  /** 完整读取成功的条目解压后累计总量上限（默认 1GB；失败条目会回滚不计入）。 */
  maxTotalUncompressedBytes?: number;
}
