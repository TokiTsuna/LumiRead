import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { SerializedWriteQueue } from '@/utils/writeQueue';

export const PLUGIN_DB_NAME = 'lumiread_plugins_db';

interface PluginDbSchema extends DBSchema {
  push_receipts: {
    key: string;
    value: PushReceipt & { pluginId: string; sentAt: number };
    indexes: { plugin: string };
  };
}

interface PushReceipt {
  id: string;
  fingerprint?: string;
}

let opening: Promise<IDBPDatabase<PluginDbSchema>> | undefined;
const writes = new SerializedWriteQueue();
const pushes = new Map<string, Promise<unknown>>();

function db(): Promise<IDBPDatabase<PluginDbSchema>> {
  return (opening ??= openDB<PluginDbSchema>(PLUGIN_DB_NAME, 1, {
    upgrade(database) {
      database
        .createObjectStore('push_receipts', { keyPath: 'id' })
        .createIndex('plugin', 'pluginId');
    },
    blocking(_current, _blocked, event) {
      if (event.target instanceof IDBDatabase) event.target.close();
      opening = undefined;
    },
    terminated() {
      opening = undefined;
    },
  }).catch(error => {
    opening = undefined;
    throw error;
  }));
}

export async function pluginDbExists(): Promise<boolean> {
  if (opening) return true;
  return (await indexedDB.databases()).some(database => database.name === PLUGIN_DB_NAME);
}

export async function readPushReceipts(pluginId: string): Promise<Map<string, string | undefined>> {
  const entries = await (await db()).getAllFromIndex('push_receipts', 'plugin', pluginId);
  return new Map(entries.map(entry => [entry.id, entry.fingerprint]));
}

export function storePushReceipts(
  pluginId: string,
  receipts: readonly PushReceipt[],
): Promise<void> {
  return writes.run(async signal => {
    const database = await db();
    signal.throwIfAborted();
    const tx = database.transaction('push_receipts', 'readwrite');
    await Promise.all([
      ...receipts.map(receipt => tx.store.put({ ...receipt, pluginId, sentAt: Date.now() })),
      tx.done,
    ]);
  });
}

export function trackPush<T>(pluginId: string, run: () => Promise<T>): Promise<T> | undefined {
  if (pushes.has(pluginId)) return undefined;
  const job = run().finally(() => pushes.delete(pluginId));
  pushes.set(pluginId, job);
  return job;
}

export async function clearPushReceipts(pluginId: string): Promise<void> {
  await pushes.get(pluginId)?.catch(() => {});
  await writes.run(async signal => {
    const database = await db();
    signal.throwIfAborted();
    const tx = database.transaction('push_receipts', 'readwrite');
    const keys = await tx.store.index('plugin').getAllKeys(pluginId);
    await Promise.all([...keys.map(key => tx.store.delete(key)), tx.done]);
  });
}
