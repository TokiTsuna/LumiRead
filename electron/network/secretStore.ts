import path from 'node:path';
import { z } from 'zod';
import type { SecretMeta, SecretTarget } from '../../shared/pluginPolicyContract';
import { PluginPolicyError, pluginIdSchema } from './policyStore';
import { readPrivateFile, writePrivateFile } from './privateFile';

export const secretTargetSchema = z.strictObject({
  pluginId: pluginIdSchema,
  origin: z.string().max(512),
  slot: pluginIdSchema,
});
const bindingSchema = secretTargetSchema.extend({ namespace: pluginIdSchema });
const recordSchema = bindingSchema.extend({ ciphertext: z.base64().max(32 * 1024) });
const plaintextSchema = bindingSchema.extend({ value: z.string().min(1).max(4096) });
const fileSchema = z.strictObject({
  version: z.literal(1),
  records: z.array(recordSchema).max(64),
  isolated: z.array(recordSchema).max(64),
});
type SecretFile = z.infer<typeof fileSchema>;
type Binding = z.infer<typeof bindingSchema>;
type EncryptedRecord = z.infer<typeof recordSchema>;

export interface VerifiedSecretEncryption {
  available(): Promise<boolean>;
  encrypt(plaintext: string): Promise<Buffer>;
  decrypt(
    ciphertext: Buffer,
  ): Promise<{ status: 'ok'; value: string } | { status: 'locked' | 'unreadable' }>;
}

function keyOf(binding: Binding): string {
  return JSON.stringify([binding.pluginId, binding.namespace, binding.slot, binding.origin]);
}

