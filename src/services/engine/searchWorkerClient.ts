import { REGEX_TIME_LIMIT_MS, type RegexScanResult, type SearchOptions } from '@/utils/textMatches';

interface WorkerReply {
  result?: RegexScanResult;
  error?: string;
}

export function createRegexWorker(query: string, options: SearchOptions, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const worker = new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module' });
  const abort = () => worker.terminate();
  signal?.addEventListener('abort', abort);
  let remainingMs = REGEX_TIME_LIMIT_MS;

  function receive(
    timeoutMs: number,
    timeoutMessage: string,
    send?: () => void,
  ): Promise<WorkerReply> {
    return new Promise((resolve, reject) => {
      const settle = (reply?: WorkerReply, error?: unknown) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        worker.onmessage = null;
        worker.onerror = null;
        if (reply) resolve(reply);
        else reject(error);
      };
      const cancel = () => settle(undefined, signal?.reason);
      const timer = setTimeout(() => {
        worker.terminate();
        settle(undefined, new Error(timeoutMessage));
      }, timeoutMs);
      worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => settle(data);
      worker.onerror = event => {
        event.preventDefault();
        settle(undefined, new Error(event.message));
      };
      signal?.addEventListener('abort', cancel, { once: true });
      try {
        send?.();
      } catch (error) {
        settle(undefined, error);
      }
    });
  }

  const ready = receive(5000, '正则搜索 Worker 启动超时');
  return {
    async scan(
      corpus: string,
      maxMatches: number,
      blockBreaks?: readonly number[],
    ): Promise<RegexScanResult> {
      await ready;
      signal?.throwIfAborted();
      const { result, error } = await receive(remainingMs, '正则搜索超出 250 毫秒执行预算', () =>
        worker.postMessage({
          corpus,
          query,
          options,
          budgetMs: remainingMs,
          maxMatches,
          blockBreaks,
        }),
      );
      if (!result) throw new Error(error ?? '正则搜索失败');
      remainingMs -= result.elapsedMs;
      return result;
    },
    close(): void {
      signal?.removeEventListener('abort', abort);
      worker.terminate();
    },
  };
}
