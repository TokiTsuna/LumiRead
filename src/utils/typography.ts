import { FontFamily } from '../types/reader';

export function getFontFamilyClass(fontFamily: FontFamily): string {
  switch (fontFamily) {
    case 'serif':
      return 'font-serif';
    case 'mono':
      return 'font-mono';
    case 'kaiti':
      return 'font-kaiti';
    case 'sans':
    default:
      return 'font-sans';
  }
}