export function createSecretStore(
  userData: string,
  authorize: (target: SecretTarget) => string | undefined,
  encryption?: VerifiedSecretEncryption,
) {
  const filename = path.join(userData, 'service-secrets.enc');
  const maxBytes = 512 * 1024;
  const memory = new Map<string, { binding: Binding; value: string }>();
  let disk: SecretFile | undefined;
  let tail = Promise.resolve();

  function serialize<T>(work: () => Promise<T>): Promise<T> {
    const job = tail.then(work);
    tail = job.then(
      () => undefined,
      () => undefined,
    );
    return job;
  }

  function bind(target: SecretTarget): Binding | undefined {
    const parsed = secretTargetSchema.safeParse(target);
    if (!parsed.success || URL.parse(parsed.data.origin)?.origin !== parsed.data.origin) return;
    const namespace = authorize(parsed.data);
    if (namespace) return bindingSchema.parse({ ...parsed.data, namespace });
  }

  function load(): SecretFile {
    if (!disk) {
      const data = readPrivateFile(filename, maxBytes);
      disk = data
        ? fileSchema.parse(JSON.parse(data.toString('utf8')))
        : { version: 1, records: [], isolated: [] };
    }
    return disk;
  }

  function save(next: SecretFile): void {
    const json = JSON.stringify(fileSchema.parse(next));
    if (Buffer.byteLength(json) > maxBytes) throw new PluginPolicyError('storage-error');
    writePrivateFile(filename, json);
    disk = next;
  }

  async function canEncrypt(): Promise<boolean> {
    try {
      return (await encryption?.available()) === true;
    } catch {
      return false;
    }
  }

  async function unlock(
    record: EncryptedRecord,
  ): Promise<{ status: 'stored'; value: string } | { status: 'locked' | 'needs-reentry' }> {
    if (!encryption || !(await canEncrypt())) return { status: 'locked' };
    let decoded;
    try {
      decoded = await encryption.decrypt(Buffer.from(record.ciphertext, 'base64'));
    } catch {
      return { status: 'locked' };
    }
    if (decoded.status !== 'ok') {
      return { status: decoded.status === 'locked' ? 'locked' : 'needs-reentry' };
    }
    try {
      const plain = plaintextSchema.parse(JSON.parse(decoded.value));
      if (keyOf(record) === keyOf(plain)) return { status: 'stored', value: plain.value };
    } catch {
      // Invalid inner data is treated as unreadable ciphertext.
    }
    return { status: 'needs-reentry' };
  }

  async function inspect(
    binding: Binding,
  ): Promise<{ status: SecretMeta['status']; value?: string }> {
    const key = keyOf(binding);
    const session = memory.get(key);
    if (session) return { status: 'session-only', value: session.value };
    const found = load().records.find(record => keyOf(record) === key);
    return found ? unlock(found) : { status: 'missing' };
  }

  async function meta(target: SecretTarget): Promise<SecretMeta> {
    const binding = bind(target);
    if (!binding) return { ...target, status: 'missing' };
    const { status } = await inspect(binding);
    return { ...target, status: bind(target) ? status : 'missing' };
  }

  return {
    meta,
    async listMeta(targets: readonly SecretTarget[]): Promise<SecretMeta[]> {
      return Promise.all(targets.filter(target => bind(target)).map(meta));
    },
    async read(target: SecretTarget): Promise<string | undefined> {
      const binding = bind(target);
      if (!binding) return;
      const { value } = await inspect(binding);
      const current = bind(target);
      if (current && keyOf(current) === keyOf(binding)) return value;
    },
    set(
      target: SecretTarget,
      value: string,
      current: () => boolean = () => true,
    ): Promise<SecretMeta> {
      return serialize(async () => {
        const binding = bind(target);
        if (!binding) throw new PluginPolicyError('denied');
        const plain = plaintextSchema.parse({ ...binding, value });
        const key = keyOf(binding);
        const check = () => {
          const latest = bind(target);
          if (!current() || !latest || keyOf(latest) !== key)
            throw new PluginPolicyError('stale-policy');
        };

        if (encryption && (await canEncrypt())) {
          const file = load();
          const prior = file.records.find(record => keyOf(record) === key);
          const previous = prior && (await unlock(prior));
          let cipher: Buffer | undefined;
          if (previous?.status !== 'locked') {
            try {
              cipher = await encryption.encrypt(JSON.stringify(plain));
            } catch {
              // Provider became unavailable mid-operation. Keep the old file intact.
            }
          }
          check();
          if (cipher?.length) {
            const isolated =
              prior && previous?.status === 'needs-reentry'
                ? [...file.isolated.filter(record => keyOf(record) !== key), prior]
                : file.isolated;
            save({
              version: 1,
              isolated,
              records: [
                ...file.records.filter(record => keyOf(record) !== key),
                {
                  ...binding,
                  ciphertext: cipher.toString('base64'),
                },
              ],
            });
            memory.delete(key);
            return { ...target, status: 'stored' };
          }
        }
        check();
        memory.set(key, { binding, value });
        return { ...target, status: 'session-only' };
      });
    },
    delete(target: SecretTarget, current: () => boolean = () => true): Promise<void> {
      return serialize(async () => {
        const binding = bind(target);
        if (!binding || !current()) throw new PluginPolicyError('denied');
        const key = keyOf(binding);
        memory.delete(key);
        const file = load();
        const records = file.records.filter(record => keyOf(record) !== key);
        const isolated = file.isolated.filter(record => keyOf(record) !== key);
        if (records.length !== file.records.length || isolated.length !== file.isolated.length) {
          save({ version: 1, records, isolated });
        }
      });
    },
    clearPlugin(pluginId: string): Promise<void> {
      return serialize(async () => {
        for (const [key, entry] of memory) {
          if (entry.binding.pluginId === pluginId) memory.delete(key);
        }
        const file = load();
        const records = file.records.filter(record => record.pluginId !== pluginId);
        const isolated = file.isolated.filter(record => record.pluginId !== pluginId);
        if (records.length !== file.records.length || isolated.length !== file.isolated.length) {
          save({ version: 1, records, isolated });
        }
      });
    },
  };
}
