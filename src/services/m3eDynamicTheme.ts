import {
  Hct,
  MaterialDynamicColors,
  QuantizerCelebi,
  SchemeExpressive,
  Score,
  hexFromArgb,
} from '@material/material-color-utilities';
import { DEFAULT_M3E_SEED, hexColorSchema, type ThemeMode } from '@/schemas/reader';
import type { M3eTokens } from '@/utils/m3eThemeOverrides';

const CONTRAST_LEVEL = 0.5;
const SAMPLE_SIZE = 64;
const DEFAULT_ARGB = toArgb(DEFAULT_M3E_SEED);
const {
  inversePrimary,
  primary,
  onPrimary,
  primaryContainer,
  onPrimaryContainer,
  secondaryContainer,
  onSecondaryContainer,
  tertiaryContainer,
  onTertiaryContainer,
} = MaterialDynamicColors;

function toArgb(hex: string): number {
  return 0xff000000 + Number.parseInt(hex.slice(1), 16);
}

export function generateM3eTokens(seed: string, theme: ThemeMode): M3eTokens {
  const dark = theme === 'dark' || theme === 'forest';
  const amber = theme === 'amber';
  const color = Hct.fromInt(hexColorSchema.safeParse(seed).success ? toArgb(seed) : DEFAULT_ARGB);
  const scheme = new SchemeExpressive(color, dark, CONTRAST_LEVEL);
  const neutral = scheme.neutralPalette;
  const [low, surface, high] = dark || amber ? [8, 11, 14] : [95, 92, 89];

  return {
    // Amber uses the light HCT scheme over its existing dark surfaces.
    '--m3e-primary': hexFromArgb((amber ? inversePrimary : primary).getArgb(scheme)),
    '--m3e-on-primary': hexFromArgb(
      amber ? scheme.primaryPalette.tone(14) : onPrimary.getArgb(scheme),
    ),
    '--m3e-primary-container': hexFromArgb(primaryContainer.getArgb(scheme)),
    '--m3e-on-primary-container': hexFromArgb(onPrimaryContainer.getArgb(scheme)),
    '--m3e-secondary-container': hexFromArgb(secondaryContainer.getArgb(scheme)),
    '--m3e-on-secondary-container': hexFromArgb(onSecondaryContainer.getArgb(scheme)),
    '--m3e-tertiary-container': hexFromArgb(tertiaryContainer.getArgb(scheme)),
    '--m3e-on-tertiary-container': hexFromArgb(onTertiaryContainer.getArgb(scheme)),
    '--m3e-surface-container-low': hexFromArgb(neutral.tone(low)),
    '--m3e-surface-container': hexFromArgb(neutral.tone(surface)),
    '--m3e-surface-container-high': hexFromArgb(neutral.tone(high)),
  };
}

function isLocalCover(url: string): boolean {
  return (
    /^lumiread-asset:\/\/epub\/[a-f0-9]{64}\/[^?#]+$/.test(url) ||
    /^data:image\/(?:png|jpeg|webp|gif|avif|bmp);base64,/i.test(url) ||
    /^blob:/i.test(url)
  );
}

export async function seedFromEpubCover(
  url: string | undefined,
  signal: AbortSignal,
): Promise<string> {
  if (!url || !isLocalCover(url) || signal.aborted) return DEFAULT_M3E_SEED;
  try {
    const image = new Image();
    if (url.startsWith('lumiread-asset:')) image.crossOrigin = 'anonymous';
    image.src = url;
    await image.decode();
    if (signal.aborted) return DEFAULT_M3E_SEED;

    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SAMPLE_SIZE;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return DEFAULT_M3E_SEED;
    context.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    const { data } = context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    const pixels: number[] = [];
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      pixels.push(0xff000000 + (data[i] << 16) + (data[i + 1] << 8) + data[i + 2]);
    }
    const colors = QuantizerCelebi.quantize(pixels, 64);
    const [seed = DEFAULT_ARGB] = Score.score(colors, {
      desired: 1,
      fallbackColorARGB: DEFAULT_ARGB,
    });
    return hexFromArgb(seed);
  } catch (error) {
    if (import.meta.env.DEV) console.warn('无法读取 EPUB 封面配色', error);
    return DEFAULT_M3E_SEED;
  }
}
