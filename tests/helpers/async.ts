import { setImmediate } from 'node:timers';
import nativeTest, { type TestContext } from 'node:test';

/** Drain real I/O turns (IndexedDB), without waiting for elapsed wall-clock time. */
export async function flushAsyncWork(): Promise<void> {
  for (let turn = 0; turn < 12; turn++) {
    await new Promise<void>(resolve => setImmediate(resolve));
  }
}

export function installTestClock(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  return {
    async advance(ms: number): Promise<void> {
      for (let remaining = ms; remaining > 0;) {
        const step = Math.min(1, remaining);
        t.mock.timers.tick(step);
        remaining -= step;
        await Promise.resolve();
      }
      t.mock.timers.tick(0);
      await flushAsyncWork();
    },
  };
}

/** Keep fake-clock ownership inside each test rather than a suite-wide beforeEach hook. */
export function createClockedTest() {
  let active: ReturnType<typeof installTestClock>;
  return {
    test(name: string, run: (t: TestContext) => void | Promise<void>): Promise<void> {
      return nativeTest(name, async t => {
        active = installTestClock(t);
        await run(t);
      });
    },
    clock: { advance: (ms: number): Promise<void> => active.advance(ms) },
  };
}
