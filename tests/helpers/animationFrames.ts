/** Deterministic browser frames: advancing time never commits React DOM or runs a frame. */
export function createAnimationFrames(): {
  overrides: {
    requestAnimationFrame: typeof requestAnimationFrame;
    cancelAnimationFrame: typeof cancelAnimationFrame;
  };
  flush(): void;
} {
  let sequence = 0;
  const frames = new Map<number, FrameRequestCallback>();
  return {
    overrides: {
      requestAnimationFrame: callback => {
        frames.set(++sequence, callback);
        return sequence;
      },
      cancelAnimationFrame: id => {
        frames.delete(id);
      },
    },
    flush: () => {
      const pending = [...frames.values()];
      frames.clear();
      pending.forEach(callback => callback(0));
    },
  };
}
