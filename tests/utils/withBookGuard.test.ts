import test from 'node:test';
import assert from 'node:assert/strict';
import { flushAsyncWork } from '../helpers/async';
import { createBookGuard } from '../../src/utils/withBookGuard';
import { libraryWriteQueue } from '../../src/utils/writeQueue';

test('A → B → A 后旧 Highlight 回调和旧 refetch 都不能提交到新会话', async () => {
  let bookId = 'book-a';
  let sessionEpoch = 1;
  const state: string[] = [];
  let release!: (value: string) => void;
  let refetchStarted!: () => void;
  const started = new Promise<void>(resolve => {
    refetchStarted = resolve;
  });
  const guard = createBookGuard({
    getBookSession: () => ({ bookId, sessionEpoch }),
    refetch: () =>
      new Promise<string>(resolve => {
        release = resolve;
        refetchStarted();
      }),
    setState: snapshot => state.push(snapshot),
  });
  const oldSession = { bookId, sessionEpoch };
  let writes = 0;
  const running = guard.run(async () => {
    writes++;
  }, oldSession);
  try {
    await started;
    bookId = 'book-b';
    sessionEpoch++;
    bookId = 'book-a';
    sessionEpoch++;
    assert.equal(
      (
        await guard.run(async () => {
          writes++;
        }, oldSession)
      ).status,
      'book_switched',
    );
  } finally {
    release('stale A');
    await running;
  }
  assert.equal(writes, 1);
  assert.deepEqual(state, []);
});

test('并发 Highlight 写与 refetch 按序提交，旧快照不会覆盖新快照', async () => {
  let rows = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  const snapshots: number[] = [];
  const guard = createBookGuard({
    getBookSession: () => ({ bookId: 'book-a', sessionEpoch: 1 }),
    refetch: async () => {
      const snapshot = rows;
      if (snapshot === 1) await gate;
      return snapshot;
    },
    setState: snapshot => snapshots.push(snapshot),
  });
  const first = guard.run(async () => {
    rows++;
  });
  const second = guard.run(async () => {
    rows++;
  });
  try {
    await flushAsyncWork();
    assert.equal(rows, 1, '第一笔 refetch 未完成时第二笔不能写入');
  } finally {
    release();
    await Promise.all([first, second]);
  }
  assert.deepEqual(snapshots, [1, 2]);
});

test('27. createBookGuard 竞态守卫 (mutate 或 refetch 待决期间切书不回写旧书数据)', async () => {
  const { createBookGuard } = await import('../../src/utils/withBookGuard.ts');

  let currentBookId: string | undefined = 'book-a';
  const state: unknown[] = [];

  const guard = createBookGuard({
    getBookSession: () => (currentBookId ? { bookId: currentBookId, sessionEpoch: 0 } : undefined),
    refetch: async (bookId: string) => `refetched:${bookId}`,
    setState: data => state.push(data),
  });

  // 1. 窗口一：mutate 待决期间发生切书动作 (switch happens mid-mutation)
  const runPromise = guard.run(async () => {
    currentBookId = 'book-b'; // switch happens mid-mutation
  });

  await runPromise;
  assert.deepEqual(state, [], 'setState must NOT run when bookId changed during mutate (window 1)');

  // 2. 窗口二：mutate 正常完成且 bookId 未变（通过窗口一），但在 refetch 待决期间发生切书
  let resolveRefetch: (v: string) => void = () => {};
  let refetchCalled = false;
  currentBookId = 'book-b';

  const guard2 = createBookGuard({
    getBookSession: () => (currentBookId ? { bookId: currentBookId, sessionEpoch: 0 } : undefined),
    refetch: (_bookId: string) => {
      refetchCalled = true;
      return new Promise<string>(res => {
        resolveRefetch = res;
      });
    },
    setState: data => (state as unknown[]).push(data),
  });

  // a. mutateFn 正常完成，bookId 在 mutate 期间保持 'book-b'
  const run2 = guard2.run(async () => {});

  // b. 确认 refetch 已被调用但尚未 resolve（待决期间，自旋等待并设置上界防挂死）
  let ticks = 0;
  while (!refetchCalled) {
    if (++ticks > 100) {
      throw new Error('refetch was never called');
    }
    await Promise.resolve();
  }
  assert.equal(refetchCalled, true, 'refetch must have been invoked after mutate passed window 1');

  // c. 在 refetch 待决期间切换书籍
  currentBookId = 'book-c';

  // d. resolve refetch（返回旧书 book-b 的数据）
  resolveRefetch('stale-data-book-b');
  await run2;

  // e. 断言：因 post-refetch 守卫（bookId !== 当前 id）未写入 state，窗口二分支真实生效
  assert.deepEqual(
    state,
    [],
    'setState must NOT run when bookId changed during refetch (window 2)',
  );

  // f. 反向对照/正常路径断言：bookId 始终未变时，refetch 结果正常写入
  currentBookId = 'book-d';
  await guard.run(async () => {});
  assert.deepEqual(state, ['refetched:book-d'], 'setState MUST run when bookId remains unchanged');
});

test('49. createBookGuard 存储异常返回 { ok: false } 防无感保存失败 (New Bug 2.2)', async () => {
  const { createBookGuard } = await import('../../src/utils/withBookGuard.ts');

  let currentBookId: string | undefined = 'book-test';
  let savedHighlights: any[] = [];

  const guard = createBookGuard({
    getBookSession: () => (currentBookId ? { bookId: currentBookId, sessionEpoch: 0 } : undefined),
    refetch: async () => savedHighlights,
    setState: data => {
      savedHighlights = data;
    },
  });

  // 1. 模拟底层存储抛错（如 IndexedDB 写入超限）
  const result = await guard.run(async () => {
    throw new Error('QuotaExceededError: storage is full');
  });

  assert.equal(result.ok, false, 'guard.run must return { ok: false } on error');
  assert.equal(result.status, 'mutate_error', 'guard.run status must be mutate_error');
  assert.ok(result.error instanceof Error);
  assert.match(result.error.message, /QuotaExceededError: storage is full/);
  await assert.rejects(libraryWriteQueue.flush(), /QuotaExceededError/);

  // 2. 模拟正常存储
  const successResult = await guard.run(async () => {
    savedHighlights = [{ id: 'hl-1', text: 'Hello' }];
  });

  assert.equal(successResult.ok, true, 'guard.run must return { ok: true } on success');
  assert.equal(successResult.status, 'success', 'guard.run status must be success');
  assert.equal(savedHighlights.length, 1);

  // 3. 模拟写入过程中用户切换书籍（写入成功，但对新书状态安全抑制写回）
  let bookSwitchResult: any;
  await guard
    .run(async () => {
      currentBookId = 'another-book-id';
    })
    .then(r => {
      bookSwitchResult = r;
    });

  assert.equal(bookSwitchResult.ok, true, 'ok is true because mutation succeeded');
  assert.equal(
    bookSwitchResult.status,
    'book_switched',
    'status must indicate book_switched without triggering error alert',
  );
});
