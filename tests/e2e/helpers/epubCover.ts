import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import JSZip from 'jszip';
import { FIXTURE_EPUB } from './electronApp';

export async function createCover(page: Page, color: string): Promise<Buffer> {
  const png = await page.evaluate(fill => {
    const canvas = document.createElement('canvas');
    canvas.width = 540;
    canvas.height = 780;
    const context = canvas.getContext('2d')!;
    context.fillStyle = fill;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#ffffff';
    context.fillRect(100, 360, 340, 55);
    return canvas.toDataURL('image/png').split(',')[1];
  }, color);
  return Buffer.from(png, 'base64');
}

export async function createEpubWithCover(png: Buffer): Promise<Buffer> {
  const zip = await JSZip.loadAsync(await readFile(FIXTURE_EPUB));
  const opf = await zip.file('OEBPS/content.opf')!.async('string');
  zip.file(
    'OEBPS/content.opf',
    opf.replace(
      '</manifest>',
      '<item id="test-cover" href="images/cover.png" media-type="image/png" properties="cover-image"/></manifest>',
    ),
  );
  zip.file('OEBPS/images/cover.png', png);
  return zip.generateAsync({ type: 'nodebuffer' });
}
