/**
 * A minimal promise-chain write queue.
 *
 * Every task runs after the previous task settles, and a rejected task never
 * poisons the chain for later tasks. This is used to serialize IndexedDB
 * writes so a newer progress value cannot be overwritten by an older write.
 */
export class SerializedWriteQueue {
  private chain: Promise<void> = Promise.resolve();

  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.chain.catch(() => {}).then(task);
    this.chain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  flush(): Promise<void> {
    return this.chain;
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
