import { z } from 'zod';
import {
  AI_CAPABILITIES,
  aiOperations,
  pluginManifest,
  pushOperation,
  type DataEgressKind,
  type PluginInput,
  type PluginPermissionManifest,
} from '../../shared/pluginManifest';
import type { PluginConfig, PluginPackage } from '../../shared/pluginPolicyContract';

const slug = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const placeholders = {
  text: 'highlightText',
  note: 'annotationNote',
  bookTitle: 'bookTitle',
  author: 'author',
} as const;
const token = /\{\{(text|note|bookTitle|author)\}\}/g;
const forbiddenKey = /^(?:__proto__|prototype|constructor)$/i;
const template = z
  .string()
  .max(512)
  .refine(
    value =>
      !/[{}<>$`]/.test(value.replace(token, '')) &&
      !/(?:javascript|vbscript|data)\s*:/i.test(value),
  );

export const endpointPath = z
  .string()
  .max(1024)
  .regex(/^\/(?:[A-Za-z0-9_~./:-])*$/)
  .refine(
    value => !value.includes('//') && !value.split('/').some(part => part === '.' || part === '..'),
  );
export const modelSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/);
const common = {
  schemaVersion: z.literal(1),
  packageId: slug,
  version: z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/),
  displayName: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^<>\p{Cc}\p{Cf}]+$/u),
  origin: z.string().max(512),
};

export const typeBPackageSchema = z
  .discriminatedUnion('adapterId', [
    z.strictObject({
      ...common,
      adapterId: z.literal('ai'),
      options: z.strictObject({
        provider: z.enum(['openai', 'claude', 'gemini', 'ollama']),
        model: modelSchema,
        path: endpointPath.optional(),
      }),
    }),
    z.strictObject({
      ...common,
      adapterId: z.literal('webhook'),
      options: z.strictObject({
        path: endpointPath,
        fields: z
          .record(
            z
              .string()
              .regex(/^[A-Za-z][A-Za-z0-9_]{0,31}$/)
              .refine(key => !forbiddenKey.test(key)),
            template,
          )
          .refine(fields => Object.keys(fields).length > 0 && Object.keys(fields).length <= 16),
      }),
    }),
  ])
  .superRefine((value, ctx) => {
    const url = URL.parse(value.origin);
    const ai = value.adapterId === 'ai' ? value.options : undefined;
    const loopback = ai?.provider === 'ollama';
    if (
      !url ||
      url.origin !== value.origin ||
      (loopback
        ? !['http:', 'https:'].includes(url.protocol) ||
          !/^(127\.\d+\.\d+\.\d+|\[::1\])$/.test(url.hostname)
        : url.protocol !== 'https:')
    ) {
      ctx.addIssue({ code: 'custom', path: ['origin'], message: 'Invalid Origin' });
    }
    if (ai?.provider === 'gemini' && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(ai.model)) {
      ctx.addIssue({ code: 'custom', path: ['options', 'model'], message: 'Invalid Gemini model' });
    }
    if (ai?.path && ai.provider !== 'openai' && ai.provider !== 'ollama') {
      ctx.addIssue({
        code: 'custom',
        path: ['options', 'path'],
        message: 'Preset uses a fixed path',
      });
    }
  });

export async function parsePluginPackage(raw: string): Promise<PluginPackage> {
  if (Buffer.byteLength(raw) > 128 * 1024) throw new Error('Package exceeds size limit');
  const json: unknown = JSON.parse(raw);
  function check(value: unknown, depth: number): void {
    if (!value || typeof value !== 'object') return;
    if (depth > 16) throw new Error('Package exceeds depth limit');
    for (const [key, child] of Object.entries(value)) {
      if (forbiddenKey.test(key)) throw new Error('Invalid package key');
      check(child, depth + 1);
    }
  }
  check(json, 0);
  // JSON.parse accepts duplicate keys. The already-validated JSON is also checked for uniqueness.
  const { parseDocument } = await import('yaml');
  if (parseDocument(raw, { schema: 'json', uniqueKeys: true }).errors.length) {
    throw new Error('Invalid package JSON');
  }
  return typeBPackageSchema.parse(json);
}

export function packageManifest(id: string, definition: PluginPackage): PluginPermissionManifest {
  const ai = 'provider' in definition.options;
  const loopback = ai && definition.options.provider === 'ollama';
  const fields = new Set<DataEgressKind>();
  if ('fields' in definition.options) {
    for (const value of Object.values(definition.options.fields)) {
      for (const match of value.matchAll(token))
        fields.add(placeholders[match[1] as keyof typeof placeholders]);
    }
  }
  return {
    ...pluginManifest(
      id,
      definition.displayName,
      { tier: loopback ? 'local-loopback' : 'user-configured-remote', origin: definition.origin },
      ai ? aiOperations : [{ ...pushOperation, dataEgress: [...fields] }],
      ai && !loopback ? 'api-key' : undefined,
      ai ? AI_CAPABILITIES : [],
    ),
    version: definition.version,
  };
}

export function packageConfig(definition: PluginPackage): PluginConfig {
  const { origin, options } = definition;
  return 'provider' in options
    ? { origin, provider: options.provider, model: options.model, path: options.path }
    : { origin, path: options.path };
}

export function expandWebhook(
  fields: Readonly<Record<string, string>>,
  input: PluginInput,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      key,
      value.replace(token, (_, name: keyof typeof placeholders) => input[placeholders[name]] ?? ''),
    ]),
  );
}
