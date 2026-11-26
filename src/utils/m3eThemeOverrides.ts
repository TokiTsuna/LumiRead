import { z } from 'zod';
import { DEFAULT_M3E_SEED, hexColorSchema, readerSettingsSchema } from '@/schemas/reader';
import type { ReaderSettings } from '@/schemas/reader';

const M3E_TOKENS = [
  '--m3e-primary',
  '--m3e-on-primary',
  '--m3e-primary-container',
  '--m3e-on-primary-container',
  '--m3e-secondary-container',
  '--m3e-on-secondary-container',
  '--m3e-tertiary-container',
  '--m3e-on-tertiary-container',
  '--m3e-surface-container-low',
  '--m3e-surface-container',
  '--m3e-surface-container-high',
] as const;

const cacheSchema = z.strictObject({
  theme: readerSettingsSchema.shape.theme,
  seed: hexColorSchema,
  followCover: z.boolean(),
  tokens: z.record(z.enum(M3E_TOKENS), hexColorSchema),
});
const CACHE_KEY = 'lumiread:m3e-palette-v1';

export type M3eTokens = z.infer<typeof cacheSchema>['tokens'];
type PaletteOptions = Omit<z.infer<typeof cacheSchema>, 'tokens'>;
let activeOptions: PaletteOptions | undefined;

function sameOptions(a: PaletteOptions, b: PaletteOptions): boolean {
  return a.theme === b.theme && a.seed === b.seed && a.followCover === b.followCover;
}

export function applyM3eTokens(style: CSSStyleDeclaration, tokens?: M3eTokens): void {
  for (const name of M3E_TOKENS) {
    if (tokens) style.setProperty(name, tokens[name]);
    else style.removeProperty(name);
  }
}

export function replayM3eTokens(settings: ReaderSettings): void {
  activeOptions = settings.m3eDynamicEnabled
    ? {
        theme: settings.theme,
        seed: settings.m3eSeed ?? DEFAULT_M3E_SEED,
        followCover: settings.m3eFollowCover ?? false,
      }
    : undefined;
  let tokens: M3eTokens | undefined;
  try {
    if (!activeOptions) {
      window.localStorage.removeItem(CACHE_KEY);
    } else {
      const raw = window.localStorage.getItem(CACHE_KEY);
      const cached = raw ? cacheSchema.safeParse(JSON.parse(raw)) : undefined;
      if (cached?.success && sameOptions(cached.data, activeOptions)) {
        tokens = cached.data.tokens;
      }
    }
  } catch (error) {
    if (import.meta.env.DEV) console.warn('无法回放动态配色', error);
  }
  applyM3eTokens(document.body.style, tokens);
}

export function cacheM3eTokens(options: PaletteOptions, tokens: M3eTokens): void {
  if (!activeOptions || !sameOptions(activeOptions, options)) return;
  applyM3eTokens(document.body.style, tokens);
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify({ ...options, tokens }));
  } catch (error) {
    if (import.meta.env.DEV) console.warn('无法缓存动态配色', error);
  }
}
