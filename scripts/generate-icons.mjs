import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { FILE_ICON_SPECS, renderFileIcon } from '../build/file-icons.mjs';
import { renderSagaIcon } from '../build/saga-icon.mjs';

const PNG_SIZE = 1024;
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const FAVICON_SIZE = 64;

// PNG filter 0 uses one leading zero byte per RGBA scanline.
function packScanlines(pixels, width, height) {
  const rowBytes = width * 4;
  const scanlines = Buffer.alloc((rowBytes + 1) * height);
  for (let y = 0; y < height; y++) {
    const start = y * rowBytes;
    pixels.copy(scanlines, y * (rowBytes + 1) + 1, start, start + rowBytes);
  }
  return scanlines;
}

// CRC32 implementation for PNG chunks
function createCrcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      if (c & 1) c = 0xedb88320 ^ (c >>> 1);
      else c = c >>> 1;
    }
    table[n] = c;
  }
  return table;
}

const crcTable = createCrcTable();
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type);
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);

  const crcPayload = Buffer.concat([typeBuf, data]);
  const crcVal = crc32(crcPayload);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crcVal, 0);

  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function createPng(rgba, width, height) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  // IHDR chunk
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // 8 bit depth
  ihdrData[9] = 6; // RGBA color type
  ihdrData[10] = 0; // deflate
  ihdrData[11] = 0; // filter
  ihdrData[12] = 0; // interlace
  const ihdrChunk = makeChunk('IHDR', ihdrData);

  // IDAT chunk
  const compressedData = zlib.deflateSync(packScanlines(rgba, width, height));
  const idatChunk = makeChunk('IDAT', compressedData);

  // IEND chunk
  const iendChunk = makeChunk('IEND', Buffer.alloc(0));

  return Buffer.concat([signature, ihdrChunk, idatChunk, iendChunk]);
}

export function createPngFromRgba(rgba, size) {
  return createPng(rgba, size, size);
}

export function createMultiSizeIco(renderFn, sizes) {
  const directory = Buffer.alloc(6 + 16 * sizes.length);
  directory.writeUInt16LE(1, 2); // Type 1 = ICO
  directory.writeUInt16LE(sizes.length, 4);
  let imageOffset = directory.length;
  const images = sizes.map((size, index) => {
    const png = createPngFromRgba(renderFn(size), size);
    const entry = 6 + index * 16;
    const dimension = size === 256 ? 0 : size;
    directory[entry] = dimension;
    directory[entry + 1] = dimension;
    directory.writeUInt16LE(1, entry + 4); // Color planes
    directory.writeUInt16LE(32, entry + 6); // Bits per pixel
    directory.writeUInt32LE(png.length, entry + 8);
    directory.writeUInt32LE(imageOffset, entry + 12);
    imageOffset += png.length;
    return png;
  });
  return Buffer.concat([directory, ...images], imageOffset);
}

function writeAsset(file, data) {
  fs.writeFileSync(file, data);
  console.log(`Created ${file} (${data.length} bytes)`);
}

function generatePreview(types) {
  const sizes = [16, 24, 32, 48, 128];
  const backgrounds = [
    [241, 239, 235],
    [29, 26, 30],
  ];
  const gap = 16;
  const cellWidth = Math.max(...sizes) + gap;
  const panelWidth = types.length * cellWidth;
  const width = backgrounds.length * panelWidth;
  const height = sizes.reduce((total, size) => total + size + gap, gap);
  const pixels = Buffer.alloc(width * height * 4);
  for (const [panel, bg] of backgrounds.entries()) {
    for (let y = 0; y < height; y++) {
      const start = (y * width + panel * panelWidth) * 4;
      pixels.fill(Buffer.from([...bg, 255]), start, start + panelWidth * 4);
    }
    let top = gap;
    for (const size of sizes) {
      for (const [column, type] of types.entries()) {
        const icon = renderFileIcon(type, size);
        const left = panel * panelWidth + column * cellWidth + (cellWidth - size) / 2;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const source = (y * size + x) * 4;
            const dest = ((top + y) * width + left + x) * 4;
            const alpha = icon[source + 3] / 255;
            for (let channel = 0; channel < 3; channel++) {
              pixels[dest + channel] = Math.round(
                icon[source + channel] * alpha + bg[channel] * (1 - alpha),
              );
            }
          }
        }
      }
      top += size + gap;
    }
  }
  const file = fileURLToPath(new URL('../release/file-icons-preview.png', import.meta.url));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeAsset(file, createPng(pixels, width, height));
}

function generateIcons() {
  const buildDir = fileURLToPath(new URL('../build/', import.meta.url));
  const fileIconDir = path.join(buildDir, 'file-icons');
  fs.mkdirSync(fileIconDir, { recursive: true });
  writeAsset(
    path.join(buildDir, 'icon.png'),
    createPngFromRgba(renderSagaIcon(PNG_SIZE), PNG_SIZE),
  );
  writeAsset(path.join(buildDir, 'icon.ico'), createMultiSizeIco(renderSagaIcon, ICO_SIZES));
  writeAsset(
    path.join(buildDir, 'favicon.png'),
    createPngFromRgba(renderSagaIcon(FAVICON_SIZE), FAVICON_SIZE),
  );
  const types = Object.keys(FILE_ICON_SPECS);
  for (const type of types) {
    const render = size => renderFileIcon(type, size);
    writeAsset(path.join(fileIconDir, `${type}.ico`), createMultiSizeIco(render, ICO_SIZES));
    writeAsset(
      path.join(fileIconDir, `${type}.png`),
      createPngFromRgba(render(PNG_SIZE), PNG_SIZE),
    );
  }
  if (process.argv.includes('--preview')) generatePreview(types);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generateIcons();
}
