import test from 'node:test';
import assert from 'node:assert/strict';

type FontSet = { ready?: Promise<unknown> };

function withDocument(fonts: FontSet | undefined, run: () => Promise<void>): Promise<void> {
  const hadDocument = Object.prototype.hasOwnProperty.call(globalThis, 'document');
  const previousDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = fonts === undefined ? undefined : { fonts };
  return run().finally(() => {
    if (hadDocument) {
      (globalThis as { document?: unknown }).document = previousDocument;
    } else {
      delete (globalThis as { document?: unknown }).document;
    }
  });
}

test('[B-31] waitForFontsReady 在无 document/document.fonts 时立即 resolve', async () => {
  const { waitForFontsReady } = await import('../../src/utils/fonts.ts');

  await withDocument(undefined, async () => {
    await assert.doesNotReject(waitForFontsReady());
  });

  await withDocument({}, async () => {
    await assert.doesNotReject(waitForFontsReady());
  });

  // jsdom 的 document 没有 fonts（undefined ready）时也必须立即 resolve。
  await withDocument({ ready: undefined }, async () => {
    let resolved = false;
    void waitForFontsReady().then(() => {
      resolved = true;
    });
    await Promise.resolve();
    assert.equal(resolved, true, '无 ready Promise 时必须同步/微任务级 resolve');
  });
});

test('[B-31] waitForFontsReady 等到 document.fonts.ready 完成，且 ready reject 也不挂起', async () => {
  const { waitForFontsReady } = await import('../../src/utils/fonts.ts');

  await withDocument({ ready: new Promise<void>(() => {}) }, async () => {
    let resolved = false;
    void waitForFontsReady().then(() => {
      resolved = true;
    });
    await Promise.resolve();
    assert.equal(resolved, false, 'ready 未完成前不得 resolve（字体就绪后再恢复滚动位置）');
  });

  let releaseReady!: () => void;
  const readyPromise = new Promise<void>(resolve => {
    releaseReady = resolve;
  });
  await withDocument({ ready: readyPromise }, async () => {
    let resolved = false;
    const waiting = waitForFontsReady().then(() => {
      resolved = true;
    });
    await Promise.resolve();
    assert.equal(resolved, false);
    releaseReady();
    await waiting;
    assert.equal(resolved, true);
  });

  const rejected = Promise.reject(new Error('font load failed'));
  await withDocument({ ready: rejected }, async () => {
    await assert.doesNotReject(waitForFontsReady(), '字体加载失败不能让初始滚动恢复永久挂起');
  });
});
