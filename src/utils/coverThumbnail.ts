import { coverUrlSchema } from '@/schemas/reader';

const MAX_WIDTH = 180;
const MAX_HEIGHT = 260;
const MAX_URL_LENGTH = 24 * 1024;
const QUALITIES = [0.84, 0.68, 0.5, 0.32];

/** Decode locally and keep only a small raster image suitable for bookMeta. */
export async function createCoverThumbnail(source: Blob): Promise<string | undefined> {
  if (
    typeof window === 'undefined' ||
    typeof window.CanvasRenderingContext2D !== 'function' ||
    typeof window.createImageBitmap !== 'function'
  )
    return undefined;

  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) return undefined;

  let image: ImageBitmap;
  try {
    image = await window.createImageBitmap(source);
  } catch {
    return undefined; // Includes damaged images and unsupported source encodings.
  }

  try {
    let scale = Math.min(1, MAX_WIDTH / image.width, MAX_HEIGHT / image.height);
    for (let attempt = 0; attempt < 4; attempt++, scale *= 0.75) {
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of QUALITIES) {
        const webp = canvas.toDataURL('image/webp', quality);
        const url = webp.startsWith('data:image/webp;')
          ? webp
          : canvas.toDataURL('image/jpeg', quality);
        if (url.length <= MAX_URL_LENGTH && coverUrlSchema.safeParse(url).success) return url;
      }
    }
    return undefined;
  } finally {
    image.close();
  }
}
