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
