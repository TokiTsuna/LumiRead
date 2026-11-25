import { unrefTimer } from '@/utils/timers';
/**
 * A minimal promise-chain write queue.
 *
 * Every task runs after the previous task settles, and a rejected task never
 * poisons the chain for later tasks. This is used to serialize IndexedDB
 * writes so a newer progress value cannot be overwritten by an older write.
 */

/** M7：单个任务超过该时长视为 hang，超时后 reject 并让队列继续前进。 */
export const DEFAULT_WRITE_TASK_TIMEOUT_MS = 30000;

export interface SerializedWriteQueueOptions {
  /** 单任务超时（默认 30s）。测试可注入更小值。 */
  taskTimeoutMs?: number;
}

export interface SerializedWriteRunOptions {
  /** 单次任务超时覆盖值，优先于构造函数的 taskTimeoutMs。 */
  timeoutMs?: number;
}

/**
 * C-28：队列层超时错误。
 *
 * 超时会发出取消信号，但队列不能确认任务是否已停止或已提交，因此结果未知。
 * 支持取消的 IndexedDB 写监听信号，并优先由更短的事务期限抛出 WriteAbortedError。
 */
export class WriteTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super(`SerializedWriteQueue task timed out after ${timeoutMs}ms (result unknown)`);
    this.name = 'WriteTimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

export class SerializedWriteQueue {
  private chain: Promise<void> = Promise.resolve();
  private failure: { error: unknown } | null = null;
  private readonly taskTimeoutMs: number;

  constructor(options: SerializedWriteQueueOptions = {}) {
    this.taskTimeoutMs = options.taskTimeoutMs ?? DEFAULT_WRITE_TASK_TIMEOUT_MS;
  }

  run<T>(
    task: (signal: AbortSignal) => Promise<T>,
    options: SerializedWriteRunOptions = {},
  ): Promise<T> {
    const timeoutMs = options.timeoutMs ?? this.taskTimeoutMs;
    // 事务先用自己的期限中止；如果外层先到期，则通知支持取消的任务立即停止。
    // 忽略取消信号的任务不会堵死队列，但其结果不能在 flush() 中被报告为成功。
    const timedTask = (): Promise<T> => {
      const controller = new AbortController();
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const timeout = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          const error = new WriteTimeoutError(timeoutMs);
          controller.abort(error);
          reject(error);
        }, timeoutMs);
        unrefTimer(timeoutId);
      });
      const clear = () => {
        if (timeoutId !== null) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
      };
      let taskPromise: Promise<T>;
      try {
        taskPromise = task(controller.signal);
      } catch (err) {
        clear();
        return Promise.reject(err);
      }
      return Promise.race([taskPromise, timeout]).finally(clear);
    };

    const result = this.chain.catch(() => {}).then(timedTask);
    this.chain = result.then(
      () => undefined,
      error => {
        this.failure ??= { error };
      },
    );
    return result;
  }

  /** 等待当前队尾，不读取或确认其他调用者的写入失败。 */
  flushBarrier(): Promise<void> {
    return this.chain;
  }

  flush(): Promise<void> {
    // Insert a barrier so writes enqueued after flush belong to the next
    // acknowledgement. Reporting a failure must not poison subsequent tasks.
    const result = this.chain.then(() => {
      const failure = this.failure;
      this.failure = null;
      if (failure) throw failure.error;
    });
    this.chain = result.catch(() => {});
    return result;
  }
}

/** 整书、进度、Highlight、Bookmark 与级联删除必须在同一队列中排序。 */
export const libraryWriteQueue = new SerializedWriteQueue();
export const serializedWriteQueue = libraryWriteQueue;

/** settings 独占对象仓库，不必等待整书写入或级联删除。 */
export const settingsWriteQueue = new SerializedWriteQueue();
