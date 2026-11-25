import {
  decodeTextBufferWithLazyDetector,
  type DecodedTextResult,
} from '../../shared/textEncoding';

async function loadCharsetDetector(): Promise<typeof import('jschardet').detect> {
  return (await import('jschardet')).default.detect;
}

/** Renderer entry point. BOM and strict UTF-8 decoding keep the detector chunk lazy. */
export function decodeTextBufferAsync(
  buffer: ArrayBuffer | Uint8Array,
  loadDetector = loadCharsetDetector,
): Promise<DecodedTextResult> {
  return decodeTextBufferWithLazyDetector(buffer, loadDetector);
}
