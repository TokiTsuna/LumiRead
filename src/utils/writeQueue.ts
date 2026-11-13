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
 * 队列无法取消一个已经在执行的 Promise，因此超时只表示「调用方不再等待」，
 * 底层写入可能仍会迟到落库（结果未知）。可 abort 的 IndexedDB 写
 * （storage.saveBook/deleteBook）会在自己的超时定时器里调用 tx.abort()
 * 并抛 WriteAbortedError，结果确定；本错误只用于「不可取消」的任务。
 */
export class WriteTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super(
      `SerializedWriteQueue task timed out after ${timeoutMs}ms (underlying write was not cancelled; result unknown)`,
    );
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

  run<T>(task: () => Promise<T>, options: SerializedWriteRunOptions = {}): Promise<T> {
    const timeoutMs = options.timeoutMs ?? this.taskTimeoutMs;
    // M7/C-28：任务包装超时。此前某个任务永久 pending（IDB 事务被 blocked、
    // 磁盘故障）会让整条队列无限停摆——进度、高亮、书签全部静默丢失。
    //
    // C-28 语义更正：超时只把「等待者」从任务上摘下来并让链条继续前进，
    // 并不会取消底层任务。可 abort 的 IndexedDB 写由 storage.saveBook /
    // deleteBook 内部的 tx.abort() 定时器取消（结果确定为 WriteAbortedError）；
    // 对不可取消的任务，超时说明「结果未知」：调用方收到 WriteTimeoutError，
    // flush() 也会把它作为失败上报，而不是谎报成功或谎报已回滚。
    const timedTask = (): Promise<T> => {
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const timeout = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new WriteTimeoutError(timeoutMs)), timeoutMs);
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
        taskPromise = task();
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

/**
 * 应用级 IndexedDB 串行写队列单例。
 *
 * 整个应用只存在一个 IndexedDB 连接，因此所有持久化写（整书保存、进度节流写、
 * 高亮/书签写入、删书级联）必须共用同一条串行链，才能保证：
 * 1. “先写后删”时删除级联必然看到并清除该写入（孤儿防御的排序层）；
 * 2. 新的进度值不会被在途的旧写覆盖。
 *
 * ReaderContext（enqueueBookSave / flushPendingProgress）、annotations hooks
 * （高亮/书签写入）与删书路径都通过本单例入队，禁止各自 new 一个队列。
 */
export const serializedWriteQueue = new SerializedWriteQueue();
