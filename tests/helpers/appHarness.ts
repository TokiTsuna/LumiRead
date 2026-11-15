import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import * as React from 'react';
import { AppProviders } from '@/contexts/AppProviders';
import { useReader } from '@/hooks/useReader';
import { useUI } from '@/hooks/useUI';
import { useAnnotations } from '@/hooks/useAnnotations';
import { serializedWriteQueue } from '@/utils/writeQueue';
import { flushAsyncWork } from './async';
import { createDomHarness, type DomHarnessOptions } from './jsdomHarness';

/** Keep provider tests on real IndexedDB while isolating books and settings between mounts. */
export async function createAppHarness(options: DomHarnessOptions = {}) {
  await serializedWriteQueue.flush();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('lumiread_database');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Test database deletion blocked'));
  });
  const dom = await createDomHarness(options);
  let reader: ReturnType<typeof useReader> | undefined;
  let ui: ReturnType<typeof useUI> | undefined;
  let annotations: ReturnType<typeof useAnnotations> | undefined;
  function Probe(): null {
    reader = useReader();
    ui = useUI();
    annotations = useAnnotations();
    return null;
  }
  return {
    ...dom,
    get reader() {
      assert.ok(reader);
      return reader;
    },
    get ui() {
      assert.ok(ui);
      return ui;
    },
    get annotations() {
      assert.ok(annotations);
      return annotations;
    },
    async render(child: React.ReactNode = null): Promise<void> {
      await dom.render(React.createElement(AppProviders, null, React.createElement(Probe), child));
      await dom.run(flushAsyncWork);
    },
    async close(): Promise<void> {
      try {
        await dom.unmount();
        await serializedWriteQueue.flush();
      } finally {
        await dom.close();
      }
    },
  };
}
